import { cardPortraitUrl } from '../api';
import type { PlayerCard } from '../types';

interface PlayerDetailSheetProps {
  card: PlayerCard;
  selected?: boolean;
  seasonalBuff?: { aimBonus: number; synBonus: number; senBonus: number; extraAgents: string[] };
  primaryActionLabel?: string;
  primaryActionDisabled?: boolean;
  onPrimaryAction?: () => void;
  onCompare?: (card: PlayerCard) => void;
  onClose: () => void;
}

export function PlayerDetailSheet({
  card,
  selected,
  seasonalBuff,
  primaryActionLabel,
  primaryActionDisabled,
  onPrimaryAction,
  onCompare,
  onClose,
}: PlayerDetailSheetProps) {
  const stats = [
    { label: '枪法', base: card.AIM, bonus: seasonalBuff?.aimBonus ?? 0, color: 'var(--blue)' },
    { label: '协同', base: card.SYN, bonus: seasonalBuff?.synBonus ?? 0, color: 'var(--green)' },
    { label: '意识', base: card.SEN, bonus: seasonalBuff?.senBonus ?? 0, color: 'var(--cyan)' },
  ];

  const extraAgents = seasonalBuff?.extraAgents ?? [];

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet-panel stack" style={{ gap: 12 }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', gap: 8 }}>
          <div className="row" style={{ gap: 10, flexWrap: 'nowrap', minWidth: 0, flex: 1 }}>
            <div
              style={{
                width: 68,
                height: 68,
                borderRadius: 14,
                overflow: 'hidden',
                border: `2px solid var(--tier-${
                  card.tier === '钻' ? 'diamond' : card.tier === '金' ? 'gold' : card.tier === '银' ? 'silver' : 'bronze'
                })`,
                background: 'var(--bg-subtle)',
                flexShrink: 0,
              }}
            >
              <img
                src={cardPortraitUrl(card)}
                alt={card.name}
                style={{ width: '100%', height: '100%', objectFit: card.tier === '钻' ? 'cover' : 'contain', objectPosition: 'center top' }}
              />
            </div>

            <div className="stack" style={{ gap: 4 }}>
              <div className="row" style={{ gap: 6 }}>
                <strong style={{ fontSize: 19 }}>{card.name}</strong>
                <span className={`tier-chip tier-${card.tier}`}>
                  {card.tier}
                  {card.cut ? ` ${card.cut}` : ''}
                </span>
                {card.igl && <span className="badge badge-cyan">IGL</span>}
              </div>
              <div className="row" style={{ gap: 6 }}>
                <span className="badge num">综评 {card.rating}</span>
                <span className={`badge ${card.region !== 'CN' ? 'badge-amber' : ''}`}>
                  {card.region !== 'CN' ? `${card.region} 外援` : 'CN 本土'} · {card.team}
                </span>
                {selected && <span className="badge badge-blue">当前已选</span>}
              </div>
            </div>
          </div>

          <button type="button" className="btn btn-sm" onClick={onClose}>
            关闭
          </button>
        </div>

        {/* 3D Stat Bars */}
        <div className="card-subtle stack" style={{ gap: 8 }}>
          {stats.map((s) => {
            const total = Math.min(100, s.base + s.bonus);
            return (
              <div key={s.label} className="row-between" style={{ gap: 10 }}>
                <span style={{ width: 34, fontSize: 13, fontWeight: 800, color: 'var(--ink-secondary)' }}>{s.label}</span>
                <div className="meter-track" style={{ flex: 1, height: 8 }}>
                  <div className="meter-fill" style={{ width: `${total}%`, background: s.color }} />
                </div>
                <strong className="num" style={{ width: 58, textAlign: 'right', fontSize: 13 }}>
                  {s.base}
                  {s.bonus > 0 && <span style={{ color: 'var(--green-lip)' }}>+{s.bonus}</span>}
                </strong>
              </div>
            );
          })}
        </div>

        {/* Agent Pool */}
        <div className="stack" style={{ gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-muted)' }}>擅长特工池</span>
          <div className="row" style={{ gap: 6 }}>
            {card.agents.map((a, idx) => (
              <span key={a} className={`badge ${idx === 0 && card.tier !== '铜' ? 'badge-green' : ''}`}>
                {a}
                {idx === 0 && card.tier !== '铜' ? ' ★招牌' : ''}
              </span>
            ))}
            {extraAgents.map((a) => (
              <span key={`ex-${a}`} className="badge badge-blue">
                {a} · 特训
              </span>
            ))}
          </div>
        </div>

        {/* Special Card Effect */}
        {(card.moment || card.trait) && (
          <div className={`attribution-banner ${card.tier === '钻' ? 'blue' : 'amber'}`}>
            <strong>{card.moment ? `★ 钻卡明星时刻 · ${card.moment}` : `◆ 金卡专属特性 · ${card.trait}`}</strong>
            <span>{card.moment ? '在关键对抗节点触发专属空间加成，放大局内上限。' : '满足特定局内条件时自动激活增益。'}</span>
          </div>
        )}

        {/* Actions */}
        <div className="row" style={{ gap: 8 }}>
          {onCompare && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onCompare(card);
                onClose();
              }}
            >
              加入对比
            </button>
          )}
          {onPrimaryAction && primaryActionLabel && (
            <button
              type="button"
              className={`btn ${selected ? 'btn-danger-soft' : 'btn-primary'}`}
              style={{ flex: 1 }}
              disabled={primaryActionDisabled}
              onClick={() => {
                onPrimaryAction();
                onClose();
              }}
            >
              {primaryActionLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
