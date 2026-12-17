import { useState } from 'react';
import type { AuthUser, CareerProfile } from '../types';

interface AccountViewProps {
  user: AuthUser;
  career: CareerProfile;
  busy: boolean;
  onBind: (username: string, password: string) => Promise<void>;
  onLogin: (username: string, password: string) => Promise<void>;
  onImportLegacy: (jsonText: string) => Promise<void>;
  onLogout: () => Promise<void>;
}

export function AccountView({
  user,
  career,
  busy,
  onBind,
  onLogin,
  onImportLegacy,
  onLogout,
}: AccountViewProps) {
  const [bindUser, setBindUser] = useState('');
  const [bindPass, setBindPass] = useState('');
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [legacyText, setLegacyText] = useState('');

  return (
    <div className="stack" style={{ maxWidth: 680, margin: '0 auto' }}>
      <section className="card stack" style={{ gap: 10 }}>
        <div className="row-between">
          <strong style={{ fontSize: 16 }}>云端存档</strong>
          <span className={`badge ${user.isGuest ? 'badge-amber' : 'badge-green'}`}>
            {user.isGuest ? '游客模式' : user.username}
          </span>
        </div>

        <div className="pillars-strip-5 num" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          <div className="pillar-mini-btn">
            <span>战术 / 临场 / 声望</span>
            <strong>
              {Math.round(career.coach.战术)}/{Math.round(career.coach.临场)}/{Math.round(career.coach.声望)}
            </strong>
          </div>
          <div className="pillar-mini-btn"><span>已收图鉴</span><strong>{career.unlockedCardIds.length}</strong></div>
          <div className="pillar-mini-btn"><span>历史赛年</span><strong>{career.seasonHistory.length}</strong></div>
        </div>

        {user.isGuest ? (
          <form
            className="card-subtle stack"
            style={{ gap: 8 }}
            onSubmit={async (e) => {
              e.preventDefault();
              await onBind(bindUser, bindPass);
              setBindUser('');
              setBindPass('');
            }}
          >
            <strong style={{ fontSize: 13 }}>绑定正式账号（无损同步手机与电脑）</strong>
            <div className="row" style={{ gap: 6 }}>
              <input className="input" style={{ flex: 1, minHeight: 38 }} placeholder="用户名" value={bindUser} onChange={(e) => setBindUser(e.target.value)} required />
              <input className="input" style={{ flex: 1, minHeight: 38 }} type="password" placeholder="密码(≥6位)" value={bindPass} onChange={(e) => setBindPass(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              立即绑定
            </button>
          </form>
        ) : (
          <div className="card-subtle row-between">
            <span style={{ fontSize: 13, fontWeight: 700 }}>已登录：{user.username}</span>
            <button type="button" className="btn btn-sm btn-danger-soft" disabled={busy} onClick={() => void onLogout()}>
              退出登录
            </button>
          </div>
        )}

        <details>
          <summary style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
            切换其他账号登录
          </summary>
          <form
            className="stack"
            style={{ marginTop: 8, gap: 6 }}
            onSubmit={async (e) => {
              e.preventDefault();
              await onLogin(loginUser, loginPass);
              setLoginUser('');
              setLoginPass('');
            }}
          >
            <div className="row" style={{ gap: 6 }}>
              <input className="input" style={{ flex: 1, minHeight: 38 }} placeholder="用户名" value={loginUser} onChange={(e) => setLoginUser(e.target.value)} required />
              <input className="input" style={{ flex: 1, minHeight: 38 }} type="password" placeholder="密码" value={loginPass} onChange={(e) => setLoginPass(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-sm" disabled={busy}>
              切换登录
            </button>
          </form>
        </details>

        <details>
          <summary style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
            导入旧版 v0.26 PWA 备份 JSON
          </summary>
          <div className="stack" style={{ marginTop: 8, gap: 8 }}>
            <textarea
              className="input"
              rows={4}
              placeholder='粘贴旧版导出的备份 JSON…'
              value={legacyText}
              onChange={(e) => setLegacyText(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-success btn-sm"
              disabled={busy || !legacyText.trim()}
              onClick={async () => {
                await onImportLegacy(legacyText);
                setLegacyText('');
              }}
            >
              迁移旧档到云端
            </button>
          </div>
        </details>
      </section>
    </div>
  );
}
