import { useState } from 'react';
import { sfx } from '../audio/sfx';
import type { AuthUser, CareerProfile } from '../types';

interface AccountViewProps {
  user: AuthUser;
  career: CareerProfile;
  busy: boolean;
  totalCards?: number;
  onBind: (username: string, password: string) => Promise<void>;
  onLogin: (username: string, password: string) => Promise<void>;
  onImportLegacy: (jsonText: string) => Promise<void>;
  onLogout: () => Promise<void>;
}

export function AccountView({
  user,
  career,
  busy,
  totalCards,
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
  const [switchAccountOpen, setSwitchAccountOpen] = useState(false);
  const [legacyImportOpen, setLegacyImportOpen] = useState(false);

  return (
    <div className="stack" style={{ maxWidth: 680, margin: '0 auto' }}>
      <section className="card stack" style={{ gap: 12 }}>
        <div className="row-between">
          <strong style={{ fontSize: 16 }}>云端存档</strong>
          <span className={`badge ${user.isGuest ? 'badge-amber' : 'badge-green'}`}>
            {user.isGuest ? '游客模式' : user.username}
          </span>
        </div>

        {/* Uniform 3-Column Career KPI Grid */}
        <div
          className="num"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}
        >
          <div className="kpi-stat-card">
            <span>教练三维</span>
            <strong>
              {Math.round(career.coach.战术)}/{Math.round(career.coach.临场)}/{Math.round(career.coach.声望)}
            </strong>
            <small style={{ fontSize: 11, color: 'var(--ink-muted)', fontWeight: 700 }}>
              战术 / 临场 / 声望
            </small>
          </div>
          <div className="kpi-stat-card">
            <span>图鉴收录</span>
            <strong>
              {totalCards ? `${career.unlockedCardIds.length} / ${totalCards}` : `${career.unlockedCardIds.length} 张`}
            </strong>
            <small style={{ fontSize: 11, color: 'var(--ink-muted)', fontWeight: 700 }}>
              永久跨年保留
            </small>
          </div>
          <div className="kpi-stat-card">
            <span>历史赛年</span>
            <strong>{career.seasonHistory.length} 赛年</strong>
            <small style={{ fontSize: 11, color: 'var(--ink-muted)', fontWeight: 700 }}>
              {career.honorRecords.length} 项荣誉
            </small>
          </div>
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
              <input
                className="input"
                style={{ flex: 1, minHeight: 38 }}
                placeholder="用户名"
                value={bindUser}
                onChange={(e) => setBindUser(e.target.value)}
                required
              />
              <input
                className="input"
                style={{ flex: 1, minHeight: 38 }}
                type="password"
                placeholder="密码(≥6位)"
                value={bindPass}
                onChange={(e) => setBindPass(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              立即绑定
            </button>
          </form>
        ) : (
          <div className="card-subtle row-between">
            <span style={{ fontSize: 13, fontWeight: 700 }}>已登录：{user.username}</span>
            <button
              type="button"
              className="btn btn-sm btn-danger-soft"
              disabled={busy}
              onClick={() => void onLogout()}
            >
              退出登录
            </button>
          </div>
        )}

        {/* Tactile Collapsible Card: Switch or Login Existing Cloud Account */}
        <div className="stack" style={{ gap: 8 }}>
          <button
            type="button"
            className="collapsible-card-head"
            aria-expanded={switchAccountOpen}
            onClick={() => {
              sfx.playUiTap();
              setSwitchAccountOpen((v) => !v);
            }}
          >
            <span>切换或登录已有云端账号</span>
            <span aria-hidden="true">{switchAccountOpen ? '▴' : '▾'}</span>
          </button>
          {switchAccountOpen && (
            <form
              className="card-subtle stack"
              style={{ gap: 8 }}
              onSubmit={async (e) => {
                e.preventDefault();
                await onLogin(loginUser, loginPass);
                setLoginUser('');
                setLoginPass('');
              }}
            >
              <div className="row" style={{ gap: 6 }}>
                <input
                  className="input"
                  style={{ flex: 1, minHeight: 38 }}
                  placeholder="用户名"
                  value={loginUser}
                  onChange={(e) => setLoginUser(e.target.value)}
                  required
                />
                <input
                  className="input"
                  style={{ flex: 1, minHeight: 38 }}
                  type="password"
                  placeholder="密码"
                  value={loginPass}
                  onChange={(e) => setLoginPass(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-sm" disabled={busy}>
                切换登录
              </button>
            </form>
          )}
        </div>

        {/* Tactile Collapsible Card: Import Legacy v0.26 Offline Save */}
        <div className="stack" style={{ gap: 8 }}>
          <button
            type="button"
            className="collapsible-card-head"
            aria-expanded={legacyImportOpen}
            onClick={() => {
              sfx.playUiTap();
              setLegacyImportOpen((v) => !v);
            }}
          >
            <span>导入旧版 v0.26 离线存档</span>
            <span aria-hidden="true">{legacyImportOpen ? '▴' : '▾'}</span>
          </button>
          {legacyImportOpen && (
            <div className="card-subtle stack" style={{ gap: 8 }}>
              <textarea
                className="input"
                rows={4}
                placeholder="粘贴旧版导出的备份 JSON…"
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
          )}
        </div>
      </section>
    </div>
  );
}
