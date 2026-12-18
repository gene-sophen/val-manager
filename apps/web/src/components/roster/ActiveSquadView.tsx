import { useMemo, useState } from 'react';
import { ROLE_LABELS, type AgentRole, type PlayerCard, type PlayerMomentumTag, type SeasonView } from '../../types';
import { PlayerCardView } from '../PlayerCard';
import { PlayerDetailSheet } from '../PlayerDetailSheet';
import { getRolesOfSquad } from './StarterDraftView';

interface ActiveSquadViewProps {
  season: SeasonView;
}

function getMomentumBadgeClass(tone: PlayerMomentumTag['tone']): string {
  if (tone === 'hot') return 'badge-amber';
  if (tone === 'new') return 'badge-cyan';
  if (tone === 'reunion') return 'badge-green';
  return 'badge-blue';
}

function formatSeasonalStatBonus(buff?: { aimBonus: number; synBonus: number; senBonus: number }): string | null {
  if (!buff) return null;
  const parts: string[] = [];
  if (buff.aimBonus > 0) parts.push(`枪法+${buff.aimBonus}`);
  if (buff.synBonus > 0) parts.push(`协同+${buff.synBonus}`);
  if (buff.senBonus > 0) parts.push(`意识+${buff.senBonus}`);
  return parts.length > 0 ? `特训 ${parts.join(' ')}` : null;
}

export function ActiveSquadView({ season }: ActiveSquadViewProps) {
  const [detailSheetCard, setDetailSheetCard] = useState<PlayerCard | null>(null);
  const activeRoles = useMemo(() => getRolesOfSquad(season.roster), [season.roster]);
  const activeImports = useMemo(
    () => season.roster.filter((c) => c.region !== 'CN').length,
    [season.roster]
  );
  const momentumByPlayer = useMemo(() => {
    const map = new Map<string, PlayerMomentumTag[]>();
    for (const tag of season.playerMomentum ?? []) {
      const arr = map.get(tag.playerId) ?? [];
      arr.push(tag);
      map.set(tag.playerId, arr);
    }
    return map;
  }, [season.playerMomentum]);

  return (
    <div className="stack">
      <section className="card stack" style={{ gap: 10 }}>
        <div className="row-between" style={{ gap: 6 }}>
          <strong style={{ fontSize: 15 }}>{season.clubId} 首发阵容</strong>
          <div className="row num" style={{ gap: 5 }}>
            <span className="badge badge-blue">羁绊 {Math.round(season.team.羁绊)}</span>
            <span className="badge badge-blue">熟练 {Math.round(season.team.熟练)}</span>
            <span className="badge badge-green">状态 {Math.round(season.team.状态)}</span>
          </div>
        </div>

        <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
          <span className="badge badge-amber num">外援 {activeImports}/2</span>
          {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
            <span key={r} className={`badge ${activeRoles.has(r) ? 'badge-green' : ''}`} style={{ padding: '2px 7px' }}>
              {ROLE_LABELS[r]}
            </span>
          ))}
        </div>

        <div className="card-grid-compact-5">
          {season.roster.map((card) => {
            const isActiveIgl = season.iglPlayerId === card.playerId;
            return (
              <PlayerCardView
                key={card.cardId}
                card={card}
                badgeText={isActiveIgl ? 'IGL' : undefined}
                onClick={() => setDetailSheetCard(card)}
              />
            );
          })}
        </div>

        {/* Readable Per-Player Role, IGL & Seasonal Training Status List */}
        <div className="stack" style={{ gap: 6 }}>
          {season.roster.map((card) => {
            const isActiveIgl = season.iglPlayerId === card.playerId;
            const buff = season.seasonalBuffs?.[card.playerId];
            const statBonusText = formatSeasonalStatBonus(buff);
            const extraAgents = buff?.extraAgents ?? [];
            const momentumTags = momentumByPlayer.get(card.playerId) ?? [];
            return (
              <button
                key={`status-${card.cardId}`}
                type="button"
                className="card-subtle stack"
                style={{
                  width: '100%',
                  padding: '7px 10px',
                  gap: 4,
                  textAlign: 'left',
                  borderColor: isActiveIgl ? 'var(--cyan-border)' : undefined,
                  background: isActiveIgl ? 'var(--cyan-soft)' : undefined,
                }}
                onClick={() => setDetailSheetCard(card)}
              >
                <div className="row-between" style={{ gap: 8, width: '100%' }}>
                  <div className="row" style={{ gap: 6, minWidth: 0, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13 }}>{card.name}</strong>
                    <span className={`tier-chip tier-${card.tier}`}>
                      {card.tier} {card.rating}
                    </span>
                    {isActiveIgl && <span className="badge badge-cyan">IGL 指挥</span>}
                    {momentumTags.map((tag, idx) => (
                      <span
                        key={`${tag.label}-${idx}`}
                        className={`badge ${getMomentumBadgeClass(tag.tone)}`}
                        title={tag.detail}
                      >
                        {tag.label}
                      </span>
                    ))}
                    {statBonusText && <span className="badge badge-green num">{statBonusText}</span>}
                    {extraAgents.length > 0 && (
                      <span className="badge badge-blue">新学特工：{extraAgents.join(' / ')}</span>
                    )}
                  </div>
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)', flexShrink: 0 }}>
                    {card.agents.slice(0, 2).join(' / ')}
                  </span>
                </div>
                {momentumTags.length > 0 && (
                  <div style={{ fontSize: 11, color: 'var(--ink-secondary)', fontWeight: 700 }}>
                    {momentumTags.map((t) => `${t.label}：${t.detail}`).join(' · ')}
                  </div>
                )}
              </button>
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
          statusLabel={season.iglPlayerId === detailSheetCard.playerId ? 'IGL 指挥' : '首发队员'}
          seasonalBuff={season.seasonalBuffs?.[detailSheetCard.playerId]}
          onClose={() => setDetailSheetCard(null)}
        />
      )}
    </div>
  );
}
