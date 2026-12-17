import { useState } from 'react';
import { clubLogoUrl } from '../api';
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
  const [showLogin, setShowLogin] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const selectedClubMeta = catalog.clubs.find((c) => c.id === selectedClub) ?? catalog.clubs[0];

  return (
    <div className="stack" style={{ maxWidth: 680, margin: '0 auto' }}>
      <section className="card stack" style={{ gap: 10 }}>
        <div className="row-between" style={{ flexWrap: 'nowrap', gap: 8 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>2027 VCT CN 执教开局</h1>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
              选主队 · 全球混池（最多 2 外援）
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
              <input className="input" style={{ flex: 1, minHeight: 36 }} placeholder="用户名" value={username} onChange={(e) => setUsername(e.target.value)} required />
              <input className="input" style={{ flex: 1, minHeight: 36 }} type="password" placeholder="密码" value={password} onChange={(e) => setPassword(e.target.value)} required />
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
              onClick={() => setSelectedClub(c.id)}
            >
              <img src={clubLogoUrl(c.id)} alt={c.name} />
              <strong>{c.name}</strong>
              <span className="num">{c.bye ? `#${c.kickoffSeed} 轮空` : `#${c.kickoffSeed}`}</span>
            </button>
          ))}
        </div>

        {selectedClubMeta && (
          <div className="card-subtle stack" style={{ gap: 4, padding: '8px 10px' }}>
            <div className="row-between" style={{ gap: 6 }}>
              <div className="row" style={{ gap: 6 }}>
                <strong style={{ fontSize: 13 }}>{selectedClubMeta.name}</strong>
                <span className="badge badge-blue">{selectedClubMeta.styleTag}</span>
              </div>
              <span className="badge badge-green">
                强图：{selectedClubMeta.strongMaps.map((m) => catalog.maps[m]?.name ?? m).join(' / ')}
              </span>
            </div>
            <div className="num" style={{ fontSize: 12, color: 'var(--ink-secondary)', fontWeight: 700 }}>
              队伍 绊{selectedClubMeta.initialTeam.羁绊}·态{selectedClubMeta.initialTeam.状态}·熟{selectedClubMeta.initialTeam.熟练} ｜ 教练 战{selectedClubMeta.initialCoach.战术}·临{selectedClubMeta.initialCoach.临场}·望{selectedClubMeta.initialCoach.声望}
            </div>
          </div>
        )}

        <details>
          <summary style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-muted)', cursor: 'pointer' }}>
            自定义随机种子（可选）
          </summary>
          <input
            className="input"
            style={{ marginTop: 6, minHeight: 36 }}
            placeholder="留空自动生成"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
          />
        </details>

        <button
          type="button"
          className="btn btn-primary btn-full"
          disabled={busy}
          onClick={() => onStartSeason(selectedClub, seed.trim() || undefined)}
        >
          {busy ? '生成卡包中…' : `执教 ${selectedClub} · 开启 2027 赛年`}
        </button>
      </section>
    </div>
  );
}
