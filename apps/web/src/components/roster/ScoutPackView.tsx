import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyImageFallback, cardPortraitUrl, PORTRAIT_FALLBACK_DATA_URI } from '../../api';
import { sfx } from '../../audio/sfx';
import {
  ROLE_LABELS,
  type AgentRole,
  type CardTier,
  type PendingScoutPack,
  type PlayerCard,
  type ScoutFocus,
  type SeasonView,
} from '../../types';
import { computeWaveRevealSchedule } from '../../utils/pack-reveal';
import { BottomSheet } from '../BottomSheet';
import { PlayerCardView, type CardRevealState } from '../PlayerCard';
import { PlayerDetailSheet } from '../PlayerDetailSheet';
import {
  OfficialSigningBanner,
  PackFoilEnvelope,
  PackTeaserBar,
  WalkoutSpotlight,
} from './PackOpeningStage';
import { getRolesOfSquad } from './StarterDraftView';

const SCOUT_FOCUS_OPTIONS: ReadonlyArray<{ id: ScoutFocus; label: string; hint: string }> = [
  { id: 'any', label: '综合寻星', hint: '全位置均衡' },
  { id: 'duelist', label: '决斗专精', hint: '强火力突破' },
  { id: 'controller', label: '控场专精', hint: '烟位补强' },
  { id: 'initiator', label: '先锋专精', hint: '信息与闪光' },
  { id: 'sentinel', label: '哨位专精', hint: '守点与断后' },
  { id: 'import', label: '精英外援', hint: '洋爹 0 铜池' },
];

function computePeakTier(cards: PlayerCard[]): CardTier {
  if (cards.some((c) => c.tier === '钻')) return '钻';
  if (cards.some((c) => c.tier === '金')) return '金';
  if (cards.some((c) => c.tier === '银')) return '银';
  return '铜';
}

function pickSpotlightCardIds(cards: PlayerCard[]): Set<string> {
  const diamonds = cards.filter((c) => c.tier === '钻');
  if (diamonds.length > 0) return new Set(diamonds.map((c) => c.cardId));
  const topGold = cards.filter((c) => c.tier === '金').sort((a, b) => b.rating - a.rating)[0];
  return topGold ? new Set([topGold.cardId]) : new Set();
}

interface ScoutPackViewProps {
  season: SeasonView;
  pendingScout: PendingScoutPack;
  busy: boolean;
  onOpenScout: (focus: ScoutFocus) => Promise<void>;
  onResolveScout: (payload: { cardIds?: string[]; skip?: boolean }) => Promise<void>;
}

export function ScoutPackView({
  season,
  pendingScout,
  busy,
  onOpenScout,
  onResolveScout,
}: ScoutPackViewProps) {
  const [focus, setFocus] = useState<ScoutFocus>(pendingScout.focus ?? 'any');
  const [flipMode, setFlipMode] = useState<'auto' | 'manual'>('auto');
  const [scoutRoster, setScoutRoster] = useState<PlayerCard[]>(season.roster);
  const [incomingCandidate, setIncomingCandidate] = useState<PlayerCard | null>(null);
  const [detailSheetCard, setDetailSheetCard] = useState<PlayerCard | null>(null);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [justRevealedIds, setJustRevealedIds] = useState<Record<string, boolean>>({});
  const [walkoutQueue, setWalkoutQueue] = useState<PlayerCard[]>([]);
  const [signingCelebration, setSigningCelebration] = useState<{
    incoming: PlayerCard;
    replaced: PlayerCard | null;
  } | null>(null);

  const revealTimersRef = useRef<number[]>([]);
  const lastOpenedPackSigRef = useRef<string>('');

  const clearRevealTimers = () => {
    for (const id of revealTimersRef.current) window.clearTimeout(id);
    revealTimersRef.current = [];
  };

  useEffect(() => () => clearRevealTimers(), []);

  const pack = pendingScout.pack;
  const packSig = pack ? `${pendingScout.stageIndex}:${pack.cards.map((c) => c.cardId).join(',')}` : '';
  const spotlightIds = useMemo(() => (pack ? pickSpotlightCardIds(pack.cards) : new Set<string>()), [pack]);

  const revealAllInstant = useCallback((cards: PlayerCard[]) => {
    clearRevealTimers();
    setWalkoutQueue([]);
    setRevealedIds((prev) => {
      const next = { ...prev };
      for (const c of cards) next[c.cardId] = true;
      return next;
    });
    setJustRevealedIds({});
  }, []);

  const startWaveReveal = useCallback(
    (cards: PlayerCard[]) => {
      clearRevealTimers();
      const schedule = computeWaveRevealSchedule(cards);
      const spots = pickSpotlightCardIds(cards);
      const queuedWalkouts: PlayerCard[] = [];

      for (const step of schedule) {
        const card = cards.find((c) => c.cardId === step.cardId);
        const t1 = window.setTimeout(() => {
          setRevealedIds((prev) => ({ ...prev, [step.cardId]: true }));
          setJustRevealedIds((prev) => ({ ...prev, [step.cardId]: true }));
          sfx.playCardFlip(step.tier);
          if (card && spots.has(card.cardId)) {
            queuedWalkouts.push(card);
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
    },
    []
  );

  // Trigger wave reveal automatically when pack first appears from server
  useEffect(() => {
    if (!pack || !packSig || lastOpenedPackSigRef.current === packSig) return;
    lastOpenedPackSigRef.current = packSig;
    setScoutRoster(season.roster);
    const highest = pack.highestTier ?? computePeakTier(pack.cards);
    sfx.playRarityTeaser(highest);
    if (flipMode === 'auto') {
      startWaveReveal(pack.cards);
    }
  }, [pack, packSig, flipMode, season.roster, startWaveReveal]);

  const flipSingleCard = (card: PlayerCard) => {
    setRevealedIds((prev) => ({ ...prev, [card.cardId]: true }));
    setJustRevealedIds((prev) => ({ ...prev, [card.cardId]: true }));
    sfx.playCardFlip(card.tier);
    if (spotlightIds.has(card.cardId)) {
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

  const currentIds = useMemo(() => new Set(season.roster.map((c) => c.cardId)), [season.roster]);
  const retainedCount = scoutRoster.filter((c) => currentIds.has(c.cardId)).length;
  const swappedCount = 5 - retainedCount;
  const maxSwaps = pack?.maxSwaps ?? 1;
  const importCount = scoutRoster.filter((c) => c.region !== 'CN').length;
  const roles = getRolesOfSquad(scoutRoster);
  const valid =
    scoutRoster.length === 5 &&
    importCount <= 2 &&
    swappedCount <= maxSwaps &&
    new Set(scoutRoster.map((c) => c.playerId)).size === 5;

  const replaceSlot = (slotIdx: number) => {
    if (!incomingCandidate) return;
    const replaced = scoutRoster[slotIdx] ?? null;
    // Enforce single-swap ergonomics: if user already swapped another slot, restore base roster first
    const base = swappedCount >= maxSwaps && currentIds.has(scoutRoster[slotIdx]?.cardId ?? '')
      ? season.roster.slice()
      : scoutRoster.slice();
    base[slotIdx] = incomingCandidate;
    setScoutRoster(base);
    setSigningCelebration({ incoming: incomingCandidate, replaced });
    setIncomingCandidate(null);
  };

  const allRevealed = Boolean(pack && pack.cards.every((c) => revealedIds[c.cardId]));
  const highestTier: CardTier = pack ? (pack.highestTier ?? computePeakTier(pack.cards)) : '银';

  return (
    <div className="stack">
      <div className="attribution-banner green" style={{ padding: '8px 12px' }}>
        <strong>{pendingScout.stageName} 赛后球探试训包（免费 3 选 1）</strong>
        <span>可指定 1 个聚焦方向拆开 3 名候选人，最多签换 {maxSwaps} 人微调短板，或保留原阵维持 100% 羁绊。</span>
      </div>

      {signingCelebration && (
        <OfficialSigningBanner
          clubId={season.clubId}
          incoming={signingCelebration.incoming}
          replaced={signingCelebration.replaced}
          onClose={() => setSigningCelebration(null)}
        />
      )}

      {/* Sticky 5-Slot Roster Strip */}
      <section className="sticky-slots-bar stack" style={{ gap: 7 }}>
        <div className="row-between" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <strong style={{ fontSize: 14, whiteSpace: 'nowrap' }}>
            球探签换 {swappedCount}/{maxSwaps}
          </strong>
          <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            {swappedCount > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setScoutRoster(season.roster);
                  setIncomingCandidate(null);
                  setSigningCelebration(null);
                }}
              >
                还原
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || (Boolean(pack) && !valid)}
              onClick={() =>
                void onResolveScout(
                  !pack || swappedCount === 0
                    ? { skip: true }
                    : { cardIds: scoutRoster.map((c) => c.cardId) }
                )
              }
            >
              {!pack ? '跳过本包' : swappedCount === 0 ? '保持原阵' : '确认签约'}
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
          <span className={`badge ${importCount > 2 ? 'badge-red' : 'badge-amber'} num`}>外援 {importCount}/2</span>
          <span className={`badge ${swappedCount > 0 ? 'badge-green' : 'badge-blue'} num`}>
            留队 {retainedCount}/5
          </span>
          {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
            <span key={r} className={`badge ${roles.has(r) ? 'badge-green' : ''}`} style={{ padding: '2px 7px' }}>
              {ROLE_LABELS[r]}
            </span>
          ))}
        </div>

        <div className="slots-strip">
          {scoutRoster.map((c, idx) => (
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
                {incomingCandidate ? '点此替换' : `${c.tier} ${c.rating}`}
              </span>
            </button>
          ))}
        </div>
      </section>

      {!pack ? (
        <PackFoilEnvelope
          kind="scout"
          disabled={busy}
          actionLabel={`撕开球探包（${SCOUT_FOCUS_OPTIONS.find((o) => o.id === focus)?.label ?? '综合寻星'}）`}
          onRipComplete={() => void onOpenScout(focus)}
          extraControls={
            <div className="stack" style={{ width: '100%', maxWidth: 336, gap: 6 }}>
              <div className="row-between">
                <strong style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>选择本包球探聚焦方向：</strong>
                <span style={{ fontSize: 11, color: 'var(--ink-muted)', fontWeight: 700 }}>撕封后锁定</span>
              </div>
              <div className="scout-focus-grid" role="radiogroup" aria-label="球探聚焦方向">
                {SCOUT_FOCUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={focus === opt.id}
                    className={`scout-focus-btn ${focus === opt.id ? 'active' : ''}`}
                    onClick={() => {
                      sfx.playUiTap();
                      setFocus(opt.id);
                    }}
                  >
                    <span>{opt.label}</span>
                    <small>{opt.hint}</small>
                  </button>
                ))}
              </div>
            </div>
          }
        />
      ) : (
        <section className="stack" style={{ gap: 10 }}>
          <PackTeaserBar
            highestTier={highestTier}
            flipMode={flipMode}
            onToggleFlipMode={(nextMode) => {
              setFlipMode(nextMode);
              if (nextMode === 'auto') {
                const unrevealed = pack.cards.filter((c) => !revealedIds[c.cardId]);
                if (unrevealed.length) startWaveReveal(unrevealed);
              } else {
                clearRevealTimers();
              }
            }}
            allRevealed={allRevealed}
            onRevealAll={() => revealAllInstant(pack.cards)}
          />

          <div className="card-grid-scout-3">
            {pack.cards.map((card) => {
              const alreadyIn = scoutRoster.some((r) => r.playerId === card.playerId);
              const rState: CardRevealState = !revealedIds[card.cardId]
                ? 'hidden'
                : justRevealedIds[card.cardId]
                  ? 'just-revealed'
                  : 'revealed';
              return (
                <PlayerCardView
                  key={card.cardId}
                  card={card}
                  selected={incomingCandidate?.cardId === card.cardId || alreadyIn}
                  badgeText={alreadyIn ? '已签' : undefined}
                  revealState={rState}
                  manualFlipHint={flipMode === 'manual' && rState === 'hidden'}
                  onClick={() => {
                    if (rState === 'hidden') {
                      if (flipMode === 'manual') flipSingleCard(card);
                      else revealAllInstant(pack.cards);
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

          {allRevealed && swappedCount === 0 && (
            <div style={{ textAlign: 'center', fontSize: 12, fontWeight: 700, color: 'var(--ink-muted)' }}>
              点击任意候选卡即可试签替换 1 名首发，或点右上「保持原阵」跳过
            </div>
          )}
        </section>
      )}

      <WalkoutSpotlight
        card={walkoutQueue[0] ?? null}
        onDismiss={() => setWalkoutQueue((prev) => prev.slice(1))}
      />

      {/* Swap Candidate Sheet */}
      <BottomSheet
        open={Boolean(incomingCandidate)}
        onClose={() => setIncomingCandidate(null)}
        title={
          incomingCandidate
            ? `试训签约 ${incomingCandidate.name}（${incomingCandidate.tier} ${incomingCandidate.rating}）替换谁？`
            : ''
        }
        closeLabel="取消"
        halfTransparent
      >
        {incomingCandidate && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="card-subtle stack" style={{ gap: 8, padding: 10 }}>
              <div className="row" style={{ gap: 10, flexWrap: 'nowrap', alignItems: 'center' }}>
                <div className="inspector-avatar" style={{ width: 50, height: 50 }}>
                  <img
                    src={cardPortraitUrl(incomingCandidate)}
                    alt={incomingCandidate.name}
                    onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
                  />
                </div>
                <div className="stack" style={{ gap: 3, minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 15 }}>{incomingCandidate.name}</strong>
                    <span className={`tier-chip tier-${incomingCandidate.tier}`}>
                      {incomingCandidate.tier} {incomingCandidate.rating}
                    </span>
                    {incomingCandidate.igl && <span className="badge badge-cyan">IGL</span>}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', fontWeight: 700 }}>
                    {incomingCandidate.region !== 'CN' ? `${incomingCandidate.region} 精英外援` : 'CN 本土'} · {incomingCandidate.team} · 枪{incomingCandidate.AIM} 协{incomingCandidate.SYN} 意{incomingCandidate.SEN}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    特工：{incomingCandidate.agents.join(' / ')}
                    {incomingCandidate.moment
                      ? ` · ★${incomingCandidate.moment}`
                      : incomingCandidate.trait
                        ? ` · ◆${incomingCandidate.trait}`
                        : ''}
                  </div>
                </div>
              </div>
            </div>

            <div className="stack" style={{ gap: 6 }}>
              {season.roster.map((starter, idx) => {
                const diff = incomingCandidate.rating - starter.rating;
                const nextImports =
                  season.roster.filter((c, i) => i !== idx && c.region !== 'CN').length +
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
                      替换 {starter.name}（{starter.tier} {starter.rating}）
                    </span>
                    <span className={`badge num ${nextImports > 2 ? 'badge-red' : diff >= 0 ? 'badge-green' : 'badge-amber'}`}>
                      {nextImports > 2 ? '超外援' : `总评 ${diff >= 0 ? `+${diff}` : diff}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </BottomSheet>

      {detailSheetCard && (
        <PlayerDetailSheet card={detailSheetCard} onClose={() => setDetailSheetCard(null)} />
      )}
    </div>
  );
}
