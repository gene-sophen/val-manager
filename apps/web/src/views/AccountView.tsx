import { useState } from 'react';
import type { AuthUser, CareerProfile } from '../types';

interface AccountViewProps {
  user: AuthUser;
  career: CareerProfile;
  busy: boolean;
  onBind: (username: string, password: string) => Promise<void>;
  onLogin: (username: string, password: string) => Promise<void>;
  onImportLegacy: (jsonText: string) => Promise<void>;
  onLogout: () => void;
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
    <div className="two-col equal">
      <section className="card stack">
        <div className="section-title" style={{ marginBottom: 0 }}>
          <span>云端账号与跨设备同步</span>
          <span className={`badge ${user.isGuest ? 'badge-amber' : 'badge-green'}`}>
            {user.isGuest ? '游客模式' : `已绑定：${user.username}`}
          </span>
        </div>

        <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
          你的所有赛年进度、图鉴收集与回合回放均实时保存在服务器数据库。绑定正式账号后，可在手机与电脑浏览器无缝接力执教。
        </p>

        {user.isGuest ? (
          <form
            className="card-subtle stack"
            onSubmit={async (e) => {
              e.preventDefault();
              await onBind(bindUser, bindPass);
              setBindUser('');
              setBindPass('');
            }}
          >
            <strong style={{ fontSize: 14 }}>无损绑定正式账号（100% 保留当前进度）</strong>
            <input className="input" placeholder="设置用户名（3–32 位）" value={bindUser} onChange={(e) => setBindUser(e.target.value)} required />
            <input className="input" type="password" placeholder="设置密码（至少 6 位）" value={bindPass} onChange={(e) => setBindPass(e.target.value)} required />
            <button type="submit" className="btn btn-primary" disabled={busy}>
              绑定并开启跨设备同步
            </button>
          </form>
        ) : (
          <div className="card-subtle row-between">
            <span style={{ fontSize: 13, fontWeight: 700 }}>当前登录账号：{user.username}</span>
            <button type="button" className="btn btn-sm btn-danger-soft" onClick={onLogout}>
              退出登录
            </button>
          </div>
        )}

        <details>
          <summary style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-muted)', cursor: 'pointer' }}>
            切换登录其他账号
          </summary>
          <form
            className="stack"
            style={{ marginTop: 10 }}
            onSubmit={async (e) => {
              e.preventDefault();
              await onLogin(loginUser, loginPass);
              setLoginUser('');
              setLoginPass('');
            }}
          >
            <input className="input" placeholder="用户名" value={loginUser} onChange={(e) => setLoginUser(e.target.value)} required />
            <input className="input" type="password" placeholder="密码" value={loginPass} onChange={(e) => setLoginPass(e.target.value)} required />
            <button type="submit" className="btn btn-sm" disabled={busy}>
              切换登录
            </button>
          </form>
        </details>
      </section>

      <section className="card stack">
        <div className="section-title" style={{ marginBottom: 0 }}>导入旧版 v0.26 PWA 存档备份</div>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
          粘贴旧版 PWA“设置 → 导出备份”得到的 JSON 内容，即可将教练三维、地图教练积累、选手熟识度、已解锁图鉴与历史荣誉迁移到云端。
        </p>
        <textarea
          className="input"
          rows={6}
          placeholder='粘贴旧版备份 JSON，例如 {"state":{"coach":{"战术":62,"临场":58,"声望":70}...}}'
          value={legacyText}
          onChange={(e) => setLegacyText(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-success"
          disabled={busy || !legacyText.trim()}
          onClick={async () => {
            await onImportLegacy(legacyText);
            setLegacyText('');
          }}
        >
          一键迁移旧版存档到云端
        </button>

        <div className="card-subtle num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
          当前云端档案统计：教练 {Math.round(career.coach.战术)}/{Math.round(career.coach.临场)}/{Math.round(career.coach.声望)} · 图鉴 {career.unlockedCardIds.length} 张 · 历史赛年 {career.seasonHistory.length} 年
        </div>
      </section>
    </div>
  );
}
