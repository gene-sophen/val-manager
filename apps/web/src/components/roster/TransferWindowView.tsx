import { useEffect, useRef, useState } from 'react';
import { sfx } from '../../audio/sfx';
import { ROLE_LABELS, type AgentRole, type GeneratedPack, type PlayerCard, type SeasonView } from '../../types';
import { computeWaveRevealSchedule } from '../../utils/pack-reveal';
import { BottomSheet } from '../BottomSheet';
import { IconSparkle } from '../Icons';
import { PlayerCardView, type CardRevealState } from '../PlayerCard';
import { PlayerDetailSheet } from '../PlayerDetailSheet';
import { getRolesOfSquad } from './StarterDraftView';

interface TransferWindowViewProps {
  season: SeasonView;
  pack: GeneratedPack;
  busy: boolean;
  onConfirmTransfer: (cardIds: string[]) => Promise<void>;
}

export function TransferWindowView({
  season,
  pack,
  busy,
  onConfirmTransfer,
}: TransferWindowViewProps) {
  const [transferOpened, setTransferOpened] = useState(false);
  const [transferRoster, setTransferRoster] = useState<PlayerCard[]>(season.roster);
  const [incomingCandidate, setIncomingCandidate] = useState<PlayerCard | null>(null);
  const [detailSheetCard, setDetailSheetCard] = useState<PlayerCard | null>(null);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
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

  // Re-sync transferRoster whenever season.roster or transfer window changes
  const packSignature = `${season.id}:${season.stageIndex}:${pack.cards.map((c) => c.cardId).join(',')}`;
  useEffect(() => {
    setTransferRoster(season.roster);
    setIncomingCandidate(null);
    setTransferOpened(false);
    setRevealedIds({});
    setJustRevealedIds({});
    setWaveActive(false);
    clearRevealTimers();
  }, [packSignature, season.roster]);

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

  const importCount = transferRoster.filter((c) => c.region !== 'CN').length;
  const roles = getRolesOfSquad(transferRoster);
  const currentIds = new Set(season.roster.map((c) => c.cardId));
  const retainedCount = transferRoster.filter((c) => currentIds.has(c.cardId)).length;
  const valid =
    transferRoster.length === 5 &&
    importCount <= 2 &&
    new Set(transferRoster.map((c) => c.playerId)).size === 5;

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
              onClick={() => void onConfirmTransfer(transferRoster.map((c) => c.cardId))}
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
              style={{ minHeight: 44, padding: '4px 3px' }}
              onClick={() => (incomingCandidate ? replaceSlot(idx) : setDetailSheetCard(c))}
            >
              <span style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                {c.name}
              </span>
              <span className="num" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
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

      <BottomSheet
        open={Boolean(incomingCandidate)}
        onClose={() => setIncomingCandidate(null)}
        title={
          incomingCandidate
            ? `签约 ${incomingCandidate.name}（${incomingCandidate.tier}${incomingCandidate.rating}）替换谁？`
            : ''
        }
        closeLabel="取消"
        halfTransparent
      >
        {incomingCandidate && (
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
        )}
      </BottomSheet>

      {detailSheetCard && (
        <PlayerDetailSheet card={detailSheetCard} onClose={() => setDetailSheetCard(null)} />
      )}
    </div>
  );
}
