import { applyImageFallback, cardPortraitUrl, PORTRAIT_FALLBACK_DATA_URI } from '../api';
import { getAgentRole, ROLE_LABELS, type AgentRole, type PlayerCard } from '../types';
import { IconCheck } from './Icons';

const SHORT_ROLE_LABELS: Record<AgentRole, string> = {
  duelist: '决',
  controller: '控',
  initiator: '先',
  sentinel: '哨',
};

export type CardRevealState = 'hidden' | 'just-revealed' | 'revealed';

interface PlayerCardViewProps {
  card: PlayerCard;
  selected?: boolean;
  inspected?: boolean;
  dimmed?: boolean;
  badgeText?: string;
  revealState?: CardRevealState;
  manualFlipHint?: boolean;
  onClick?: () => void;
}

export function PlayerCardView({
  card,
  selected = false,
  inspected = false,
  dimmed = false,
  badgeText,
  revealState = 'revealed',
  manualFlipHint = false,
  onClick,
}: PlayerCardViewProps) {
  const isImport = card.region !== 'CN';
  const primaryAgent = card.agents[0] ?? '';
  const primaryRole: AgentRole | null = primaryAgent ? getAgentRole(primaryAgent) : null;

  if (revealState === 'hidden') {
    const isHighTier = card.tier === '金' || card.tier === '钻';
    return (
      <button
        type="button"
        className={`mini-card mini-card-back ${isHighTier ? `hint-${card.tier}` : ''} ${manualFlipHint ? 'manual-ready' : ''}`}
        onClick={onClick}
        aria-label={manualFlipHint ? '未翻开选手卡，点击单张翻牌' : '未翻开选手卡，点击立即揭晓'}
      >
        <div className="card-back-crest" aria-hidden="true">
          <span className="card-back-emblem">VCT</span>
          <span className="card-back-year">27</span>
        </div>
        {manualFlipHint && <span className="card-back-tap-hint">点击翻牌</span>}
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
      <span className={`card-top-rail tier-${card.tier}`} aria-hidden="true" />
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
        {isImport && (
          <span className="mini-import-pip" title={`${card.region} 精英外援`}>
            外
          </span>
        )}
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
        <div className="mini-card-meta-row">
          <span className="mini-card-club-sub">{card.team}</span>
          {primaryRole && (
            <span
              className={`mini-role-pip role-${primaryRole}`}
              title={`主定位：${ROLE_LABELS[primaryRole]}（${primaryAgent}）`}
            >
              {SHORT_ROLE_LABELS[primaryRole]}
            </span>
          )}
          {card.igl && (
            <span className="mini-igl-pip" title="自带场上指挥 (IGL)">
              IGL
            </span>
          )}
        </div>
      </div>
    </button>
  );
}
