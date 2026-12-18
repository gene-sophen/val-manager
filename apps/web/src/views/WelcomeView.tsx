import { useState } from 'react';
import { applyImageFallback, CLUB_LOGO_FALLBACK_DATA_URI, clubLogoUrl } from '../api';
import { sfx } from '../audio/sfx';
import type { AuthUser, CatalogResponse } from '../types';

interface WelcomeViewProps {
  catalog: CatalogResponse;
  user: AuthUser | null;
  busy: boolean;
  onStartSeason: (clubId: string, seed?: string) => Promise<void>;
  onLogin: (username: string, password: string) => Promise<void>;
}

export function WelcomeView({ catalog, user, busy, onStartSeason, onLogin }: WelcomeViewProps) {
  const [selectedClub, setSelectedClub] = useState<string>('EDG');
  const [seed, setSeed] = useState<string>('');
  const [showSeedInput, setShowSeedInput] = useState<boolean>(false);
  const [showLogin, setShowLogin] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const selectedClubMeta = catalog.clubs.find((c) => c.id === selectedClub) ?? catalog.clubs[0];
  const trimmedSeed = seed.trim();

  return (
    <div className="stack" style={{ maxWidth: 680, margin: '0 auto' }}>
      <section className="card stack" style={{ gap: 10 }}>
        <div className="row-between" style={{ flexWrap: 'nowrap', gap: 8 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 19, fontWeight: 900, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
              2027 VCT CN 执教台
            </h1>
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)', marginTop: 2 }}>
              选定你的主队开启新赛年，全球混池建队（首发最多 2 名外援）
            </div>
          </div>
          {!user && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ flexShrink: 0 }}
              onClick={() => setShowLogin((v) => !v)}
            >
              {showLogin ? '返回' : '登录存档'}
            </button>
          )}
        </div>

        {showLogin && !user && (
          <form
            className="card-subtle stack"
            style={{ gap: 8 }}
            onSubmit={async (e) => {
              e.preventDefault();
              await onLogin(username, password);
              setShowLogin(false);
            }}
          >
            <div className="row" style={{ gap: 6 }}>
              <input className="input" style={{ flex: 1, minHeight: 38 }} placeholder="用户名" value={username} onChange={(e) => setUsername(e.target.value)} required />
              <input className="input" style={{ flex: 1, minHeight: 38 }} type="password" placeholder="密码" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              登录并同步
            </button>
          </form>
        )}

        <div className="club-grid-compact">
          {catalog.clubs.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`club-tile-compact ${selectedClub === c.id ? 'selected' : ''}`}
              aria-pressed={selectedClub === c.id}
              onClick={() => {
                sfx.playUiTap();
                setSelectedClub(c.id);
              }}
            >
              <img
                src={clubLogoUrl(c.id)}
                alt={c.name}
                onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
              />
              <strong>{c.name}</strong>
              <span className="num">{c.bye ? `#${c.kickoffSeed} 种子` : `#${c.kickoffSeed}`}</span>
            </button>
          ))}
        </div>

        {selectedClubMeta && (
          <div className="club-briefing-card">
            <div className="row-between" style={{ gap: 8, flexWrap: 'nowrap' }}>
              <div className="row" style={{ gap: 8, minWidth: 0, flexWrap: 'nowrap' }}>
                <img
                  src={clubLogoUrl(selectedClubMeta.id)}
                  alt={selectedClubMeta.name}
                  style={{ width: 38, height: 38, objectFit: 'contain', flexShrink: 0 }}
                  onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
                />
                <div style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <strong style={{ fontSize: 16, fontWeight: 900 }}>{selectedClubMeta.name}</strong>
                    <span className="badge badge-blue">{selectedClubMeta.styleTag}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                    招牌强图：{selectedClubMeta.strongMaps.map((m) => catalog.maps[m]?.name ?? m).join(' / ')}
                  </div>
                </div>
              </div>
              <span className="badge badge-blue num" style={{ flexShrink: 0 }}>
                {selectedClubMeta.bye
                  ? `启点赛前 4 种子 · #${selectedClubMeta.kickoffSeed}`
                  : `#${selectedClubMeta.kickoffSeed} 种子`}
              </span>
            </div>

            <div className="club-narrative-strip">
              <div className="club-narrative-row">
                <span className="club-narrative-label">赛季目标</span>
                <span className="club-narrative-val">
                  {selectedClubMeta.boardGoal || '稳守 CN 联赛前列，全力冲击国际大师赛与全球冠军赛席位'}
                </span>
              </div>
              <div className="club-narrative-row">
                <span className="club-narrative-label">宿敌对手</span>
                <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                  {selectedClubMeta.rivals && selectedClubMeta.rivals.length > 0 ? (
                    selectedClubMeta.rivals.map((rivalId) => (
                      <span key={rivalId} className="rival-club-chip">
                        <img
                          src={clubLogoUrl(rivalId)}
                          alt={rivalId}
                          onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
                        />
                        <span>{rivalId}</span>
                      </span>
                    ))
                  ) : (
                    <span style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }}>
                      联赛群雄逐鹿，宿敌对决一触即发
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="club-stat-grid">
              {[
                { label: '队伍羁绊', val: selectedClubMeta.initialTeam.羁绊 },
                { label: '队伍状态', val: selectedClubMeta.initialTeam.状态 },
                { label: '战术熟练', val: selectedClubMeta.initialTeam.熟练 },
                { label: '教练战术', val: selectedClubMeta.initialCoach.战术 },
                { label: '教练临场', val: selectedClubMeta.initialCoach.临场 },
                { label: '教练声望', val: selectedClubMeta.initialCoach.声望 },
              ].map((s) => (
                <div key={s.label} className="club-stat-cell">
                  <div className="club-stat-head">
                    <span>{s.label}</span>
                    <strong>{s.val}</strong>
                  </div>
                  <div className="meter-track" style={{ height: 5 }}>
                    <div className="meter-fill" style={{ width: `${Math.min(100, s.val)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Accessible Custom Seed Control + Clearable Active-Seed Chip */}
        <div className="stack" style={{ gap: 6 }}>
          <div className="row-between" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={showSeedInput}
              onClick={() => setShowSeedInput((v) => !v)}
            >
              {showSeedInput ? '收起自定义种子' : '自定义随机种子（可选）'}
            </button>
            {trimmedSeed && (
              <button
                type="button"
                className="badge badge-blue"
                style={{ cursor: 'pointer', padding: '4px 10px' }}
                aria-label={`清除自定义种子 ${trimmedSeed}`}
                onClick={() => setSeed('')}
              >
                种子：{trimmedSeed} ×
              </button>
            )}
          </div>
          {showSeedInput && (
            <input
              className="input"
              style={{ minHeight: 38 }}
              placeholder="输入任意文字作为固定随机种子，留空则自动生成"
              aria-label="自定义随机种子"
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
            />
          )}
        </div>

        <button
          type="button"
          className="btn btn-primary btn-full"
          disabled={busy}
          onClick={() => void onStartSeason(selectedClub, trimmedSeed || undefined)}
        >
          {busy ? '正在拆封首季卡包…' : `入主 ${selectedClub}，开启 2027 赛年`}
        </button>
      </section>
    </div>
  );
}
