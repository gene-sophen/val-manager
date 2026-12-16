import type { ReplayUnitState } from './replay-engine';

interface EsportsRosterHudProps {
  homeTeamName: string;
  awayTeamName: string;
  units: ReplayUnitState[];
}

const GUN_LABEL = ['手枪', '冲锋', '长枪'];

export function EsportsRosterHud({ homeTeamName, awayTeamName, units }: EsportsRosterHudProps) {
  const homeUnits = units.filter((u) => u.teamSlot === 'home');
  const awayUnits = units.filter((u) => u.teamSlot === 'away');

  if (!homeUnits.length && !awayUnits.length) return null;

  const renderRow = (u: ReplayUnitState) => {
    const hpPct = Math.max(0, Math.min(100, (u.hp / Math.max(1, u.maxHp)) * 100));
    const isHome = u.teamSlot === 'home';
    return (
      <div key={u.id} className={`hud-unit-row ${u.alive ? '' : 'dead'} ${isHome ? 'home' : 'away'}`}>
        <div className="row-between" style={{ gap: 4 }}>
          <div className="row" style={{ gap: 4, minWidth: 0, flexWrap: 'nowrap' }}>
            <strong className="hud-unit-name">{u.name}</strong>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }}>{u.agent}</span>
            {u.igl && <span className="hud-mini-tag cyan">IGL</span>}
            {u.hasSpike && <span className="hud-mini-tag amber">包</span>}
          </div>
          <span className="num" style={{ fontSize: 12, fontWeight: 800, color: u.alive ? 'var(--ink)' : 'var(--ink-muted)' }}>
            {u.alive ? `${Math.ceil(u.hp)} HP` : '阵亡'}
          </span>
        </div>

        <div className="meter-track" style={{ height: 5, margin: '3px 0' }}>
          <div
            className={`meter-fill ${!u.alive ? '' : hpPct > 45 ? (isHome ? '' : 'red') : 'amber'}`}
            style={{ width: `${hpPct}%` }}
          />
        </div>

        <div className="row-between num" style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }}>
          <span>
            {GUN_LABEL[u.gun] ?? '手枪'} · {u.armor === 'heavy' ? '重甲' : u.armor === 'light' ? '轻甲' : '无甲'}
          </span>
          <span>
            技能 {'●'.repeat(Math.min(3, u.utilsLeft))}{'○'.repeat(Math.max(0, 3 - u.utilsLeft))} · 终 {u.ult}/7
          </span>
        </div>
      </div>
    );
  };

  return (
    <section className="card stack" style={{ padding: 12, gap: 10 }}>
      <div className="hud-roster-grid">
        <div className="stack" style={{ gap: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 900, color: 'var(--blue)' }}>{homeTeamName}（我方）</div>
          {homeUnits.map(renderRow)}
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 900, color: 'var(--red)' }}>{awayTeamName}（对手）</div>
          {awayUnits.map(renderRow)}
        </div>
      </div>
    </section>
  );
}
