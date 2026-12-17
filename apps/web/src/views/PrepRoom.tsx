import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AGENT_FALLBACK_DATA_URI,
  agentAvatarUrl,
  applyImageFallback,
  cardPortraitUrl,
  CLUB_LOGO_FALLBACK_DATA_URI,
  clubLogoUrl,
  mapPosterUrl,
  PORTRAIT_FALLBACK_DATA_URI,
} from '../api';
import { sfx } from '../audio/sfx';
import { BottomSheet } from '../components/BottomSheet';
import { IconBack } from '../components/Icons';
import { TacticalPriorityList } from '../components/TacticalPriorityList';
import {
  AGENT_ROLES,
  getAgentRole,
  ROLE_LABELS,
  type AgentRole,
  type CatalogResponse,
  type MapId,
  type MatchView,
  type SeasonView,
  type Side,
  type TacticalPriorities,
} from '../types';

interface PrepRoomProps {
  catalog: CatalogResponse;
  season: SeasonView;
  match: MatchView;
  busy: boolean;
  onSubmitVeto: (payload: { mapId?: MapId; side?: Side }) => Promise<void>;
  onUpdatePrep: (payload: {
    mapIndex?: number;
    agents?: [string, string, string, string, string];
    priorities?: TacticalPriorities;
    iglPlayerId?: string;
    resetRecommended?: boolean;
    startLive?: boolean;
  }) => Promise<void>;
  onBackHub: () => void;
}

export function PrepRoom({
  catalog,
  season,
  match,
  busy,
  onSubmitVeto,
  onUpdatePrep,
  onBackHub,
}: PrepRoomProps) {
  const veto = match.vetoState;
  const isVetoDone = veto.done || match.status !== 'veto';
  const prevVetoDoneRef = useRef<boolean>(isVetoDone);

  const [stepTab, setStepTab] = useState<'bp' | 'agents' | 'tactics'>(isVetoDone ? 'agents' : 'bp');
  const [activeMapIdx, setActiveMapIdx] = useState<number>(0);
  const [tacticSide, setTacticSide] = useState<Side>('attack');
  const [editedSidesByMap, setEditedSidesByMap] = useState<Record<number, { attack: boolean; defense: boolean }>>({});
  const [agentDrawerPlayerIdx, setAgentDrawerPlayerIdx] = useState<number | null>(null);
  const [agentRoleFilter, setAgentRoleFilter] = useState<'all' | AgentRole>('all');
  const [agentQuery, setAgentQuery] = useState<string>('');
  const [localIglId, setLocalIglId] = useState<string | null>(season.iglPlayerId);

  useEffect(() => {
    setLocalIglId(season.iglPlayerId);
  }, [season.iglPlayerId]);

  // Auto-advance once when veto finishes, while still allowing user to click back to 'bp' to review!
  useEffect(() => {
    if (isVetoDone && !prevVetoDoneRef.current) {
      setStepTab('agents');
    }
    prevVetoDoneRef.current = isVetoDone;
  }, [isVetoDone]);

  const currentStep = veto.steps[veto.stepIndex];
  const effectiveTab = isVetoDone ? stepTab : 'bp';
  const currentPrep = match.mapPreps[activeMapIdx];
  const currentMapEdited = editedSidesByMap[activeMapIdx] ?? { attack: false, defense: false };

  // Resolve exact map being chosen for initial side
  const sideChoiceMapMeta = useMemo(() => {
    if (!currentStep || (currentStep.action !== 'side' && currentStep.action !== 'decider')) return null;
    let targetMapId: MapId | undefined = currentStep.mapId;
    if (!targetMapId) {
      const pendingPick = [...veto.picked].reverse().find((p) => !p.homeInitialSide);
      targetMapId = pendingPick?.mapId;
    }
    if (!targetMapId) {
      const used = new Set<MapId>([...veto.banned.map((b) => b.mapId), ...veto.picked.map((p) => p.mapId)]);
      targetMapId = veto.pool.find((m) => !used.has(m)) ?? veto.picked[veto.picked.length - 1]?.mapId;
    }
    return targetMapId ? catalog.maps[targetMapId] ?? null : null;
  }, [currentStep, veto.picked, veto.banned, veto.pool, catalog.maps]);

  // Live 4-role coverage counts and composition warnings for Step 2
  const roleStats = useMemo(() => {
    const counts: Record<AgentRole, number> = {
      duelist: 0,
      controller: 0,
      initiator: 0,
      sentinel: 0,
    };
    if (currentPrep) {
      for (const agent of currentPrep.homeAgents) {
        counts[getAgentRole(agent)]++;
      }
    }
    const warnings: Array<{ level: 'red' | 'amber'; text: string }> = [];
    if (counts.controller === 0) {
      warnings.push({ level: 'red', text: '缺少控场（烟位）：封烟控图受阻，将受到阵容惩罚' });
    }
    if (counts.initiator === 0) {
      warnings.push({ level: 'red', text: '缺少先锋（信息/闪光位）：进点协同与反清能力下降' });
    }
    if (counts.duelist >= 3) {
      warnings.push({ level: 'amber', text: `决斗位过多（${counts.duelist}名）：功能位偏薄，建议调整为均衡阵容` });
    }
    return { counts, warnings };
  }, [currentPrep]);

  const drawerPlayer = agentDrawerPlayerIdx !== null ? season.roster[agentDrawerPlayerIdx] ?? null : null;
  const drawerPool = useMemo(() => {
    if (!drawerPlayer) return new Set<string>();
    const extra = season.seasonalBuffs?.[drawerPlayer.playerId]?.extraAgents ?? [];
    return new Set([...drawerPlayer.agents, ...extra]);
  }, [drawerPlayer, season.seasonalBuffs]);

  const filteredAgents = useMemo(() => {
    const q = agentQuery.trim().toLowerCase();
    const list = catalog.agents.filter((a) => {
      if (agentRoleFilter !== 'all' && !AGENT_ROLES[agentRoleFilter].includes(a)) return false;
      if (q && !a.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => Number(drawerPool.has(b)) - Number(drawerPool.has(a)));
  }, [agentQuery, agentRoleFilter, catalog.agents, drawerPool]);

  const handleSelectAgent = async (agentName: string) => {
    if (agentDrawerPlayerIdx === null || !currentPrep) return;
    const next = [...currentPrep.homeAgents] as [string, string, string, string, string];
    const existingIdx = next.indexOf(agentName);
    if (existingIdx >= 0 && existingIdx !== agentDrawerPlayerIdx) {
      next[existingIdx] = next[agentDrawerPlayerIdx]!;
    }
    next[agentDrawerPlayerIdx] = agentName;
    setAgentDrawerPlayerIdx(null);
    setAgentQuery('');
    setAgentRoleFilter('all');
    sfx.playUiTap();
    await onUpdatePrep({ mapIndex: activeMapIdx, agents: next });
  };

  const handleSelectIgl = async (playerId: string) => {
    setLocalIglId(playerId);
    sfx.playUiTap();
    await onUpdatePrep({ iglPlayerId: playerId });
  };

  const handleResetRecommended = async () => {
    sfx.playUiTap();
    await onUpdatePrep({ mapIndex: activeMapIdx, resetRecommended: true });
  };

  const handleTacticOrderChange = async (nextOrder: [number, number, number, number, number]) => {
    if (!currentPrep) return;
    const nextPriorities: TacticalPriorities = {
      attack: tacticSide === 'attack' ? nextOrder : currentPrep.homePriorities.attack,
      defense: tacticSide === 'defense' ? nextOrder : currentPrep.homePriorities.defense,
    };
    setEditedSidesByMap((prev) => {
      const existing = prev[activeMapIdx] ?? { attack: false, defense: false };
      return { ...prev, [activeMapIdx]: { ...existing, [tacticSide]: true } };
    });
    sfx.playUiTap();
    await onUpdatePrep({ mapIndex: activeMapIdx, priorities: nextPriorities });
  };

  return (
    <div className="stack">
      {/* Compact Header */}
      <div className="row-between" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap', minWidth: 0, flex: 1 }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{ minHeight: 34, padding: '0 10px', flexShrink: 0 }}
            aria-label="返回赛季指挥台"
            onClick={onBackHub}
          >
            <IconBack size={15} />
          </button>
          <div className="row prep-matchup-header" style={{ gap: 5, flexWrap: 'nowrap', minWidth: 0 }}>
            <img
              src={clubLogoUrl(season.clubId)}
              alt={season.clubId}
              style={{ width: 22, height: 22, flexShrink: 0 }}
              onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
            />
            <strong className="truncate-text" style={{ fontSize: 14 }}>{season.clubId}</strong>
            <span style={{ color: 'var(--ink-muted)', fontWeight: 800, fontSize: 12, flexShrink: 0 }}>vs</span>
            <img
              src={clubLogoUrl(match.awayRoster.id)}
              alt={match.awayRoster.name}
              style={{ width: 22, height: 22, flexShrink: 0 }}
              onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
            />
            <strong className="truncate-text" style={{ fontSize: 14 }}>{match.awayRoster.name}</strong>
            <span className="badge badge-blue" style={{ flexShrink: 0 }}>BO{match.bestOf}</span>
          </div>
        </div>
        {isVetoDone && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ flexShrink: 0 }}
            disabled={busy}
            onClick={() => void onUpdatePrep({ startLive: true })}
          >
            直接开赛
          </button>
        )}
      </div>

      {/* 3-Step Capsule Switcher */}
      <div className="prep-stepper">
        <button
          type="button"
          className={`prep-step-btn ${effectiveTab === 'bp' ? 'active' : ''}`}
          aria-pressed={effectiveTab === 'bp'}
          onClick={() => setStepTab('bp')}
        >
          1 禁选 {isVetoDone ? '✓' : ''}
        </button>
        <button
          type="button"
          className={`prep-step-btn ${effectiveTab === 'agents' ? 'active' : ''}`}
          aria-pressed={effectiveTab === 'agents'}
          disabled={!isVetoDone}
          onClick={() => setStepTab('agents')}
        >
          2 特工
        </button>
        <button
          type="button"
          className={`prep-step-btn ${effectiveTab === 'tactics' ? 'active' : ''}`}
          aria-pressed={effectiveTab === 'tactics'}
          disabled={!isVetoDone}
          onClick={() => setStepTab('tactics')}
        >
          3 战术
        </button>
      </div>

      {/* BP Attribution Banner */}
      {veto.attributions.length > 0 && (
        <div className="attribution-banner" style={{ padding: '6px 10px' }}>
          <strong>{veto.attributions[veto.attributions.length - 1]!.title}</strong>
          <span>{veto.attributions[veto.attributions.length - 1]!.detail}</span>
        </div>
      )}

      {/* ==================== STEP 1: COMPACT MAP VETO ==================== */}
      {effectiveTab === 'bp' && (
        <div className="stack">
          {!veto.done && currentStep && (
            <div
              className="card-subtle row-between"
              style={{ borderColor: 'var(--blue-border)', background: 'var(--blue-soft)', padding: '8px 10px' }}
            >
              <strong style={{ fontSize: 13 }}>
                {currentStep.action === 'ban'
                  ? '请禁用 1 张图'
                  : currentStep.action === 'pick'
                    ? '请选择 1 张图'
                    : sideChoiceMapMeta
                      ? `为【${sideChoiceMapMeta.name}（${sideChoiceMapMeta.sideBiasLabel}）】选初始攻防`
                      : '选初始攻防'}
              </strong>
              {(currentStep.action === 'side' || currentStep.action === 'decider') && (
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => void onSubmitVeto({ side: 'attack' })}
                  >
                    先攻
                  </button>
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    disabled={busy}
                    onClick={() => void onSubmitVeto({ side: 'defense' })}
                  >
                    先防
                  </button>
                </div>
              )}
            </div>
          )}

          {isVetoDone && (
            <div className="card-subtle row-between" style={{ padding: '8px 10px' }}>
              <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-secondary)' }}>
                地图禁选已完成（共 {match.seriesMaps.length} 张比赛图）
              </span>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setStepTab('agents')}>
                前往特工配置 →
              </button>
            </div>
          )}

          <div className="map-grid-2">
            {veto.pool.map((mapId) => {
              const meta = catalog.maps[mapId];
              const banInfo = veto.banned.find((b) => b.mapId === mapId);
              const pickIdx = veto.picked.findIndex((p) => p.mapId === mapId);
              const pickInfo = pickIdx >= 0 ? veto.picked[pickIdx] : null;
              const ownScore = Math.round(season.mapKnowledge[mapId] ?? 50);
              const isSig = ownScore >= 75;
              const clickable =
                !veto.done && !banInfo && !pickInfo && (currentStep?.action === 'ban' || currentStep?.action === 'pick');

              return (
                <button
                  key={mapId}
                  type="button"
                  className={`map-bp-card ${banInfo ? 'banned' : ''} ${pickInfo ? 'picked' : ''}`}
                  disabled={busy || !clickable}
                  onClick={() => void onSubmitVeto({ mapId })}
                >
                  <div className="map-bp-art" style={{ height: 68 }}>
                    <img src={mapPosterUrl(mapId)} alt={meta.name} loading="lazy" />
                    {banInfo && (
                      <span className="badge badge-red" style={{ position: 'absolute', top: 4, right: 4 }}>
                        {banInfo.by === 'home' ? '我禁' : '敌禁'}
                      </span>
                    )}
                    {pickInfo && (
                      <span className="badge badge-blue" style={{ position: 'absolute', top: 4, right: 4 }}>
                        图{pickIdx + 1}·{pickInfo.homeInitialSide === 'attack' ? '攻' : pickInfo.homeInitialSide === 'defense' ? '防' : '选'}
                      </span>
                    )}
                    {isSig && !banInfo && (
                      <span className="badge badge-green" style={{ position: 'absolute', top: 4, left: 4 }}>
                        绝活
                      </span>
                    )}
                  </div>
                  <div className="row-between" style={{ padding: '6px 8px', gap: 4 }}>
                    <strong style={{ fontSize: 13 }}>{meta.name}</strong>
                    <span className="num" style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-muted)' }}>
                      {ownScore}分·{meta.sideBiasLabel}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== STEP 2: COMPACT AGENT ROSTER ==================== */}
      {effectiveTab === 'agents' && currentPrep && (
        <div className="stack">
          <div className="row-between" style={{ gap: 6 }}>
            <div className="segmented" style={{ padding: 2 }}>
              {match.mapPreps.map((mp, idx) => (
                <button
                  key={mp.mapId}
                  type="button"
                  style={{ padding: '4px 8px', fontSize: 12 }}
                  aria-pressed={activeMapIdx === idx}
                  onClick={() => setActiveMapIdx(idx)}
                >
                  图{idx + 1} {catalog.maps[mp.mapId].name}
                </button>
              ))}
            </div>
            <div className="row" style={{ gap: 6 }}>
              <span className="badge badge-blue num">
                适配 {currentPrep.homeAgentFitDelta >= 0 ? `+${currentPrep.homeAgentFitDelta}` : currentPrep.homeAgentFitDelta}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void handleResetRecommended()}
              >
                一键推荐
              </button>
            </div>
          </div>

          {/* Live 4-Role Coverage Bar & Composition Warnings */}
          <div className="role-coverage-bar">
            {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((role) => {
              const count = roleStats.counts[role];
              const isMissingCore = (role === 'controller' || role === 'initiator') && count === 0;
              const isExcessDuelist = role === 'duelist' && count >= 3;
              const badgeCls = isMissingCore
                ? 'badge-red'
                : isExcessDuelist
                  ? 'badge-amber'
                  : count > 0
                    ? 'badge-green'
                    : '';
              return (
                <span key={role} className={`badge ${badgeCls} num`}>
                  {ROLE_LABELS[role]} {count}
                </span>
              );
            })}
          </div>

          {roleStats.warnings.length > 0 && (
            <div className="stack" style={{ gap: 5 }}>
              {roleStats.warnings.map((w, idx) => (
                <div
                  key={idx}
                  className={`prep-warning-banner ${w.level}`}
                  role="alert"
                >
                  {w.text}
                </div>
              ))}
            </div>
          )}

          <section className="card stack" style={{ gap: 6 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>{catalog.maps[currentPrep.mapId].name} 出战特工 & 场上指挥</strong>
              <span className="badge">{currentPrep.homeInitialSide === 'attack' ? '先打进攻' : '先打防守'}</span>
            </div>

            {season.roster.map((player, idx) => {
              const chosen = currentPrep.homeAgents[idx]!;
              const extra = season.seasonalBuffs?.[player.playerId]?.extraAgents ?? [];
              const pool = [...player.agents, ...extra];
              const isSig = player.tier !== '铜' && player.agents[0] === chosen;
              const isTrained = extra.includes(chosen);
              const inPool = pool.includes(chosen);
              const isIgl = localIglId === player.playerId;

              return (
                <div key={player.playerId} className="agent-slot-row">
                  <button
                    type="button"
                    className="agent-slot-main"
                    onClick={() => {
                      setAgentRoleFilter('all');
                      setAgentQuery('');
                      setAgentDrawerPlayerIdx(idx);
                    }}
                  >
                    <div className="row" style={{ gap: 8, minWidth: 0, flex: 1, flexWrap: 'nowrap' }}>
                      <div className="agent-player-thumb">
                        <img
                          src={cardPortraitUrl(player)}
                          alt={player.name}
                          onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
                        />
                      </div>
                      <div style={{ minWidth: 0, textAlign: 'left' }}>
                        <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                          <strong className="truncate-text" style={{ fontSize: 13 }}>
                            {player.name}
                          </strong>
                          <span className={`tier-chip tier-${player.tier}`}>{player.tier}</span>
                          {player.igl && <span className="badge badge-blue">自带指挥</span>}
                        </div>
                        <div className="truncate-text" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          {isSig ? '★ 招牌特工 ×1.15' : isTrained ? '特训解锁' : inPool ? '熟练池内' : '池外风险'}
                        </div>
                      </div>
                    </div>

                    <div className="row" style={{ gap: 6, flexShrink: 0, flexWrap: 'nowrap' }}>
                      <img
                        src={agentAvatarUrl(chosen)}
                        alt={chosen}
                        className="agent-icon-chip"
                        onError={applyImageFallback(AGENT_FALLBACK_DATA_URI)}
                      />
                      <span
                        className={`badge ${isSig ? 'badge-green' : !inPool ? 'badge-red' : 'badge-blue'}`}
                        style={{ padding: '3px 8px' }}
                      >
                        {chosen}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    className={`btn btn-sm ${isIgl ? 'btn-primary' : ''}`}
                    style={{ flexShrink: 0, minHeight: 34, padding: '0 8px', fontSize: 12 }}
                    disabled={busy || isIgl}
                    aria-pressed={isIgl}
                    title={isIgl ? '当前场上指挥 (IGL)' : `指定 ${player.name} 为场上指挥`}
                    onClick={() => void handleSelectIgl(player.playerId)}
                  >
                    {isIgl ? 'IGL ★' : '设IGL'}
                  </button>
                </div>
              );
            })}
          </section>

          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" style={{ flex: 1 }} onClick={() => setStepTab('tactics')}>
              下一步：攻防战术
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={busy}
              onClick={() => void onUpdatePrep({ startLive: true })}
            >
              确认开赛
            </button>
          </div>

          {/* Accessible BottomSheet Agent Picker */}
          <BottomSheet
            open={agentDrawerPlayerIdx !== null && Boolean(drawerPlayer)}
            onClose={() => setAgentDrawerPlayerIdx(null)}
            title={drawerPlayer ? `为 ${drawerPlayer.name} 选特工` : '选特工'}
            closeLabel="关闭"
          >
            <div className="segmented" style={{ width: '100%' }}>
              <button
                type="button"
                style={{ flex: 1, padding: '4px 4px', fontSize: 12 }}
                aria-pressed={agentRoleFilter === 'all'}
                onClick={() => setAgentRoleFilter('all')}
              >
                全部
              </button>
              {(['duelist', 'controller', 'initiator', 'sentinel'] as AgentRole[]).map((role) => (
                <button
                  key={role}
                  type="button"
                  style={{ flex: 1, padding: '4px 4px', fontSize: 12 }}
                  aria-pressed={agentRoleFilter === role}
                  onClick={() => setAgentRoleFilter(role)}
                >
                  {ROLE_LABELS[role]}
                </button>
              ))}
            </div>

            <input
              className="input"
              style={{ minHeight: 38, padding: '6px 10px', fontSize: 13 }}
              placeholder="搜索特工（绿框为擅长池）…"
              value={agentQuery}
              onChange={(e) => setAgentQuery(e.target.value)}
            />

            {drawerPlayer && agentDrawerPlayerIdx !== null && (
              <div className="agent-picker-grid">
                {filteredAgents.map((agent) => {
                  const inPool = drawerPool.has(agent);
                  const isSig = drawerPlayer.tier !== '铜' && drawerPlayer.agents[0] === agent;
                  const isCurrent = currentPrep.homeAgents[agentDrawerPlayerIdx] === agent;
                  return (
                    <button
                      key={agent}
                      type="button"
                      className={`agent-pick-tile ${isCurrent ? 'current' : inPool ? 'proficient' : ''}`}
                      onClick={() => void handleSelectAgent(agent)}
                    >
                      <img
                        src={agentAvatarUrl(agent)}
                        alt={agent}
                        loading="lazy"
                        onError={applyImageFallback(AGENT_FALLBACK_DATA_URI)}
                      />
                      <span>{agent}</span>
                      {isSig && <em className="agent-sig-star">★</em>}
                    </button>
                  );
                })}
              </div>
            )}
          </BottomSheet>
        </div>
      )}

      {/* ==================== STEP 3: COMPACT TACTICS PRIORITY ==================== */}
      {effectiveTab === 'tactics' && currentPrep && (
        <div className="stack">
          <div className="row-between" style={{ gap: 6 }}>
            <div className="segmented" style={{ padding: 2 }}>
              {match.mapPreps.map((mp, idx) => (
                <button
                  key={mp.mapId}
                  type="button"
                  style={{ padding: '4px 8px', fontSize: 12 }}
                  aria-pressed={activeMapIdx === idx}
                  onClick={() => setActiveMapIdx(idx)}
                >
                  图{idx + 1} {catalog.maps[mp.mapId].name}
                </button>
              ))}
            </div>

            <div className="segmented" style={{ padding: 2 }}>
              <button
                type="button"
                style={{ padding: '4px 8px', fontSize: 12 }}
                aria-pressed={tacticSide === 'attack'}
                onClick={() => setTacticSide('attack')}
              >
                攻{currentMapEdited.attack ? '✓' : ''}
              </button>
              <button
                type="button"
                style={{ padding: '4px 8px', fontSize: 12 }}
                aria-pressed={tacticSide === 'defense'}
                onClick={() => setTacticSide('defense')}
              >
                防{currentMapEdited.defense ? '✓' : ''}
              </button>
            </div>
          </div>

          <section className="card stack" style={{ gap: 8 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>{tacticSide === 'attack' ? '进攻顺位' : '防守顺位'}（点条目看克制）</strong>
              <span className="badge badge-blue">前二占 76%</span>
            </div>
            <TacticalPriorityList
              side={tacticSide}
              order={currentPrep.homePriorities[tacticSide]}
              proficiencies={season.tacticalProfile[tacticSide]}
              onChange={(nextOrder) => void handleTacticOrderChange(nextOrder)}
            />
          </section>

          <button
            type="button"
            className="btn btn-primary btn-full"
            disabled={busy}
            onClick={() => void onUpdatePrep({ startLive: true })}
          >
            确认全部备战 · 进入直播间
          </button>
        </div>
      )}
    </div>
  );
}
