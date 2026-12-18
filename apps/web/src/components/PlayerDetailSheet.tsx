import { applyImageFallback, cardPortraitUrl, PORTRAIT_FALLBACK_DATA_URI } from '../api';
import { DIAMOND_MOMENT_RULES, GOLD_TRAIT_RULES, type PlayerCard } from '../types';
import { BottomSheet } from './BottomSheet';

const GOLD_TRAIT_CONDITION_LABELS: Record<string, string> = {
  opening: '首杀对枪',
  rush: '爆弹强攻',
  multikill: '单局多杀',
  'match-point': '赛点关键局',
  clutch: '残局以少打多',
  combo: '道具协同配合',
  trade: '跟枪补杀',
  'loss-streak': '连败止血局',
  ambush: '绕后设伏',
  defense: '防守阵地战',
  information: '控图信息战',
};

function formatGoldTraitDescription(traitName: string): string {
  const rule = GOLD_TRAIT_RULES[traitName];
  if (!rule) return '满足局内特定战术节点时自动激活属性增益。';
  const conditionText = GOLD_TRAIT_CONDITION_LABELS[rule.condition] ?? rule.condition;
  const buffs: string[] = [];
  if (rule.buff.aim) buffs.push(`枪法 +${rule.buff.aim}`);
  if (rule.buff.syn) buffs.push(`协同 +${rule.buff.syn}`);
  if (rule.buff.sen) buffs.push(`意识 +${rule.buff.sen}`);
  return `触发条件：${conditionText} · 增益：${buffs.length > 0 ? buffs.join('、') : '核心战力强化'}`;
}

function findDiamondMomentRule(card: PlayerCard) {
  if (!card.moment && card.tier !== '钻') return null;
  const cutText = String(card.cut ?? '');
  return (
    DIAMOND_MOMENT_RULES.find(
      (r) =>
        (card.moment && r.moment === card.moment) ||
        (r.name.toLowerCase() === card.name.toLowerCase() &&
          (r.cut === card.cut || (cutText.length > 0 && cutText.includes(r.cut))))
    ) ??
    DIAMOND_MOMENT_RULES.find((r) => r.name.toLowerCase() === card.name.toLowerCase()) ??
    null
  );
}

interface PlayerDetailSheetProps {
  card: PlayerCard;
  selected?: boolean;
  statusLabel?: string;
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
  statusLabel,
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
  const resolvedStatusLabel = statusLabel ?? (selected ? '当前已选' : null);
  const momentRule = findDiamondMomentRule(card);
  const resolvedTraitName = card.trait ?? momentRule?.trait ?? null;
  const hasGoldTrait = Boolean(resolvedTraitName && GOLD_TRAIT_RULES[resolvedTraitName]);

  const headerSlot = (
    <div className="row" style={{ gap: 10, flexWrap: 'nowrap', minWidth: 0 }}>
      <div
        style={{
          width: 64,
          height: 64,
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
          onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
        />
      </div>

      <div className="stack" style={{ gap: 4, minWidth: 0 }}>
        <div className="row" style={{ gap: 6 }}>
          <strong style={{ fontSize: 18 }}>{card.name}</strong>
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
          {resolvedStatusLabel && <span className="badge badge-blue">{resolvedStatusLabel}</span>}
        </div>
      </div>
    </div>
  );

  return (
    <BottomSheet open onClose={onClose} titleSlot={headerSlot} closeLabel="关闭">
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
      {(card.moment || momentRule || resolvedTraitName) && (
        <div className="stack" style={{ gap: 6 }}>
          {(card.moment || momentRule) && (
            <div className="attribution-banner blue">
              <strong>★ 钻卡明星时刻 · {card.moment ?? momentRule?.moment}</strong>
              <span>
                {momentRule?.description ?? '在关键对抗节点触发专属空间加成，放大局内上限。'}
              </span>
            </div>
          )}
          {resolvedTraitName && (hasGoldTrait || !card.moment) && (
            <div className="attribution-banner amber">
              <strong>
                {card.tier === '钻' ? `◆ 附带专属特性 · ${resolvedTraitName}` : `◆ 金卡专属特性 · ${resolvedTraitName}`}
              </strong>
              <span>{formatGoldTraitDescription(resolvedTraitName)}</span>
            </div>
          )}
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
    </BottomSheet>
  );
}
