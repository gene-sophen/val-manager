import { cardPortraitUrl } from '../api';
import type { PlayerCard } from '../types';

export type CardRevealState = 'hidden' | 'just-revealed' | 'revealed';

interface PlayerCardViewProps {
  card: PlayerCard;
  selected?: boolean;
  dimmed?: boolean;
  badgeText?: string;
  revealState?: CardRevealState;
  onClick?: () => void;
  onCompare?: (card: PlayerCard) => void;
}

export function PlayerCardView({
  card,
  selected = false,
  dimmed = false,
  badgeText,
  revealState = 'revealed',
  onClick,
  onCompare,
}: PlayerCardViewProps) {
  const isImport = card.region !== 'CN';

  if (revealState === 'hidden') {
    const isHighTier = card.tier === '金' || card.tier === '钻';
    return (
      <button
        type="button"
        className={`player-card player-card-back ${isHighTier ? `hint-${card.tier}` : ''}`}
        onClick={onClick}
        aria-label="未翻开选手卡，点击立即揭晓"
      >
        <div className="card-back-emblem">
          <span className="card-back-dot" />
          <strong>VAL 2027</strong>
          <span>{card.tier === '钻' ? '高能信号' : card.tier === '金' ? '金光闪现' : '待揭晓'}</span>
        </div>
      </button>
    );
  }

  return (
    <div
      className={`player-card tier-${card.tier} ${selected ? 'selected' : ''} ${
        revealState === 'just-revealed' ? `reveal-pop reveal-${card.tier}` : ''
      }`}
      style={{ opacity: dimmed ? 0.55 : 1 }}
    >
      {(card.tier === '钻' || card.tier === '金') && <div className={`card-foil-sweep foil-${card.tier}`} aria-hidden="true" />}

      <button
        type="button"
        onClick={onClick}
        style={{
          border: 0,
          background: 'transparent',
          padding: 0,
          textAlign: 'left',
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          position: 'relative',
          zIndex: 1,
        }}
      >
        <div className="player-card-top">
          <span className={`tier-chip tier-${card.tier}`}>
            {card.tier}
            {card.cut ? ` ${card.cut}` : ''}
          </span>
          {isImport ? (
            <span className="import-chip">{card.region} 外援</span>
          ) : (
            <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-muted)' }}>{card.team}</span>
          )}
        </div>

        <div className="player-portrait-box">
          <img
            src={cardPortraitUrl(card)}
            alt={card.name}
            loading="lazy"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.visibility = 'hidden';
            }}
          />
          <span className={`player-rating-pill num rating-${card.tier}`}>{card.rating}</span>
          {badgeText && (
            <span
              className="badge badge-blue"
              style={{ position: 'absolute', right: 6, bottom: 6, background: '#fff' }}
            >
              {badgeText}
            </span>
          )}
        </div>

        <div className="player-card-body">
          <div className="player-name-row">
            <span className="player-name">{card.name}</span>
            {card.igl && <span className="badge badge-cyan">IGL</span>}
          </div>
          <div className="player-stats-mini num">
            <span>枪 {card.AIM}</span>
            <span>协 {card.SYN}</span>
            <span>意 {card.SEN}</span>
          </div>
          <div className="player-agents-mini">{card.agents.slice(0, 3).join(' / ')}</div>
          {(card.moment || card.trait) && (
            <div
              className={`card-effect-ribbon ${card.tier === '钻' ? 'diamond' : 'gold'}`}
            >
              {card.moment ? `★ ${card.moment}` : `◆ ${card.trait}`}
            </div>
          )}
        </div>
      </button>

      {onCompare && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCompare(card);
          }}
          style={{
            border: 0,
            borderTop: '1.5px solid var(--border)',
            background: 'rgba(255, 255, 255, 0.72)',
            padding: '5px 8px',
            fontSize: 12,
            fontWeight: 800,
            color: 'var(--blue)',
            position: 'relative',
            zIndex: 1,
          }}
        >
          加入对比
        </button>
      )}
    </div>
  );
}
