import { useEffect, useMemo, useRef, useState } from 'react';
import { sfx } from '../audio/sfx';
import { PlayerCardView, type CardRevealState } from '../components/PlayerCard';
import { ROLE_LABELS, type AgentRole, type PlayerCard, type SeasonView } from '../types';
import { computeWaveRevealSchedule } from '../utils/pack-reveal';

const ROLE_AGENTS: Record<AgentRole, string[]> = {
  duelist: ['捷风', '雷兹', '霓虹', '壹决', '不死鸟', '夜露', '芮娜'],
  controller: ['幽影', '炼狱', '蝰蛇', '星礈', '哈泊', '暮蝶'],
  initiator: ['猎枭', '铁臂', '斯凯', 'K/O', '盖可', '黑梦', '钛狐', '禁灭'],
  sentinel: ['零', '奇乐', '尚勃勒', '贤者', '钢锁', '薇丝', '幻棱', '迷核'],
};

function getRolesOfSquad(cards: PlayerCard[]): Set<AgentRole> {
  const out = new Set<AgentRole>();
  for (const c of cards) {
    for (const a of c.agents) {
      for (const role of Object.keys(ROLE_AGENTS) as AgentRole[]) {
        if (ROLE_AGENTS[role].includes(a)) out.add(role);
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
  const [openedPacks, setOpenedPacks] = useState<Record<number, boolean>>({ 0: false, 1: false, 2: false });
  const [localDrafts, setLocalDrafts] = useState<Record<number, string[]>>(() => ({
    0: season.draftLineupsByPack?.['0'] ?? season.starterPacks?.[0]?.recommendedLineupIds ?? [],
    1: season.draftLineupsByPack?.['1'] ?? season.starterPacks?.[1]?.recommendedLineupIds ?? [],
    2: season.draftLineupsByPack?.['2'] ?? season.starterPacks?.[2]?.recommendedLineupIds ?? [],
  }));
  const [compareCards, setCompareCards] = useState<PlayerCard[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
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
      }, step.delayMs + (step.tier === '钻' ? 950 : step.tier === '金' ? 750 : 420));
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

  // ==================== MODE A: STARTER DRAFT ====================
  if (season.status === 'drafting' && season.starterPacks) {
    const activePack = season.starterPacks[packIdx]!;
    const selectedIds = localDrafts[packIdx] ?? [];
    const selectedCards = selectedIds
      .map((id) => activePack.cards.find((c) => c.cardId === id))
      .filter(Boolean) as PlayerCard[];

    const importCount = selectedCards.filter((c) => c.region !== 'CN').length;
    const roles = getRolesOfSquad(selectedCards);
    const hasDupPlayer = new Set(selectedCards.map((c) => c.playerId)).size !== selectedCards.length;
    const canConfirm = selectedCards.length === 5 && importCount <= 2 && !hasDupPlayer;

    const toggleCard = async (card: PlayerCard) => {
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
        {/* Sticky 5-slot roster bar */}
        <div className="sticky-slots-bar">
          <div className="row-between">
            <div className="row">
              <strong style={{ fontSize: 15 }}>首发五人槽（{selectedCards.length}/5）</strong>
              <span className={`badge ${importCount > 2 ? 'badge-red' : 'badge-amber'}`}>
                外援 {importCount}/2
              </span>
              {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
                <span key={r} className={`badge ${roles.has(r) ? 'badge-green' : ''}`}>
                  {ROLE_LABELS[r]}
                </span>
              ))}
            </div>
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={applyRecommended}
                disabled={busy || !openedPacks[packIdx]}
              >
                一键推荐首发
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy || !canConfirm || !openedPacks[packIdx]}
                onClick={() => onConfirmStarter(packIdx, selectedIds)}
              >
                确认首发开赛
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
                  onClick={() => c && toggleCard(c)}
                >
                  {c ? (
                    <>
                      <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                        {c.name}
                      </span>
                      <span className="num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                        {c.tier} {c.rating} {c.region !== 'CN' ? `· ${c.region}` : ''}
                      </span>
                    </>
                  ) : (
                    <span>空位 {slot + 1}</span>
                  )}
                </button>
              );
            })}
          </div>
          {importCount > 2 && (
            <div style={{ marginTop: 6, color: 'var(--red-lip)', fontSize: 12, fontWeight: 800 }}>
              超出 2027 赛制外援上限（最多 2 名海外选手），请换下 1 名外援后再确认。
            </div>
          )}
        </div>

        {/* Pack Tabs (each remembers its own selection!) */}
        <div className="row-between">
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
                  卡包 {i + 1}
                  {openedPacks[i] ? ` (${p.diamondCount ? `${p.diamondCount}钻` : `${p.goldCount}金`})` : ' · 未开'}
                </button>
              );
            })}
          </div>
          {!Object.values(openedPacks).every(Boolean) && (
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
              全部三包一键揭晓
            </button>
          )}
        </div>

        {/* Single-screen 10-card pack reveal */}
        {!openedPacks[packIdx] ? (
          <section className="card" style={{ textAlign: 'center', padding: '42px 20px' }}>
            <h2 style={{ margin: '0 0 8px', fontSize: 22, fontWeight: 900 }}>2027 全球混池启动包 #{packIdx + 1}</h2>
            <p style={{ margin: '0 0 20px', color: 'var(--ink-secondary)' }}>
              包含 10 张选手卡（CN 约 75% / 海外约 25%），点击一次十张同屏波浪揭晓。
            </p>
            <button
              type="button"
              className="btn btn-primary"
              style={{ minWidth: 220 }}
              onClick={() => {
                setOpenedPacks((prev) => ({ ...prev, [packIdx]: true }));
                startWaveReveal(activePack.cards);
              }}
            >
              开启本包（十连同屏揭晓）
            </button>
          </section>
        ) : (
          <section className="stack">
            <div className="row-between">
              <div className="row">
                <span className="badge badge-blue">CN {activePack.cnCount} 张</span>
                <span className="badge badge-amber">外援 {activePack.importCount} 张</span>
                {activePack.diamondCount > 0 && <span className="badge badge-cyan">钻卡 {activePack.diamondCount}</span>}
                {activePack.goldCount > 0 && <span className="badge badge-amber">金卡 {activePack.goldCount}</span>}
              </div>
              <div className="row" style={{ gap: 8 }}>
                {waveActive && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => revealAllInstant(activePack.cards)}
                  >
                    跳过揭晓动画
                  </button>
                )}
                <span style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }}>
                  切换卡包会自动保留你的已选阵容
                </span>
              </div>
            </div>

            <div className="card-grid-5">
              {activePack.cards.map((card) => {
                const isSelected = selectedIds.includes(card.cardId);
                const blockedBySamePlayer =
                  !isSelected && selectedCards.some((c) => c.playerId === card.playerId);
                const rState = getRevealState(card.cardId);
                return (
                  <PlayerCardView
                    key={card.cardId}
                    card={card}
                    selected={isSelected}
                    dimmed={blockedBySamePlayer}
                    badgeText={isSelected ? '已选' : undefined}
                    revealState={rState}
                    onClick={() => {
                      if (rState === 'hidden') {
                        revealAllInstant(activePack.cards);
                        return;
                      }
                      void toggleCard(card);
                    }}
                    onCompare={toggleCompare}
                  />
                );
              })}
            </div>
          </section>
        )}

        {/* Dual-card comparison drawer */}
        {compareCards.length > 0 && (
          <section className="card">
            <div className="section-title">
              <span>双卡对比（{compareCards.length}/2）</span>
              <button type="button" className="btn btn-sm" onClick={() => setCompareCards([])}>
                清空对比
              </button>
            </div>
            <div className="two-col equal">
              {compareCards.map((c) => (
                <div key={c.cardId} className="card-subtle stack" style={{ gap: 6 }}>
                  <div className="row-between">
                    <strong>{c.name}</strong>
                    <span className={`tier-chip tier-${c.tier}`}>{c.tier} {c.rating}</span>
                  </div>
                  <div className="num" style={{ fontSize: 13 }}>
                    枪法 {c.AIM} / 协同 {c.SYN} / 意识 {c.SEN}（{c.region} · {c.team}）
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                    特工池：{c.agents.join('、')}
                  </div>
                  {c.moment && <div className="badge badge-cyan">明星时刻：{c.moment}</div>}
                  {c.trait && <div className="badge badge-amber">特性：{c.trait}</div>}
                </div>
              ))}
            </div>
          </section>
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
    };

    return (
      <div className="stack">
        <div className="sticky-slots-bar">
          <div className="row-between">
            <div className="row">
              <strong>转会补强 · 当前五人槽</strong>
              <span className={`badge ${importCount > 2 ? 'badge-red' : 'badge-amber'}`}>外援 {importCount}/2</span>
              <span className="badge badge-blue">保留旧将 {retainedCount}/5</span>
              {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
                <span key={r} className={`badge ${roles.has(r) ? 'badge-green' : ''}`}>{ROLE_LABELS[r]}</span>
              ))}
            </div>
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setTransferRoster(season.roster);
                  setIncomingCandidate(null);
                }}
              >
                还原原阵
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy || !valid}
                onClick={() => onConfirmTransfer(transferRoster.map((c) => c.cardId))}
              >
                确认转会名单
              </button>
            </div>
          </div>

          <div className="slots-strip">
            {transferRoster.map((c, idx) => (
              <button
                key={`${c.cardId}-${idx}`}
                type="button"
                className={`slot-tile filled ${incomingCandidate ? 'active-replace' : ''}`}
                onClick={() => incomingCandidate && replaceSlot(idx)}
              >
                <span>{c.name}</span>
                <span className="num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {incomingCandidate ? '点此替换' : `${c.tier} ${c.rating}`}
                </span>
              </button>
            ))}
          </div>
        </div>

        {!transferOpened ? (
          <section className="card" style={{ textAlign: 'center', padding: '40px 20px' }}>
            <h2 style={{ margin: '0 0 8px' }}>大师赛转会补强包已送达</h2>
            <p style={{ margin: '0 0 18px', color: 'var(--ink-secondary)' }}>
              10 张高阶全球混池候选人，可替换 0–5 人（需满足外援 ≤2 名）。换人会按比例折算磨合度。
            </p>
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
                <span className="badge badge-blue">转会十连波浪揭晓中…</span>
                <button type="button" className="btn btn-sm" onClick={() => revealAllInstant(pack.cards)}>
                  跳过揭晓动画
                </button>
              </div>
            )}
            <div className="card-grid-5">
              {pack.cards.map((card) => {
                const alreadyIn = transferRoster.some((r) => r.playerId === card.playerId);
                const rState = getRevealState(card.cardId);
                return (
                  <PlayerCardView
                    key={card.cardId}
                    card={card}
                    selected={incomingCandidate?.cardId === card.cardId}
                    dimmed={alreadyIn}
                    badgeText={alreadyIn ? '已在阵' : undefined}
                    revealState={rState}
                    onClick={() => {
                      if (rState === 'hidden') {
                        revealAllInstant(pack.cards);
                        return;
                      }
                      if (!alreadyIn) {
                        sfx.playUiTap();
                        setIncomingCandidate(card);
                      }
                    }}
                  />
                );
              })}
            </div>
          </section>
        )}

        {/* Bottom quick-replace bar when candidate is chosen */}
        {incomingCandidate && (
          <div className="sheet-backdrop" onClick={() => setIncomingCandidate(null)}>
            <div className="sheet-panel half-transparent" onClick={(e) => e.stopPropagation()}>
              <div className="section-title">
                <span>
                  签约 {incomingCandidate.name}（{incomingCandidate.tier} {incomingCandidate.rating} · {incomingCandidate.region}）替换哪位首发？
                </span>
                <button type="button" className="btn btn-sm" onClick={() => setIncomingCandidate(null)}>
                  取消
                </button>
              </div>
              <div className="stack">
                {transferRoster.map((starter, idx) => {
                  const diff = incomingCandidate.rating - starter.rating;
                  const nextImports = transferRoster.filter((c, i) => i !== idx && c.region !== 'CN').length + (incomingCandidate.region !== 'CN' ? 1 : 0);
                  return (
                    <button
                      key={starter.cardId}
                      type="button"
                      className="btn row-between"
                      style={{ width: '100%', padding: '10px 14px' }}
                      disabled={nextImports > 2}
                      onClick={() => replaceSlot(idx)}
                    >
                      <span>
                        替换 {starter.name}（{starter.tier} {starter.rating} · {starter.region}）
                      </span>
                      <span className={`badge ${nextImports > 2 ? 'badge-red' : diff >= 0 ? 'badge-green' : 'badge-amber'}`}>
                        {nextImports > 2 ? '超外援上限' : `总评 ${diff >= 0 ? `+${diff}` : diff} · 外援 ${nextImports}/2`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== MODE C: ACTIVE SQUAD OVERVIEW ====================
  const activeRoles = useMemo(() => getRolesOfSquad(season.roster), [season.roster]);
  const activeImports = season.roster.filter((c) => c.region !== 'CN').length;

  return (
    <div className="stack">
      <section className="card">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <div className="row">
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>{season.clubId} 本赛年五人首发</h2>
            <span className="badge badge-amber">外援 {activeImports}/2</span>
            {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
              <span key={r} className={`badge ${activeRoles.has(r) ? 'badge-green' : ''}`}>{ROLE_LABELS[r]}</span>
            ))}
          </div>
          <div className="row num">
            <span className="badge badge-blue">羁绊 {Math.round(season.team.羁绊)}</span>
            <span className="badge badge-blue">熟练 {Math.round(season.team.熟练)}</span>
            <span className="badge badge-green">状态 {Math.round(season.team.状态)}</span>
          </div>
        </div>

        <div className="card-grid-5">
          {season.roster.map((card) => {
            const buff = season.seasonalBuffs?.[card.playerId];
            const bonusTags = [];
            if (buff?.aimBonus) bonusTags.push(`枪+${buff.aimBonus}`);
            if (buff?.synBonus) bonusTags.push(`协+${buff.synBonus}`);
            if (buff?.senBonus) bonusTags.push(`意+${buff.senBonus}`);
            if (buff?.extraAgents?.length) bonusTags.push(`新:${buff.extraAgents.join('/')}`);
            return (
              <PlayerCardView
                key={card.cardId}
                card={card}
                badgeText={bonusTags.length ? bonusTags[0] : (card.playerId === season.iglPlayerId && !card.igl ? 'IGL' : undefined)}
                onCompare={toggleCompare}
              />
            );
          })}
        </div>
      </section>
    </div>
  );
}
