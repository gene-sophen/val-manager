import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, assetUrl, clubLogoUrl } from '../api';
import { sfx } from '../audio/sfx';
import { SfxToggleButton } from '../components/SfxToggleButton';
import { TacticalPriorityList } from '../components/TacticalPriorityList';
import { EsportsRosterHud } from '../spectator/EsportsRosterHud';
import { buildRoundCommentary, type ReplaySnapshot } from '../spectator/replay-engine';
import { TacticalCanvasBoard } from '../spectator/TacticalCanvasBoard';
import type {
  CatalogResponse,
  EconomyDirective,
  MatchReviewSummary,
  MatchView,
  RoundFrameSummary,
  SeasonView,
  Side,
  TacticalPriorities,
  WatchMode,
} from '../types';

interface MatchBroadcastProps {
  catalog: CatalogResponse;
  season: SeasonView;
  match: MatchView;
  busy: boolean;
  onStepRound: () => Promise<{ newRounds: RoundFrameSummary[]; mapReview: MatchReviewSummary | null; mapSettlement: any }>;
  onSimulateMap: () => Promise<{ newRounds: RoundFrameSummary[]; mapReview: MatchReviewSummary | null; mapSettlement: any }>;
  onCallTimeout: (payload: { priorities: TacticalPriorities; economyDirective: EconomyDirective }) => Promise<void>;
  onApplyHalftime: (payload: { priorities: TacticalPriorities; economyDirective: EconomyDirective }) => Promise<void>;
  onBackHub: () => void;
}

const ECO_LABELS: Record<string, string> = {
  pistol: '手枪局',
  eco: 'Eco 存钱',
  half: '半起/强起',
  full: '全起长枪',
};

export function MatchBroadcast({
  catalog,
  season,
  match,
  busy,
  onStepRound,
  onSimulateMap,
  onCallTimeout,
  onApplyHalftime,
  onBackHub,
}: MatchBroadcastProps) {
  const [watchMode, setWatchMode] = useState<WatchMode>('highlights');
  const [autoPlay, setAutoPlay] = useState(false);
  const [showPauseDrawer, setShowPauseDrawer] = useState<'timeout' | 'halftime' | null>(null);
  const [drawerSide, setDrawerSide] = useState<Side>('attack');
  const [draftPriorities, setDraftPriorities] = useState<TacticalPriorities>(
    match.mapPreps[match.currentMapIndex]?.homePriorities ?? { attack: [0, 1, 2, 3, 4], defense: [1, 0, 2, 3, 4] }
  );
  const [draftEco, setDraftEco] = useState<EconomyDirective>('normal');
  const [activeFrame, setActiveFrame] = useState<RoundFrameSummary | null>(null);
  const [canvasVisible, setCanvasVisible] = useState<boolean>(false);
  const [canvasAutoPlay, setCanvasAutoPlay] = useState<boolean>(true);
  const [liveSnap, setLiveSnap] = useState<ReplaySnapshot | null>(null);
  const [latestReview, setLatestReview] = useState<MatchReviewSummary | null>(null);
  const [latestSettlement, setLatestSettlement] = useState<any>(null);

  const mapPrep = match.mapPreps[match.currentMapIndex];
  const mapMeta = mapPrep ? catalog.maps[mapPrep.mapId] : null;
  const currentRounds = match.roundsByMap[String(match.currentMapIndex)] ?? [];
  const lastRound = currentRounds[currentRounds.length - 1] ?? null;
  const live = match.liveMapState;
  const isHalftime = match.status === 'live' && live.completedRounds === 12;
  const inOt = live.completedRounds >= 24;
  const canTimeout = match.status === 'live' && !live.matchOver && (inOt ? !live.homeOtTimeoutUsed : live.homeTimeoutsLeft > 0);

  useEffect(() => {
    if (mapPrep) {
      setDraftPriorities(mapPrep.homePriorities);
    }
  }, [match.currentMapIndex]);

  const applyNewRound = useCallback(
    (frame: RoundFrameSummary) => {
      setActiveFrame(frame);
      const shouldShowCanvas =
        watchMode === 'full' || (watchMode === 'highlights' && Boolean(frame.keyRoundTag));
      setCanvasVisible(shouldShowCanvas);
      setCanvasAutoPlay(shouldShowCanvas);
      if (!shouldShowCanvas) {
        sfx.playRoundEnd(frame.homeWon);
      }
    },
    [watchMode]
  );

  // Controlled auto-advance for in-map rounds ONLY (NEVER auto-skips Coach Review!)
  useEffect(() => {
    if (!autoPlay || busy || match.status !== 'live' || showPauseDrawer || latestReview || isHalftime) return;
    const timer = setTimeout(async () => {
      const res = await onStepRound();
      if (res.newRounds[0]) applyNewRound(res.newRounds[0]);
      if (res.mapReview) {
        setLatestReview(res.mapReview);
        setLatestSettlement(res.mapSettlement);
        setAutoPlay(false);
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [autoPlay, busy, match.status, showPauseDrawer, latestReview, isHalftime, live.completedRounds, onStepRound, applyNewRound]);

  const handleStep = async () => {
    const res = await onStepRound();
    if (res.newRounds[0]) applyNewRound(res.newRounds[0]);
    if (res.mapReview) {
      setLatestReview(res.mapReview);
      setLatestSettlement(res.mapSettlement);
      setAutoPlay(false);
    }
  };

  const handleSimulateRest = async () => {
    setAutoPlay(false);
    const res = await onSimulateMap();
    if (res.newRounds.length) {
      setActiveFrame(res.newRounds[res.newRounds.length - 1]!);
      setCanvasVisible(false);
    }
    if (res.mapReview) {
      setLatestReview(res.mapReview);
      setLatestSettlement(res.mapSettlement);
    }
  };

  const handleOpenRoundReplay = async (mapIdx: number, roundNum: number) => {
    setAutoPlay(false);
    const fullFrame = await api.getRoundFrame(match.id, mapIdx, roundNum);
    setActiveFrame(fullFrame);
    setCanvasVisible(true);
    setCanvasAutoPlay(true);
  };

  const handleConfirmDrawer = async () => {
    if (showPauseDrawer === 'timeout') {
      await onCallTimeout({ priorities: draftPriorities, economyDirective: draftEco });
      sfx.playTimeoutWhistle();
    } else if (showPauseDrawer === 'halftime') {
      await onApplyHalftime({ priorities: draftPriorities, economyDirective: draftEco });
      sfx.playUiTap();
    }
    setShowPauseDrawer(null);
    setDraftEco('normal');
  };

  const reviewToShow = latestReview ?? (match.status === 'completed' ? match.reviews[match.reviews.length - 1] ?? null : null);
  const displayedFrame = activeFrame ?? lastRound;
  const commentaryList = useMemo(
    () => (activeFrame?.events ? buildRoundCommentary(activeFrame) : []),
    [activeFrame]
  );

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg-canvas)' }}>
      {/* Compact Broadcast Top Scoreboard (~58px, no bottom nav jump!) */}
      <header className="match-scoreboard">
        <button type="button" className="btn btn-sm" onClick={onBackHub}>
          ← 指挥台
        </button>

        <div className="score-center num">
          <div className="row" style={{ gap: 6 }}>
            <img src={clubLogoUrl(season.clubId)} alt={season.clubId} style={{ width: 26, height: 26 }} />
            <strong>{season.clubId}</strong>
          </div>
          <div className="score-big">
            <span style={{ color: 'var(--blue)' }}>{reviewToShow ? reviewToShow.scoreHome : live.scoreHome}</span>
            <span style={{ margin: '0 6px', color: 'var(--ink-muted)', fontSize: 20 }}>:</span>
            <span style={{ color: 'var(--red)' }}>{reviewToShow ? reviewToShow.scoreAway : live.scoreAway}</span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <strong>{match.awayRoster.name}</strong>
            <img src={clubLogoUrl(match.awayRoster.id)} alt={match.awayRoster.name} style={{ width: 26, height: 26 }} />
          </div>
        </div>

        <div className="row" style={{ gap: 6 }}>
          <SfxToggleButton compact />
          <span className="badge badge-blue num">
            大分 {match.scoreHomeMaps}:{match.scoreAwayMaps}
          </span>
        </div>
      </header>

      <div className="page-wrap immersive">
        {reviewToShow ? (
          /* ==================== IN-PLACE COACH REVIEW CARD ==================== */
          <section className="card stack" style={{ maxWidth: 820, margin: '0 auto' }}>
            <div className="row-between">
              <div>
                <h2 style={{ margin: 0, fontSize: 22, fontWeight: 900 }}>
                  {catalog.maps[reviewToShow.mapId].name} · {reviewToShow.won ? '地图获胜' : '地图惜败'}（{reviewToShow.scoreHome} : {reviewToShow.scoreAway}）
                </h2>
                <div style={{ fontSize: 13, color: 'var(--ink-muted)', marginTop: 4 }}>
                  系列赛比分 {season.clubId} {match.scoreHomeMaps} : {match.scoreAwayMaps} {match.awayRoster.name}（BO{match.bestOf}）
                </div>
              </div>
              <span className={`badge ${reviewToShow.won ? 'badge-green' : 'badge-red'}`} style={{ fontSize: 14, padding: '4px 12px' }}>
                {match.status === 'completed' ? (match.scoreHomeMaps > match.scoreAwayMaps ? '系列赛胜出' : '系列赛落败') : '本图已结算'}
              </span>
            </div>

            {latestSettlement && (
              <div className="attribution-banner blue">
                <strong>执教成长结算（空间正式赛实测评估）</strong>
                <span className="num">
                  教练战术 {latestSettlement.coachTacticsDelta >= 0 ? `+${latestSettlement.coachTacticsDelta}` : latestSettlement.coachTacticsDelta} ·
                  教练临场 {latestSettlement.coachClutchDelta >= 0 ? `+${latestSettlement.coachClutchDelta}` : latestSettlement.coachClutchDelta} ·
                  地图教练分 {latestSettlement.mapCoachDelta >= 0 ? `+${latestSettlement.mapCoachDelta}` : latestSettlement.mapCoachDelta}
                </span>
              </div>
            )}

            <div className="pillars-grid num">
              <div className="pillar-cell">
                <span>进攻半场</span>
                <strong>{reviewToShow.halves.attackWon}-{reviewToShow.halves.attackLost}</strong>
              </div>
              <div className="pillar-cell">
                <span>防守半场</span>
                <strong>{reviewToShow.halves.defenseWon}-{reviewToShow.halves.defenseLost}</strong>
              </div>
              <div className="pillar-cell">
                <span>手枪局</span>
                <strong>{reviewToShow.conversions.pistolWon}/{reviewToShow.conversions.pistolTotal}</strong>
              </div>
              <div className="pillar-cell">
                <span>首杀拿分</span>
                <strong>{reviewToShow.conversions.openingDuelWins}/{reviewToShow.conversions.openingDuelTotal}</strong>
              </div>
              <div className="pillar-cell">
                <span>经济翻盘</span>
                <strong>{reviewToShow.conversions.thriftyWins} 次</strong>
              </div>
            </div>

            <div className="card-subtle stack" style={{ gap: 6 }}>
              <div className="section-title" style={{ marginBottom: 4 }}>战术对位战绩表</div>
              {reviewToShow.tacticStats.map((ts) => (
                <div key={`${ts.side}-${ts.ownTacticName}`} className="row-between" style={{ fontSize: 13 }}>
                  <strong>
                    [{ts.side === 'attack' ? '攻' : '防'}] {ts.ownTacticName}
                  </strong>
                  <div className="row num">
                    <span className={`badge ${ts.wins >= ts.losses ? 'badge-green' : 'badge-red'}`}>
                      {ts.wins}胜 {ts.losses}负
                    </span>
                    {ts.bestAgainst && <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>克制：{ts.bestAgainst}</span>}
                  </div>
                </div>
              ))}
            </div>

            {reviewToShow.timeoutImpacts.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                {reviewToShow.timeoutImpacts.map((ti) => (
                  <div key={ti.roundCalled} className="attribution-banner">
                    <strong>暂停效果归因（第 {ti.roundCalled} 分）</strong>
                    <span>{ti.summary}</span>
                  </div>
                ))}
              </div>
            )}

            {reviewToShow.cardHighlights.length > 0 && (
              <div className="row">
                {reviewToShow.cardHighlights.map((ch) => (
                  <span key={`${ch.playerName}-${ch.name}`} className={`badge ${ch.kind === 'moment' ? 'badge-cyan' : 'badge-amber'}`}>
                    {ch.playerName} · {ch.kind === 'moment' ? '★' : '◆'} {ch.name} ×{ch.count}
                  </span>
                ))}
              </div>
            )}

            <div className="row" style={{ marginTop: 6 }}>
              {match.status === 'completed' ? (
                <button type="button" className="btn btn-primary btn-full" onClick={onBackHub}>
                  返回赛季指挥台（继续下一阶段）
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  onClick={() => {
                    setLatestReview(null);
                    setLatestSettlement(null);
                    setActiveFrame(null);
                    setLiveSnap(null);
                    setCanvasVisible(false);
                  }}
                >
                  进入下一张地图（图 {match.currentMapIndex + 1}）
                </button>
              )}
            </div>
          </section>
        ) : (
          /* ==================== M4 BRIGHT CANVAS 2D SPECTATOR + ESPORTS HUD ==================== */
          <div className="two-col">
            <div className="stack">
              {/* Top Economy & Tactical Status Bar */}
              <div className="card-subtle row-between">
                <div className="row" style={{ gap: 6 }}>
                  <strong>{mapMeta?.name ?? ''}</strong>
                  {displayedFrame && (
                    <>
                      <span className="badge badge-blue">
                        {displayedFrame.homeSide === 'attack' ? '进攻' : '防守'} · {ECO_LABELS[displayedFrame.homeEconomyPlan] ?? displayedFrame.homeEconomyPlan}
                      </span>
                      <span className="badge num">我方 ${displayedFrame.homeAvgMoney} / 对手 ${displayedFrame.awayAvgMoney}</span>
                    </>
                  )}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {live.timeoutBurstRoundsLeft > 0 && (
                    <span className="badge badge-green">暂停战术爆发中 · 剩 {live.timeoutBurstRoundsLeft} 分</span>
                  )}
                  {isHalftime && (
                    <button
                      type="button"
                      className="btn btn-amber btn-sm"
                      onClick={() => setShowPauseDrawer('halftime')}
                    >
                      中场免费调整
                    </button>
                  )}
                </div>
              </div>

              {/* Bright Minimalist Tactical Whiteboard Container */}
              <section className="tactical-whiteboard stack" style={{ gap: 10 }}>
                <div className="row-between">
                  <div className="row" style={{ gap: 6 }}>
                    <strong style={{ fontSize: 14 }}>
                      {displayedFrame
                        ? `第 ${displayedFrame.round} 分 · ${displayedFrame.homeTacticName} vs ${displayedFrame.awayTacticName}`
                        : '准备开局 · 点击底部推进第一分'}
                    </strong>
                    {displayedFrame?.keyRoundTag && (
                      <span className="badge badge-amber">{displayedFrame.keyRoundTag}</span>
                    )}
                  </div>

                  <div className="segmented">
                    {(['summary', 'highlights', 'full'] as WatchMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={watchMode === m}
                        onClick={() => {
                          setWatchMode(m);
                          if (m === 'full' && activeFrame?.events) {
                            setCanvasVisible(true);
                            setCanvasAutoPlay(true);
                          }
                        }}
                      >
                        {m === 'summary' ? '纯战报' : m === 'highlights' ? '关键分' : '全场'}
                      </button>
                    ))}
                  </div>
                </div>

                {mapMeta && canvasVisible && activeFrame?.events ? (
                  <TacticalCanvasBoard
                    mapMeta={mapMeta}
                    frame={activeFrame}
                    autoPlayOnLoad={canvasAutoPlay}
                    onSnapshotChange={setLiveSnap}
                  />
                ) : (
                  mapMeta && (
                    <div className="stack" style={{ gap: 8 }}>
                      <div
                        style={{
                          position: 'relative',
                          width: '100%',
                          aspectRatio: '16 / 10',
                          maxHeight: 280,
                          background: '#FFFFFF',
                          borderRadius: 12,
                          border: '2px solid var(--border)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          overflow: 'hidden',
                        }}
                      >
                        <img
                          src={assetUrl(mapMeta.visualAsset)}
                          alt={mapMeta.name}
                          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                        />
                        {displayedFrame && (
                          <div
                            style={{
                              position: 'absolute',
                              left: 10,
                              right: 10,
                              bottom: 10,
                              background: 'rgba(255,255,255,0.95)',
                              border: '2px solid var(--border)',
                              borderRadius: 10,
                              padding: '8px 10px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                            }}
                          >
                            <span style={{ fontSize: 13, fontWeight: 800 }}>{displayedFrame.summary}</span>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => void handleOpenRoundReplay(match.currentMapIndex, displayedFrame.round)}
                            >
                              观看 2D 回放
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                )}
              </section>

              {/* Decision Attribution Highlight Banners */}
              {displayedFrame?.attributions?.length ? (
                <div className="stack" style={{ gap: 6 }}>
                  {displayedFrame.attributions.map((a) => (
                    <div key={a.id} className="attribution-banner">
                      <strong>{a.title}</strong>
                      <span>{a.detail}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Synced 10-Player Valorant Esports HUD (Mobile & Desktop, Player Names Always Legible!) */}
              {liveSnap && (
                <EsportsRosterHud
                  homeTeamName={season.clubId}
                  awayTeamName={match.awayRoster.name}
                  units={liveSnap.units}
                />
              )}
            </div>

            {/* RIGHT COLUMN: Full-Event Commentary Feed + Clickable Round History */}
            <div className="stack">
              {commentaryList.length > 0 && activeFrame && (
                <section className="card stack">
                  <div className="section-title" style={{ marginBottom: 0 }}>
                    <span>第 {activeFrame.round} 分全事件解说</span>
                    <span className="badge badge-blue num">{activeFrame.ticks.toFixed(1)}s</span>
                  </div>
                  <div className="stack" style={{ gap: 4, maxHeight: 230, overflowY: 'auto' }}>
                    {commentaryList.map((line, i) => (
                      <div
                        key={i}
                        className="row-between"
                        style={{
                          fontSize: 12,
                          padding: '5px 8px',
                          background: 'var(--bg-subtle)',
                          borderRadius: 8,
                          borderLeft: line.highlight ? `3px solid var(--${line.highlight})` : '3px solid var(--border)',
                        }}
                      >
                        <span className="num" style={{ color: 'var(--ink-muted)', fontWeight: 700 }}>{line.t.toFixed(1)}s</span>
                        <span style={{ flex: 1, marginLeft: 8, fontWeight: 700 }}>{line.text}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="card stack">
                <div className="section-title" style={{ marginBottom: 0 }}>
                  <span>回合战报（点任意分即看 2D 回放）</span>
                  <span className="badge num">已打 {currentRounds.length} 分</span>
                </div>
                <div className="stack" style={{ gap: 6, maxHeight: 320, overflowY: 'auto' }}>
                  {currentRounds
                    .slice()
                    .reverse()
                    .map((r) => (
                      <button
                        key={r.round}
                        type="button"
                        className="row-between card-subtle"
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          borderLeft: `4px solid ${r.homeWon ? 'var(--blue)' : 'var(--red)'}`,
                          padding: '8px 10px',
                        }}
                        onClick={() => void handleOpenRoundReplay(match.currentMapIndex, r.round)}
                      >
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 800 }}>
                            第 {r.round} 分 · {r.homeWon ? '我方胜' : '对手胜'}（{r.homeTacticName} vs {r.awayTacticName}）
                            {r.keyRoundTag && <span className="badge badge-amber" style={{ marginLeft: 6 }}>{r.keyRoundTag}</span>}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{r.summary}</div>
                        </div>
                        <span className="badge num">
                          {r.scoreHome}:{r.scoreAway}
                        </span>
                      </button>
                    ))}
                  {currentRounds.length === 0 && (
                    <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>点击底部“下一分”开始本图比赛。</div>
                  )}
                </div>
              </section>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Live Control Dock (Tactical Timeout directly on level-1 bar!) */}
      {!reviewToShow && match.status === 'live' && (
        <div className="match-dock">
          <div className="match-dock-inner">
            <button
              type="button"
              className="btn btn-amber"
              disabled={busy || !canTimeout}
              onClick={() => {
                setAutoPlay(false);
                setShowPauseDrawer('timeout');
              }}
            >
              战术暂停 ({inOt ? (live.homeOtTimeoutUsed ? 0 : 1) : live.homeTimeoutsLeft})
            </button>
            <button
              type="button"
              className={`btn ${autoPlay ? 'btn-danger-soft' : ''}`}
              disabled={busy}
              onClick={() => setAutoPlay((v) => !v)}
            >
              {autoPlay ? '停止自动' : '自动推进'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={busy}
              onClick={handleStep}
            >
              下一分
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={handleSimulateRest}
            >
              一键结算本图
            </button>
          </div>
        </div>
      )}

      {/* ==================== HALF-SCREEN PAUSE / HALFTIME DRAWER ==================== */}
      {showPauseDrawer && (
        <div className="sheet-backdrop" onClick={() => setShowPauseDrawer(null)}>
          <div className="sheet-panel half-transparent stack" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong style={{ fontSize: 16 }}>
                {showPauseDrawer === 'timeout'
                  ? '战术暂停调整（未来 3 回合首推战术权重拉升至 76%！）'
                  : '中场免费调整窗口'}
              </strong>
              <button type="button" className="btn btn-sm" onClick={() => setShowPauseDrawer(null)}>
                取消
              </button>
            </div>

            <div className="card-subtle stack" style={{ gap: 6 }}>
              <strong style={{ fontSize: 13 }}>下回合团队经济指令</strong>
              <div className="segmented" style={{ width: '100%' }}>
                {(
                  [
                    ['normal', '常规节奏'],
                    ['force', '强起抢势'],
                    ['save', '果断保枪'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    style={{ flex: 1 }}
                    aria-pressed={draftEco === key}
                    onClick={() => setDraftEco(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="row-between">
              <strong style={{ fontSize: 13 }}>临场战术优先级</strong>
              <div className="segmented">
                <button type="button" aria-pressed={drawerSide === 'attack'} onClick={() => setDrawerSide('attack')}>
                  进攻
                </button>
                <button type="button" aria-pressed={drawerSide === 'defense'} onClick={() => setDrawerSide('defense')}>
                  防守
                </button>
              </div>
            </div>

            <TacticalPriorityList
              side={drawerSide}
              order={draftPriorities[drawerSide]}
              proficiencies={season.tacticalProfile[drawerSide]}
              onChange={(nextOrder) =>
                setDraftPriorities((prev) => ({
                  ...prev,
                  [drawerSide]: nextOrder,
                }))
              }
            />

            <div className="sheet-sticky-footer">
              <button type="button" className="btn btn-primary btn-full" disabled={busy} onClick={handleConfirmDrawer}>
                确认执教部署并回到赛场
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
