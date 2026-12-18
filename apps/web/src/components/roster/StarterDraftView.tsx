import { useEffect, useMemo, useRef, useState } from 'react';
import { applyImageFallback, cardPortraitUrl, PORTRAIT_FALLBACK_DATA_URI } from '../../api';
import { sfx } from '../../audio/sfx';
import {
  getAgentRole,
  ROLE_LABELS,
  type AgentRole,
  type CardTier,
  type GeneratedPack,
  type PlayerCard,
  type SeasonView,
} from '../../types';
import { computeWaveRevealSchedule } from '../../utils/pack-reveal';
import { BottomSheet } from '../BottomSheet';
import { IconInfo } from '../Icons';
import { PlayerCardView, type CardRevealState } from '../PlayerCard';
import { PlayerDetailSheet } from '../PlayerDetailSheet';
import { PackFoilEnvelope, PackTeaserBar, WalkoutSpotlight } from './PackOpeningStage';

export function getRolesOfSquad(cards: PlayerCard[]): Set<AgentRole> {
  const out = new Set<AgentRole>();
  for (const c of cards) {
    for (const a of c.agents) {
      out.add(getAgentRole(a));
    }
  }
  return out;
}

function getPackRecommendedAvg(pack: GeneratedPack): number {
  const recCards = pack.recommendedLineupIds
    .map((id) => pack.cards.find((c) => c.cardId === id))
    .filter(Boolean) as PlayerCard[];
  const pool = recCards.length > 0 ? recCards : pack.cards.slice(0, 5);
  if (pool.length === 0) return 0;
  return pool.reduce((sum, c) => sum + c.rating, 0) / pool.length;
}

function computePeakTier(cards: PlayerCard[]): CardTier {
  if (cards.some((c) => c.tier === '钻')) return '钻';
  if (cards.some((c) => c.tier === '金')) return '金';
  if (cards.some((c) => c.tier === '银')) return '银';
  return '铜';
}

function pickSpotlightIds(cards: PlayerCard[]): Set<string> {
  const diamonds = cards.filter((c) => c.tier === '钻');
  if (diamonds.length > 0) return new Set(diamonds.map((c) => c.cardId));
  const topGold = cards.filter((c) => c.tier === '金').sort((a, b) => b.rating - a.rating)[0];
  return topGold ? new Set([topGold.cardId]) : new Set();
}

function readOpenedPacksSession(season: SeasonView): Record<number, boolean> {
  const fallback: Record<number, boolean> = {
    0: Boolean(season.draftLineupsByPack?.['0']?.length),
    1: Boolean(season.draftLineupsByPack?.['1']?.length),
    2: Boolean(season.draftLineupsByPack?.['2']?.length),
  };
  try {
    const raw = sessionStorage.getItem(`val_manager_opened_packs_${season.id}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, boolean>;
    return {
      0: Boolean(parsed['0'] || fallback[0]),
      1: Boolean(parsed['1'] || fallback[1]),
      2: Boolean(parsed['2'] || fallback[2]),
    };
  } catch {
    return fallback;
  }
}

interface StarterDraftViewProps {
  season: SeasonView;
  starterPacks: GeneratedPack[];
  busy: boolean;
  onSaveDraft: (packIndex: number, cardIds: string[]) => Promise<void>;
  onConfirmStarter: (packIndex: number, cardIds: string[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function StarterDraftView({
  season,
  starterPacks,
  busy,
  onSaveDraft,
  onConfirmStarter,
  onNotify,
}: StarterDraftViewProps) {
  const [packIdx, setPackIdx] = useState<number>(0);
  const [openedPacks, setOpenedPacks] = useState<Record<number, boolean>>(() => readOpenedPacksSession(season));
  const [flipMode, setFlipMode] = useState<'auto' | 'manual'>('auto');
  const [localDrafts, setLocalDrafts] = useState<Record<number, string[]>>(() => ({
    0: season.draftLineupsByPack?.['0'] ?? [],
    1: season.draftLineupsByPack?.['1'] ?? [],
    2: season.draftLineupsByPack?.['2'] ?? [],
  }));
  const [inspectedCard, setInspectedCard] = useState<PlayerCard | null>(null);
  const [detailSheetCard, setDetailSheetCard] = useState<PlayerCard | null>(null);
  const [compareCards, setCompareCards] = useState<PlayerCard[]>([]);
  const [compareSheetOpen, setCompareSheetOpen] = useState<boolean>(false);
  const [walkoutQueue, setWalkoutQueue] = useState<PlayerCard[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    const opened = readOpenedPacksSession(season);
    for (let i = 0; i < starterPacks.length; i++) {
      if (opened[i]) {
        for (const c of starterPacks[i]!.cards) init[c.cardId] = true;
      }
    }
    return init;
  });
  const [justRevealedIds, setJustRevealedIds] = useState<Record<string, boolean>>({});
  const [waveActive, setWaveActive] = useState<boolean>(false);
  const revealTimersRef = useRef<number[]>([]);

  const clearRevealTimers = () => {
    for (const id of revealTimersRef.current) window.clearTimeout(id);
    revealTimersRef.current = [];
  };

  useEffect(() => {
    return () => clearRevealTimers();
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(`val_manager_opened_packs_${season.id}`, JSON.stringify(openedPacks));
    } catch {
      // ignore storage errors
    }
  }, [season.id, openedPacks]);

  const revealAllInstant = (cards: PlayerCard[]) => {
    clearRevealTimers();
    setWaveActive(false);
    setWalkoutQueue([]);
    setRevealedIds((prev) => {
      const next = { ...prev };
      for (const c of cards) next[c.cardId] = true;
      return next;
    });
    setJustRevealedIds({});
  };

  const startWaveReveal = (cards: PlayerCard[], triggerWalkout = true) => {
    clearRevealTimers();
    setWaveActive(true);
    const schedule = computeWaveRevealSchedule(cards);
    const maxDelay = schedule[schedule.length - 1]?.delayMs ?? 0;
    const spots = triggerWalkout ? pickSpotlightIds(cards) : new Set<string>();

    for (const step of schedule) {
      const card = cards.find((c) => c.cardId === step.cardId);
      const t1 = window.setTimeout(() => {
        setRevealedIds((prev) => ({ ...prev, [step.cardId]: true }));
        setJustRevealedIds((prev) => ({ ...prev, [step.cardId]: true }));
        sfx.playCardFlip(step.tier);
        if (card && spots.has(card.cardId)) {
          setWalkoutQueue((prev) =>
            prev.some((x) => x.cardId === card.cardId) ? prev : [...prev, card]
          );
        }
      }, step.delayMs);
      const t2 = window.setTimeout(() => {
        setJustRevealedIds((prev) => {
          const next = { ...prev };
          delete next[step.cardId];
          return next;
        });
      }, step.delayMs + (step.tier === '钻' ? 900 : step.tier === '金' ? 700 : 380));
      revealTimersRef.current.push(t1, t2);
    }

    const doneTimer = window.setTimeout(() => {
      setWaveActive(false);
    }, maxDelay + 120);
    revealTimersRef.current.push(doneTimer);
  };

  const handleRipOpenPack = (idx: number) => {
    const targetPack = starterPacks[idx];
    if (!targetPack) return;
    setOpenedPacks((prev) => ({ ...prev, [idx]: true }));
    const peak = targetPack.highestTier ?? computePeakTier(targetPack.cards);
    sfx.playRarityTeaser(peak);
    if (flipMode === 'auto') {
      startWaveReveal(targetPack.cards, true);
    }
  };

  const flipSingleCard = (card: PlayerCard, packCards: PlayerCard[]) => {
    const spots = pickSpotlightIds(packCards);
    setRevealedIds((prev) => ({ ...prev, [card.cardId]: true }));
    setJustRevealedIds((prev) => ({ ...prev, [card.cardId]: true }));
    sfx.playCardFlip(card.tier);
    if (spots.has(card.cardId)) {
      setWalkoutQueue((prev) => (prev.some((x) => x.cardId === card.cardId) ? prev : [...prev, card]));
    }
    const t = window.setTimeout(() => {
      setJustRevealedIds((prev) => {
        const next = { ...prev };
        delete next[card.cardId];
        return next;
      });
    }, card.tier === '钻' ? 900 : card.tier === '金' ? 700 : 380);
    revealTimersRef.current.push(t);
  };

  const handleSwitchPack = (nextIdx: number) => {
    if (nextIdx === packIdx) return;
    if (waveActive && starterPacks[packIdx]) {
      revealAllInstant(starterPacks[packIdx]!.cards);
    } else {
      clearRevealTimers();
      setWalkoutQueue([]);
    }
    setPackIdx(nextIdx);
  };

  const packAvgRatings = useMemo(
    () => starterPacks.map((p) => getPackRecommendedAvg(p)),
    [starterPacks]
  );

  const bestOpenedPackIdx = useMemo(() => {
    let bestIdx = -1;
    let bestAvg = -1;
    let openedCount = 0;
    for (let i = 0; i < starterPacks.length; i++) {
      if (!openedPacks[i]) continue;
      openedCount++;
      const avg = packAvgRatings[i] ?? 0;
      if (avg > bestAvg) {
        bestAvg = avg;
        bestIdx = i;
      }
    }
    return openedCount >= 2 ? bestIdx : -1;
  }, [starterPacks, openedPacks, packAvgRatings]);

  const activePack = starterPacks[packIdx]!;
  const isPackOpened = Boolean(openedPacks[packIdx]);
  const allActiveRevealed = isPackOpened && activePack.cards.every((c) => revealedIds[c.cardId]);
  const highestTier: CardTier = activePack.highestTier ?? computePeakTier(activePack.cards);
  const selectedIds = isPackOpened ? (localDrafts[packIdx] ?? []) : [];
  const selectedCards = selectedIds
    .map((id) => activePack.cards.find((c) => c.cardId === id))
    .filter(Boolean) as PlayerCard[];

  const importCount = selectedCards.filter((c) => c.region !== 'CN').length;
  const roles = getRolesOfSquad(selectedCards);
  const missingCoreRoles = useMemo<AgentRole[]>(() => {
    if (selectedCards.length !== 5) return [];
    const missing: AgentRole[] = [];
    if (!roles.has('controller')) missing.push('controller');
    if (!roles.has('initiator')) missing.push('initiator');
    return missing;
  }, [selectedCards.length, roles]);
  const sameTeamPairs = useMemo(() => {
    let pairs = 0;
    for (let i = 0; i < selectedCards.length; i++) {
      for (let j = i + 1; j < selectedCards.length; j++) {
        if (selectedCards[i]!.team === selectedCards[j]!.team) pairs++;
      }
    }
    return pairs;
  }, [selectedCards]);
  const hasDupPlayer = new Set(selectedCards.map((c) => c.playerId)).size !== selectedCards.length;
  const canConfirm = isPackOpened && selectedCards.length === 5 && importCount <= 2 && !hasDupPlayer;

  const previewCard =
    inspectedCard && activePack.cards.some((c) => c.cardId === inspectedCard.cardId)
      ? inspectedCard
      : selectedCards[0] ?? activePack.cards[0] ?? null;

  const getRevealState = (cardId: string): CardRevealState => {
    if (!revealedIds[cardId]) return 'hidden';
    return justRevealedIds[cardId] ? 'just-revealed' : 'revealed';
  };

  const toggleCompare = (card: PlayerCard) => {
    setCompareCards((prev) => {
      if (prev.some((c) => c.cardId === card.cardId)) return prev.filter((c) => c.cardId !== card.cardId);
      const next = prev.length >= 2 ? [prev[1]!, card] : [...prev, card];
      if (next.length === 2) setCompareSheetOpen(true);
      return next;
    });
  };

  const toggleCard = async (card: PlayerCard) => {
    setInspectedCard(card);
    const prevIds = selectedIds;
    let next: string[];
    if (selectedIds.includes(card.cardId)) {
      next = selectedIds.filter((id) => id !== card.cardId);
    } else {
      if (selectedIds.length >= 5) {
        onNotify('已选满 5 名首发，请先点击已选卡片换下 1 人');
        return;
      }
      if (selectedCards.some((c) => c.playerId === card.playerId)) {
        onNotify(`同一选手 ${card.name} 只能上阵 1 张卡`);
        return;
      }
      next = [...selectedIds, card.cardId];
    }
    setLocalDrafts((prev) => ({ ...prev, [packIdx]: next }));
    sfx.playUiTap();
    try {
      await onSaveDraft(packIdx, next);
    } catch {
      setLocalDrafts((prev) => ({ ...prev, [packIdx]: prevIds }));
    }
  };

  const applyRecommended = async () => {
    const prevIds = selectedIds;
    const rec = activePack.recommendedLineupIds;
    setLocalDrafts((prev) => ({ ...prev, [packIdx]: rec }));
    sfx.playUiTap();
    try {
      await onSaveDraft(packIdx, rec);
    } catch {
      setLocalDrafts((prev) => ({ ...prev, [packIdx]: prevIds }));
    }
  };

  return (
    <div className="stack">
      {/* Unified Pack-Rule Callout */}
      <div className="attribution-banner blue" style={{ padding: '7px 12px' }}>
        <strong>启航招募包三选一（每包 8 张，单包锁 5 人）</strong>
        <span>自由跨队混搭 · 每包保底金/钻核心 · 海外外援全员精英银+且高金钻率，拆完 3 包对比后锁最优一包开赛。</span>
      </div>

      {/* 2-Row Clean Sticky Workbench Bar */}
      <section className="sticky-slots-bar stack" style={{ gap: 7 }}>
        <div className="row-between" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <strong style={{ fontSize: 14, whiteSpace: 'nowrap' }}>
            包 {packIdx + 1} 首发 {selectedCards.length}/5
          </strong>
          <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void applyRecommended()}
              disabled={busy || !openedPacks[packIdx]}
            >
              一键配阵
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !canConfirm || !openedPacks[packIdx]}
              onClick={() => void onConfirmStarter(packIdx, selectedIds)}
            >
              确认开赛
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
          <span className={`badge ${importCount > 2 ? 'badge-red' : 'badge-amber'} num`}>
            外援 {importCount}/2
          </span>
          {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
            <span key={r} className={`badge ${roles.has(r) ? 'badge-green' : ''}`} style={{ padding: '2px 7px' }}>
              {ROLE_LABELS[r]}
            </span>
          ))}
          {sameTeamPairs > 0 && (
            <span className="badge badge-cyan num">同队默契 {sameTeamPairs} 对</span>
          )}
        </div>

        <div className="slots-strip">
          {[0, 1, 2, 3, 4].map((slot) => {
            const c = selectedCards[slot];
            return (
              <button
                key={slot}
                type="button"
                className={`slot-tile ${c ? 'filled' : ''}`}
                style={{ minHeight: 44, padding: '4px 3px' }}
                onClick={() => c && setDetailSheetCard(c)}
              >
                {c ? (
                  <>
                    <span style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                      {c.name}
                    </span>
                    <span className="num" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      {c.tier} {c.rating}
                    </span>
                  </>
                ) : (
                  <span style={{ fontSize: 12 }}>{isPackOpened ? `空位 ${slot + 1}` : '待拆封'}</span>
                )}
              </button>
            );
          })}
        </div>
        {importCount > 2 && (
          <div style={{ color: 'var(--red-lip)', fontSize: 12, fontWeight: 800 }}>
            外援上限 2 名，请点击已选卡片换下 1 名外援
          </div>
        )}
        {missingCoreRoles.length > 0 && importCount <= 2 && (
          <div className="feedback-note tone-blue" style={{ padding: '6px 10px' }} role="note">
            <span>
              提示：当前阵容缺少【{missingCoreRoles.map((r) => ROLE_LABELS[r]).join('、')}】，开赛后将由队友池外补位（也可在赛后「球探试训包」定向补齐）
            </span>
          </div>
        )}
        {isPackOpened && selectedCards.length === 0 && !waveActive && allActiveRevealed && (
          <div style={{ color: 'var(--ink-muted)', fontSize: 12, fontWeight: 700, textAlign: 'center' }}>
            点击下方卡片挑选 5 名首发，或点右上「一键配阵」快速组队
          </div>
        )}
      </section>

      {/* Pack Switcher Grid + Quick Actions */}
      <div className="stack" style={{ gap: 6 }}>
        <div className="pack-tabs-grid-3" role="tablist" aria-label="选择启动卡包">
          {[0, 1, 2].map((i) => {
            const p = starterPacks[i]!;
            const avg = packAvgRatings[i] ?? 0;
            const isBest = bestOpenedPackIdx === i;
            const isSelected = packIdx === i;
            return (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`pack-tab-btn ${isSelected ? 'active' : ''}`}
                onClick={() => handleSwitchPack(i)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  padding: '7px 6px',
                  borderRadius: 12,
                  border: isSelected ? '2px solid var(--blue)' : '1.5px solid var(--border)',
                  borderBottom: isSelected ? '3px solid var(--blue-lip)' : '3px solid var(--border-lip)',
                  background: isSelected ? 'var(--blue-soft)' : 'var(--bg-canvas)',
                  color: isSelected ? 'var(--blue)' : 'var(--ink)',
                  minWidth: 0,
                }}
              >
                <div className="row" style={{ gap: 4, flexWrap: 'nowrap', justifyContent: 'center' }}>
                  <strong style={{ fontSize: 13, whiteSpace: 'nowrap' }}>包 {i + 1}</strong>
                  {isBest && (
                    <span className="badge badge-green" style={{ padding: '0 5px', fontSize: 11 }}>
                      推荐
                    </span>
                  )}
                </div>
                <span className="num" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-secondary)', whiteSpace: 'nowrap' }}>
                  {openedPacks[i]
                    ? `均 ${avg.toFixed(1)}${p.diamondCount > 0 ? ` · 钻 ${p.diamondCount}` : ''}`
                    : '未拆封'}
                </span>
              </button>
            );
          })}
        </div>

        <div className="row-between" style={{ gap: 6 }}>
          <div className="row" style={{ gap: 5 }}>
            {openedPacks[packIdx] ? (
              <>
                <span className="badge badge-blue num">CN 本土 {activePack.cnCount}</span>
                <span className="badge badge-amber num">精英外援 {activePack.importCount}</span>
                {activePack.diamondCount > 0 && (
                  <span className="badge badge-cyan num">钻卡 {activePack.diamondCount}</span>
                )}
              </>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }}>
                滑动封口撕开，或点右侧三包全开快速对比
              </span>
            )}
          </div>
          {!Object.values(openedPacks).every(Boolean) ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setOpenedPacks({ 0: true, 1: true, 2: true });
                const allCards = starterPacks.flatMap((p) => p.cards);
                revealAllInstant(allCards);
                sfx.playCardFlip(allCards.some((c) => c.tier === '钻') ? '钻' : '金');
              }}
            >
              三包全开
            </button>
          ) : null}
        </div>
      </div>

      {/* Physical Pack Foil Envelope OR 4x2 Collector Card Grid */}
      {!openedPacks[packIdx] ? (
        <PackFoilEnvelope
          key={`starter-env-${packIdx}`}
          kind="starter"
          customTitle={`启航招募包 #${packIdx + 1}`}
          packBadge={`${activePack.cards.length} 张选手卡`}
          actionLabel={`撕开启航包 #${packIdx + 1}（${flipMode === 'auto' ? '波浪揭晓' : '手动搓牌'}）`}
          onRipComplete={() => handleRipOpenPack(packIdx)}
          extraControls={
            <div className="segmented" role="group" aria-label="翻牌模式">
              <button
                type="button"
                aria-pressed={flipMode === 'auto'}
                onClick={() => setFlipMode('auto')}
              >
                自动波浪翻牌
              </button>
              <button
                type="button"
                aria-pressed={flipMode === 'manual'}
                onClick={() => setFlipMode('manual')}
              >
                手动逐张搓牌
              </button>
            </div>
          }
        />
      ) : (
        <>
          <PackTeaserBar
            highestTier={highestTier}
            flipMode={flipMode}
            onToggleFlipMode={(nextMode) => {
              setFlipMode(nextMode);
              if (nextMode === 'auto') {
                const unrevealed = activePack.cards.filter((c) => !revealedIds[c.cardId]);
                if (unrevealed.length) startWaveReveal(unrevealed, true);
              } else {
                clearRevealTimers();
                setWaveActive(false);
              }
            }}
            allRevealed={allActiveRevealed}
            onRevealAll={() => revealAllInstant(activePack.cards)}
          />

          <div className={activePack.cards.length <= 8 ? 'card-grid-pack-4' : 'card-grid-compact-5'}>
            {activePack.cards.map((card) => {
              const isSelected = selectedIds.includes(card.cardId);
              const blockedBySamePlayer = !isSelected && selectedCards.some((c) => c.playerId === card.playerId);
              const rState = getRevealState(card.cardId);
              return (
                <PlayerCardView
                  key={card.cardId}
                  card={card}
                  selected={isSelected}
                  inspected={previewCard?.cardId === card.cardId}
                  dimmed={blockedBySamePlayer}
                  revealState={rState}
                  manualFlipHint={flipMode === 'manual' && rState === 'hidden'}
                  onClick={() => {
                    if (rState === 'hidden') {
                      if (flipMode === 'manual') flipSingleCard(card, activePack.cards);
                      else revealAllInstant(activePack.cards);
                      return;
                    }
                    void toggleCard(card);
                  }}
                />
              );
            })}
          </div>

          {previewCard && revealedIds[previewCard.cardId] && (
            <div className="card-inspector-bar">
              <div className="row" style={{ gap: 8, minWidth: 0, flex: 1, flexWrap: 'nowrap' }}>
                <div className="inspector-avatar">
                  <img
                    src={cardPortraitUrl(previewCard)}
                    alt={previewCard.name}
                    onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
                  />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
                    <strong style={{ fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {previewCard.name}
                    </strong>
                    <span className={`tier-chip tier-${previewCard.tier}`}>
                      {previewCard.tier} {previewCard.rating}
                    </span>
                    {previewCard.igl && <span className="badge badge-cyan">IGL</span>}
                  </div>
                  <div className="num" style={{ fontSize: 12, color: 'var(--ink-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    枪{previewCard.AIM} 协{previewCard.SYN} 意{previewCard.SEN} · {previewCard.agents.slice(0, 2).join('/')}
                    {previewCard.moment ? ` · ★${previewCard.moment}` : previewCard.trait ? ` · ◆${previewCard.trait}` : ''}
                  </div>
                </div>
              </div>
              <div className="row" style={{ gap: 5, flexShrink: 0, flexWrap: 'nowrap' }}>
                <button type="button" className="btn btn-sm" onClick={() => setDetailSheetCard(previewCard)}>
                  <IconInfo size={14} /> 详情
                </button>
                <button type="button" className="btn btn-sm" onClick={() => toggleCompare(previewCard)}>
                  对比{compareCards.length > 0 ? `(${compareCards.length})` : ''}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Dual-Card Comparison Quick Strip */}
      {compareCards.length > 0 && (
        <section className="card row-between" style={{ gap: 8, padding: '8px 12px' }}>
          <div className="row" style={{ gap: 6 }}>
            <strong style={{ fontSize: 13 }}>双卡对比（{compareCards.length}/2）</strong>
            {compareCards.map((c) => (
              <span key={c.cardId} className="badge badge-blue">
                {c.name} ({c.rating})
              </span>
            ))}
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCompareSheetOpen(true)}>
              展开对比
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setCompareCards([]);
                setCompareSheetOpen(false);
              }}
            >
              清空
            </button>
          </div>
        </section>
      )}

      <WalkoutSpotlight
        card={walkoutQueue[0] ?? null}
        onDismiss={() => setWalkoutQueue((prev) => prev.slice(1))}
      />

      <BottomSheet
        open={compareSheetOpen && compareCards.length > 0}
        onClose={() => setCompareSheetOpen(false)}
        title={`双卡详细对比（${compareCards.length}/2）`}
        closeLabel="关闭"
      >
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, compareCards.length)}, minmax(0, 1fr))`, gap: 10 }}>
          {compareCards.map((c, idx) => {
            const other = compareCards.length === 2 ? compareCards[1 - idx]! : null;
            const compareRows: Array<{ label: string; value: number; otherValue: number | null }> = [
              { label: '总评', value: c.rating, otherValue: other ? other.rating : null },
              { label: '枪法 AIM', value: c.AIM, otherValue: other ? other.AIM : null },
              { label: '协同 SYN', value: c.SYN, otherValue: other ? other.SYN : null },
              { label: '意识 SEN', value: c.SEN, otherValue: other ? other.SEN : null },
            ];
            return (
              <div key={c.cardId} className="card-subtle stack" style={{ gap: 8, padding: 10 }}>
                <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                  <div className="inspector-avatar" style={{ width: 38, height: 38 }}>
                    <img
                      src={cardPortraitUrl(c)}
                      alt={c.name}
                      onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
                    />
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                      <strong className="truncate-text" style={{ fontSize: 14 }}>{c.name}</strong>
                      <span className={`tier-chip tier-${c.tier}`}>{c.tier} {c.rating}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      {c.region !== 'CN' ? `${c.region} 精英外援` : 'CN 本土'} · {c.team}
                      {c.igl ? ' · IGL' : ''}
                    </div>
                  </div>
                </div>

                <div className="stack num" style={{ gap: 5 }}>
                  {compareRows.map((row) => {
                    const delta = row.otherValue !== null ? row.value - row.otherValue : 0;
                    const isWinner = row.otherValue !== null && delta > 0;
                    return (
                      <div
                        key={row.label}
                        className="row-between"
                        style={{
                          padding: '4px 7px',
                          borderRadius: 7,
                          background: isWinner ? 'var(--blue-soft)' : 'var(--bg-canvas)',
                          border: isWinner ? '1px solid var(--blue-border)' : '1px solid var(--border)',
                          fontSize: 12,
                        }}
                      >
                        <span style={{ color: 'var(--ink-secondary)', fontWeight: 700 }}>{row.label}</span>
                        <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                          <strong style={{ color: isWinner ? 'var(--blue)' : 'var(--ink)', fontSize: 13 }}>
                            {row.value}
                          </strong>
                          {isWinner && (
                            <strong style={{ color: 'var(--blue)', fontSize: 12 }}>
                              +{delta}
                            </strong>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>特工：{c.agents.join(' / ')}</div>
                {(c.moment || c.trait) && (
                  <div className="badge badge-cyan" style={{ alignSelf: 'flex-start' }}>
                    {c.moment ? `★ ${c.moment}` : `◆ ${c.trait}`}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setCompareCards([]);
            setCompareSheetOpen(false);
          }}
        >
          清空对比列表
        </button>
      </BottomSheet>

      {detailSheetCard && (
        <PlayerDetailSheet
          card={detailSheetCard}
          selected={selectedIds.includes(detailSheetCard.cardId)}
          primaryActionLabel={selectedIds.includes(detailSheetCard.cardId) ? '移出首发' : `加入首发 (${selectedCards.length}/5)`}
          primaryActionDisabled={!selectedIds.includes(detailSheetCard.cardId) && selectedCards.length >= 5}
          onPrimaryAction={() => void toggleCard(detailSheetCard)}
          onCompare={toggleCompare}
          onClose={() => setDetailSheetCard(null)}
        />
      )}
    </div>
  );
}
