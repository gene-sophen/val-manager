import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, assetUrl, clubLogoUrl } from '../api';
import { sfx } from '../audio/sfx';
import { IconBack, IconFastForward, IconPause, IconPlay, IconTimeout } from '../components/Icons';
import { SfxToggleButton } from '../components/SfxToggleButton';
import { TacticalPriorityList } from '../components/TacticalPriorityList';
import { EsportsRosterHud } from '../spectator/EsportsRosterHud';
import {
  buildRoundCommentary,
  extractRoundFlash,
  type ReplaySnapshot,
} from '../spectator/replay-engine';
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
  full: '长枪局',
  force: '强起局',
  eco: 'Eco',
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
  const [lowerTab, setLowerTab] = useState<'history' | 'roster' | 'events'>('history');
  const [showPauseDrawer, setShowPauseDrawer] = useState<'timeout' | 'halftime' | null>(null);
  const [halftimeHandledMap, setHalftimeHandledMap] = useState<number>(-1);
  const [resumeAutoAfterPause, setResumeAutoAfterPause] = useState<boolean>(false);
  const [drawerSide, setDrawerSide] = useState<Side>('attack');
  const [draftEco, setDraftEco] = useState<EconomyDirective>('normal');
  const [latestReview, setLatestReview] = useState<MatchReviewSummary | null>(null);
  const [latestSettlement, setLatestSettlement] = useState<any>(null);

  const [activeFrame, setActiveFrame] = useState<RoundFrameSummary | null>(null);
  const [canvasVisible, setCanvasVisible] = useState<boolean>(false);
  const [canvasAutoPlay, setCanvasAutoPlay] = useState<boolean>(false);
  const [canvasDone, setCanvasDone] = useState<boolean>(true);
  const [liveSnap, setLiveSnap] = useState<ReplaySnapshot | null>(null);
  const steppingRef = useRef<boolean>(false);

  const live = match.liveMapState;
  const mapPrep = match.mapPreps[match.currentMapIndex];
  const mapMeta = mapPrep ? catalog.maps[mapPrep.mapId] : null;
  const currentRounds = match.roundsByMap[match.currentMapIndex] ?? [];
  const lastRound = currentRounds[currentRounds.length - 1] ?? null;

  // Compute home consecutive loss streak to offer smart timeout pulse!
  const homeLossStreak = useMemo(() => {
    let streak = 0;
    for (let i = currentRounds.length - 1; i >= 0; i--) {
      if (!currentRounds[i]!.homeWon) streak++;
      else break;
    }
    return streak;
  }, [currentRounds]);

  const [draftPriorities, setDraftPriorities] = useState<TacticalPriorities>(
    mapPrep?.homePriorities ?? { attack: [0, 1, 2, 3, 4], defense: [0, 1, 2, 3, 4] }
  );

  const isHalftime = live.completedRounds === 12 && halftimeHandledMap !== match.currentMapIndex;
  const inOt = live.completedRounds >= 24;
  const timeoutsRemaining = inOt ? (live.homeOtTimeoutUsed ? 0 : 1) : live.homeTimeoutsLeft;
  const canTimeout = match.status === 'live' && timeoutsRemaining > 0;
  const suggestTimeout = canTimeout && homeLossStreak >= 3 && live.timeoutBurstRoundsLeft === 0;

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
      setCanvasDone(!shouldShowCanvas);
      if (!shouldShowCanvas) {
        sfx.playRoundEnd(frame.homeWon);
      }
    },
    [watchMode]
  );

  const runSingleStep = useCallback(async () => {
    if (steppingRef.current) return;
    steppingRef.current = true;
    try {
      const res = await onStepRound();
      if (res.newRounds[0]) applyNewRound(res.newRounds[0]);
      if (res.mapReview) {
        setLatestReview(res.mapReview);
        setLatestSettlement(res.mapSettlement);
        setAutoPlay(false);
      }
    } finally {
      steppingRef.current = false;
    }
  }, [onStepRound, applyNewRound]);

  // Smooth Replay-Aware Auto-Advance (NEVER yanks 2D replay mid-round, NEVER twitches!)
  useEffect(() => {
    if (!autoPlay || busy || match.status !== 'live' || showPauseDrawer || latestReview || isHalftime) return;
    if (canvasVisible && !canvasDone) return; // Wait cleanly until 2D replay completes!

    const delayMs = canvasVisible ? 650 : 1250;
    const timer = window.setTimeout(() => {
      void runSingleStep();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    autoPlay,
    busy,
    match.status,
    showPauseDrawer,
    latestReview,
    isHalftime,
    canvasVisible,
    canvasDone,
    live.completedRounds,
    runSingleStep,
  ]);

  const handleOpenPause = (kind: 'timeout' | 'halftime') => {
    setResumeAutoAfterPause(autoPlay);
    setAutoPlay(false);
    setDrawerSide(displayedFrame?.homeSide ?? (live.completedRounds >= 12 ? 'defense' : 'attack'));
    setShowPauseDrawer(kind);
  };

  const handleSimulateRest = async () => {
    setAutoPlay(false);
    const res = await onSimulateMap();
    if (res.newRounds.length) {
      setActiveFrame(res.newRounds[res.newRounds.length - 1]!);
      setCanvasVisible(false);
      setCanvasDone(true);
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
    setCanvasDone(false);
  };

  const handleConfirmDrawer = async () => {
    const mode = showPauseDrawer;
    if (mode === 'timeout') {
      await onCallTimeout({ priorities: draftPriorities, economyDirective: draftEco });
      sfx.playTimeoutWhistle();
    } else if (mode === 'halftime') {
      await onApplyHalftime({ priorities: draftPriorities, economyDirective: draftEco });
      setHalftimeHandledMap(match.currentMapIndex);
      sfx.playUiTap();
    }
    setShowPauseDrawer(null);
    setDraftEco('normal');
    // Seamless linkage: execute first post-timeout round immediately, and resume autoPlay if opted in!
    await runSingleStep();
    if (resumeAutoAfterPause) {
      setAutoPlay(true);
    }
  };

  const reviewToShow = latestReview ?? (match.status === 'completed' ? match.reviews[match.reviews.length - 1] ?? null : null);
  const displayedFrame = activeFrame ?? lastRound;
  const roundFlash = useMemo(() => (displayedFrame ? extractRoundFlash(displayedFrame) : null), [displayedFrame]);
  const commentaryList = useMemo(
    () => (activeFrame?.events ? buildRoundCommentary(activeFrame) : []),
    [activeFrame]
  );

  const renderRoundHistory = () => (
    <section className="card stack" style={{ gap: 8 }}>
      <div className="row-between">
        <strong style={{ fontSize: 13 }}>回合战报（点任意分看 2D）</strong>
        <span className="badge num">已打 {currentRounds.length} 分</span>
      </div>
      <div className="stack" style={{ gap: 5, maxHeight: 280, overflowY: 'auto' }}>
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
                padding: '7px 10px',
              }}
              onClick={() => void handleOpenRoundReplay(match.currentMapIndex, r.round)}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  R{r.round} · {r.homeTacticName} vs {r.awayTacticName}
                  {r.keyRoundTag && <span className="badge badge-amber" style={{ marginLeft: 5, fontSize: 11 }}>{r.keyRoundTag}</span>}
                </div>
                <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{r.summary}</div>
              </div>
              <span className="badge num" style={{ flexShrink: 0 }}>
                {r.scoreHome}:{r.scoreAway}
              </span>
            </button>
          ))}
        {currentRounds.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center', padding: '10px 0' }}>
            点击底部“下一分”开球
          </div>
        )}
      </div>
    </section>
  );

  const renderCommentary = () => (
    <section className="card stack" style={{ gap: 8 }}>
      <div className="row-between">
        <strong style={{ fontSize: 13 }}>{activeFrame ? `第 ${activeFrame.round} 分全事件` : '全事件解说'}</strong>
        {activeFrame && <span className="badge badge-blue num">{activeFrame.ticks.toFixed(1)}s</span>}
      </div>
      {commentaryList.length > 0 ? (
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
      ) : (
        <div style={{ fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center', padding: '10px 0' }}>
          点开任意回合 2D 回放查看完整事件流
        </div>
      )}
    </section>
  );

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg-page)' }}>
      {/* Ultra-Clean Top Scoreboard (48px) */}
      <header className="match-scoreboard" style={{ padding: '6px 10px' }}>
        <button type="button" className="btn btn-sm" style={{ minHeight: 32, padding: '0 8px' }} onClick={onBackHub}>
          <IconBack size={15} />
        </button>

        <div className="score-center num" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
            <img src={clubLogoUrl(season.clubId)} alt={season.clubId} style={{ width: 22, height: 22 }} />
            <strong style={{ fontSize: 14 }}>{season.clubId}</strong>
          </div>
          <div className="score-big" style={{ fontSize: 24 }}>
            <span style={{ color: 'var(--blue)' }}>{reviewToShow ? reviewToShow.scoreHome : live.scoreHome}</span>
            <span style={{ margin: '0 4px', color: 'var(--ink-muted)', fontSize: 16 }}>:</span>
            <span style={{ color: 'var(--red)' }}>{reviewToShow ? reviewToShow.scoreAway : live.scoreAway}</span>
          </div>
          <div className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
            <strong style={{ fontSize: 14 }}>{match.awayRoster.name}</strong>
            <img src={clubLogoUrl(match.awayRoster.id)} alt={match.awayRoster.name} style={{ width: 22, height: 22 }} />
          </div>
        </div>

        <div className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
          <SfxToggleButton compact />
          <span className="badge badge-blue num" style={{ fontSize: 12 }}>
            {match.scoreHomeMaps}:{match.scoreAwayMaps}
          </span>
        </div>
      </header>

      <div className="page-wrap immersive">
        {reviewToShow ? (
          /* ==================== IN-PLACE COACH REVIEW CARD ==================== */
          <section className="card stack" style={{ maxWidth: 780, margin: '0 auto' }}>
            <div className="row-between">
              <div>
                <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>
                  {catalog.maps[reviewToShow.mapId].name} · {reviewToShow.won ? '获胜' : '惜败'}（{reviewToShow.scoreHome}:{reviewToShow.scoreAway}）
                </h2>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                  系列赛 {season.clubId} {match.scoreHomeMaps}:{match.scoreAwayMaps} {match.awayRoster.name}（BO{match.bestOf}）
                </div>
              </div>
              <span className={`badge ${reviewToShow.won ? 'badge-green' : 'badge-red'}`}>
                {match.status === 'completed' ? (match.scoreHomeMaps > match.scoreAwayMaps ? '系列赛胜出' : '系列赛落败') : '本图结束'}
              </span>
            </div>

            {latestSettlement && (
              <div className="attribution-banner blue">
                <strong>执教成长结算</strong>
                <span className="num">
                  战术 {latestSettlement.coachTacticsDelta >= 0 ? `+${latestSettlement.coachTacticsDelta}` : latestSettlement.coachTacticsDelta} ·
                  临场 {latestSettlement.coachClutchDelta >= 0 ? `+${latestSettlement.coachClutchDelta}` : latestSettlement.coachClutchDelta} ·
                  图分 {latestSettlement.mapCoachDelta >= 0 ? `+${latestSettlement.mapCoachDelta}` : latestSettlement.mapCoachDelta}
                </span>
              </div>
            )}

            <div className="pillars-strip-5 num">
              <div className="pillar-mini-btn"><span>进攻</span><strong>{reviewToShow.halves.attackWon}-{reviewToShow.halves.attackLost}</strong></div>
              <div className="pillar-mini-btn"><span>防守</span><strong>{reviewToShow.halves.defenseWon}-{reviewToShow.halves.defenseLost}</strong></div>
              <div className="pillar-mini-btn"><span>手枪</span><strong>{reviewToShow.conversions.pistolWon}/{reviewToShow.conversions.pistolTotal}</strong></div>
              <div className="pillar-mini-btn"><span>首杀</span><strong>{reviewToShow.conversions.openingDuelWins}/{reviewToShow.conversions.openingDuelTotal}</strong></div>
              <div className="pillar-mini-btn"><span>翻盘</span><strong>{reviewToShow.conversions.thriftyWins}</strong></div>
            </div>

            <div className="card-subtle stack" style={{ gap: 5 }}>
              <strong style={{ fontSize: 13 }}>战术对位战绩</strong>
              {reviewToShow.tacticStats.map((ts) => (
                <div key={`${ts.side}-${ts.ownTacticName}`} className="row-between" style={{ fontSize: 12 }}>
                  <strong>[{ts.side === 'attack' ? '攻' : '防'}] {ts.ownTacticName}</strong>
                  <div className="row num" style={{ gap: 6 }}>
                    <span className={`badge ${ts.wins >= ts.losses ? 'badge-green' : 'badge-red'}`}>{ts.wins}胜{ts.losses}负</span>
                    {ts.bestAgainst && <span style={{ color: 'var(--ink-muted)' }}>克 {ts.bestAgainst}</span>}
                  </div>
                </div>
              ))}
            </div>

            {reviewToShow.timeoutImpacts.length > 0 && (
              <div className="stack" style={{ gap: 5 }}>
                {reviewToShow.timeoutImpacts.map((ti) => (
                  <div key={ti.roundCalled} className="attribution-banner">
                    <strong>暂停归因（R{ti.roundCalled}）</strong>
                    <span>{ti.summary}</span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary btn-full"
              onClick={() => {
                if (match.status === 'completed') {
                  onBackHub();
                } else {
                  setLatestReview(null);
                  setLatestSettlement(null);
                  setActiveFrame(null);
                  setLiveSnap(null);
                  setCanvasVisible(false);
                  setCanvasDone(true);
                }
              }}
            >
              {match.status === 'completed' ? '返回指挥台（下一阶段）' : `进入图 ${match.currentMapIndex + 1}`}
            </button>
          </section>
        ) : (
          /* ==================== REDESIGNED CONSTANT-HEIGHT ARENA + FLASH TICKER ==================== */
          <div className="two-col">
            <div className="stack">
              {/* Arena Shell: Header + Fixed-Size Stage + Live Round Flash Ticker */}
              <section className="arena-shell">
                {/* Compact Header: Map / Eco / Mode Switch */}
                <div className="row-between" style={{ gap: 6 }}>
                  <div className="row" style={{ gap: 5, flexWrap: 'nowrap', minWidth: 0 }}>
                    <strong style={{ fontSize: 14, whiteSpace: 'nowrap' }}>{mapMeta?.name ?? ''}</strong>
                    {displayedFrame && (
                      <span className="badge badge-blue" style={{ fontSize: 11 }}>
                        {displayedFrame.homeSide === 'attack' ? '攻' : '防'}·{ECO_LABELS[displayedFrame.homeEconomyPlan] ?? displayedFrame.homeEconomyPlan}
                      </span>
                    )}
                    {displayedFrame && (
                      <span className="badge num" style={{ fontSize: 11 }}>
                        ${displayedFrame.homeAvgMoney}/${displayedFrame.awayAvgMoney}
                      </span>
                    )}
                  </div>

                  <div className="segmented" style={{ padding: 2 }}>
                    {(['summary', 'highlights', 'full'] as WatchMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        style={{ padding: '4px 8px', fontSize: 12 }}
                        aria-pressed={watchMode === m}
                        onClick={() => {
                          setWatchMode(m);
                          if (m === 'full' && activeFrame?.events) {
                            setCanvasVisible(true);
                            setCanvasAutoPlay(true);
                            setCanvasDone(false);
                          } else if (m === 'summary') {
                            setCanvasVisible(false);
                            setCanvasDone(true);
                          }
                        }}
                      >
                        {m === 'summary' ? '速报' : m === 'highlights' ? '关键' : '全场'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Status Alerts: Timeout Burst / Halftime / Losing Streak Hint */}
                {(live.timeoutBurstRoundsLeft > 0 || isHalftime || suggestTimeout) && (
                  <div className="row-between" style={{ gap: 6 }}>
                    {live.timeoutBurstRoundsLeft > 0 && (
                      <span className="badge badge-green">暂停爆发生效中 · 剩 {live.timeoutBurstRoundsLeft} 分</span>
                    )}
                    {suggestTimeout && (
                      <button
                        type="button"
                        className="badge badge-amber"
                        style={{ cursor: 'pointer' }}
                        onClick={() => handleOpenPause('timeout')}
                      >
                        已连丢 {homeLossStreak} 分 · 点此叫暂停止血
                      </button>
                    )}
                    {isHalftime && (
                      <button type="button" className="btn btn-amber btn-sm" onClick={() => handleOpenPause('halftime')}>
                        中场免费调整
                      </button>
                    )}
                  </div>
                )}

                {/* Constant-Height Stage (NEVER shrinks or jumps!) */}
                {mapMeta && canvasVisible && activeFrame?.events ? (
                  <TacticalCanvasBoard
                    mapMeta={mapMeta}
                    frame={activeFrame}
                    autoPlayOnLoad={canvasAutoPlay}
                    onSnapshotChange={setLiveSnap}
                    onPlaybackComplete={() => setCanvasDone(true)}
                  />
                ) : (
                  mapMeta && (
                    <div className="arena-stage-fixed">
                      <img
                        src={assetUrl(mapMeta.visualAsset)}
                        alt={mapMeta.name}
                        style={{ width: '100%', height: '100%', objectFit: 'contain', padding: 8 }}
                      />
                      <div className="arena-summary-overlay">
                        <div className="row-between">
                          <span className="badge" style={{ background: 'rgba(255,255,255,0.92)' }}>
                            {displayedFrame ? `第 ${displayedFrame.round} 分战报` : '准备开球'}
                          </span>
                          {displayedFrame && (
                            <span className={`badge ${displayedFrame.homeWon ? 'badge-blue' : 'badge-red'}`}>
                              {displayedFrame.homeWon ? `${season.clubId} 得分` : `${match.awayRoster.name} 得分`}
                            </span>
                          )}
                        </div>

                        {displayedFrame ? (
                          <div className="row-between" style={{ gap: 8 }}>
                            <strong style={{ fontSize: 14, color: 'var(--ink)' }}>{displayedFrame.summary}</strong>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              style={{ minHeight: 32 }}
                              onClick={() => void handleOpenRoundReplay(match.currentMapIndex, displayedFrame.round)}
                            >
                              <IconPlay size={13} /> 2D 回放
                            </button>
                          </div>
                        ) : (
                          <div style={{ textAlign: 'center', fontSize: 13, fontWeight: 800, color: 'var(--ink-secondary)' }}>
                            点击底部“下一分”或“自动”开始本图比赛
                          </div>
                        )}
                      </div>
                    </div>
                  )
                )}

                {/* LIVE ROUND FLASH TICKER (当分核心速报条 — always legible even in fast advance!) */}
                {roundFlash && displayedFrame && (
                  <div className={`round-flash-ticker ${displayedFrame.homeWon ? 'win' : 'loss'}`}>
                    <div className="row-between" style={{ gap: 6 }}>
                      <strong style={{ fontSize: 13 }}>{roundFlash.headline}</strong>
                      <span className={`flash-chip ${roundFlash.matchupTone === 'good' ? 'good' : roundFlash.matchupTone === 'bad' ? 'bad' : ''}`}>
                        {roundFlash.matchupLabel}
                      </span>
                    </div>
                    {roundFlash.chips.length > 0 && (
                      <div className="flash-chips-row">
                        {roundFlash.chips.map((c, idx) => (
                          <span key={idx} className={`flash-chip ${c.tone === 'neutral' ? '' : c.tone}`}>
                            {c.text}
                          </span>
                        ))}
                      </div>
                    )}
                    {autoPlay && !canvasVisible && (
                      <div className="auto-progress-rail" aria-hidden="true">
                        <div key={displayedFrame.round} className="auto-progress-fill" />
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Mobile Segmented Panel (History / 10-Unit HUD / Full Events) */}
              <div className="segmented mobile-only-seg" style={{ width: '100%' }}>
                <button type="button" style={{ flex: 1 }} aria-pressed={lowerTab === 'history'} onClick={() => setLowerTab('history')}>
                  回合速记 ({currentRounds.length})
                </button>
                <button type="button" style={{ flex: 1 }} aria-pressed={lowerTab === 'roster'} onClick={() => setLowerTab('roster')}>
                  10人阵容
                </button>
                <button type="button" style={{ flex: 1 }} aria-pressed={lowerTab === 'events'} onClick={() => setLowerTab('events')}>
                  全事件
                </button>
              </div>

              {/* Mobile Tab Content */}
              <div className="mobile-only-block">
                {lowerTab === 'history' && renderRoundHistory()}
                {lowerTab === 'roster' &&
                  (liveSnap ? (
                    <EsportsRosterHud homeTeamName={season.clubId} awayTeamName={match.awayRoster.name} units={liveSnap.units} />
                  ) : (
                    <section className="card" style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-muted)' }}>
                      打开任意回合 2D 回放后实时同步 10 名选手血量、武器与大招
                    </section>
                  ))}
                {lowerTab === 'events' && renderCommentary()}
              </div>

              {/* Desktop Left Column HUD */}
              <div className="desktop-only-col stack">
                {liveSnap && (
                  <EsportsRosterHud homeTeamName={season.clubId} awayTeamName={match.awayRoster.name} units={liveSnap.units} />
                )}
              </div>
            </div>

            {/* Desktop Right Column: Commentary + Round History */}
            <div className="desktop-only-col stack">
              {renderCommentary()}
              {renderRoundHistory()}
            </div>
          </div>
        )}
      </div>

      {/* Sleek Single-Row Bottom Live Control Dock (~60px!) */}
      {!reviewToShow && match.status === 'live' && (
        <div className="match-dock-compact">
          <div className="match-dock-row">
            <button
              type="button"
              className={`btn btn-amber ${suggestTimeout ? 'timeout-alert-pulse' : ''}`}
              disabled={busy || !canTimeout}
              onClick={() => handleOpenPause('timeout')}
            >
              <IconTimeout size={15} />
              <span>暂停({timeoutsRemaining})</span>
            </button>
            <button
              type="button"
              className={`btn ${autoPlay ? 'btn-danger-soft' : ''}`}
              disabled={busy}
              onClick={() => setAutoPlay((v) => !v)}
            >
              {autoPlay ? <IconPause size={14} /> : <IconPlay size={14} />}
              <span>{autoPlay ? '停' : '自动'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void runSingleStep()}
            >
              下一分
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={handleSimulateRest}
            >
              <IconFastForward size={14} />
              <span>结算</span>
            </button>
          </div>
        </div>
      )}

      {/* ==================== HALF-SCREEN PAUSE / HALFTIME DRAWER ==================== */}
      {showPauseDrawer && (
        <div className="sheet-backdrop" onClick={() => setShowPauseDrawer(null)}>
          <div className="sheet-panel half-transparent stack" onClick={(e) => e.stopPropagation()}>
            <div className="row-between" style={{ flexWrap: 'nowrap', gap: 8 }}>
              <strong style={{ fontSize: 15, minWidth: 0 }}>
                {showPauseDrawer === 'timeout' ? '战术暂停（首推 76%）' : '中场免费调整'}
              </strong>
              <button type="button" className="btn btn-sm" style={{ flexShrink: 0 }} onClick={() => setShowPauseDrawer(null)}>
                取消
              </button>
            </div>

            {homeLossStreak >= 2 && showPauseDrawer === 'timeout' && (
              <div className="attribution-banner amber" style={{ padding: '6px 10px' }}>
                <strong>连丢 {homeLossStreak} 分 · 建议变阵止血</strong>
                <span>将克制对手的战术置顶，并结合经济指令打断对手节奏。</span>
              </div>
            )}

            <div className="card-subtle stack" style={{ gap: 6 }}>
              <strong style={{ fontSize: 12 }}>下回合经济指令</strong>
              <div className="segmented" style={{ width: '100%' }}>
                {(
                  [
                    ['normal', '常规'],
                    ['force', '强起抢势'],
                    ['save', '保枪存钱'],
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
              <strong style={{ fontSize: 12 }}>临场战术置顶</strong>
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

            <div className="sheet-sticky-footer stack" style={{ gap: 6 }}>
              <label className="row" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={resumeAutoAfterPause}
                  onChange={(e) => setResumeAutoAfterPause(e.target.checked)}
                />
                <span>确认部署后立即继续自动推进</span>
              </label>
              <button type="button" className="btn btn-primary btn-full" disabled={busy} onClick={handleConfirmDrawer}>
                确认部署并打下一分
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
