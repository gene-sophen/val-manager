import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { assetUrl } from '../api';
import { IconPlay } from '../components/Icons';
import type { MapMeta, RoundFrameSummary, WatchMode } from '../types';
import { EsportsRosterHud } from './EsportsRosterHud';
import {
  buildRoundCommentary,
  extractRoundFlash,
  type ReplaySnapshot,
} from './replay-engine';
import { TacticalCanvasBoard } from './TacticalCanvasBoard';

interface LiveSpectatorPaneProps {
  mapMeta: MapMeta | null;
  homeClubId: string;
  awayTeamName: string;
  watchMode: WatchMode;
  onChangeWatchMode: (mode: WatchMode) => void;
  activeFrame: RoundFrameSummary | null;
  displayedFrame: RoundFrameSummary | null;
  canvasVisible: boolean;
  canvasAutoPlay: boolean;
  isLiveAnimating: boolean;
  hasPendingReview: boolean;
  autoPlay: boolean;
  alertSlot: ReactNode;
  roundHistorySlot: ReactNode;
  visibleRoundCount: number;
  onPlaybackComplete: () => void;
  onSkipToReview: () => void;
  onOpenRoundReplay: (roundNum: number) => void;
}

const ECO_LABELS: Record<string, string> = {
  pistol: '手枪局',
  eco: 'Eco',
  half: '半起局',
  force: '强起局',
  full: '长枪局',
};

/**
 * Isolated spectator pane that owns 15Hz ReplaySnapshot state so MatchBroadcast
 * (scoreboard, dock, pause drawer, review state) never re-renders 15 times/sec.
 */
export function LiveSpectatorPane({
  mapMeta,
  homeClubId,
  awayTeamName,
  watchMode,
  onChangeWatchMode,
  activeFrame,
  displayedFrame,
  canvasVisible,
  canvasAutoPlay,
  isLiveAnimating,
  hasPendingReview,
  autoPlay,
  alertSlot,
  roundHistorySlot,
  visibleRoundCount,
  onPlaybackComplete,
  onSkipToReview,
  onOpenRoundReplay,
}: LiveSpectatorPaneProps) {
  const [liveSnap, setLiveSnap] = useState<ReplaySnapshot | null>(null);
  const [focusedUnitId, setFocusedUnitId] = useState<string | null>(null);
  const [lowerTab, setLowerTab] = useState<'history' | 'roster' | 'events'>('history');

  useEffect(() => {
    if (!activeFrame) {
      setLiveSnap(null);
      setFocusedUnitId(null);
    }
  }, [activeFrame]);

  const roundFlash = useMemo(() => (displayedFrame ? extractRoundFlash(displayedFrame) : null), [displayedFrame]);
  const fullCommentary = useMemo(
    () => (activeFrame?.events ? buildRoundCommentary(activeFrame) : []),
    [activeFrame]
  );

  // Spoiler-free commentary: filter to line.t <= liveSnap.t while animating!
  const visibleCommentary = useMemo(() => {
    if (!isLiveAnimating) return fullCommentary;
    const cutoff = liveSnap?.t ?? 0;
    return fullCommentary.filter((line) => line.t <= cutoff);
  }, [fullCommentary, isLiveAnimating, liveSnap?.t]);

  const renderCommentary = () => (
    <section className="card stack" style={{ gap: 8 }}>
      <div className="row-between">
        <strong style={{ fontSize: 13 }}>
          {activeFrame ? `第 ${activeFrame.round} 分全事件` : '全事件解说'}
        </strong>
        {activeFrame && (
          <span className="badge badge-blue num">
            {isLiveAnimating ? `${(liveSnap?.t ?? 0).toFixed(1)}s / ${activeFrame.ticks.toFixed(1)}s` : `${activeFrame.ticks.toFixed(1)}s`}
          </span>
        )}
      </div>
      {visibleCommentary.length > 0 ? (
        <div className="stack" style={{ gap: 4, maxHeight: 230, overflowY: 'auto' }}>
          {visibleCommentary.map((line, i) => (
            <div
              key={`${line.t}-${i}`}
              className="row-between"
              style={{
                fontSize: 12,
                padding: '6px 8px',
                background: 'var(--bg-subtle)',
                borderRadius: 8,
                borderLeft: line.highlight ? `3px solid var(--${line.highlight})` : '3px solid var(--border)',
              }}
            >
              <span className="num" style={{ color: 'var(--ink-muted)', fontWeight: 700, flexShrink: 0 }}>
                {line.t.toFixed(1)}s
              </span>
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
    <div className="two-col">
      <div className="stack">
        {/* Arena Shell: Header + Fixed-Size Stage + Spoiler-Free Live Round Flash Ticker */}
        <section className="arena-shell">
          <div className="row-between" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'nowrap', minWidth: 0 }}>
              <strong style={{ fontSize: 15, fontWeight: 900, whiteSpace: 'nowrap' }}>{mapMeta?.name ?? ''}</strong>
              {mapMeta?.sideBiasLabel && (
                <span className="badge" style={{ flexShrink: 0 }}>
                  {mapMeta.sideBiasLabel}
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
                  onClick={() => onChangeWatchMode(m)}
                >
                  {m === 'summary' ? '速报' : m === 'highlights' ? '关键' : '全场'}
                </button>
              ))}
            </div>
          </div>

          {/* Integrated Live Economy Comparison Strip */}
          {displayedFrame && (
            <div className="vct-eco-strip" aria-label="双队经济与购枪对比">
              <div className="vct-eco-side">
                <span className="badge badge-blue">
                  {ECO_LABELS[displayedFrame.homeEconomyPlan] ?? displayedFrame.homeEconomyPlan}
                </span>
                <span className="vct-eco-cash">${displayedFrame.homeAvgMoney}</span>
              </div>
              <div className="vct-eco-bar-wrap" aria-hidden="true">
                <div
                  className="vct-eco-bar-home"
                  style={{
                    width: `${Math.round(
                      (displayedFrame.homeAvgMoney /
                        Math.max(1, displayedFrame.homeAvgMoney + displayedFrame.awayAvgMoney)) *
                        100
                    )}%`,
                  }}
                />
              </div>
              <div className="vct-eco-side away">
                <span className="vct-eco-cash">${displayedFrame.awayAvgMoney}</span>
                <span className="badge badge-red">
                  {ECO_LABELS[displayedFrame.awayEconomyPlan] ?? displayedFrame.awayEconomyPlan}
                </span>
              </div>
            </div>
          )}

          {alertSlot}

          {/* Constant-Height Stage */}
          {mapMeta && canvasVisible && activeFrame?.events ? (
            <TacticalCanvasBoard
              mapMeta={mapMeta}
              frame={activeFrame}
              autoPlayOnLoad={canvasAutoPlay}
              focusedUnitId={focusedUnitId}
              onSelectUnit={setFocusedUnitId}
              onSnapshotChange={setLiveSnap}
              onPlaybackComplete={onPlaybackComplete}
            />
          ) : (
            mapMeta && (
              <div className="arena-stage-fixed">
                <img
                  src={assetUrl(mapMeta.visualAsset)}
                  alt={mapMeta.name}
                  className="arena-idle-backdrop"
                />
                <div className="arena-summary-overlay">
                  <div className="row-between">
                    <span className="badge" style={{ background: '#ffffff' }}>
                      {displayedFrame ? `第 ${displayedFrame.round} 分战报` : '待开局'}
                    </span>
                    {displayedFrame && (
                      <span className={`badge ${displayedFrame.homeWon ? 'badge-blue' : 'badge-red'}`}>
                        {displayedFrame.homeWon ? `${homeClubId} 得分` : `${awayTeamName} 得分`}
                      </span>
                    )}
                  </div>

                  {displayedFrame ? (
                    <div className="row-between" style={{ gap: 8 }}>
                      <strong style={{ fontSize: 14, color: 'var(--ink)' }}>{displayedFrame.summary}</strong>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onOpenRoundReplay(displayedFrame.round)}
                      >
                        <IconPlay size={13} /> 2D 回放
                      </button>
                    </div>
                  ) : (
                    <div style={{ textAlign: 'center', fontSize: 13, fontWeight: 800, color: 'var(--ink)' }}>
                      点击底部“下一分”开始本图
                    </div>
                  )}
                </div>
              </div>
            )
          )}

          {/* LIVE ROUND FLASH TICKER — Strictly spoiler-free while animating! */}
          {displayedFrame &&
            (isLiveAnimating ? (
              <div className="round-flash-ticker" role="status" aria-live="polite">
                <div className="row-between" style={{ gap: 6 }}>
                  <strong style={{ fontSize: 13 }}>
                    第 {displayedFrame.round} 分进行中 · {displayedFrame.homeTacticName} vs {displayedFrame.awayTacticName}
                  </strong>
                  {hasPendingReview ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={onSkipToReview}
                    >
                      跳过回放看复盘
                    </button>
                  ) : (
                    <span className="badge badge-blue">2D 实况中</span>
                  )}
                </div>
                {!canvasVisible && liveSnap?.caption && (
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', fontWeight: 700 }}>
                    {liveSnap.caption}
                  </div>
                )}
              </div>
            ) : (
              roundFlash && (
                <div className={`round-flash-ticker ${displayedFrame.homeWon ? 'win' : 'loss'}`}>
                  <div className="row-between" style={{ gap: 6 }}>
                    <strong style={{ fontSize: 13 }}>{roundFlash.headline}</strong>
                    <span
                      className={`flash-chip ${
                        roundFlash.matchupTone === 'good'
                          ? 'good'
                          : roundFlash.matchupTone === 'bad'
                            ? 'bad'
                            : ''
                      }`}
                    >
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
              )
            ))}
        </section>

        {/* Mobile Segmented Panel */}
        <div className="segmented mobile-only-seg" style={{ width: '100%' }}>
          <button
            type="button"
            style={{ flex: 1 }}
            aria-pressed={lowerTab === 'history'}
            onClick={() => setLowerTab('history')}
          >
            回合速记 ({visibleRoundCount})
          </button>
          <button
            type="button"
            style={{ flex: 1 }}
            aria-pressed={lowerTab === 'roster'}
            onClick={() => setLowerTab('roster')}
          >
            10人阵容
          </button>
          <button
            type="button"
            style={{ flex: 1 }}
            aria-pressed={lowerTab === 'events'}
            onClick={() => setLowerTab('events')}
          >
            全事件
          </button>
        </div>

        {/* Mobile Tab Content */}
        <div className="mobile-only-block">
          {lowerTab === 'history' && roundHistorySlot}
          {lowerTab === 'roster' &&
            (liveSnap ? (
              <EsportsRosterHud
                homeTeamName={homeClubId}
                awayTeamName={awayTeamName}
                units={liveSnap.units}
                focusedUnitId={focusedUnitId}
                onSelectUnit={setFocusedUnitId}
              />
            ) : (
              <section className="card" style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-muted)' }}>
                打开任意回合 2D 回放后实时同步 10 名选手血量、护甲、技能与大招，点击选手可在地图高亮聚焦
              </section>
            ))}
          {lowerTab === 'events' && renderCommentary()}
        </div>

        {/* Desktop Left Column HUD */}
        <div className="desktop-only-col stack">
          {liveSnap && (
            <EsportsRosterHud
              homeTeamName={homeClubId}
              awayTeamName={awayTeamName}
              units={liveSnap.units}
              focusedUnitId={focusedUnitId}
              onSelectUnit={setFocusedUnitId}
            />
          )}
        </div>
      </div>

      {/* Desktop Right Column: Commentary + Round History */}
      <div className="desktop-only-col stack">
        {renderCommentary()}
        {roundHistorySlot}
      </div>
    </div>
  );
}
