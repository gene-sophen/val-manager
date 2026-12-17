import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, applyImageFallback, CLUB_LOGO_FALLBACK_DATA_URI, clubLogoUrl } from '../api';
import { sfx } from '../audio/sfx';
import { BottomSheet } from '../components/BottomSheet';
import { IconBack, IconFastForward, IconPause, IconPlay, IconTimeout } from '../components/Icons';
import { SfxToggleButton } from '../components/SfxToggleButton';
import { TacticalPriorityList } from '../components/TacticalPriorityList';
import { LiveSpectatorPane } from '../spectator/LiveSpectatorPane';
import {
  TACTIC_NAMES,
  type CatalogResponse,
  type EconomyDirective,
  type MapSettlementSummary,
  type MatchReviewSummary,
  type MatchView,
  type PlayerBoxScore,
  type RoundFrameSummary,
  type SeasonView,
  type Side,
  type StepRoundResponse,
  type TacticalPriorities,
  type WatchMode,
} from '../types';

interface MatchBroadcastProps {
  catalog: CatalogResponse;
  season: SeasonView;
  match: MatchView;
  busy: boolean;
  onStepRound: () => Promise<StepRoundResponse>;
  onSimulateMap: () => Promise<StepRoundResponse>;
  onCallTimeout: (payload: { priorities: TacticalPriorities; economyDirective: EconomyDirective }) => Promise<void>;
  onApplyHalftime: (payload: { priorities: TacticalPriorities; economyDirective: EconomyDirective }) => Promise<void>;
  onBackHub: () => void;
  onNotify: (msg: string) => void;
}

interface PendingReviewBundle {
  review: MatchReviewSummary;
  settlement: MapSettlementSummary | null;
  mapIndex: number;
}

function computeUpcomingSide(initialSide: Side, nextRound: number): Side {
  const opposite: Side = initialSide === 'attack' ? 'defense' : 'attack';
  if (nextRound <= 12) return initialSide;
  if (nextRound <= 24) return opposite;
  // OT R25+: alternates every round
  return (nextRound - 25) % 2 === 0 ? initialSide : opposite;
}

function formatPct(won: number, total: number): string {
  if (total <= 0) return '—';
  return `${Math.round((won / total) * 100)}% (${won}/${total})`;
}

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
  onNotify,
}: MatchBroadcastProps) {
  const [watchMode, setWatchMode] = useState<WatchMode>('highlights');
  const [autoPlay, setAutoPlay] = useState(false);
  const [showPauseDrawer, setShowPauseDrawer] = useState<'timeout' | 'halftime' | null>(null);
  const [halftimeHandledMap, setHalftimeHandledMap] = useState<number>(-1);
  const [resumeAutoAfterPause, setResumeAutoAfterPause] = useState<boolean>(false);
  const [drawerSide, setDrawerSide] = useState<Side>('attack');
  const [draftEco, setDraftEco] = useState<EconomyDirective>('normal');
  const [latestReview, setLatestReview] = useState<MatchReviewSummary | null>(null);
  const [latestSettlement, setLatestSettlement] = useState<MapSettlementSummary | null>(null);
  const [pendingReview, setPendingReview] = useState<PendingReviewBundle | null>(null);

  const [activeFrame, setActiveFrame] = useState<RoundFrameSummary | null>(null);
  const [canvasVisible, setCanvasVisible] = useState<boolean>(false);
  const [canvasAutoPlay, setCanvasAutoPlay] = useState<boolean>(false);
  const [canvasDone, setCanvasDone] = useState<boolean>(true);
  const steppingRef = useRef<boolean>(false);

  const live = match.liveMapState;
  const activeMapIndex = pendingReview ? pendingReview.mapIndex : match.currentMapIndex;
  const mapPrep = match.mapPreps[activeMapIndex] ?? match.mapPreps[match.currentMapIndex];
  const mapMeta = activeFrame ? catalog.maps[activeFrame.mapId] : mapPrep ? catalog.maps[mapPrep.mapId] : null;
  const currentRounds = match.roundsByMap[String(activeMapIndex)] ?? [];
  const lastRound = currentRounds[currentRounds.length - 1] ?? null;

  // Core spoiler-free guard: true whenever the latest round is actively playing on 2D canvas
  const isLiveAnimating =
    canvasVisible && !canvasDone && (activeFrame?.round === lastRound?.round || pendingReview !== null);

  // Visible rounds mask the currently animating round until canvas playback completes
  const visibleRounds = useMemo(() => {
    if (!isLiveAnimating || !activeFrame) return currentRounds;
    return currentRounds.filter((r) => r.round !== activeFrame.round);
  }, [currentRounds, isLiveAnimating, activeFrame]);

  // Compute home consecutive loss streak from visible (settled) rounds only
  const homeLossStreak = useMemo(() => {
    let streak = 0;
    for (let i = visibleRounds.length - 1; i >= 0; i--) {
      if (!visibleRounds[i]!.homeWon) streak++;
      else break;
    }
    return streak;
  }, [visibleRounds]);

  const [draftPriorities, setDraftPriorities] = useState<TacticalPriorities>(
    mapPrep?.homePriorities ?? { attack: [0, 1, 2, 3, 4], defense: [0, 1, 2, 3, 4] }
  );

  // Defer halftime & streak banners until animation completes (Spoiler #5)
  const isHalftime = !isLiveAnimating && !pendingReview && live.completedRounds === 12 && halftimeHandledMap !== match.currentMapIndex;
  const inOt = live.completedRounds >= 24;
  const timeoutsRemaining = inOt ? (live.homeOtTimeoutUsed ? 0 : 1) : live.homeTimeoutsLeft;
  const canTimeout = match.status === 'live' && !pendingReview && timeoutsRemaining > 0;
  const suggestTimeout = !isLiveAnimating && canTimeout && homeLossStreak >= 3 && live.timeoutBurstRoundsLeft === 0;

  useEffect(() => {
    const prep = match.mapPreps[match.currentMapIndex];
    if (prep) {
      setDraftPriorities(prep.homePriorities);
    }
  }, [match.currentMapIndex, match.mapPreps]);

  const flushPendingReview = useCallback(() => {
    setPendingReview((pending) => {
      if (!pending) return null;
      setLatestReview(pending.review);
      setLatestSettlement(pending.settlement);
      return null;
    });
    setCanvasDone(true);
    setAutoPlay(false);
  }, []);

  const handlePlaybackComplete = useCallback(() => {
    setCanvasDone(true);
    setPendingReview((pending) => {
      if (!pending) return null;
      setLatestReview(pending.review);
      setLatestSettlement(pending.settlement);
      setAutoPlay(false);
      return null;
    });
  }, []);

  const applyNewRound = useCallback(
    (frame: RoundFrameSummary): boolean => {
      setActiveFrame(frame);
      const shouldShowCanvas =
        watchMode === 'full' || (watchMode === 'highlights' && Boolean(frame.keyRoundTag));
      setCanvasVisible(shouldShowCanvas);
      setCanvasAutoPlay(shouldShowCanvas);
      setCanvasDone(!shouldShowCanvas);
      if (!shouldShowCanvas) {
        sfx.playRoundEnd(frame.homeWon);
      }
      return shouldShowCanvas;
    },
    [watchMode]
  );

  const runSingleStep = useCallback(async () => {
    if (steppingRef.current) return;
    steppingRef.current = true;
    const prevMapIndex = match.currentMapIndex;
    try {
      const res = await onStepRound();
      const newRound = res.newRounds[0];
      const animates = newRound ? applyNewRound(newRound) : false;
      if (res.mapReview) {
        setAutoPlay(false);
        if (animates) {
          // Buffer review card until final-round 2D animation finishes (Spoiler #6)
          setPendingReview({
            review: res.mapReview,
            settlement: res.mapSettlement,
            mapIndex: prevMapIndex,
          });
        } else {
          setLatestReview(res.mapReview);
          setLatestSettlement(res.mapSettlement);
        }
      }
    } finally {
      steppingRef.current = false;
    }
  }, [match.currentMapIndex, onStepRound, applyNewRound]);

  // Smooth Replay-Aware Auto-Advance
  useEffect(() => {
    if (!autoPlay || busy || match.status !== 'live' || showPauseDrawer || latestReview || pendingReview || isHalftime) {
      return;
    }
    if (canvasVisible && !canvasDone) return;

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
    pendingReview,
    isHalftime,
    canvasVisible,
    canvasDone,
    live.completedRounds,
    runSingleStep,
  ]);

  const handleOpenPause = (kind: 'timeout' | 'halftime') => {
    setResumeAutoAfterPause(autoPlay);
    setAutoPlay(false);
    const initialSide: Side = mapPrep?.homeInitialSide ?? 'attack';
    const nextRound = live.completedRounds + 1;
    setDrawerSide(computeUpcomingSide(initialSide, nextRound));
    setShowPauseDrawer(kind);
  };

  const handleSimulateRest = async () => {
    setAutoPlay(false);
    setPendingReview(null);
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

  const handleOpenRoundReplay = useCallback(
    async (roundNum: number) => {
      setAutoPlay(false);
      try {
        const fullFrame = await api.getRoundFrame(match.id, activeMapIndex, roundNum);
        setActiveFrame(fullFrame);
        setCanvasVisible(true);
        setCanvasAutoPlay(true);
        setCanvasDone(false);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '加载该回合 2D 回放失败，请重试');
      }
    },
    [match.id, activeMapIndex, onNotify]
  );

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
    await runSingleStep();
    if (resumeAutoAfterPause) {
      setAutoPlay(true);
    }
  };

  const reviewToShow = pendingReview
    ? null
    : latestReview ?? (match.status === 'completed' ? match.reviews[match.reviews.length - 1] ?? null : null);
  const displayedFrame = activeFrame ?? lastRound;

  // Spoiler #1: Top scoreboard shows pre-round score while live round is animating
  const headerScoreHome = reviewToShow
    ? reviewToShow.scoreHome
    : isLiveAnimating && activeFrame
      ? Math.max(0, activeFrame.scoreHome - (activeFrame.homeWon ? 1 : 0))
      : live.scoreHome;

  const headerScoreAway = reviewToShow
    ? reviewToShow.scoreAway
    : isLiveAnimating && activeFrame
      ? Math.max(0, activeFrame.scoreAway - (activeFrame.homeWon ? 0 : 1))
      : live.scoreAway;

  const headerMapHome = pendingReview
    ? Math.max(0, match.scoreHomeMaps - (pendingReview.review.won ? 1 : 0))
    : match.scoreHomeMaps;
  const headerMapAway = pendingReview
    ? Math.max(0, match.scoreAwayMaps - (pendingReview.review.won ? 0 : 1))
    : match.scoreAwayMaps;

  const handleChangeWatchMode = useCallback(
    (m: WatchMode) => {
      setWatchMode(m);
      if (m === 'full' && activeFrame?.events) {
        setCanvasVisible(true);
        setCanvasAutoPlay(true);
        setCanvasDone(false);
      } else if (m === 'summary') {
        setCanvasVisible(false);
        setCanvasDone(true);
        if (pendingReview) flushPendingReview();
      }
    },
    [activeFrame, pendingReview, flushPendingReview]
  );

  // Memoized round history card (spoiler-free: hides the currently animating round)
  const roundHistoryNode = useMemo(
    () => (
      <section className="card stack" style={{ gap: 8 }}>
        <div className="row-between">
          <strong style={{ fontSize: 13 }}>回合战报（点任意分看 2D）</strong>
          <span className="badge num">已打 {visibleRounds.length} 分</span>
        </div>
        <div className="stack" style={{ gap: 5, maxHeight: 280, overflowY: 'auto' }}>
          {isLiveAnimating && activeFrame && (
            <div
              className="row-between card-subtle"
              style={{
                width: '100%',
                borderLeft: '4px solid var(--blue)',
                padding: '7px 10px',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 12, fontWeight: 800 }}>
                  R{activeFrame.round} · {activeFrame.homeTacticName} vs {activeFrame.awayTacticName}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>2D 实况播报进行中…</div>
              </div>
              <span className="badge badge-blue">进行中</span>
            </div>
          )}
          {visibleRounds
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
                onClick={() => void handleOpenRoundReplay(r.round)}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    R{r.round} · {r.homeTacticName} vs {r.awayTacticName}
                    {r.keyRoundTag && <span className="badge badge-amber" style={{ marginLeft: 5 }}>{r.keyRoundTag}</span>}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{r.summary}</div>
                </div>
                <span className="badge num" style={{ flexShrink: 0 }}>
                  {r.scoreHome}:{r.scoreAway}
                </span>
              </button>
            ))}
          {visibleRounds.length === 0 && !isLiveAnimating && (
            <div className="card-subtle stack" style={{ gap: 8, padding: '10px 12px' }}>
              <div className="row-between">
                <strong style={{ fontSize: 13 }}>本图赛前战术部署</strong>
                <span className={`vct-side-tag ${mapPrep?.homeInitialSide === 'defense' ? 'def' : 'atk'}`}>
                  {mapPrep?.homeInitialSide === 'defense' ? '先防守' : '先进攻'}
                </span>
              </div>
              {mapPrep && (
                <div className="row" style={{ gap: 6 }}>
                  <span className="badge badge-blue">
                    主攻：{TACTIC_NAMES.attack[mapPrep.homePriorities.attack[0] ?? 0] ?? '爆弹强攻'}
                  </span>
                  <span className="badge badge-green">
                    主防：{TACTIC_NAMES.defense[mapPrep.homePriorities.defense[0] ?? 0] ?? '前压争夺'}
                  </span>
                </div>
              )}
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                点击底部“下一分”开打本图，2D 沙盘支持双指缩放、双击放大与点选选手聚焦。
              </div>
            </div>
          )}
        </div>
      </section>
    ),
    [visibleRounds, isLiveAnimating, activeFrame, handleOpenRoundReplay, mapPrep]
  );

  const alertNode =
    !isLiveAnimating && (live.timeoutBurstRoundsLeft > 0 || isHalftime || suggestTimeout) ? (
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
    ) : null;

  const renderBoxScoreTable = (stats: PlayerBoxScore[], mvpId?: string | null) => {
    const homeRows = stats.filter((s) => s.side === 'home').sort((a, b) => b.acs - a.acs);
    const awayRows = stats.filter((s) => s.side === 'away').sort((a, b) => b.acs - a.acs);
    const groups = [
      { label: season.clubId, side: 'home' as const, rows: homeRows },
      { label: match.awayRoster.name, side: 'away' as const, rows: awayRows },
    ];

    return (
      <div className="stack" style={{ gap: 8 }}>
        <strong style={{ fontSize: 13 }}>全员数据统计（Box Score）</strong>
        {groups.map((grp) => (
          <div key={grp.side} className="box-score-wrap">
            <table className="box-score-table num">
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', color: grp.side === 'home' ? 'var(--blue)' : 'var(--red)' }}>
                    {grp.label}
                  </th>
                  <th>K/D/A</th>
                  <th>首杀/死</th>
                  <th>HS%</th>
                  <th>ADR</th>
                  <th>ACS</th>
                </tr>
              </thead>
              <tbody>
                {grp.rows.map((p) => {
                  const isMvp = mvpId && p.playerId === mvpId;
                  return (
                    <tr key={`${grp.side}-${p.playerId}`} className={isMvp ? 'mvp-row' : ''}>
                      <td style={{ textAlign: 'left' }}>
                        <div className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
                          <strong>{p.name}</strong>
                          <span style={{ color: 'var(--ink-muted)', fontSize: 12 }}>{p.agent}</span>
                          {isMvp && <span className="mvp-pill">MVP</span>}
                          {p.clutchesWon > 0 && (
                            <span className="badge badge-cyan" style={{ padding: '0 5px' }}>
                              残局×{p.clutchesWon}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <strong>{p.kills}</strong>/{p.deaths}/{p.assists}
                      </td>
                      <td>
                        {p.firstKills}/{p.firstDeaths}
                      </td>
                      <td>{Math.round(p.hsPct)}%</td>
                      <td>{Math.round(p.adr)}</td>
                      <td>
                        <strong>{Math.round(p.acs)}</strong>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    );
  };

  const winsNeeded = Math.ceil(match.bestOf / 2);
  const currentHomeSide = displayedFrame
    ? displayedFrame.homeSide
    : computeUpcomingSide(mapPrep?.homeInitialSide ?? 'attack', live.completedRounds + 1);
  const roundLabel = reviewToShow
    ? '本图完赛'
    : isLiveAnimating && activeFrame
      ? `第 ${activeFrame.round} 分直播`
      : live.completedRounds === 0
        ? `图 ${match.currentMapIndex + 1} 待开局`
        : live.completedRounds === 12
          ? '中场换边'
          : live.completedRounds >= 24
            ? `加时 R${live.completedRounds}`
            : `第 ${live.completedRounds} 分`;

  return (
    <div className="match-page-shell" style={{ minHeight: '100dvh' }}>
      {/* VCT Daylight Broadcast Scoreboard */}
      <header className="vct-scoreboard">
        <button
          type="button"
          className="btn btn-sm"
          style={{ minHeight: 36, padding: '0 10px' }}
          aria-label="返回赛季指挥台"
          onClick={onBackHub}
        >
          <IconBack size={15} />
        </button>

        <div className="vct-score-core">
          <div className="vct-team-wing home">
            <span className={`vct-side-tag ${currentHomeSide === 'attack' ? 'atk' : 'def'}`}>
              {currentHomeSide === 'attack' ? '攻' : '防'}
            </span>
            <div className="vct-team-meta">
              <strong className="vct-team-code">{season.clubId}</strong>
              <span className="vct-series-pips" aria-label={`我方系列赛胜图 ${headerMapHome} / ${winsNeeded}`}>
                {Array.from({ length: winsNeeded }, (_, i) => (
                  <span key={i} className={`vct-series-pip ${i < headerMapHome ? 'won-home' : ''}`} />
                ))}
              </span>
            </div>
            <img
              src={clubLogoUrl(season.clubId)}
              alt={season.clubId}
              className="scoreboard-logo"
              onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
            />
          </div>

          <div className="vct-score-center">
            <div className="vct-score-digits">
              <span style={{ color: 'var(--blue)' }}>{headerScoreHome}</span>
              <span style={{ color: 'var(--border-lip)', fontSize: 18 }}>:</span>
              <span style={{ color: 'var(--red)' }}>{headerScoreAway}</span>
            </div>
            <span className="vct-round-tag">{roundLabel}</span>
          </div>

          <div className="vct-team-wing away">
            <img
              src={clubLogoUrl(match.awayRoster.id)}
              alt={match.awayRoster.name}
              className="scoreboard-logo"
              onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
            />
            <div className="vct-team-meta">
              <strong className="vct-team-code">{match.awayRoster.name}</strong>
              <span className="vct-series-pips" aria-label={`对手系列赛胜图 ${headerMapAway} / ${winsNeeded}`}>
                {Array.from({ length: winsNeeded }, (_, i) => (
                  <span key={i} className={`vct-series-pip ${i < headerMapAway ? 'won-away' : ''}`} />
                ))}
              </span>
            </div>
            <span className={`vct-side-tag ${currentHomeSide === 'attack' ? 'def' : 'atk'}`}>
              {currentHomeSide === 'attack' ? '防' : '攻'}
            </span>
          </div>
        </div>

        <SfxToggleButton compact />
      </header>

      <div className="page-wrap immersive">
        {reviewToShow ? (
          /* ==================== IN-PLACE COACH REVIEW CARD ==================== */
          <section className="card stack" style={{ maxWidth: 820, margin: '0 auto', gap: 12 }}>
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

            {/* Halves + Key Conversions including Plant/Defuse */}
            <div className="pillars-strip-5 num">
              <div className="pillar-mini-btn"><span>进攻</span><strong>{reviewToShow.halves.attackWon}-{reviewToShow.halves.attackLost}</strong></div>
              <div className="pillar-mini-btn"><span>防守</span><strong>{reviewToShow.halves.defenseWon}-{reviewToShow.halves.defenseLost}</strong></div>
              <div className="pillar-mini-btn"><span>手枪</span><strong>{reviewToShow.conversions.pistolWon}/{reviewToShow.conversions.pistolTotal}</strong></div>
              <div className="pillar-mini-btn"><span>首杀</span><strong>{reviewToShow.conversions.openingDuelWins}/{reviewToShow.conversions.openingDuelTotal}</strong></div>
              <div className="pillar-mini-btn"><span>翻盘</span><strong>{reviewToShow.conversions.thriftyWins}</strong></div>
            </div>

            <div className="row" style={{ gap: 8 }}>
              <span className="badge badge-amber num">
                下包转化：{formatPct(reviewToShow.conversions.plantWon, reviewToShow.conversions.plantTotal)}
              </span>
              <span className="badge badge-green num">
                拆包转化：{formatPct(reviewToShow.conversions.defuseWon, reviewToShow.conversions.defuseTotal)}
              </span>
            </div>

            {/* 10-Player Box Score Table */}
            {reviewToShow.playerStats && reviewToShow.playerStats.length > 0 &&
              renderBoxScoreTable(reviewToShow.playerStats, reviewToShow.mvpPlayerId)}

            {/* Card Highlights (Diamond Moments / Gold Traits) */}
            {reviewToShow.cardHighlights && reviewToShow.cardHighlights.length > 0 && (
              <div className="card-subtle stack" style={{ gap: 6 }}>
                <strong style={{ fontSize: 13 }}>高光触发（明星时刻 / 特性）</strong>
                <div className="row" style={{ gap: 6 }}>
                  {reviewToShow.cardHighlights.map((ch, idx) => (
                    <span
                      key={`${ch.playerName}-${ch.name}-${idx}`}
                      className={`badge ${ch.kind === 'moment' ? 'badge-cyan' : 'badge-amber'}`}
                    >
                      {ch.kind === 'moment' ? '★' : '◆'} {ch.playerName} · {ch.name} ×{ch.count}
                    </span>
                  ))}
                </div>
              </div>
            )}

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

            {/* Coach / Match Decision Attributions */}
            {reviewToShow.attributions && reviewToShow.attributions.length > 0 && (
              <div className="stack" style={{ gap: 5 }}>
                <strong style={{ fontSize: 13 }}>关键决策归因</strong>
                {reviewToShow.attributions.slice(0, 6).map((attr) => (
                  <div
                    key={attr.id}
                    className={`attribution-banner ${
                      attr.impact === 'negative' ? 'amber' : attr.impact === 'neutral' ? 'blue' : ''
                    }`}
                  >
                    <strong>
                      {attr.title}
                      {attr.deltaHint ? ` (${attr.deltaHint})` : ''}
                    </strong>
                    <span>{attr.detail}</span>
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
                  setPendingReview(null);
                  setActiveFrame(null);
                  setCanvasVisible(false);
                  setCanvasDone(true);
                }
              }}
            >
              {match.status === 'completed' ? '返回指挥台（下一阶段）' : `进入图 ${match.currentMapIndex + 1}`}
            </button>
          </section>
        ) : (
          <LiveSpectatorPane
            mapMeta={mapMeta}
            homeClubId={season.clubId}
            awayTeamName={match.awayRoster.name}
            watchMode={watchMode}
            onChangeWatchMode={handleChangeWatchMode}
            activeFrame={activeFrame}
            displayedFrame={displayedFrame}
            canvasVisible={canvasVisible}
            canvasAutoPlay={canvasAutoPlay}
            isLiveAnimating={isLiveAnimating}
            hasPendingReview={Boolean(pendingReview)}
            autoPlay={autoPlay}
            alertSlot={alertNode}
            roundHistorySlot={roundHistoryNode}
            visibleRoundCount={visibleRounds.length}
            onPlaybackComplete={handlePlaybackComplete}
            onSkipToReview={flushPendingReview}
            onOpenRoundReplay={(roundNum) => void handleOpenRoundReplay(roundNum)}
          />
        )}
      </div>

      {/* Sleek Single-Row Bottom Live Control Dock */}
      {!reviewToShow && (match.status === 'live' || pendingReview) && (
        <div className="match-dock-compact">
          {pendingReview ? (
            <div className="match-dock-row" style={{ gridTemplateColumns: '1fr' }}>
              <button type="button" className="btn btn-primary btn-full" onClick={flushPendingReview}>
                跳过终局回放 · 立即查看本图复盘
              </button>
            </div>
          ) : (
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
                onClick={() => void handleSimulateRest()}
              >
                <IconFastForward size={14} />
                <span>结算</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ==================== ACCESSIBLE HALF-SCREEN PAUSE / HALFTIME DRAWER ==================== */}
      <BottomSheet
        open={Boolean(showPauseDrawer)}
        onClose={() => setShowPauseDrawer(null)}
        title={showPauseDrawer === 'timeout' ? '战术暂停（首推 76%）' : '中场免费调整'}
        closeLabel="取消"
        halfTransparent
      >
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
          <strong style={{ fontSize: 12 }}>临场战术置顶（下回合：{drawerSide === 'attack' ? '进攻方' : '防守方'}）</strong>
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
          <button type="button" className="btn btn-primary btn-full" disabled={busy} onClick={() => void handleConfirmDrawer()}>
            确认部署并打下一分
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}
