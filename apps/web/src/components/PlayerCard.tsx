import { applyImageFallback, cardPortraitUrl, PORTRAIT_FALLBACK_DATA_URI } from '../api';
import type { PlayerCard } from '../types';
import { IconCheck } from './Icons';

export type CardRevealState = 'hidden' | 'just-revealed' | 'revealed';

interface PlayerCardViewProps {
  card: PlayerCard;
  selected?: boolean;
  inspected?: boolean;
  dimmed?: boolean;
  badgeText?: string;
  revealState?: CardRevealState;
  onClick?: () => void;
}

export function PlayerCardView({
  card,
  selected = false,
  inspected = false,
  dimmed = false,
  badgeText,
  revealState = 'revealed',
  onClick,
}: PlayerCardViewProps) {
  const isImport = card.region !== 'CN';

  if (revealState === 'hidden') {
    const isHighTier = card.tier === '金' || card.tier === '钻';
    return (
      <button
        type="button"
        className={`mini-card mini-card-back ${isHighTier ? `hint-${card.tier}` : ''}`}
        onClick={onClick}
        aria-label="未翻开选手卡，点击立即揭晓"
      >
        <span className="card-back-dot" style={{ width: 20, height: 20, borderRadius: 7 }} />
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`mini-card tier-${card.tier} ${selected ? 'selected' : ''} ${inspected ? 'inspected' : ''} ${
        revealState === 'just-revealed' ? `reveal-pop reveal-${card.tier}` : ''
      }`}
      style={{ opacity: dimmed ? 0.48 : 1 }}
      onClick={onClick}
      aria-label={`${card.name} ${card.tier} ${card.rating}`}
    >
      {(card.tier === '钻' || card.tier === '金') && (
        <div className={`card-foil-sweep foil-${card.tier}`} aria-hidden="true" />
      )}
      <div className="mini-card-portrait">
        <img
          src={cardPortraitUrl(card)}
          alt={card.name}
          loading="lazy"
          onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
        />
        <span className={`mini-tier-dot tier-${card.tier}`}>{card.tier}</span>
        <span className="mini-rating-tag num">{card.rating}</span>
        {isImport && <span className="mini-import-pip">外</span>}
        {selected && (
          <span className="mini-selected-check" aria-hidden="true">
            <IconCheck size={11} strokeWidth={3} />
          </span>
        )}
        {!selected && badgeText && (
          <span className="mini-import-pip" style={{ left: 'auto', right: 3, background: 'var(--blue)', color: '#ffffff' }}>
            {badgeText}
          </span>
        )}
      </div>
      <div className="mini-card-footer">
        <span className="mini-card-name">{card.name}</span>
        <span className="mini-card-club-sub">{card.team}</span>
      </div>
    </button>
  );
}
