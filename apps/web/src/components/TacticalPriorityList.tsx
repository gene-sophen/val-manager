import { useState } from 'react';
import { TACTIC_HINTS, TACTIC_NAMES, type Side } from '../types';

interface TacticalPriorityListProps {
  side: Side;
  order: [number, number, number, number, number];
  proficiencies?: readonly number[];
  onChange: (next: [number, number, number, number, number]) => void;
}

const WEIGHT_LABELS = ['52%', '24%', '13%', '7%', '4%'];

export function TacticalPriorityList({ side, order, proficiencies, onChange }: TacticalPriorityListProps) {
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= 5 || from === to) return;
    const next = order.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    onChange(next as [number, number, number, number, number]);
  };

  return (
    <div className="stack" style={{ gap: 6 }}>
      {order.map((tacticIdx, rank) => {
        const name = TACTIC_NAMES[side][tacticIdx]!;
        const hint = TACTIC_HINTS[side][tacticIdx]!;
        const prof = proficiencies ? Math.round(proficiencies[tacticIdx] ?? 50) : null;
        const isOpen = expandedIdx === tacticIdx;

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
            style={{ padding: '7px 9px', gap: 8 }}
          >
            <div className="tactic-rank num" style={{ width: 26, height: 26, fontSize: 13 }}>
              {rank + 1}
            </div>
            <button
              type="button"
              style={{ border: 0, background: 'transparent', padding: 0, textAlign: 'left', minWidth: 0 }}
              onClick={() => setExpandedIdx((cur) => (cur === tacticIdx ? null : tacticIdx))}
            >
              <div className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
                <strong style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{name}</strong>
                <span className={`badge ${rank === 0 ? 'badge-blue' : ''} num`} style={{ fontSize: 11, padding: '1px 5px' }}>
                  {WEIGHT_LABELS[rank]}
                </span>
                {prof !== null && (
                  <span className={`badge ${prof >= 80 ? 'badge-green' : ''} num`} style={{ fontSize: 11, padding: '1px 5px' }}>
                    {prof}{prof >= 80 ? '★' : ''}
                  </span>
                )}
              </div>
              {isOpen && <div style={{ fontSize: 11, color: 'var(--ink-secondary)', marginTop: 3 }}>{hint}</div>}
            </button>

            <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
              {rank > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ minHeight: 28, padding: '0 7px', fontSize: 11 }}
                  onClick={() => move(rank, 0)}
                >
                  置顶
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                style={{ minHeight: 28, padding: '0 7px' }}
                disabled={rank === 0}
                onClick={() => move(rank, rank - 1)}
                aria-label="上移"
              >
                ↑
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ minHeight: 28, padding: '0 7px' }}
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
