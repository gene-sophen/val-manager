import { useMemo, useState } from 'react';
import { PlayerCardView } from '../components/PlayerCard';
import type { CardTier, CareerProfile, CatalogResponse, Region } from '../types';

interface AlbumViewProps {
  catalog: CatalogResponse;
  career: CareerProfile;
}

export function AlbumView({ catalog, career }: AlbumViewProps) {
  const [regionFilter, setRegionFilter] = useState<'ALL' | Region>('ALL');
  const [tierFilter, setTierFilter] = useState<'ALL' | CardTier>('ALL');
  const [onlyUnlocked, setOnlyUnlocked] = useState(false);
  const [query, setQuery] = useState('');

  const unlockedSet = useMemo(() => new Set(career.unlockedCardIds), [career.unlockedCardIds]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.cards
      .filter((c) => (regionFilter === 'ALL' ? true : c.region === regionFilter))
      .filter((c) => (tierFilter === 'ALL' ? true : c.tier === tierFilter))
      .filter((c) => (onlyUnlocked ? unlockedSet.has(c.cardId) : true))
      .filter((c) => (!q ? true : c.name.toLowerCase().includes(q) || c.team.toLowerCase().includes(q)))
      .slice(0, 60);
  }, [catalog.cards, regionFilter, tierFilter, onlyUnlocked, query, unlockedSet]);

  return (
    <div className="stack">
      <section className="card stack">
        <div className="row-between">
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>全球选手图鉴与教练荣誉室</h2>
            <div style={{ fontSize: 13, color: 'var(--ink-muted)' }} className="num">
              已收集 {unlockedSet.size} / {catalog.cards.length} 张 · 历史赛年 {career.seasonHistory.length} 年 · 荣誉奖杯 {career.honorRecords.length} 座
            </div>
          </div>
          <div className="row num">
            <span className="badge badge-blue">教练战术 {Math.round(career.coach.战术)}</span>
            <span className="badge badge-blue">教练临场 {Math.round(career.coach.临场)}</span>
            <span className="badge badge-amber">声望 {Math.round(career.coach.声望)}</span>
          </div>
        </div>

        {career.honorRecords.length > 0 && (
          <div className="row">
            {career.honorRecords.slice(0, 8).map((h, i) => (
              <span key={i} className="badge badge-amber">
                🏆 {h.year} {h.stageName} 第 {h.rank} 名
              </span>
            ))}
          </div>
        )}

        <div className="row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 160 }}
            placeholder="搜索选手名或战队…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select className="input" style={{ width: 'auto', minWidth: 118 }} value={regionFilter} onChange={(e) => setRegionFilter(e.target.value as 'ALL' | Region)}>
            <option value="ALL">全部赛区</option>
            <option value="CN">CN</option>
            <option value="AMER">AMER</option>
            <option value="EMEA">EMEA</option>
            <option value="PAC">PAC</option>
          </select>
          <select className="input" style={{ width: 'auto', minWidth: 118 }} value={tierFilter} onChange={(e) => setTierFilter(e.target.value as 'ALL' | CardTier)}>
            <option value="ALL">全部品质</option>
            <option value="钻">钻卡</option>
            <option value="金">金卡</option>
            <option value="银">银卡</option>
            <option value="铜">铜卡</option>
          </select>
          <button
            type="button"
            className={`btn btn-sm ${onlyUnlocked ? 'btn-primary' : ''}`}
            onClick={() => setOnlyUnlocked((v) => !v)}
          >
            {onlyUnlocked ? '仅看已解锁' : '显示全部'}
          </button>
        </div>

        <div className="card-grid-5">
          {filtered.map((card) => (
            <PlayerCardView
              key={card.cardId}
              card={card}
              dimmed={!unlockedSet.has(card.cardId)}
              badgeText={unlockedSet.has(card.cardId) ? '已收集' : '未解锁'}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
