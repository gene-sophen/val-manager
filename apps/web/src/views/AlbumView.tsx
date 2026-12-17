import { useEffect, useMemo, useState } from 'react';
import { PlayerCardView } from '../components/PlayerCard';
import { PlayerDetailSheet } from '../components/PlayerDetailSheet';
import type { CardTier, CareerProfile, CatalogResponse, PlayerCard, Region } from '../types';

interface AlbumViewProps {
  catalog: CatalogResponse;
  career: CareerProfile;
}

const PAGE_SIZE = 60;

export function AlbumView({ catalog, career }: AlbumViewProps) {
  const [regionFilter, setRegionFilter] = useState<'ALL' | Region>('ALL');
  const [tierFilter, setTierFilter] = useState<'ALL' | CardTier>('ALL');
  const [onlyUnlocked, setOnlyUnlocked] = useState(false);
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [detailCard, setDetailCard] = useState<PlayerCard | null>(null);

  const unlockedSet = useMemo(() => new Set(career.unlockedCardIds), [career.unlockedCardIds]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [regionFilter, tierFilter, onlyUnlocked, query]);

  const allFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.cards
      .filter((c) => (regionFilter === 'ALL' ? true : c.region === regionFilter))
      .filter((c) => (tierFilter === 'ALL' ? true : c.tier === tierFilter))
      .filter((c) => (onlyUnlocked ? unlockedSet.has(c.cardId) : true))
      .filter((c) => (!q ? true : c.name.toLowerCase().includes(q) || c.team.toLowerCase().includes(q)));
  }, [catalog.cards, regionFilter, tierFilter, onlyUnlocked, query, unlockedSet]);

  const shownCards = useMemo(() => allFiltered.slice(0, visibleCount), [allFiltered, visibleCount]);
  const remainingCount = Math.max(0, allFiltered.length - shownCards.length);

  return (
    <div className="stack">
      <section className="card stack" style={{ gap: 10 }}>
        <div className="row-between" style={{ gap: 6 }}>
          <div>
            <strong style={{ fontSize: 16 }}>图鉴与荣誉</strong>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)' }} className="num">
              收集 {unlockedSet.size}/{catalog.cards.length} · {career.seasonHistory.length} 赛年 · {career.honorRecords.length} 荣誉
            </div>
          </div>
          <div className="row num" style={{ gap: 4 }}>
            <span className="badge badge-blue">战 {Math.round(career.coach.战术)}</span>
            <span className="badge badge-blue">临 {Math.round(career.coach.临场)}</span>
            <span className="badge badge-amber">望 {Math.round(career.coach.声望)}</span>
          </div>
        </div>

        {career.honorRecords.length > 0 && (
          <div className="row" style={{ gap: 5 }}>
            {career.honorRecords.slice(0, 6).map((h, i) => (
              <span key={i} className="badge badge-amber">
                {h.year} {h.stageName} #{h.rank}
              </span>
            ))}
          </div>
        )}

        <div className="row" style={{ gap: 6 }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 110, minHeight: 36, padding: '4px 10px', fontSize: 13 }}
            placeholder="搜选手 / 战队…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            className="input"
            style={{ width: 'auto', minHeight: 36, padding: '4px 8px', fontSize: 12 }}
            aria-label="筛选赛区"
            value={regionFilter}
            onChange={(e) => setRegionFilter(e.target.value as 'ALL' | Region)}
          >
            <option value="ALL">全赛区</option>
            <option value="CN">CN</option>
            <option value="AMER">AMER</option>
            <option value="EMEA">EMEA</option>
            <option value="PAC">PAC</option>
          </select>
          <select
            className="input"
            style={{ width: 'auto', minHeight: 36, padding: '4px 8px', fontSize: 12 }}
            aria-label="筛选品质"
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value as 'ALL' | CardTier)}
          >
            <option value="ALL">全品质</option>
            <option value="钻">钻</option>
            <option value="金">金</option>
            <option value="银">银</option>
            <option value="铜">铜</option>
          </select>
          <button
            type="button"
            className={`btn btn-sm ${onlyUnlocked ? 'btn-primary' : ''}`}
            onClick={() => setOnlyUnlocked((v) => !v)}
          >
            {onlyUnlocked ? '已收' : '全部'}
          </button>
        </div>

        <div className="row-between" style={{ fontSize: 12, color: 'var(--ink-secondary)', fontWeight: 700 }}>
          <span className="num">
            显示 {shownCards.length} / 共 {allFiltered.length} 张
          </span>
          {(query || regionFilter !== 'ALL' || tierFilter !== 'ALL' || onlyUnlocked) && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ minHeight: 28, padding: '0 8px', fontSize: 12 }}
              onClick={() => {
                setQuery('');
                setRegionFilter('ALL');
                setTierFilter('ALL');
                setOnlyUnlocked(false);
              }}
            >
              重置筛选
            </button>
          )}
        </div>

        {shownCards.length > 0 ? (
          <div className="card-grid-compact-5">
            {shownCards.map((card) => (
              <PlayerCardView
                key={card.cardId}
                card={card}
                dimmed={!unlockedSet.has(card.cardId)}
                onClick={() => setDetailCard(card)}
              />
            ))}
          </div>
        ) : (
          <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--ink-muted)', fontSize: 13 }}>
            暂无符合条件的选手卡
          </div>
        )}

        {remainingCount > 0 && (
          <div className="row" style={{ justifyContent: 'center', gap: 8, paddingTop: 4 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
            >
              加载更多（剩余 {remainingCount} 张）
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setVisibleCount(allFiltered.length)}
            >
              显示全部
            </button>
          </div>
        )}
      </section>

      {detailCard && (
        <PlayerDetailSheet
          card={detailCard}
          selected={unlockedSet.has(detailCard.cardId)}
          onClose={() => setDetailCard(null)}
        />
      )}
    </div>
  );
}
