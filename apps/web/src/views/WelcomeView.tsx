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

  return (
    <div className="stack" style={{ maxWidth: 760, margin: '0 auto' }}>
      <section className="card">
        <div className="row-between" style={{ marginBottom: 10 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 24, fontWeight: 900 }}>2027 VCT CN 执教邀请</h1>
            <p style={{ margin: '6px 0 0', color: 'var(--ink-secondary)' }}>
              选择你的 CN 主队，一包十连组建五人首发（2027 全球混池，最多 2 名外援），开启整年赛程。
            </p>
          </div>
          {!user && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowLogin((v) => !v)}
            >
              {showLogin ? '返回游客开局' : '已有账号登录'}
            </button>
          )}
        </div>

        {showLogin && !user && (
          <form
            className="card-subtle stack"
            style={{ marginBottom: 14 }}
            onSubmit={async (e) => {
              e.preventDefault();
              await onLogin(username, password);
              setShowLogin(false);
            }}
          >
            <div className="section-title" style={{ marginBottom: 0 }}>登录已有云端档案</div>
            <div className="row">
              <input
                className="input"
                placeholder="用户名"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
              <input
                className="input"
                type="password"
                placeholder="密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              登录并同步存档
            </button>
          </form>
        )}

        <div className="section-title">
          <span>选择执教俱乐部</span>
          <span className="badge badge-blue">前四号种子启点赛首轮轮空</span>
        </div>

        <div className="club-grid" style={{ marginBottom: 14 }}>
          {catalog.clubs.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`club-tile ${selectedClub === c.id ? 'selected' : ''}`}
              onClick={() => setSelectedClub(c.id)}
            >
              <img src={clubLogoUrl(c.id)} alt={c.name} />
              <span>{c.name}</span>
              <span style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }}>
                {c.bye ? `#${c.kickoffSeed} 轮空` : `#${c.kickoffSeed}`}
              </span>
            </button>
          ))}
        </div>

        <details style={{ marginBottom: 14 }}>
          <summary style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-muted)', cursor: 'pointer' }}>
            高级选项：指定随机种子（留空自动生成）
          </summary>
          <div style={{ marginTop: 8 }}>
            <input
              className="input"
              placeholder="例如：2027-edg-run1"
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
            />
          </div>
        </details>

        <button
          type="button"
          className="btn btn-primary btn-full"
          disabled={busy}
          onClick={() => onStartSeason(selectedClub, seed.trim() || undefined)}
        >
          {busy ? '正在生成全球混池卡包…' : `以 ${selectedClub} 主教练身份开启赛年`}
        </button>
      </section>
    </div>
  );
}
