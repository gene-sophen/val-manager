import { useEffect, useMemo, useState } from 'react';
import { applyImageFallback, CLUB_LOGO_FALLBACK_DATA_URI, clubLogoUrl } from '../api';
import { sfx } from '../audio/sfx';
import { PlayerCardView } from '../components/PlayerCard';
import { PlayerDetailSheet } from '../components/PlayerDetailSheet';
import type { CardTier, CareerProfile, CatalogResponse, PlayerCard, Region } from '../types';

interface AlbumViewProps {
  catalog: CatalogResponse;
  career: CareerProfile;
}

const PAGE_SIZE = 60;
const INITIAL_HONORS_COUNT = 6;

export function AlbumView({ catalog, career }: AlbumViewProps) {
  const [regionFilter, setRegionFilter] = useState<'ALL' | Region>('ALL');
  const [tierFilter, setTierFilter] = useState<'ALL' | CardTier>('ALL');
  const [onlyUnlocked, setOnlyUnlocked] = useState(false);
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [showAllHonors, setShowAllHonors] = useState(false);
  const [detailCard, setDetailCard] = useState<PlayerCard | null>(null);

  const unlockedSet = useMemo(() => new Set(career.unlockedCardIds), [career.unlockedCardIds]);
  const sortedHonors = useMemo(() => [...career.honorRecords].reverse(), [career.honorRecords]);
  const visibleHonors = showAllHonors ? sortedHonors : sortedHonors.slice(0, INITIAL_HONORS_COUNT);
  const sortedHistory = useMemo(() => [...career.seasonHistory].reverse(), [career.seasonHistory]);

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
        <div className="row-between" style={{ gap: 8 }}>
          <div>
            <strong style={{ fontSize: 16 }}>图鉴与荣誉</strong>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)' }} className="num">
              收集 {unlockedSet.size}/{catalog.cards.length} · {career.seasonHistory.length} 赛年 · {career.honorRecords.length} 荣誉
            </div>
          </div>
          <div className="row num" style={{ gap: 6 }}>
            <span className="badge badge-blue">战术 {Math.round(career.coach.战术)}</span>
            <span className="badge badge-blue">临场 {Math.round(career.coach.临场)}</span>
            <span className="badge">声望 {Math.round(career.coach.声望)}</span>
          </div>
        </div>

        {sortedHonors.length > 0 && (
          <div className="card-subtle stack" style={{ gap: 8 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>生涯荣誉纪录</strong>
              <span className="num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                最新在前 · 共 {sortedHonors.length} 项
              </span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              {visibleHonors.map((h, i) => (
                <span
                  key={`${h.year}-${h.stageIndex}-${h.rank}-${i}`}
                  className={`badge num ${h.rank === 1 ? 'badge-amber' : 'badge-blue'}`}
                >
                  {h.year} {h.stageName} 第 {h.rank} 名
                </span>
              ))}
            </div>
            {sortedHonors.length > INITIAL_HONORS_COUNT && (
              <div>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ minHeight: 30, padding: '0 10px', fontSize: 12 }}
                  onClick={() => {
                    sfx.playUiTap();
                    setShowAllHonors((v) => !v);
                  }}
                >
                  {showAllHonors ? '收起荣誉列表' : `展开全部 ${sortedHonors.length} 项荣誉`}
                </button>
              </div>
            )}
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
            aria-pressed={onlyUnlocked}
            onClick={() => {
              sfx.playUiTap();
              setOnlyUnlocked((v) => !v);
            }}
          >
            {onlyUnlocked ? '仅看已收' : '全部卡牌'}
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
                sfx.playUiTap();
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
          <div className="card-grid-browse-3">
            {shownCards.map((card) => (
              <PlayerCardView
                key={card.cardId}
                card={card}
                dimmed={!unlockedSet.has(card.cardId)}
                onClick={() => {
                  sfx.playUiTap();
                  setDetailCard(card);
                }}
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

      {/* Historical Career Season Ledger */}
      <section className="card stack" style={{ gap: 10 }}>
        <div className="row-between">
          <strong style={{ fontSize: 15 }}>历史赛年履历</strong>
          <span className="badge num">共 {sortedHistory.length} 赛年</span>
        </div>

        {sortedHistory.length > 0 ? (
          <div className="stack" style={{ gap: 6 }}>
            {sortedHistory.map((h, i) => (
              <div
                key={`${h.year}-${h.clubId}-${i}`}
                className="card-subtle row-between"
                style={{ padding: '8px 10px', gap: 8 }}
              >
                <div className="row" style={{ gap: 8, flexWrap: 'nowrap', minWidth: 0 }}>
                  <img
                    src={clubLogoUrl(h.clubId)}
                    alt={h.clubId}
                    style={{ width: 28, height: 28, objectFit: 'contain', flexShrink: 0 }}
                    onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <strong className="num" style={{ fontSize: 14 }}>
                        {h.year} 赛年 · {h.clubId}
                      </strong>
                      <span className={`badge ${h.status === 'completed' ? 'badge-green' : ''}`}>
                        {h.status === 'completed' ? '已完赛' : '已归档'}
                      </span>
                    </div>
                    <div className="num" style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }}>
                      完赛 {h.stagesCompleted} 站 · 最佳 {h.bestRank !== null ? `第 ${h.bestRank} 名` : '—'}
                    </div>
                  </div>
                </div>
                <span className="badge badge-blue num" style={{ flexShrink: 0 }}>
                  {h.championshipPoints} 积分
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ textAlign: 'center', padding: '14px 0', color: 'var(--ink-muted)', fontSize: 13 }}>
            暂未归档赛年记录，完成或归档赛年后将自动收录于此。
          </div>
        )}
      </section>

      {detailCard && (
        <PlayerDetailSheet
          card={detailCard}
          selected={unlockedSet.has(detailCard.cardId)}
          statusLabel={unlockedSet.has(detailCard.cardId) ? '已收录' : '未收录'}
          onClose={() => setDetailCard(null)}
        />
      )}
    </div>
  );
}
