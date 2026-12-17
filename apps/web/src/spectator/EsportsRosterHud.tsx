import type { ReplayUnitState } from './replay-engine';

interface EsportsRosterHudProps {
  homeTeamName: string;
  awayTeamName: string;
  units: ReplayUnitState[];
}

const GUN_SHORT = ['手', '冲', '长'];

export function EsportsRosterHud({ homeTeamName, awayTeamName, units }: EsportsRosterHudProps) {
  const homeUnits = units.filter((u) => u.teamSlot === 'home');
  const awayUnits = units.filter((u) => u.teamSlot === 'away');

  if (!homeUnits.length && !awayUnits.length) return null;

  const renderRow = (u: ReplayUnitState) => {
    const hpPct = Math.max(0, Math.min(100, (u.hp / Math.max(1, u.maxHp)) * 100));
    const isHome = u.teamSlot === 'home';
    return (
      <div key={u.id} className={`hud-unit-row ${u.alive ? '' : 'dead'} ${isHome ? 'home' : 'away'}`} style={{ padding: '4px 6px' }}>
        <div className="row-between" style={{ gap: 3, flexWrap: 'nowrap' }}>
          <div className="row" style={{ gap: 3, minWidth: 0, flexWrap: 'nowrap' }}>
            <strong className="hud-unit-name" style={{ fontSize: 12 }}>{u.name}</strong>
            {u.igl && <span className="hud-mini-tag cyan" style={{ fontSize: 10, padding: '0 3px' }}>IGL</span>}
            {u.hasSpike && <span className="hud-mini-tag amber" style={{ fontSize: 10, padding: '0 3px' }}>包</span>}
          </div>
          <span className="num" style={{ fontSize: 11, fontWeight: 800, color: u.alive ? 'var(--ink)' : 'var(--ink-muted)', flexShrink: 0 }}>
            {u.alive ? Math.ceil(u.hp) : '×'}
          </span>
        </div>

        <div className="meter-track" style={{ height: 4, margin: '2px 0' }}>
          <div
            className={`meter-fill ${!u.alive ? '' : hpPct > 45 ? (isHome ? '' : 'red') : 'amber'}`}
            style={{ width: `${hpPct}%` }}
          />
        </div>

        <div className="row-between num" style={{ fontSize: 10, color: 'var(--ink-muted)', fontWeight: 700, flexWrap: 'nowrap' }}>
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {u.agent}·{GUN_SHORT[u.gun] ?? '手'}
          </span>
          <span style={{ flexShrink: 0 }}>终{u.ult}/7</span>
        </div>
      </div>
    );
  };

  return (
    <section className="card" style={{ padding: 8 }}>
      <div className="hud-roster-grid-2col">
        <div className="stack" style={{ gap: 4 }}>
          <div style={{ fontSize: 11, fontWeight: 900, color: 'var(--blue)' }}>{homeTeamName}</div>
          {homeUnits.map(renderRow)}
        </div>
        <div className="stack" style={{ gap: 4 }}>
          <div style={{ fontSize: 11, fontWeight: 900, color: 'var(--red)' }}>{awayTeamName}</div>
          {awayUnits.map(renderRow)}
        </div>
      </div>
    </section>
  );
}
