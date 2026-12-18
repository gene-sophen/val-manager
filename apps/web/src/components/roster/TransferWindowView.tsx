import { useEffect, useMemo, useRef, useState } from 'react';
import { applyImageFallback, cardPortraitUrl, PORTRAIT_FALLBACK_DATA_URI } from '../../api';
import { sfx } from '../../audio/sfx';
import {
  ROLE_LABELS,
  type AgentRole,
  type CardTier,
  type GeneratedPack,
  type PlayerCard,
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

interface TransferWindowViewProps {
  season: SeasonView;
  pack: GeneratedPack;
  busy: boolean;
  onConfirmTransfer: (cardIds: string[]) => Promise<void>;
  onRerollTransfer?: () => Promise<void>;
}

export function TransferWindowView({
  season,
  pack,
  busy,
  onConfirmTransfer,
  onRerollTransfer,
}: TransferWindowViewProps) {
  const [transferOpened, setTransferOpened] = useState(false);
  const [flipMode, setFlipMode] = useState<'auto' | 'manual'>('auto');
  const [transferRoster, setTransferRoster] = useState<PlayerCard[]>(season.roster);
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

  const clearRevealTimers = () => {
    for (const id of revealTimersRef.current) window.clearTimeout(id);
    revealTimersRef.current = [];
  };

  useEffect(() => {
    return () => clearRevealTimers();
  }, []);

  const packSignature = `${season.id}:${season.stageIndex}:${pack.cards.map((c) => c.cardId).join(',')}`;
  useEffect(() => {
    setTransferRoster(season.roster);
    setIncomingCandidate(null);
    setTransferOpened(false);
    setRevealedIds({});
    setJustRevealedIds({});
    setWalkoutQueue([]);
    setSigningCelebration(null);
    clearRevealTimers();
  }, [packSignature, season.roster]);

  const revealAllInstant = (cards: PlayerCard[]) => {
    clearRevealTimers();
    setWalkoutQueue([]);
    setRevealedIds((prev) => {
      const next = { ...prev };
      for (const c of cards) next[c.cardId] = true;
      return next;
    });
    setJustRevealedIds({});
  };

  const startWaveReveal = (cards: PlayerCard[]) => {
    clearRevealTimers();
    const schedule = computeWaveRevealSchedule(cards);
    const spots = pickSpotlightIds(cards);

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
  };

  const flipSingleCard = (card: PlayerCard) => {
    const spots = pickSpotlightIds(pack.cards);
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

  const getRevealState = (cardId: string): CardRevealState => {
    if (!revealedIds[cardId]) return 'hidden';
    return justRevealedIds[cardId] ? 'just-revealed' : 'revealed';
  };

  const importCount = transferRoster.filter((c) => c.region !== 'CN').length;
  const roles = getRolesOfSquad(transferRoster);
  const currentIds = useMemo(() => new Set(season.roster.map((c) => c.cardId)), [season.roster]);
  const retainedCount = transferRoster.filter((c) => currentIds.has(c.cardId)).length;
  const swappedCount = 5 - retainedCount;
  const maxSwaps = pack.maxSwaps ?? 2;
  const rerollsLeft = season.transferRerollsLeft ?? 0;
  const packKind = pack.kind === 'summit' ? 'summit' : 'enhanced';
  const highestTier: CardTier = pack.highestTier ?? computePeakTier(pack.cards);
  const allRevealed = transferOpened && pack.cards.every((c) => revealedIds[c.cardId]);

  const valid =
    transferRoster.length === 5 &&
    importCount <= 2 &&
    swappedCount <= maxSwaps &&
    new Set(transferRoster.map((c) => c.playerId)).size === 5;

  const replaceSlot = (slotIdx: number) => {
    if (!incomingCandidate) return;
    const replaced = transferRoster[slotIdx] ?? null;
    const isReplacingOriginal = currentIds.has(replaced?.cardId ?? '');
    if (isReplacingOriginal && swappedCount >= maxSwaps) {
      return;
    }
    const next = transferRoster.slice();
    next[slotIdx] = incomingCandidate;
    setTransferRoster(next);
    setSigningCelebration({ incoming: incomingCandidate, replaced });
    setIncomingCandidate(null);
  };

  return (
    <div className="stack">
      {signingCelebration && (
        <OfficialSigningBanner
          clubId={season.clubId}
          incoming={signingCelebration.incoming}
          replaced={signingCelebration.replaced}
          onClose={() => setSigningCelebration(null)}
        />
      )}

      <section className="sticky-slots-bar stack" style={{ gap: 7 }}>
        <div className="row-between" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <strong style={{ fontSize: 14, whiteSpace: 'nowrap' }}>
            转会换人 {swappedCount}/{maxSwaps}
          </strong>
          <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            {swappedCount > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setTransferRoster(season.roster);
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
              disabled={busy || !valid}
              onClick={() => void onConfirmTransfer(transferRoster.map((c) => c.cardId))}
            >
              确认名单
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
          <span className={`badge ${importCount > 2 ? 'badge-red' : 'badge-amber'} num`}>外援 {importCount}/2</span>
          <span className={`badge ${swappedCount >= maxSwaps ? 'badge-amber' : 'badge-blue'} num`}>
            留队 {retainedCount}/5 · 限换 {maxSwaps} 人
          </span>
          {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
            <span key={r} className={`badge ${roles.has(r) ? 'badge-green' : ''}`} style={{ padding: '2px 7px' }}>
              {ROLE_LABELS[r]}
            </span>
          ))}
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
                {incomingCandidate ? '点此替换' : `${c.tier} ${c.rating}`}
              </span>
            </button>
          ))}
        </div>

        {retainedCount < 5 && (
          <div className="feedback-note tone-amber" style={{ fontSize: 12 }}>
            <strong>留队 {retainedCount}/5 · 羁绊与熟练提示</strong>
            <span>每更换 1 人，队伍羁绊与战术熟练将按留队比例小幅折损，建议结合备战团建补回。</span>
          </div>
        )}
      </section>

      {!transferOpened ? (
        <PackFoilEnvelope
          key={packSignature}
          kind={packKind}
          packBadge={`${pack.cards.length} 名候选人`}
          actionLabel={`撕开${packKind === 'summit' ? '巅峰冲冠包' : '强化转会包'}（${flipMode === 'auto' ? '波浪揭晓' : '手动搓牌'}）`}
          onRipComplete={() => {
            setTransferOpened(true);
            sfx.playRarityTeaser(highestTier);
            if (flipMode === 'auto') startWaveReveal(pack.cards);
          }}
          extraControls={
            <div className="segmented" role="group" aria-label="翻牌模式">
              <button type="button" aria-pressed={flipMode === 'auto'} onClick={() => setFlipMode('auto')}>
                自动波浪翻牌
              </button>
              <button type="button" aria-pressed={flipMode === 'manual'} onClick={() => setFlipMode('manual')}>
                手动逐张搓牌
              </button>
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

          {/* Earned Masters Finalist Reroll Banner */}
          {rerollsLeft > 0 && onRerollTransfer && (
            <div className="attribution-banner amber row-between" style={{ padding: '8px 12px', gap: 8 }}>
              <div className="stack" style={{ gap: 2 }}>
                <strong>大师赛前二奖励 · 免费刷新转会池 ({rerollsLeft} 次)</strong>
                <span style={{ fontSize: 12 }}>若对当前 8 人池不满意，可一键重抽整包（重抽后将还原未确认的试换）</span>
              </div>
              <button
                type="button"
                className="btn btn-amber btn-sm"
                disabled={busy}
                onClick={() => void onRerollTransfer()}
              >
                免费刷新
              </button>
            </div>
          )}

          <div className={pack.cards.length <= 8 ? 'card-grid-pack-4' : 'card-grid-browse-3'}>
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
        </section>
      )}

      <WalkoutSpotlight
        card={walkoutQueue[0] ?? null}
        onDismiss={() => setWalkoutQueue((prev) => prev.slice(1))}
      />

      <BottomSheet
        open={Boolean(incomingCandidate)}
        onClose={() => setIncomingCandidate(null)}
        title={
          incomingCandidate
            ? `签约 ${incomingCandidate.name}（${incomingCandidate.tier} ${incomingCandidate.rating}）替换谁？`
            : ''
        }
        closeLabel="取消"
        halfTransparent
      >
        {incomingCandidate && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="card-subtle stack" style={{ gap: 8, padding: 10 }}>
              <div className="row" style={{ gap: 10, flexWrap: 'nowrap', alignItems: 'center' }}>
                <div
                  style={{
                    width: 54,
                    height: 54,
                    borderRadius: 12,
                    overflow: 'hidden',
                    border: `2px solid var(--tier-${
                      incomingCandidate.tier === '钻'
                        ? 'diamond'
                        : incomingCandidate.tier === '金'
                          ? 'gold'
                          : incomingCandidate.tier === '银'
                            ? 'silver'
                            : 'bronze'
                    })`,
                    background: 'var(--bg-canvas)',
                    flexShrink: 0,
                  }}
                >
                  <img
                    src={cardPortraitUrl(incomingCandidate)}
                    alt={incomingCandidate.name}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: incomingCandidate.tier === '钻' ? 'cover' : 'contain',
                      objectPosition: 'center top',
                    }}
                    onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
                  />
                </div>
                <div className="stack" style={{ gap: 4, minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 15 }}>{incomingCandidate.name}</strong>
                    <span className={`tier-chip tier-${incomingCandidate.tier}`}>
                      {incomingCandidate.tier}
                      {incomingCandidate.cut ? ` ${incomingCandidate.cut}` : ''}
                    </span>
                    <span className="badge badge-blue num">综评 {incomingCandidate.rating}</span>
                    {incomingCandidate.igl && <span className="badge badge-cyan">IGL</span>}
                  </div>
                  <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                    <span className={`badge ${incomingCandidate.region !== 'CN' ? 'badge-amber' : ''}`}>
                      {incomingCandidate.region !== 'CN' ? `${incomingCandidate.region} 精英外援` : 'CN 本土'} · {incomingCandidate.team}
                    </span>
                    {(incomingCandidate.moment || incomingCandidate.trait) && (
                      <span className={`badge ${incomingCandidate.tier === '钻' ? 'badge-cyan' : 'badge-amber'}`}>
                        {incomingCandidate.moment ? `★ ${incomingCandidate.moment}` : `◆ ${incomingCandidate.trait}`}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div
                className="num"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: 6,
                }}
              >
                <div className="kpi-stat-card" style={{ padding: '5px 4px', textAlign: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>枪法</span>
                  <strong style={{ fontSize: 14, color: 'var(--blue)' }}>{incomingCandidate.AIM}</strong>
                </div>
                <div className="kpi-stat-card" style={{ padding: '5px 4px', textAlign: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>协同</span>
                  <strong style={{ fontSize: 14, color: 'var(--green-lip)' }}>{incomingCandidate.SYN}</strong>
                </div>
                <div className="kpi-stat-card" style={{ padding: '5px 4px', textAlign: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>意识</span>
                  <strong style={{ fontSize: 14, color: 'var(--cyan-lip)' }}>{incomingCandidate.SEN}</strong>
                </div>
              </div>

              <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-muted)' }}>特工池：</span>
                {incomingCandidate.agents.map((a, i) => (
                  <span key={a} className={`badge ${i === 0 && incomingCandidate.tier !== '铜' ? 'badge-green' : ''}`}>
                    {a}
                    {i === 0 && incomingCandidate.tier !== '铜' ? ' ★' : ''}
                  </span>
                ))}
              </div>
            </div>

            <div className="feedback-note tone-amber">
              <strong>当前已换 {swappedCount}/{maxSwaps} 人 · 羁绊留队机制说明</strong>
              <span>单次转会窗最多更换 {maxSwaps} 人；每更换 1 人，羁绊与熟练按留队比例微调。</span>
            </div>

            <div className="stack" style={{ gap: 6 }}>
              {transferRoster.map((starter, idx) => {
                const diff = incomingCandidate.rating - starter.rating;
                const nextImports =
                  transferRoster.filter((c, i) => i !== idx && c.region !== 'CN').length +
                  (incomingCandidate.region !== 'CN' ? 1 : 0);
                const projectedRetained = transferRoster.filter(
                  (c, i) => (i === idx ? currentIds.has(incomingCandidate.cardId) : currentIds.has(c.cardId))
                ).length;
                const overSwapCap = 5 - projectedRetained > maxSwaps;
                return (
                  <button
                    key={starter.cardId}
                    type="button"
                    className="btn row-between"
                    style={{ width: '100%', padding: '8px 12px' }}
                    disabled={nextImports > 2 || overSwapCap}
                    onClick={() => replaceSlot(idx)}
                  >
                    <div className="stack" style={{ gap: 1, textAlign: 'left' }}>
                      <span>
                        替换 {starter.name}（{starter.tier} {starter.rating}）
                      </span>
                      <span className="num" style={{ fontSize: 11, color: 'var(--ink-muted)', fontWeight: 700 }}>
                        替换后留队 {projectedRetained}/5
                      </span>
                    </div>
                    <span
                      className={`badge num ${
                        nextImports > 2 || overSwapCap ? 'badge-red' : diff >= 0 ? 'badge-green' : 'badge-amber'
                      }`}
                    >
                      {nextImports > 2 ? '超外援' : overSwapCap ? `已达限换${maxSwaps}人` : `总评 ${diff >= 0 ? `+${diff}` : diff}`}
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
