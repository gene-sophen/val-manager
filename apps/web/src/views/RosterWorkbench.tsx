import { useEffect, useMemo, useRef, useState } from 'react';
import { cardPortraitUrl } from '../api';
import { sfx } from '../audio/sfx';
import { IconInfo, IconSparkle } from '../components/Icons';
import { PlayerCardView, type CardRevealState } from '../components/PlayerCard';
import { PlayerDetailSheet } from '../components/PlayerDetailSheet';
import { AGENT_ROLES, ROLE_LABELS, type AgentRole, type PlayerCard, type SeasonView } from '../types';
import { computeWaveRevealSchedule } from '../utils/pack-reveal';

function getRolesOfSquad(cards: PlayerCard[]): Set<AgentRole> {
  const out = new Set<AgentRole>();
  for (const c of cards) {
    for (const a of c.agents) {
      for (const role of Object.keys(AGENT_ROLES) as AgentRole[]) {
        if (AGENT_ROLES[role].includes(a)) out.add(role);
      }
    }
  }
  return out;
}

interface RosterWorkbenchProps {
  season: SeasonView;
  busy: boolean;
  onSaveDraft: (packIndex: number, cardIds: string[]) => Promise<void>;
  onConfirmStarter: (packIndex: number, cardIds: string[]) => Promise<void>;
  onConfirmTransfer: (cardIds: string[]) => Promise<void>;
}

export function RosterWorkbench({
  season,
  busy,
  onSaveDraft,
  onConfirmStarter,
  onConfirmTransfer,
}: RosterWorkbenchProps) {
  const [packIdx, setPackIdx] = useState<number>(0);
  // Only treat packs with saved drafts from a previous session as already opened; brand-new packs stay unopened & spoiler-free!
  const [openedPacks, setOpenedPacks] = useState<Record<number, boolean>>(() => ({
    0: Boolean(season.draftLineupsByPack?.['0']?.length),
    1: Boolean(season.draftLineupsByPack?.['1']?.length),
    2: Boolean(season.draftLineupsByPack?.['2']?.length),
  }));
  const [localDrafts, setLocalDrafts] = useState<Record<number, string[]>>(() => ({
    0: season.draftLineupsByPack?.['0'] ?? [],
    1: season.draftLineupsByPack?.['1'] ?? [],
    2: season.draftLineupsByPack?.['2'] ?? [],
  }));
  const [inspectedCard, setInspectedCard] = useState<PlayerCard | null>(null);
  const [detailSheetCard, setDetailSheetCard] = useState<PlayerCard | null>(null);
  const [compareCards, setCompareCards] = useState<PlayerCard[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    if (season.starterPacks) {
      for (let i = 0; i < season.starterPacks.length; i++) {
        if (season.draftLineupsByPack?.[String(i)]?.length) {
          for (const c of season.starterPacks[i]!.cards) init[c.cardId] = true;
        }
      }
    }
    return init;
  });
  const [justRevealedIds, setJustRevealedIds] = useState<Record<string, boolean>>({});
  const [waveActive, setWaveActive] = useState<boolean>(false);
  const revealTimersRef = useRef<number[]>([]);

  // Transfer mode state
  const [transferOpened, setTransferOpened] = useState(false);
  const [transferRoster, setTransferRoster] = useState<PlayerCard[]>(season.roster);
  const [incomingCandidate, setIncomingCandidate] = useState<PlayerCard | null>(null);

  const clearRevealTimers = () => {
    for (const id of revealTimersRef.current) window.clearTimeout(id);
    revealTimersRef.current = [];
  };

  useEffect(() => {
    return () => clearRevealTimers();
  }, []);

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

  const getRevealState = (cardId: string): CardRevealState => {
    if (!revealedIds[cardId]) return 'hidden';
    return justRevealedIds[cardId] ? 'just-revealed' : 'revealed';
  };

  const toggleCompare = (card: PlayerCard) => {
    setCompareCards((prev) => {
      if (prev.some((c) => c.cardId === card.cardId)) return prev.filter((c) => c.cardId !== card.cardId);
      if (prev.length >= 2) return [prev[1]!, card];
      return [...prev, card];
    });
  };

  // ==================== MODE A: STARTER DRAFT (Single-Screen 5×2 Tray!) ====================
  if (season.status === 'drafting' && season.starterPacks) {
    const activePack = season.starterPacks[packIdx]!;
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

    const toggleCard = async (card: PlayerCard) => {
      setInspectedCard(card);
      let next: string[];
      if (selectedIds.includes(card.cardId)) {
        next = selectedIds.filter((id) => id !== card.cardId);
      } else {
        if (selectedIds.length >= 5) return;
        if (selectedCards.some((c) => c.playerId === card.playerId)) return;
        next = [...selectedIds, card.cardId];
      }
      setLocalDrafts((prev) => ({ ...prev, [packIdx]: next }));
      sfx.playUiTap();
      await onSaveDraft(packIdx, next);
    };

    const applyRecommended = async () => {
      const rec = activePack.recommendedLineupIds;
      setLocalDrafts((prev) => ({ ...prev, [packIdx]: rec }));
      sfx.playUiTap();
      await onSaveDraft(packIdx, rec);
    };

    return (
      <div className="stack">
        {/* Clean Non-Sticky 5-Slot Compact Header */}
        <section className="sticky-slots-bar">
          <div className="row-between" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 5 }}>
              <strong style={{ fontSize: 14 }}>首发 {selectedCards.length}/5</strong>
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
                onClick={applyRecommended}
                disabled={busy || !openedPacks[packIdx]}
              >
                推荐
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy || !canConfirm || !openedPacks[packIdx]}
                onClick={() => onConfirmStarter(packIdx, selectedIds)}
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
                  style={{ minHeight: 42, padding: '3px 2px' }}
                  onClick={() => c && setDetailSheetCard(c)}
                >
                  {c ? (
                    <>
                      <span style={{ fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                        {c.name}
                      </span>
                      <span className="num" style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
                        {c.tier}{c.rating}
                      </span>
                    </>
                  ) : (
                    <span style={{ fontSize: 11 }}>{isPackOpened ? `空 ${slot + 1}` : '待开包'}</span>
                  )}
                </button>
              );
            })}
          </div>
          {importCount > 2 && (
            <div style={{ marginTop: 5, color: 'var(--red-lip)', fontSize: 12, fontWeight: 800 }}>
              外援上限 2 名，请点卡片换下 1 名外援
            </div>
          )}
          {isPackOpened && selectedCards.length === 0 && !waveActive && (
            <div style={{ marginTop: 5, color: 'var(--ink-muted)', fontSize: 12, fontWeight: 700, textAlign: 'center' }}>
              点下方卡片挑 5 名首发，或点右上「推荐」一键配阵
            </div>
          )}
        </section>

        {/* Pack Switcher Row */}
        <div className="row-between" style={{ gap: 6 }}>
          <div className="segmented" role="tablist">
            {[0, 1, 2].map((i) => {
              const p = season.starterPacks![i]!;
              return (
                <button
                  key={i}
                  type="button"
                  aria-pressed={packIdx === i}
                  onClick={() => setPackIdx(i)}
                >
                  包 {i + 1}
                  {openedPacks[i] ? (p.diamondCount ? `·${p.diamondCount}钻` : `·${p.goldCount}金`) : ''}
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
                const allCards = season.starterPacks!.flatMap((p) => p.cards);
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

            {/* Compact Active Card Inspector Bar (Layer 1 -> Layer 2 Detail Sheet!) */}
            {previewCard && revealedIds[previewCard.cardId] && (
              <div className="card-inspector-bar">
                <div className="row" style={{ gap: 8, minWidth: 0, flex: 1, flexWrap: 'nowrap' }}>
                  <div className="inspector-avatar">
                    <img src={cardPortraitUrl(previewCard)} alt={previewCard.name} />
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
                      <strong style={{ fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {previewCard.name}
                      </strong>
                      <span className={`tier-chip tier-${previewCard.tier}`} style={{ fontSize: 11 }}>
                        {previewCard.tier} {previewCard.rating}
                      </span>
                      {previewCard.igl && <span className="badge badge-cyan" style={{ fontSize: 11 }}>IGL</span>}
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
                    对比
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Dual-Card Comparison Sheet Bar */}
        {compareCards.length > 0 && (
          <section className="card stack" style={{ gap: 8 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>双卡对比（{compareCards.length}/2）</strong>
              <button type="button" className="btn btn-sm" onClick={() => setCompareCards([])}>
                清空
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
              {compareCards.map((c) => (
                <div key={c.cardId} className="card-subtle stack" style={{ gap: 4, padding: 8 }}>
                  <div className="row-between" style={{ gap: 4 }}>
                    <strong style={{ fontSize: 13 }}>{c.name}</strong>
                    <span className={`tier-chip tier-${c.tier}`} style={{ fontSize: 11 }}>{c.tier}{c.rating}</span>
                  </div>
                  <div className="num" style={{ fontSize: 12 }}>枪{c.AIM} / 协{c.SYN} / 意{c.SEN}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{c.agents.join('·')}</div>
                </div>
              ))}
            </div>
          </section>
        )}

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

  // ==================== MODE B: MASTERS TRANSFER WINDOW ====================
  if (season.reinforcePack) {
    const pack = season.reinforcePack;
    const importCount = transferRoster.filter((c) => c.region !== 'CN').length;
    const roles = getRolesOfSquad(transferRoster);
    const currentIds = new Set(season.roster.map((c) => c.cardId));
    const retainedCount = transferRoster.filter((c) => currentIds.has(c.cardId)).length;
    const valid = transferRoster.length === 5 && importCount <= 2 && new Set(transferRoster.map((c) => c.playerId)).size === 5;

    const replaceSlot = (slotIdx: number) => {
      if (!incomingCandidate) return;
      const next = transferRoster.slice();
      next[slotIdx] = incomingCandidate;
      setTransferRoster(next);
      setIncomingCandidate(null);
      sfx.playUiTap();
    };

    return (
      <div className="stack">
        <section className="sticky-slots-bar">
          <div className="row-between" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 5 }}>
              <strong style={{ fontSize: 14 }}>转会阵容</strong>
              <span className={`badge ${importCount > 2 ? 'badge-red' : 'badge-amber'}`}>外援 {importCount}/2</span>
              <span className="badge badge-blue">留队 {retainedCount}/5</span>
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
                onClick={() => {
                  setTransferRoster(season.roster);
                  setIncomingCandidate(null);
                }}
              >
                还原
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy || !valid}
                onClick={() => onConfirmTransfer(transferRoster.map((c) => c.cardId))}
              >
                确认名单
              </button>
            </div>
          </div>

          <div className="slots-strip">
            {transferRoster.map((c, idx) => (
              <button
                key={`${c.cardId}-${idx}`}
                type="button"
                className={`slot-tile filled ${incomingCandidate ? 'active-replace' : ''}`}
                style={{ minHeight: 42, padding: '3px 2px' }}
                onClick={() => (incomingCandidate ? replaceSlot(idx) : setDetailSheetCard(c))}
              >
                <span style={{ fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                  {c.name}
                </span>
                <span className="num" style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
                  {incomingCandidate ? '点此替换' : `${c.tier}${c.rating}`}
                </span>
              </button>
            ))}
          </div>
        </section>

        {!transferOpened ? (
          <section className="card stack" style={{ alignItems: 'center', textAlign: 'center', padding: '32px 16px' }}>
            <IconSparkle size={28} style={{ color: 'var(--amber)' }} />
            <h2 style={{ margin: 0, fontSize: 18 }}>大师赛转会补强包</h2>
            <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>10 名高阶候选人 · 最多 2 名外援</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setTransferOpened(true);
                startWaveReveal(pack.cards);
              }}
            >
              十连揭晓转会池
            </button>
          </section>
        ) : (
          <section className="stack">
            {waveActive && (
              <div className="row-between">
                <span className="badge badge-blue">揭晓中…</span>
                <button type="button" className="btn btn-sm" onClick={() => revealAllInstant(pack.cards)}>
                  跳过动画
                </button>
              </div>
            )}
            <div className="card-grid-compact-5">
              {pack.cards.map((card) => {
                const alreadyIn = transferRoster.some((r) => r.playerId === card.playerId);
                const rState = getRevealState(card.cardId);
                return (
                  <PlayerCardView
                    key={card.cardId}
                    card={card}
                    selected={incomingCandidate?.cardId === card.cardId}
                    dimmed={alreadyIn}
                    badgeText={alreadyIn ? '在阵' : undefined}
                    revealState={rState}
                    onClick={() => {
                      if (rState === 'hidden') {
                        revealAllInstant(pack.cards);
                        return;
                      }
                      if (!alreadyIn) {
                        sfx.playUiTap();
                        setIncomingCandidate(card);
                      } else {
                        setDetailSheetCard(card);
                      }
                    }}
                  />
                );
              })}
            </div>
          </section>
        )}

        {incomingCandidate && (
          <div className="sheet-backdrop" onClick={() => setIncomingCandidate(null)}>
            <div className="sheet-panel half-transparent stack" onClick={(e) => e.stopPropagation()}>
              <div className="row-between">
                <strong style={{ fontSize: 15 }}>
                  签约 {incomingCandidate.name}（{incomingCandidate.tier}{incomingCandidate.rating}）替换谁？
                </strong>
                <button type="button" className="btn btn-sm" onClick={() => setIncomingCandidate(null)}>
                  取消
                </button>
              </div>
              <div className="stack" style={{ gap: 6 }}>
                {transferRoster.map((starter, idx) => {
                  const diff = incomingCandidate.rating - starter.rating;
                  const nextImports =
                    transferRoster.filter((c, i) => i !== idx && c.region !== 'CN').length +
                    (incomingCandidate.region !== 'CN' ? 1 : 0);
                  return (
                    <button
                      key={starter.cardId}
                      type="button"
                      className="btn row-between"
                      style={{ width: '100%', padding: '8px 12px' }}
                      disabled={nextImports > 2}
                      onClick={() => replaceSlot(idx)}
                    >
                      <span>
                        替换 {starter.name}（{starter.tier}{starter.rating}）
                      </span>
                      <span className={`badge ${nextImports > 2 ? 'badge-red' : diff >= 0 ? 'badge-green' : 'badge-amber'}`}>
                        {nextImports > 2 ? '超外援' : `总评 ${diff >= 0 ? `+${diff}` : diff}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {detailSheetCard && (
          <PlayerDetailSheet card={detailSheetCard} onClose={() => setDetailSheetCard(null)} />
        )}
      </div>
    );
  }

  // ==================== MODE C: ACTIVE SQUAD OVERVIEW ====================
  const activeRoles = useMemo(() => getRolesOfSquad(season.roster), [season.roster]);
  const activeImports = season.roster.filter((c) => c.region !== 'CN').length;

  return (
    <div className="stack">
      <section className="card stack">
        <div className="row-between" style={{ gap: 6 }}>
          <div className="row" style={{ gap: 5 }}>
            <strong style={{ fontSize: 15 }}>{season.clubId} 首发阵容</strong>
            <span className="badge badge-amber">外援 {activeImports}/2</span>
            {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
              <span key={r} className={`badge ${activeRoles.has(r) ? 'badge-green' : ''}`} style={{ padding: '1px 6px' }}>
                {ROLE_LABELS[r].slice(0, 1)}
              </span>
            ))}
          </div>
          <div className="row num" style={{ gap: 5 }}>
            <span className="badge badge-blue">羁绊 {Math.round(season.team.羁绊)}</span>
            <span className="badge badge-blue">熟练 {Math.round(season.team.熟练)}</span>
            <span className="badge badge-green">状态 {Math.round(season.team.状态)}</span>
          </div>
        </div>

        <div className="card-grid-compact-5">
          {season.roster.map((card) => {
            const buff = season.seasonalBuffs?.[card.playerId];
            const hasBuff = Boolean(buff && (buff.aimBonus || buff.synBonus || buff.senBonus || buff.extraAgents.length));
            return (
              <PlayerCardView
                key={card.cardId}
                card={card}
                badgeText={hasBuff ? '训' : undefined}
                onClick={() => setDetailSheetCard(card)}
              />
            );
          })}
        </div>
        <span style={{ fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center' }}>
          点击任意队员查看完整三维、特工池与明星时刻
        </span>
      </section>

      {detailSheetCard && (
        <PlayerDetailSheet
          card={detailSheetCard}
          seasonalBuff={season.seasonalBuffs?.[detailSheetCard.playerId]}
          onClose={() => setDetailSheetCard(null)}
        />
      )}
    </div>
  );
}
