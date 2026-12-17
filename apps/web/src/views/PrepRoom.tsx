import { useMemo, useState } from 'react';
import { agentAvatarUrl, cardPortraitUrl, clubLogoUrl, mapPosterUrl } from '../api';
import { sfx } from '../audio/sfx';
import { IconBack } from '../components/Icons';
import { TacticalPriorityList } from '../components/TacticalPriorityList';
import {
  AGENT_ROLES,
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
  const [stepTab, setStepTab] = useState<'bp' | 'agents' | 'tactics'>(match.status === 'veto' ? 'bp' : 'agents');
  const [activeMapIdx, setActiveMapIdx] = useState<number>(0);
  const [tacticSide, setTacticSide] = useState<Side>('attack');
  const [editedSides, setEditedSides] = useState<{ attack: boolean; defense: boolean }>({ attack: false, defense: false });
  const [agentDrawerPlayerIdx, setAgentDrawerPlayerIdx] = useState<number | null>(null);
  const [agentRoleFilter, setAgentRoleFilter] = useState<'all' | AgentRole>('all');
  const [agentQuery, setAgentQuery] = useState<string>('');

  const veto = match.vetoState;
  const currentStep = veto.steps[veto.stepIndex];
  const isVetoDone = veto.done || match.status !== 'veto';
  const effectiveTab = isVetoDone ? (stepTab === 'bp' ? 'agents' : stepTab) : 'bp';

  const currentPrep = match.mapPreps[activeMapIdx];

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
    // Sort proficient agents to the very top for instant 1-tap selection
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

  const handleTacticOrderChange = async (nextOrder: [number, number, number, number, number]) => {
    if (!currentPrep) return;
    const nextPriorities: TacticalPriorities = {
      attack: tacticSide === 'attack' ? nextOrder : currentPrep.homePriorities.attack,
      defense: tacticSide === 'defense' ? nextOrder : currentPrep.homePriorities.defense,
    };
    setEditedSides((prev) => ({ ...prev, [tacticSide]: true }));
    sfx.playUiTap();
    await onUpdatePrep({ mapIndex: activeMapIdx, priorities: nextPriorities });
  };

  return (
    <div className="stack">
      {/* Compact Header */}
      <div className="row-between" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap', minWidth: 0 }}>
          <button type="button" className="btn btn-sm" style={{ minHeight: 32, padding: '0 8px' }} onClick={onBackHub}>
            <IconBack size={15} />
          </button>
          <div className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
            <img src={clubLogoUrl(season.clubId)} alt={season.clubId} style={{ width: 22, height: 22 }} />
            <strong style={{ fontSize: 14 }}>{season.clubId}</strong>
            <span style={{ color: 'var(--ink-muted)', fontWeight: 800, fontSize: 12 }}>vs</span>
            <img src={clubLogoUrl(match.awayRoster.id)} alt={match.awayRoster.name} style={{ width: 22, height: 22 }} />
            <strong style={{ fontSize: 14 }}>{match.awayRoster.name}</strong>
            <span className="badge badge-blue">BO{match.bestOf}</span>
          </div>
        </div>
        {isVetoDone && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ flexShrink: 0 }}
            disabled={busy}
            onClick={() => onUpdatePrep({ startLive: true })}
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
          onClick={() => setStepTab('bp')}
        >
          1 禁选 {isVetoDone ? '✓' : ''}
        </button>
        <button
          type="button"
          className={`prep-step-btn ${effectiveTab === 'agents' ? 'active' : ''}`}
          disabled={!isVetoDone}
          onClick={() => setStepTab('agents')}
        >
          2 特工
        </button>
        <button
          type="button"
          className={`prep-step-btn ${effectiveTab === 'tactics' ? 'active' : ''}`}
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
                    : '选初始攻防'}
              </strong>
              {(currentStep.action === 'side' || currentStep.action === 'decider') && (
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => onSubmitVeto({ side: 'attack' })}
                  >
                    先攻
                  </button>
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    disabled={busy}
                    onClick={() => onSubmitVeto({ side: 'defense' })}
                  >
                    先防
                  </button>
                </div>
              )}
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
                  onClick={() => onSubmitVeto({ mapId })}
                >
                  <div className="map-bp-art" style={{ height: 68 }}>
                    <img src={mapPosterUrl(mapId)} alt={meta.name} loading="lazy" />
                    {banInfo && (
                      <span className="badge badge-red" style={{ position: 'absolute', top: 4, right: 4, fontSize: 11 }}>
                        {banInfo.by === 'home' ? '我禁' : '敌禁'}
                      </span>
                    )}
                    {pickInfo && (
                      <span className="badge badge-blue" style={{ position: 'absolute', top: 4, right: 4, fontSize: 11 }}>
                        图{pickIdx + 1}·{pickInfo.homeInitialSide === 'attack' ? '攻' : pickInfo.homeInitialSide === 'defense' ? '防' : '选'}
                      </span>
                    )}
                    {isSig && !banInfo && (
                      <span className="badge badge-green" style={{ position: 'absolute', top: 4, left: 4, fontSize: 11 }}>
                        绝活
                      </span>
                    )}
                  </div>
                  <div className="row-between" style={{ padding: '6px 8px', gap: 4 }}>
                    <strong style={{ fontSize: 13 }}>{meta.name}</strong>
                    <span className="num" style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-muted)' }}>
                      {ownScore}分·{meta.sideBiasLabel}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== STEP 2: COMPACT AGENT ROSTER (Single-Screen!) ==================== */}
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
            <span className="badge badge-blue num">
              适配 {currentPrep.homeAgentFitDelta >= 0 ? `+${currentPrep.homeAgentFitDelta}` : currentPrep.homeAgentFitDelta}
            </span>
          </div>

          <section className="card stack" style={{ gap: 6 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>{catalog.maps[currentPrep.mapId].name} 出战特工</strong>
              <span className="badge">{currentPrep.homeInitialSide === 'attack' ? '先打进攻' : '先打防守'}</span>
            </div>

            {season.roster.map((player, idx) => {
              const chosen = currentPrep.homeAgents[idx]!;
              const extra = season.seasonalBuffs?.[player.playerId]?.extraAgents ?? [];
              const pool = [...player.agents, ...extra];
              const isSig = player.tier !== '铜' && player.agents[0] === chosen;
              const isTrained = extra.includes(chosen);
              const inPool = pool.includes(chosen);

              return (
                <button
                  key={player.playerId}
                  type="button"
                  className="agent-slot-row"
                  onClick={() => {
                    setAgentRoleFilter('all');
                    setAgentQuery('');
                    setAgentDrawerPlayerIdx(idx);
                  }}
                >
                  <div className="row" style={{ gap: 8, minWidth: 0, flex: 1, flexWrap: 'nowrap' }}>
                    <div className="agent-player-thumb">
                      <img src={cardPortraitUrl(player)} alt={player.name} />
                    </div>
                    <div style={{ minWidth: 0, textAlign: 'left' }}>
                      <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                        <strong style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {player.name}
                        </strong>
                        <span className={`tier-chip tier-${player.tier}`} style={{ fontSize: 10, padding: '1px 4px' }}>
                          {player.tier}
                        </span>
                        {season.iglPlayerId === player.playerId && (
                          <span className="badge badge-cyan" style={{ fontSize: 10, padding: '0 4px' }}>IGL</span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {isSig ? '★ 招牌特工 ×1.15' : isTrained ? '特训解锁' : inPool ? '熟练池内' : '池外风险'}
                      </div>
                    </div>
                  </div>

                  <div className="row" style={{ gap: 6, flexShrink: 0, flexWrap: 'nowrap' }}>
                    <img
                      src={agentAvatarUrl(chosen)}
                      alt={chosen}
                      className="agent-icon-chip"
                    />
                    <span
                      className={`badge ${isSig ? 'badge-green' : !inPool ? 'badge-red' : 'badge-blue'}`}
                      style={{ fontSize: 12, padding: '3px 8px' }}
                    >
                      {chosen}
                    </span>
                  </div>
                </button>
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
              onClick={() => onUpdatePrep({ startLive: true })}
            >
              确认开赛
            </button>
          </div>

          {/* Upgraded Bottom Sheet Agent Picker: Role Tabs + Portraits + Proficient Pinned Top */}
          {agentDrawerPlayerIdx !== null && drawerPlayer && (
            <div className="sheet-backdrop" onClick={() => setAgentDrawerPlayerIdx(null)}>
              <div className="sheet-panel stack" style={{ gap: 10 }} onClick={(e) => e.stopPropagation()}>
                <div className="row-between" style={{ flexWrap: 'nowrap' }}>
                  <strong style={{ fontSize: 15 }}>为 {drawerPlayer.name} 选特工</strong>
                  <button type="button" className="btn btn-sm" onClick={() => setAgentDrawerPlayerIdx(null)}>
                    关闭
                  </button>
                </div>

                <div className="segmented" style={{ width: '100%' }}>
                  <button type="button" style={{ flex: 1, padding: '4px 4px', fontSize: 12 }} aria-pressed={agentRoleFilter === 'all'} onClick={() => setAgentRoleFilter('all')}>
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
                  style={{ minHeight: 36, padding: '6px 10px', fontSize: 13 }}
                  placeholder="搜索特工（绿框为擅长池）…"
                  value={agentQuery}
                  onChange={(e) => setAgentQuery(e.target.value)}
                />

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
                        onClick={() => handleSelectAgent(agent)}
                      >
                        <img src={agentAvatarUrl(agent)} alt={agent} loading="lazy" />
                        <span>{agent}</span>
                        {isSig && <em className="agent-sig-star">★</em>}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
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
                攻{editedSides.attack ? '✓' : ''}
              </button>
              <button
                type="button"
                style={{ padding: '4px 8px', fontSize: 12 }}
                aria-pressed={tacticSide === 'defense'}
                onClick={() => setTacticSide('defense')}
              >
                防{editedSides.defense ? '✓' : ''}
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
              onChange={handleTacticOrderChange}
            />
          </section>

          <button
            type="button"
            className="btn btn-primary btn-full"
            disabled={busy}
            onClick={() => onUpdatePrep({ startLive: true })}
          >
            确认全部备战 · 进入直播间
          </button>
        </div>
      )}
    </div>
  );
}
