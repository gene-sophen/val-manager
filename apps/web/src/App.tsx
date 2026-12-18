import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getStoredToken, setStoredToken } from './api';
import { IconAlbum, IconCards, IconHub, IconUser } from './components/Icons';
import { SfxToggleButton } from './components/SfxToggleButton';
import { StageSettlementModal } from './components/StageSettlementModal';
import type {
  AuthUser,
  CareerProfile,
  CatalogResponse,
  EconomyDirective,
  MapId,
  MatchView,
  SeasonView,
  Side,
  StageSettlementSummary,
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
type ToastTone = 'info' | 'success' | 'warn' | 'error';

interface ToastState {
  msg: string;
  tone: ToastTone;
  id: number;
}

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
  const [scoutingPerks, setScoutingPerks] = useState<
    { revealedOpponentMaps: number; revealOpponentStarCondition: boolean } | undefined
  >(undefined);
  const [season, setSeason] = useState<SeasonView | null>(null);
  const [match, setMatch] = useState<MatchView | null>(null);
  const [route, setRouteState] = useState<TabRoute>(() => readRouteFromHash());
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [stageSettlementModal, setStageSettlementModal] = useState<{
    settlement: StageSettlementSummary;
    awayTeamName?: string;
  } | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef<number>(1);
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

  const notify = useCallback((msg: string, tone: ToastTone = 'info') => {
    const id = toastSeqRef.current++;
    setToast({ msg, tone, id });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  const handleSeriesStageSettled = useCallback(
    (settlement: StageSettlementSummary, awayTeamName?: string) => {
      setStageSettlementModal({ settlement, awayTeamName });
    },
    []
  );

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
          setScoutingPerks(me.scoutingPerks);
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
          setScoutingPerks(me.scoutingPerks);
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
      notify(msg, 'error');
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
      setScoutingPerks(me.scoutingPerks);
      setSeason(s);
      setMatch(null);
      setStageSettlementModal(null);
      setRoute('roster');
      notify(`已开启 ${s.clubId} ${s.year} 赛年，点击开启卡包组建五人首发！`, 'success');
    });
  };

  const handleLogin = async (username: string, password: string) => {
    await runAction(async () => {
      const res = await api.login(username, password);
      setStoredToken(res.token);
      setUser(res.user);
      const me = await api.getMe();
      setCareer(me.career);
      setScoutingPerks(me.scoutingPerks);
      setStageSettlementModal(null);
      if (me.activeSeason) {
        const s = await api.getSeason(me.activeSeason.id);
        setSeason(s);
        setRoute(s.status === 'drafting' ? 'roster' : 'hub');
      } else {
        setSeason(null);
        setRoute('hub');
      }
      notify(`欢迎回来，${res.user.username}`, 'success');
    });
  };

  const handleBind = async (username: string, password: string) => {
    await runAction(async () => {
      const res = await api.bindAccount(username, password);
      setStoredToken(res.token);
      setUser(res.user);
      notify(`账号 ${res.user.username} 绑定成功，进度已永久同步云端！`, 'success');
    });
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setStoredToken(null);
    setUser(null);
    setCareer(null);
    setScoutingPerks(undefined);
    setSeason(null);
    setMatch(null);
    setStageSettlementModal(null);
    setRoute('hub');
    notify('已退出登录', 'info');
  };

  const handleImportLegacy = async (jsonText: string) => {
    await runAction(async () => {
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      const res = await api.importLegacyBackup(parsed);
      setCareer(res.career);
      notify(
        `旧版存档迁移成功：图鉴 ${res.summary.importedUnlockedCount} 张、熟识 ${res.summary.importedFamiliarityCount} 人`,
        'success'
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

  const handleLaunchGrandFinal = async () => {
    if (!season) return;
    await runAction(async () => {
      const m = await api.createStageMatch(season.id, true);
      setMatch(m);
      setStageSettlementModal(null);
      setRoute(m.status === 'live' || m.status === 'completed' ? 'match' : 'prep');
      notify(`已进入 ${season.stage.name} 总决赛（BO5）作战室！`, 'success');
    });
  };

  const handleRefreshHub = async (targetRoute: TabRoute = 'hub') => {
    setRoute(targetRoute);
    try {
      if (season) {
        const s = await api.getSeason(season.id);
        setSeason(s);
      }
      if (getStoredToken()) {
        const me = await api.getMe();
        setCareer(me.career);
        setScoutingPerks(me.scoutingPerks);
      }
      lastSyncRef.current = Date.now();
    } catch (err) {
      notify(err instanceof Error ? err.message : '同步赛季数据失败，请稍后重试', 'error');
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
          <div key={toast.id} className={`toast-bar tone-${toast.tone}`} role="status" aria-live="polite">
            <span className="toast-dot" aria-hidden="true" />
            <span>{toast.msg}</span>
          </div>
        )}
        <MatchBroadcast
          key={match.id}
          catalog={catalog}
          season={season}
          match={match}
          busy={busy}
          onNotify={notify}
          onStepRound={() =>
            runAction(async () => {
              const res = await api.stepRound(match.id);
              setMatch(res.match);
              if (res.stageSettlement) {
                setStageSettlementModal({
                  settlement: res.stageSettlement,
                  awayTeamName: res.match.awayRoster.name,
                });
              }
              return res;
            })
          }
          onSimulateMap={() =>
            runAction(async () => {
              const res = await api.simulateRestOfMap(match.id);
              setMatch(res.match);
              if (res.stageSettlement) {
                setStageSettlementModal({
                  settlement: res.stageSettlement,
                  awayTeamName: res.match.awayRoster.name,
                });
              }
              return res;
            })
          }
          onCallTimeout={(payload: { priorities: TacticalPriorities; economyDirective: EconomyDirective }) =>
            runAction(async () => {
              const res = await api.callTimeout(match.id, payload);
              setMatch(res.match);
              notify('战术暂停生效 · 未来 3 分首推权重 76%', 'success');
            })
          }
          onApplyHalftime={(payload: { priorities: TacticalPriorities; economyDirective: EconomyDirective }) =>
            runAction(async () => {
              const res = await api.applyHalftime(match.id, payload);
              setMatch(res.match);
              notify('中场部署已更新', 'success');
            })
          }
          onSeriesStageSettled={handleSeriesStageSettled}
          onLaunchGrandFinal={handleLaunchGrandFinal}
          onBackHub={(dismissed) => {
            if (dismissed) setStageSettlementModal(null);
            void handleRefreshHub('hub');
          }}
          onGoTransfer={() => {
            setStageSettlementModal(null);
            void handleRefreshHub('roster');
          }}
        />
      </>
    );
  }

  const hasHubPendingActions = Boolean(
    season?.status === 'active' &&
      season.stagePrep &&
      (season.stagePrep.pointsRemaining > 0 || !season.stagePrep.eventChoiceId)
  );
  const hasTransferOpen = Boolean(season?.reinforcePack);
  const hasScoutOpen = Boolean(season?.pendingScoutPack);
  const hasPackPending = hasTransferOpen || hasScoutOpen;

  const navItems: Array<{
    id: TabRoute;
    label: string;
    shortLabel: string;
    icon: typeof IconHub;
    disabled?: boolean;
    hasBadge?: boolean;
    badgeTone?: 'blue' | 'amber';
  }> = [
    {
      id: 'hub',
      label: '赛季指挥台',
      shortLabel: '指挥台',
      icon: IconHub,
      hasBadge: hasHubPendingActions,
      badgeTone: 'blue',
    },
    {
      id: 'roster',
      label: hasTransferOpen ? '转会补强' : hasScoutOpen ? '球探试训' : '建队与阵容',
      shortLabel: hasTransferOpen ? '转会' : hasScoutOpen ? '球探' : '阵容',
      icon: IconCards,
      disabled: !season,
      hasBadge: hasPackPending,
      badgeTone: 'amber',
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
  const isSeasonHubView =
    Boolean(season) && !isAlbumRoute && !isAccountRoute && !isWelcomeView && !isPrepRoute && !isRosterRoute;

  // Hide sidebar on WelcomeView (matching bottom-nav); hide bottom-nav on PrepRoom (immersive like match)
  const showSidebar = !isWelcomeView && Boolean(season || user);
  const showBottomNav = showSidebar && !isPrepRoute;

  const routeTitle = isAlbumRoute
    ? '图鉴与荣誉'
    : isAccountRoute
      ? '云端账号'
      : isPrepRoute
        ? '赛前作战室'
        : isRosterRoute
          ? hasTransferOpen
            ? '转会补强'
            : hasScoutOpen
              ? '球探试训包'
              : '建队与阵容'
          : '赛季指挥台';

  const viewKey = isAlbumRoute
    ? 'album'
    : isAccountRoute
      ? 'account'
      : isWelcomeView
        ? 'welcome'
        : isPrepRoute
          ? `prep-${match?.id ?? ''}`
          : isRosterRoute
            ? `roster-${season?.status ?? ''}-${hasTransferOpen ? 'tx' : hasScoutOpen ? 'scout' : 'base'}`
            : `hub-${season?.id ?? ''}`;

  return (
    <div className={`app-shell ${showSidebar ? 'has-sidebar' : ''}`}>
      {toast && (
        <div key={toast.id} className={`toast-bar tone-${toast.tone}`} role="status" aria-live="polite">
          <span className="toast-dot" aria-hidden="true" />
          <span>{toast.msg}</span>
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
                <span className="nav-icon-wrap">
                  <Icon size={17} />
                  {item.hasBadge && !item.disabled && (
                    <span
                      className={`nav-badge-dot ${item.badgeTone === 'blue' ? 'blue' : ''}`}
                      aria-hidden="true"
                    />
                  )}
                </span>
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
            {showSidebar && <span className="topbar-route-title">{routeTitle}</span>}
            {season && (
              <span className="badge badge-blue">
                {season.clubId} · {season.year}
              </span>
            )}
          </h1>
          <div className="row" style={{ gap: 6 }}>
            <SfxToggleButton />
            {user &&
              (user.isGuest ? (
                <button
                  type="button"
                  className="topbar-guest-btn"
                  onClick={() => setRoute('account')}
                  title="点击绑定正式账号"
                >
                  游客云存档
                </button>
              ) : (
                <span className="badge badge-green">{user.username}</span>
              ))}
          </div>
        </header>

        <div className={`page-wrap ${isPrepRoute || !showBottomNav ? 'no-bottom-nav' : ''}`}>
          <div key={viewKey} className="view-enter">
            {isAlbumRoute && career ? (
              <AlbumView catalog={catalog} career={career} />
            ) : isAccountRoute && user && career ? (
              <AccountView
                user={user}
                career={career}
                totalCards={catalog.cards.length}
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
                scoutingPerks={scoutingPerks}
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
                      notify('场上指挥 (IGL) 已更新', 'success');
                    } else if (payload.resetRecommended) {
                      notify('已重置为本图最优推荐特工阵容', 'success');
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
                    notify('首发五人确认完毕！先在指挥台完成阶段备战再开赛', 'success');
                  })
                }
                onConfirmTransfer={(cardIds) =>
                  runAction(async () => {
                    const res = await api.confirmTransfer(season.id, cardIds, undefined, season.stageIndex);
                    setSeason(res.season);
                    setRoute('hub');
                    notify(`转会名单确认完毕（保留老将 ${res.retainedCount}/5）`, 'success');
                  })
                }
                onRerollTransfer={() =>
                  runAction(async () => {
                    const res = await api.rerollTransfer(season.id, season.stageIndex, Date.now());
                    setSeason(res.season);
                    notify('已使用大师赛奖励免费刷新转会池！请重新撕包揭晓', 'success');
                  })
                }
                onOpenScout={(focus) =>
                  runAction(async () => {
                    const res = await api.openScoutPack(season.id, focus, season.stageIndex);
                    setSeason(res.season);
                  })
                }
                onResolveScout={(payload) =>
                  runAction(async () => {
                    const res = await api.resolveScoutPack(season.id, payload, season.stageIndex);
                    setSeason(res.season);
                    setRoute('hub');
                    notify(
                      res.swappedCount > 0
                        ? `球探试训签约完成（保留老将 ${res.retainedCount}/5）`
                        : '已保留原五人首发（100% 羁绊无损）',
                      'success'
                    );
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
                    notify(res.result.attribution.title, 'success');
                  })
                }
                onResolveEvent={(optionId, stageIndex) =>
                  runAction(async () => {
                    const res = await api.resolveEvent(season.id, stageIndex, optionId);
                    setSeason(res.season);
                    notify(res.outcome.attribution.title, 'success');
                  })
                }
                onLaunchMatch={handleLaunchMatch}
                onLaunchGrandFinal={handleLaunchGrandFinal}
                onGoTransfer={() => setRoute('roster')}
                onOpenAlbum={() => setRoute('album')}
                onAbandonSeason={() =>
                  runAction(async () => {
                    const res = await api.abandonSeason(season.id);
                    setCareer(res.career);
                    setSeason(null);
                    setMatch(null);
                    setStageSettlementModal(null);
                    setRoute('hub');
                    notify('已归档当前赛年，图鉴与荣誉已永久保留', 'info');
                  })
                }
                onStartNewSeason={() => {
                  setSeason(null);
                  setMatch(null);
                  setStageSettlementModal(null);
                  setRoute('hub');
                }}
              />
            ) : null}
          </div>
        </div>
      </main>

      {isSeasonHubView && season && (
        <StageSettlementModal
          open={Boolean(stageSettlementModal)}
          clubId={season.clubId}
          awayTeamName={stageSettlementModal?.awayTeamName}
          catalog={catalog}
          settlement={stageSettlementModal?.settlement ?? null}
          onContinue={() => setStageSettlementModal(null)}
          onGoTransfer={() => {
            setStageSettlementModal(null);
            setRoute('roster');
          }}
        />
      )}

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
                <span className="nav-icon-wrap">
                  <Icon size={18} />
                  {item.hasBadge && !item.disabled && (
                    <span
                      className={`nav-badge-dot ${item.badgeTone === 'blue' ? 'blue' : ''}`}
                      aria-hidden="true"
                    />
                  )}
                </span>
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
