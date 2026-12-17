import { useMemo, useState } from 'react';
import { ROLE_LABELS, type AgentRole, type PlayerCard, type SeasonView } from '../../types';
import { PlayerCardView } from '../PlayerCard';
import { PlayerDetailSheet } from '../PlayerDetailSheet';
import { getRolesOfSquad } from './StarterDraftView';

interface ActiveSquadViewProps {
  season: SeasonView;
}

export function ActiveSquadView({ season }: ActiveSquadViewProps) {
  const [detailSheetCard, setDetailSheetCard] = useState<PlayerCard | null>(null);
  const activeRoles = useMemo(() => getRolesOfSquad(season.roster), [season.roster]);
  const activeImports = useMemo(
    () => season.roster.filter((c) => c.region !== 'CN').length,
    [season.roster]
  );

  return (
    <div className="stack">
      <section className="card stack">
        <div className="row-between" style={{ gap: 6 }}>
          <div className="row" style={{ gap: 5 }}>
            <strong style={{ fontSize: 15 }}>{season.clubId} 首发阵容</strong>
            <span className="badge badge-amber">外援 {activeImports}/2</span>
            {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((r) => (
              <span key={r} className={`badge ${activeRoles.has(r) ? 'badge-green' : ''}`} style={{ padding: '1px 6px' }}>
                {ROLE_LABELS[r].slice(0, 1)}
              </span>
            ))}
          </div>
          <div className="row num" style={{ gap: 5 }}>
            <span className="badge badge-blue">羁绊 {Math.round(season.team.羁绊)}</span>
            <span className="badge badge-blue">熟练 {Math.round(season.team.熟练)}</span>
            <span className="badge badge-green">状态 {Math.round(season.team.状态)}</span>
          </div>
        </div>

        <div className="card-grid-compact-5">
          {season.roster.map((card) => {
            const buff = season.seasonalBuffs?.[card.playerId];
            const hasBuff = Boolean(buff && (buff.aimBonus || buff.synBonus || buff.senBonus || buff.extraAgents.length));
            return (
              <PlayerCardView
                key={card.cardId}
                card={card}
                badgeText={hasBuff ? '训' : undefined}
                onClick={() => setDetailSheetCard(card)}
              />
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
          seasonalBuff={season.seasonalBuffs?.[detailSheetCard.playerId]}
          onClose={() => setDetailSheetCard(null)}
        />
      )}
    </div>
  );
}
