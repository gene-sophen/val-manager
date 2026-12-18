import { useEffect, useState } from 'react';
import type { ReplayUnitState } from './replay-engine';

interface EsportsRosterHudProps {
  homeTeamName: string;
  awayTeamName: string;
  units: ReplayUnitState[];
  focusedUnitId?: string | null;
  onSelectUnit?: (unitId: string | null) => void;
}

const GUN_SHORT = ['手枪', '冲锋', '长枪'];
const ULT_SLOTS = [0, 1, 2, 3, 4, 5, 6] as const;

function formatArmor(armor: string): string {
  if (armor === 'heavy') return '重甲';
  if (armor === 'light') return '轻甲';
  return '无甲';
}

function useIsCompactViewport(): boolean {
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setIsCompact(e.matches);
    setIsCompact(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isCompact;
}

export function EsportsRosterHud({
  homeTeamName,
  awayTeamName,
  units,
  focusedUnitId = null,
  onSelectUnit,
}: EsportsRosterHudProps) {
  const isCompact = useIsCompactViewport();
  const [mobileTeam, setMobileTeam] = useState<'home' | 'away'>('home');

  const homeUnits = units.filter((u) => u.teamSlot === 'home');
  const awayUnits = units.filter((u) => u.teamSlot === 'away');
  const homeAlive = homeUnits.filter((u) => u.alive).length;
  const awayAlive = awayUnits.filter((u) => u.alive).length;

  useEffect(() => {
    if (!focusedUnitId) return;
    const focused = units.find((u) => u.id === focusedUnitId);
    if (focused) {
      setMobileTeam(focused.teamSlot);
    }
  }, [focusedUnitId, units]);

  if (!homeUnits.length && !awayUnits.length) return null;

  const renderRow = (u: ReplayUnitState) => {
    const hpPct = Math.max(0, Math.min(100, (u.hp / Math.max(1, u.maxHp)) * 100));
    const isHome = u.teamSlot === 'home';
    const isFocused = focusedUnitId === u.id;
    const ultReady = u.ult >= 7;

    return (
      <button
        key={u.id}
        type="button"
        className={`hud-unit-row ${u.alive ? '' : 'dead'} ${isHome ? 'home' : 'away'} ${isFocused ? 'focused' : ''}`}
        aria-pressed={isFocused}
        onClick={() => onSelectUnit?.(isFocused ? null : u.id)}
      >
        <div className="row-between" style={{ gap: 4, flexWrap: 'nowrap' }}>
          <div className="row" style={{ gap: 4, minWidth: 0, flexWrap: 'nowrap' }}>
            <strong className="hud-unit-name">{u.name}</strong>
            {u.igl && <span className="hud-mini-tag cyan">IGL</span>}
            {u.hasSpike && <span className="hud-mini-tag amber">包</span>}
            {u.blinded && u.alive && <span className="hud-mini-tag amber">盲</span>}
          </div>
          <div className="row num" style={{ gap: 5, flexShrink: 0, flexWrap: 'nowrap' }}>
            {u.kills > 0 && (
              <span style={{ fontSize: 13, fontWeight: 700, color: isHome ? 'var(--blue)' : 'var(--red)' }}>
                {u.kills}杀
              </span>
            )}
            <span style={{ fontSize: 14, fontWeight: 700, color: u.alive ? 'var(--ink)' : 'var(--ink-muted)' }}>
              {u.alive ? Math.ceil(u.hp) : '阵亡'}
            </span>
          </div>
        </div>

        <div className="meter-track" style={{ height: 5, margin: '4px 0' }}>
          <div
            className={`meter-fill ${!u.alive ? '' : hpPct > 45 ? (isHome ? '' : 'red') : 'amber'}`}
            style={{ width: `${hpPct}%` }}
          />
        </div>

        <div className="hud-meta-strip">
          <div className="hud-gear-group">
            <span className="hud-gear-pill">{u.agent}</span>
            <span className="hud-gear-pill">{GUN_SHORT[u.gun] ?? '手枪'}</span>
            <span className="hud-gear-pill">{formatArmor(u.armor)}</span>
          </div>
          <div className="row" style={{ gap: 4, flexShrink: 0, flexWrap: 'nowrap' }}>
            <span className="num" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-muted)' }}>
              技{u.utilsLeft}
            </span>
            <span className="hud-ult-track" aria-label={`终极技能 ${u.ult}/7`}>
              {ULT_SLOTS.map((slot) => (
                <span
                  key={slot}
                  className={`hud-ult-pip ${slot < u.ult ? (ultReady ? 'ready' : 'filled') : ''}`}
                />
              ))}
            </span>
          </div>
        </div>
      </button>
    );
  };

  if (isCompact) {
    const activeUnits = mobileTeam === 'home' ? homeUnits : awayUnits;
    return (
      <section className="card stack" style={{ padding: 10, gap: 8 }}>
        <div className="segmented mobile-only-hud-tabs" style={{ width: '100%' }}>
          <button
            type="button"
            style={{ flex: 1, fontSize: 12 }}
            aria-pressed={mobileTeam === 'home'}
            onClick={() => setMobileTeam('home')}
          >
            {homeTeamName} ({homeAlive}/5)
          </button>
          <button
            type="button"
            style={{ flex: 1, fontSize: 12 }}
            aria-pressed={mobileTeam === 'away'}
            onClick={() => setMobileTeam('away')}
          >
            {awayTeamName} ({awayAlive}/5)
          </button>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          {activeUnits.map(renderRow)}
        </div>
      </section>
    );
  }

  return (
    <section className="card" style={{ padding: 10 }}>
      <div className="hud-roster-grid-2col">
        <div className="stack" style={{ gap: 6 }}>
          <div className="row-between" style={{ padding: '0 2px' }}>
            <strong style={{ fontSize: 13, color: 'var(--blue)' }}>{homeTeamName}</strong>
            <span className="num" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-muted)' }}>
              {homeAlive}/5 存活
            </span>
          </div>
          {homeUnits.map(renderRow)}
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <div className="row-between" style={{ padding: '0 2px' }}>
            <strong style={{ fontSize: 13, color: 'var(--red)' }}>{awayTeamName}</strong>
            <span className="num" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-muted)' }}>
              {awayAlive}/5 存活
            </span>
          </div>
          {awayUnits.map(renderRow)}
        </div>
      </div>
    </section>
  );
}
