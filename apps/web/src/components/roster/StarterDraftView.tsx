import { useEffect, useMemo, useRef, useState } from 'react';
import { applyImageFallback, cardPortraitUrl, PORTRAIT_FALLBACK_DATA_URI } from '../../api';
import { sfx } from '../../audio/sfx';
import { getAgentRole, ROLE_LABELS, type AgentRole, type GeneratedPack, type PlayerCard, type SeasonView } from '../../types';
import { computeWaveRevealSchedule } from '../../utils/pack-reveal';
import { BottomSheet } from '../BottomSheet';
import { IconInfo, IconSparkle } from '../Icons';
import { PlayerCardView, type CardRevealState } from '../PlayerCard';
import { PlayerDetailSheet } from '../PlayerDetailSheet';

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
  const [localDrafts, setLocalDrafts] = useState<Record<number, string[]>>(() => ({
    0: season.draftLineupsByPack?.['0'] ?? [],
    1: season.draftLineupsByPack?.['1'] ?? [],
    2: season.draftLineupsByPack?.['2'] ?? [],
  }));
  const [inspectedCard, setInspectedCard] = useState<PlayerCard | null>(null);
  const [detailSheetCard, setDetailSheetCard] = useState<PlayerCard | null>(null);
  const [compareCards, setCompareCards] = useState<PlayerCard[]>([]);
  const [compareSheetOpen, setCompareSheetOpen] = useState<boolean>(false);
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

  // Persist openedPacks in sessionStorage keyed by season.id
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
    setRevealedIds((prev) => {
      const next = { ...prev };
      for (const c of cards) next[c.cardId] = true;
      return next;
    });
    setJustRevealedIds({});
  };

  const startWaveReveal = (cards: PlayerCard[]) => {
    clearRevealTimers();
    setWaveActive(true);
    const schedule = computeWaveRevealSchedule(cards);
    const maxDelay = schedule[schedule.length - 1]?.delayMs ?? 0;

    for (const step of schedule) {
      const t1 = window.setTimeout(() => {
        setRevealedIds((prev) => ({ ...prev, [step.cardId]: true }));
        setJustRevealedIds((prev) => ({ ...prev, [step.cardId]: true }));
        sfx.playCardFlip(step.tier);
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

  const handleSwitchPack = (nextIdx: number) => {
    if (nextIdx === packIdx) return;
    // Settle any in-flight wave animation on current pack cleanly before switching
    if (waveActive && starterPacks[packIdx]) {
      revealAllInstant(starterPacks[packIdx]!.cards);
    } else {
      clearRevealTimers();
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
  const selectedIds = isPackOpened ? (localDrafts[packIdx] ?? []) : [];
  const selectedCards = selectedIds
    .map((id) => activePack.cards.find((c) => c.cardId === id))
    .filter(Boolean) as PlayerCard[];

  const importCount = selectedCards.filter((c) => c.region !== 'CN').length;
  const roles = getRolesOfSquad(selectedCards);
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
      // Roll back optimistic selection if server save fails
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
      {/* Clear Pack-Rule Callout */}
      <div className="attribution-banner blue" style={{ padding: '7px 12px' }}>
        <strong>三选一卡包建队（单包锁 5 人，不可跨包混选）</strong>
        <span>可全部拆开对比 3 包推荐均分后，锁定最强一包的 5 人首发开启赛年。</span>
      </div>

      {/* 5-Slot Compact Header */}
      <section className="sticky-slots-bar">
        <div className="row-between" style={{ gap: 6 }}>
          <div className="row" style={{ gap: 5 }}>
            <strong style={{ fontSize: 14 }}>包 {packIdx + 1} 首发 {selectedCards.length}/5</strong>
            <span className={`badge ${importCount > 2 ? 'badge-red' : 'badge-amber'}`}>外援 {importCount}/2</span>
            {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
              <span key={r} className={`badge ${roles.has(r) ? 'badge-green' : ''}`} style={{ padding: '1px 6px' }}>
                {ROLE_LABELS[r].slice(0, 1)}
              </span>
            ))}
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void applyRecommended()}
              disabled={busy || !openedPacks[packIdx]}
            >
              推荐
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
                      {c.tier}{c.rating}
                    </span>
                  </>
                ) : (
                  <span style={{ fontSize: 12 }}>{isPackOpened ? `空 ${slot + 1}` : '待开包'}</span>
                )}
              </button>
            );
          })}
        </div>
        {importCount > 2 && (
          <div style={{ marginTop: 6, color: 'var(--red-lip)', fontSize: 12, fontWeight: 800 }}>
            外援上限 2 名，请点卡片换下 1 名外援
          </div>
        )}
        {isPackOpened && selectedCards.length === 0 && !waveActive && (
          <div style={{ marginTop: 6, color: 'var(--ink-muted)', fontSize: 12, fontWeight: 700, textAlign: 'center' }}>
            点下方卡片挑 5 名首发，或点右上「推荐」一键配阵
          </div>
        )}
      </section>

      {/* Pack Switcher Row with proper ARIA tablist/tab/aria-selected + Avg Rating + Best Badge */}
      <div className="row-between" style={{ gap: 6 }}>
        <div className="segmented" role="tablist" aria-label="选择启动卡包">
          {[0, 1, 2].map((i) => {
            const p = starterPacks[i]!;
            const avg = packAvgRatings[i] ?? 0;
            const isBest = bestOpenedPackIdx === i;
            return (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={packIdx === i}
                onClick={() => handleSwitchPack(i)}
              >
                <span>
                  包 {i + 1}
                  {openedPacks[i] ? ` · 均${avg.toFixed(1)}` : ''}
                  {openedPacks[i] && p.diamondCount > 0 ? `(${p.diamondCount}钻)` : ''}
                </span>
                {isBest && (
                  <span className="badge badge-green" style={{ marginLeft: 4, padding: '0 5px' }}>
                    最佳推荐
                  </span>
                )}
              </button>
            );
          })}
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
        ) : waveActive ? (
          <button type="button" className="btn btn-sm" onClick={() => revealAllInstant(activePack.cards)}>
            跳过动画
          </button>
        ) : (
          <div className="row" style={{ gap: 4 }}>
            <span className="badge badge-blue">CN {activePack.cnCount}</span>
            <span className="badge badge-amber">外 {activePack.importCount}</span>
          </div>
        )}
      </div>

      {/* Single-Screen 5×2 Ten-Card Pack Tray */}
      {!openedPacks[packIdx] ? (
        <section className="card stack" style={{ alignItems: 'center', textAlign: 'center', padding: '32px 16px' }}>
          <IconSparkle size={28} style={{ color: 'var(--blue)' }} />
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>全球混池启动包 #{packIdx + 1}</h2>
          <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>10 张同屏波浪揭晓 · 切换卡包自动保留阵容</span>
          <button
            type="button"
            className="btn btn-primary"
            style={{ minWidth: 200, marginTop: 4 }}
            onClick={() => {
              setOpenedPacks((prev) => ({ ...prev, [packIdx]: true }));
              startWaveReveal(activePack.cards);
            }}
          >
            开启本包（十连揭晓）
          </button>
        </section>
      ) : (
        <>
          <div className="card-grid-compact-5">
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
                  onClick={() => {
                    if (rState === 'hidden') {
                      revealAllInstant(activePack.cards);
                      return;
                    }
                    void toggleCard(card);
                  }}
                />
              );
            })}
          </div>

          {/* Compact Active Card Inspector Bar */}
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

      {/* Dual-Card Comparison Quick Strip -> Opens Accessible BottomSheet */}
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

      <BottomSheet
        open={compareSheetOpen && compareCards.length > 0}
        onClose={() => setCompareSheetOpen(false)}
        title={`双卡详细对比（${compareCards.length}/2）`}
        closeLabel="关闭"
      >
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, compareCards.length)}, minmax(0, 1fr))`, gap: 10 }}>
          {compareCards.map((c) => (
            <div key={c.cardId} className="card-subtle stack" style={{ gap: 6, padding: 10 }}>
              <div className="row-between" style={{ gap: 4 }}>
                <strong style={{ fontSize: 14 }}>{c.name}</strong>
                <span className={`tier-chip tier-${c.tier}`}>{c.tier}{c.rating}</span>
              </div>
              <div className="num" style={{ fontSize: 12, fontWeight: 800 }}>
                枪法 {c.AIM} · 协同 {c.SYN} · 意识 {c.SEN}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                {c.region !== 'CN' ? `${c.region} 外援` : 'CN 本土'} · {c.team}
                {c.igl ? ' · IGL' : ''}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>特工：{c.agents.join(' / ')}</div>
              {(c.moment || c.trait) && (
                <div className="badge badge-cyan" style={{ alignSelf: 'flex-start' }}>
                  {c.moment ? `★ ${c.moment}` : `◆ ${c.trait}`}
                </div>
              )}
            </div>
          ))}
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
