import { useState } from 'react';
import { TACTIC_HINTS, TACTIC_NAMES, type Side } from '../types';

interface TacticalPriorityListProps {
  side: Side;
  order: [number, number, number, number, number];
  proficiencies?: readonly number[];
  onChange: (next: [number, number, number, number, number]) => void;
}

const WEIGHT_LABELS = ['52% 主打', '24%', '13%', '7%', '4%'];

export function TacticalPriorityList({ side, order, proficiencies, onChange }: TacticalPriorityListProps) {
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= 5 || from === to) return;
    const next = order.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    onChange(next as [number, number, number, number, number]);
  };

  const moveToTop = (from: number) => move(from, 0);

  return (
    <div className="stack" style={{ gap: 8 }}>
      {order.map((tacticIdx, rank) => {
        const name = TACTIC_NAMES[side][tacticIdx]!;
        const hint = TACTIC_HINTS[side][tacticIdx]!;
        const prof = proficiencies ? Math.round(proficiencies[tacticIdx] ?? 50) : null;

        return (
          <div
            key={tacticIdx}
            draggable
            onDragStart={() => setDragIdx(rank)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragIdx !== null) move(dragIdx, rank);
              setDragIdx(null);
            }}
            onDragEnd={() => setDragIdx(null)}
            className={`tactic-row ${rank === 0 ? 'primary-tactic' : ''}`}
          >
            <div className="tactic-rank num">{rank + 1}</div>
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 6 }}>
                <strong style={{ fontSize: 14 }}>{name}</strong>
                <span className={`badge ${rank === 0 ? 'badge-blue' : ''} num`}>{WEIGHT_LABELS[rank]}</span>
                {prof !== null && (
                  <span className={`badge ${prof >= 80 ? 'badge-green' : ''} num`}>
                    熟练 {prof}
                    {prof >= 80 ? ' 招牌' : ''}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>{hint}</div>
            </div>

            <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
              {rank > 0 && (
                <button type="button" className="btn btn-sm" onClick={() => moveToTop(rank)} title="置顶为主打">
                  置顶
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                disabled={rank === 0}
                onClick={() => move(rank, rank - 1)}
                aria-label="上移"
              >
                ↑
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={rank === 4}
                onClick={() => move(rank, rank + 1)}
                aria-label="下移"
              >
                ↓
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
