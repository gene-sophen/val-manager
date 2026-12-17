import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getStoredToken, setStoredToken } from './api';
import { IconAlbum, IconCards, IconHub, IconUser } from './components/Icons';
import { SfxToggleButton } from './components/SfxToggleButton';
import type {
  AuthUser,
  CareerProfile,
  CatalogResponse,
  EconomyDirective,
  MapId,
  MatchView,
  SeasonView,
  Side,
  TacticalPriorities,
} from './types';
import { AccountView } from './views/AccountView';
import { AlbumView } from './views/AlbumView';
import { MatchBroadcast } from './views/MatchBroadcast';
import { PrepRoom } from './views/PrepRoom';
import { RosterWorkbench } from './views/RosterWorkbench';
import { SeasonHub } from './views/SeasonHub';
import { WelcomeView } from './views/WelcomeView';

type TabRoute = 'hub' | 'roster' | 'album' | 'account' | 'prep' | 'match';

const VALID_ROUTES = new Set<TabRoute>(['hub', 'roster', 'album', 'account', 'prep', 'match']);

function readRouteFromHash(): TabRoute {
  if (typeof window === 'undefined') return 'hub';
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (raw === 'workbench') return 'roster';
  return VALID_ROUTES.has(raw as TabRoute) ? (raw as TabRoute) : 'hub';
}

export function App() {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [career, setCareer] = useState<CareerProfile | null>(null);
  const [season, setSeason] = useState<SeasonView | null>(null);
  const [match, setMatch] = useState<MatchView | null>(null);
  const [route, setRouteState] = useState<TabRoute>(() => readRouteFromHash());
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const lastSyncRef = useRef<number>(Date.now());
  const busyRef = useRef<boolean>(false);
  busyRef.current = busy;

  const setRoute = useCallback((next: TabRoute) => {
    setRouteState(next);
    if (typeof window !== 'undefined') {
      const targetHash = `#${next}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Listen for browser Back/Forward hash navigation
  useEffect(() => {
    const onHashChange = () => {
      setRouteState(readRouteFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const hydrateSession = useCallback(async () => {
    setLoading(true);
    setBootError(null);
    try {
      const cat = await api.getCatalog();
      setCatalog(cat);

      if (getStoredToken()) {
        try {
          const me = await api.getMe();
          setUser(me.user);
          setCareer(me.career);
          if (me.activeSeason) {
            const s = await api.getSeason(me.activeSeason.id);
            setSeason(s);
            if (s.status === 'drafting') {
              setRoute('roster');
            } else {
              const hashRoute = readRouteFromHash();
              if (hashRoute === 'prep' || hashRoute === 'match') {
                if (s.currentMatch && s.currentMatch.status !== 'completed') {
                  try {
                    const m = await api.getMatch(s.currentMatch.id);
                    setMatch(m);
                    setRoute(m.status === 'live' || m.status === 'completed' ? 'match' : 'prep');
                  } catch {
                    setRoute('hub');
                  }
                } else {
                  setRoute('hub');
                }
              }
            }
          }
        } catch {
          setStoredToken(null);
        }
      }
      lastSyncRef.current = Date.now();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '连接执教台服务失败，请检查网络或服务状态';
      setBootError(msg);
    } finally {
      setLoading(false);
    }
  }, [setRoute]);

  useEffect(() => {
    void hydrateSession();
  }, [hydrateSession]);

  // Lightweight state resync when returning to tab (throttled >= 15s, skips during live match/busy)
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (busyRef.current || !getStoredToken()) return;
      if (Date.now() - lastSyncRef.current < 15_000) return;
      if (route === 'match') return; // Never disrupt live 2D playback or pending review

      lastSyncRef.current = Date.now();
      void (async () => {
        try {
          const me = await api.getMe();
          setUser(me.user);
          setCareer(me.career);
          if (season && me.activeSeason?.id === season.id) {
            const s = await api.getSeason(season.id);
            setSeason(s);
          }
          if (route === 'prep' && match) {
            const m = await api.getMatch(match.id);
            setMatch(m);
          }
        } catch {
          // Silent background resync failure — user can still interact normally
        }
      })();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [route, season, match]);

  const runAction = async <T,>(fn: () => Promise<T>): Promise<T> => {
    setBusy(true);
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '操作失败';
      notify(msg);
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const handleStartSeason = async (clubId: string, seed?: string) => {
    await runAction(async () => {
      if (!getStoredToken()) {
        const guest = await api.createGuest();
        setStoredToken(guest.token);
        setUser(guest.user);
      }
      const s = await api.startSeason(clubId, seed);
      const me = await api.getMe();
      setCareer(me.career);
      setSeason(s);
      setMatch(null);
      setRoute('roster');
      notify(`已开启 ${s.clubId} ${s.year} 赛年，点击开启卡包组建五人首发！`);
    });
  };

  const handleLogin = async (username: string, password: string) => {
    await runAction(async () => {
      const res = await api.login(username, password);
      setStoredToken(res.token);
      setUser(res.user);
      const me = await api.getMe();
      setCareer(me.career);
      if (me.activeSeason) {
        const s = await api.getSeason(me.activeSeason.id);
        setSeason(s);
        setRoute(s.status === 'drafting' ? 'roster' : 'hub');
      } else {
        setSeason(null);
        setRoute('hub');
      }
      notify(`欢迎回来，${res.user.username}`);
    });
  };

  const handleBind = async (username: string, password: string) => {
    await runAction(async () => {
      const res = await api.bindAccount(username, password);
      setStoredToken(res.token);
      setUser(res.user);
      notify(`账号 ${res.user.username} 绑定成功，进度已永久同步云端！`);
    });
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setStoredToken(null);
    setUser(null);
    setCareer(null);
    setSeason(null);
    setMatch(null);
    setRoute('hub');
    notify('已退出登录');
  };

  const handleImportLegacy = async (jsonText: string) => {
    await runAction(async () => {
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      const res = await api.importLegacyBackup(parsed);
      setCareer(res.career);
      notify(
        `旧版存档迁移成功：图鉴 ${res.summary.importedUnlockedCount} 张、熟识 ${res.summary.importedFamiliarityCount} 人`
      );
    });
  };

  const handleLaunchMatch = async () => {
    if (!season) return;
    await runAction(async () => {
      const m = await api.createStageMatch(season.id, false);
      setMatch(m);
      setRoute(m.status === 'live' || m.status === 'completed' ? 'match' : 'prep');
    });
  };

  const handleRefreshHub = async () => {
    setRoute('hub');
    try {
      if (season) {
        const s = await api.getSeason(season.id);
        setSeason(s);
      }
      if (getStoredToken()) {
        const me = await api.getMe();
        setCareer(me.career);
      }
      lastSyncRef.current = Date.now();
    } catch (err) {
      notify(err instanceof Error ? err.message : '同步赛季数据失败，请稍后重试');
    }
  };

  // Boot Error State with Retry Button (never deadlocks!)
  if (bootError && !catalog) {
    return (
      <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16 }}>
        <section className="card stack" style={{ maxWidth: 420, width: '100%', textAlign: 'center', gap: 12 }}>
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>无法连接执教台服务</h1>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>{bootError}</p>
          <button
            type="button"
            className="btn btn-primary btn-full"
            disabled={loading}
            onClick={() => void hydrateSession()}
          >
            {loading ? '正在重连…' : '重试连接'}
          </button>
        </section>
      </div>
    );
  }

  if (loading || !catalog) {
    return (
      <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', fontWeight: 800, color: 'var(--ink-muted)' }}>
        正在连接 2027 赛年云端执教台…
      </div>
    );
  }

  // Full-immersion Live Match Broadcast (no bottom nav / sidebar jump)
  if (route === 'match' && season && match) {
    return (
      <>
        {toast && (
          <div className="toast-bar" role="status" aria-live="polite">
            {toast}
          </div>
        )}
        <MatchBroadcast
          catalog={catalog}
          season={season}
          match={match}
          busy={busy}
          onNotify={notify}
          onStepRound={() =>
            runAction(async () => {
              const res = await api.stepRound(match.id);
              setMatch(res.match);
              return res;
            })
          }
          onSimulateMap={() =>
            runAction(async () => {
              const res = await api.simulateRestOfMap(match.id);
              setMatch(res.match);
              return res;
            })
          }
          onCallTimeout={(payload: { priorities: TacticalPriorities; economyDirective: EconomyDirective }) =>
            runAction(async () => {
              const res = await api.callTimeout(match.id, payload);
              setMatch(res.match);
              notify('战术暂停生效 · 未来 3 分首推权重 76%');
            })
          }
          onApplyHalftime={(payload: { priorities: TacticalPriorities; economyDirective: EconomyDirective }) =>
            runAction(async () => {
              const res = await api.applyHalftime(match.id, payload);
              setMatch(res.match);
              notify('中场部署已更新');
            })
          }
          onBackHub={() => void handleRefreshHub()}
        />
      </>
    );
  }

  const navItems: Array<{ id: TabRoute; label: string; shortLabel: string; icon: typeof IconHub; disabled?: boolean }> = [
    { id: 'hub', label: '赛季指挥台', shortLabel: '指挥台', icon: IconHub },
    {
      id: 'roster',
      label: season?.reinforcePack ? '转会补强' : '建队与阵容',
      shortLabel: season?.reinforcePack ? '转会' : '阵容',
      icon: IconCards,
      disabled: !season,
    },
    { id: 'album', label: '图鉴荣誉', shortLabel: '图鉴', icon: IconAlbum, disabled: !career },
    { id: 'account', label: '云端账号', shortLabel: '账号', icon: IconUser, disabled: !user },
  ];

  const isAlbumRoute = route === 'album' && Boolean(career);
  const isAccountRoute = route === 'account' && Boolean(user && career);
  const isPrepRoute = route === 'prep' && Boolean(season && match);
  const isRosterRoute = route === 'roster' && Boolean(season);
  const isWelcomeView =
    !isAlbumRoute &&
    !isAccountRoute &&
    (!season || (route === 'hub' && season.status === 'abandoned'));

  // Hide sidebar on WelcomeView (matching bottom-nav); hide bottom-nav on PrepRoom (immersive like match)
  const showSidebar = !isWelcomeView && Boolean(season || user);
  const showBottomNav = showSidebar && !isPrepRoute;

  return (
    <div className={`app-shell ${showSidebar ? 'has-sidebar' : ''}`}>
      {toast && (
        <div className="toast-bar" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      {/* Desktop Tactile Sidebar (hidden on WelcomeView) */}
      {showSidebar && (
        <aside className="sidebar-nav" aria-label="主导航">
          <div className="sidebar-brand">
            <span className="sidebar-brand-dot" />
            VAL MANAGER
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className="nav-item"
                disabled={item.disabled}
                aria-current={route === item.id ? 'page' : undefined}
                onClick={() => setRoute(item.id)}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </aside>
      )}

      <main className="app-main">
        <header className="topbar">
          <h1 className="topbar-title">
            <span className={showSidebar ? 'topbar-brand-mobile' : ''}>VAL MANAGER</span>
            {season && (
              <span className="badge badge-blue">
                {season.clubId} · {season.year}
              </span>
            )}
          </h1>
          <div className="row" style={{ gap: 6 }}>
            <SfxToggleButton />
            {user && (
              <span className={`badge ${user.isGuest ? 'badge-amber' : 'badge-green'}`}>
                {user.isGuest ? '游客云存档' : user.username}
              </span>
            )}
          </div>
        </header>

        <div className={`page-wrap ${isPrepRoute || !showBottomNav ? 'no-bottom-nav' : ''}`}>
          {isAlbumRoute && career ? (
            <AlbumView catalog={catalog} career={career} />
          ) : isAccountRoute && user && career ? (
            <AccountView
              user={user}
              career={career}
              busy={busy}
              onBind={handleBind}
              onLogin={handleLogin}
              onImportLegacy={handleImportLegacy}
              onLogout={handleLogout}
            />
          ) : isWelcomeView ? (
            <WelcomeView
              catalog={catalog}
              user={user}
              busy={busy}
              onStartSeason={handleStartSeason}
              onLogin={handleLogin}
            />
          ) : isPrepRoute && season && match ? (
            <PrepRoom
              catalog={catalog}
              season={season}
              match={match}
              busy={busy}
              onSubmitVeto={(payload: { mapId?: MapId; side?: Side }) =>
                runAction(async () => {
                  const updated = await api.submitVeto(match.id, payload);
                  setMatch(updated);
                })
              }
              onUpdatePrep={(payload) =>
                runAction(async () => {
                  const updated = await api.updateMatchPrep(match.id, payload);
                  setMatch(updated);
                  if (payload.iglPlayerId) {
                    setSeason((prev) => (prev ? { ...prev, iglPlayerId: payload.iglPlayerId! } : prev));
                    notify('场上指挥 (IGL) 已更新');
                  } else if (payload.resetRecommended) {
                    notify('已重置为本图最优推荐特工阵容');
                  }
                  if (updated.status === 'live') setRoute('match');
                })
              }
              onBackHub={() => void handleRefreshHub()}
            />
          ) : isRosterRoute && season ? (
            <RosterWorkbench
              season={season}
              busy={busy}
              onNotify={notify}
              onSaveDraft={(packIndex, cardIds) =>
                runAction(async () => {
                  await api.saveDraft(season.id, packIndex, cardIds);
                })
              }
              onConfirmStarter={(packIndex, cardIds) =>
                runAction(async () => {
                  const updated = await api.confirmRoster(season.id, packIndex, cardIds);
                  setSeason(updated);
                  setRoute('hub');
                  notify('首发五人确认完毕！先在指挥台完成阶段备战再开赛');
                })
              }
              onConfirmTransfer={(cardIds) =>
                runAction(async () => {
                  const res = await api.confirmTransfer(season.id, cardIds, undefined, season.stageIndex);
                  setSeason(res.season);
                  setRoute('hub');
                  notify(`转会名单确认完毕（保留老将 ${res.retainedCount}/5）`);
                })
              }
            />
          ) : season ? (
            <SeasonHub
              catalog={catalog}
              season={season}
              busy={busy}
              onPrepAction={(payload) =>
                runAction(async () => {
                  const res = await api.applyPrepAction(
                    season.id,
                    payload,
                    season.stageIndex,
                    season.stagePrep?.pointsSpent ?? 0
                  );
                  setSeason(res.season);
                  notify(res.result.attribution.title);
                })
              }
              onResolveEvent={(optionId, stageIndex) =>
                runAction(async () => {
                  const res = await api.resolveEvent(season.id, stageIndex, optionId);
                  setSeason(res.season);
                  notify(res.outcome.attribution.title);
                })
              }
              onLaunchMatch={handleLaunchMatch}
              onGoTransfer={() => setRoute('roster')}
              onAbandonSeason={() =>
                runAction(async () => {
                  const res = await api.abandonSeason(season.id);
                  setCareer(res.career);
                  setSeason(null);
                  setMatch(null);
                  setRoute('hub');
                  notify('已归档当前赛年，图鉴与荣誉已永久保留');
                })
              }
              onStartNewSeason={() => {
                setSeason(null);
                setMatch(null);
                setRoute('hub');
              }}
            />
          ) : null}
        </div>
      </main>

      {/* Mobile Portrait Bottom Nav (hidden on WelcomeView & PrepRoom) */}
      {showBottomNav && (
        <nav className="bottom-nav" aria-label="底部导航">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className="nav-item"
                disabled={item.disabled}
                aria-current={route === item.id ? 'page' : undefined}
                onClick={() => setRoute(item.id)}
              >
                <Icon size={18} />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
