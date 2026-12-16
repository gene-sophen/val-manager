import { useMemo, useState } from 'react';
import { clubLogoUrl, mapPosterUrl } from '../api';
import { TacticalPriorityList } from '../components/TacticalPriorityList';
import {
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
  const [agentQuery, setAgentQuery] = useState<string>('');

  const veto = match.vetoState;
  const currentStep = veto.steps[veto.stepIndex];
  const isVetoDone = veto.done || match.status !== 'veto';
  const effectiveTab = isVetoDone ? (stepTab === 'bp' ? 'agents' : stepTab) : 'bp';

  const currentPrep = match.mapPreps[activeMapIdx];

  const filteredAgents = useMemo(() => {
    const q = agentQuery.trim().toLowerCase();
    if (!q) return catalog.agents;
    return catalog.agents.filter((a) => a.toLowerCase().includes(q));
  }, [agentQuery, catalog.agents]);

  const handleSelectAgent = async (agentName: string) => {
    if (agentDrawerPlayerIdx === null || !currentPrep) return;
    const next = [...currentPrep.homeAgents] as [string, string, string, string, string];
    const existingIdx = next.indexOf(agentName);
    if (existingIdx >= 0 && existingIdx !== agentDrawerPlayerIdx) {
      // Swap cleanly if another teammate holds that agent
      next[existingIdx] = next[agentDrawerPlayerIdx]!;
    }
    next[agentDrawerPlayerIdx] = agentName;
    setAgentDrawerPlayerIdx(null);
    setAgentQuery('');
    await onUpdatePrep({ mapIndex: activeMapIdx, agents: next });
  };

  const handleTacticOrderChange = async (nextOrder: [number, number, number, number, number]) => {
    if (!currentPrep) return;
    const nextPriorities: TacticalPriorities = {
      attack: tacticSide === 'attack' ? nextOrder : currentPrep.homePriorities.attack,
      defense: tacticSide === 'defense' ? nextOrder : currentPrep.homePriorities.defense,
    };
    setEditedSides((prev) => ({ ...prev, [tacticSide]: true }));
    await onUpdatePrep({ mapIndex: activeMapIdx, priorities: nextPriorities });
  };

  return (
    <div className="stack">
      {/* Compact Header & 3-Step Capsule Switcher */}
      <div className="row-between">
        <div className="row">
          <button type="button" className="btn btn-sm" onClick={onBackHub}>
            返回指挥台
          </button>
          <div className="row" style={{ gap: 6 }}>
            <img src={clubLogoUrl(season.clubId)} alt={season.clubId} style={{ width: 26, height: 26 }} />
            <strong>{season.clubId}</strong>
            <span style={{ color: 'var(--ink-muted)', fontWeight: 800 }}>vs</span>
            <img src={clubLogoUrl(match.awayRoster.id)} alt={match.awayRoster.name} style={{ width: 26, height: 26 }} />
            <strong>{match.awayRoster.name}</strong>
            <span className="badge badge-blue">BO{match.bestOf}</span>
          </div>
        </div>
        {isVetoDone && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => onUpdatePrep({ startLive: true })}
          >
            确认备战 · 进入直播间
          </button>
        )}
      </div>

      <div className="prep-stepper">
        <button
          type="button"
          className={`prep-step-btn ${effectiveTab === 'bp' ? 'active' : ''}`}
          onClick={() => setStepTab('bp')}
        >
          1. 地图禁选 {isVetoDone ? '✓' : ''}
        </button>
        <button
          type="button"
          className={`prep-step-btn ${effectiveTab === 'agents' ? 'active' : ''}`}
          disabled={!isVetoDone}
          onClick={() => setStepTab('agents')}
        >
          2. 整场特工
        </button>
        <button
          type="button"
          className={`prep-step-btn ${effectiveTab === 'tactics' ? 'active' : ''}`}
          disabled={!isVetoDone}
          onClick={() => setStepTab('tactics')}
        >
          3. 攻防战术
        </button>
      </div>

      {/* BP Attribution Highlights (e.g. opponent respect-banned our signature map!) */}
      {veto.attributions.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          {veto.attributions.map((a) => (
            <div key={a.id} className="attribution-banner">
              <strong>{a.title}</strong>
              <span>{a.detail}</span>
            </div>
          ))}
        </div>
      )}

      {/* ==================== STEP 1: MAP VETO (Above-the-Fold Grid!) ==================== */}
      {effectiveTab === 'bp' && (
        <div className="stack">
          {!veto.done && currentStep && (
            <div className="card-subtle row-between" style={{ borderColor: 'var(--blue-border)', background: 'var(--blue-soft)' }}>
              <strong style={{ fontSize: 14 }}>
                当前轮次：
                {currentStep.action === 'ban'
                  ? '请你禁用 1 张地图'
                  : currentStep.action === 'pick'
                    ? '请你选择 1 张地图'
                    : '请你为该图选择初始攻防阵营'}
              </strong>
              {(currentStep.action === 'side' || currentStep.action === 'decider') && (
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => onSubmitVeto({ side: 'attack' })}
                  >
                    先打进攻方
                  </button>
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    disabled={busy}
                    onClick={() => onSubmitVeto({ side: 'defense' })}
                  >
                    先打防守方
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
              const clickable = !veto.done && !banInfo && !pickInfo && (currentStep?.action === 'ban' || currentStep?.action === 'pick');

              return (
                <button
                  key={mapId}
                  type="button"
                  className={`map-bp-card ${banInfo ? 'banned' : ''} ${pickInfo ? 'picked' : ''}`}
                  disabled={busy || !clickable}
                  onClick={() => onSubmitVeto({ mapId })}
                >
                  <div className="map-bp-art">
                    <img src={mapPosterUrl(mapId)} alt={meta.name} loading="lazy" />
                    {banInfo && (
                      <span className="badge badge-red" style={{ position: 'absolute', top: 6, right: 6 }}>
                        {banInfo.by === 'home' ? '我方禁' : '对手禁'}
                      </span>
                    )}
                    {pickInfo && (
                      <span className="badge badge-blue" style={{ position: 'absolute', top: 6, right: 6 }}>
                        图{pickIdx + 1} · {pickInfo.by === 'decider' ? '决胜图' : pickInfo.by === 'home' ? '我方选' : '对手选'}
                      </span>
                    )}
                    {isSig && !banInfo && (
                      <span className="badge badge-green" style={{ position: 'absolute', top: 6, left: 6 }}>
                        绝活 {ownScore}
                      </span>
                    )}
                  </div>
                  <div className="map-bp-meta">
                    <div className="row-between">
                      <strong style={{ fontSize: 14 }}>{meta.name}</strong>
                      <span className="badge">{meta.sideBiasLabel}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }} className="num">
                      我方图分 {ownScore} · {pickInfo?.homeInitialSide ? (pickInfo.homeInitialSide === 'attack' ? '先攻' : '先防') : '待定'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== STEP 2: SERIES AGENTS (Bottom Sheet Search — IME Safe!) ==================== */}
      {effectiveTab === 'agents' && currentPrep && (
        <div className="stack">
          <div className="row-between">
            <div className="segmented">
              {match.mapPreps.map((mp, idx) => (
                <button
                  key={mp.mapId}
                  type="button"
                  aria-pressed={activeMapIdx === idx}
                  onClick={() => setActiveMapIdx(idx)}
                >
                  图{idx + 1} {catalog.maps[mp.mapId].name}
                </button>
              ))}
            </div>
            <span className="badge badge-blue num">
              阵容适配 {currentPrep.homeAgentFitDelta >= 0 ? `+${currentPrep.homeAgentFitDelta}` : currentPrep.homeAgentFitDelta}
            </span>
          </div>

          <section className="card stack">
            <div className="section-title" style={{ marginBottom: 0 }}>
              <span>{catalog.maps[currentPrep.mapId].name} · 点击选手更换特工</span>
              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                {currentPrep.homeInitialSide === 'attack' ? '初始进攻方' : '初始防守方'}
              </span>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              {season.roster.map((player, idx) => {
                const chosen = currentPrep.homeAgents[idx]!;
                const extra = season.seasonalBuffs?.[player.playerId]?.extraAgents ?? [];
                const pool = [...player.agents, ...extra];
                const isSig = player.tier !== '铜' && player.agents[0] === chosen;
                const isTrained = extra.includes(chosen);
                const inPool = pool.includes(chosen);

                return (
                  <div
                    key={player.playerId}
                    className="row-between card-subtle"
                    style={{ padding: '10px 12px' }}
                  >
                    <div>
                      <div className="row" style={{ gap: 6 }}>
                        <strong>{player.name}</strong>
                        <span className={`tier-chip tier-${player.tier}`}>{player.tier}</span>
                        {season.iglPlayerId === player.playerId && <span className="badge badge-cyan">IGL 指挥</span>}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                        擅长池：{pool.join(' / ')}
                      </div>
                    </div>

                    <div className="row">
                      {isSig && <span className="badge badge-green">招牌 ×1.15</span>}
                      {isTrained && <span className="badge badge-blue">特训解锁</span>}
                      {!inPool && <span className="badge badge-red">池外风险</span>}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setAgentDrawerPlayerIdx(idx)}
                      >
                        {chosen} · 更换
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Bottom Sheet Agent Picker with Controlled Search (Zero IME Disruption!) */}
          {agentDrawerPlayerIdx !== null && (
            <div className="sheet-backdrop" onClick={() => setAgentDrawerPlayerIdx(null)}>
              <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
                <div className="section-title">
                  <span>为 {season.roster[agentDrawerPlayerIdx]?.name} 选择特工</span>
                  <button type="button" className="btn btn-sm" onClick={() => setAgentDrawerPlayerIdx(null)}>
                    关闭
                  </button>
                </div>
                <input
                  className="input"
                  placeholder="输入特工名称搜索（支持中文输入法）…"
                  value={agentQuery}
                  onChange={(e) => setAgentQuery(e.target.value)}
                  style={{ marginBottom: 12 }}
                  autoFocus
                />
                <div className="row" style={{ gap: 8 }}>
                  {filteredAgents.map((agent) => {
                    const p = season.roster[agentDrawerPlayerIdx]!;
                    const inPool = p.agents.includes(agent) || (season.seasonalBuffs?.[p.playerId]?.extraAgents ?? []).includes(agent);
                    const isCurrent = currentPrep.homeAgents[agentDrawerPlayerIdx] === agent;
                    return (
                      <button
                        key={agent}
                        type="button"
                        className={`btn btn-sm ${isCurrent ? 'btn-primary' : inPool ? 'btn-success' : ''}`}
                        onClick={() => handleSelectAgent(agent)}
                      >
                        {agent}
                        {inPool ? ' ★' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== STEP 3: TACTICS PRIORITY (Drag + Pin-to-Top) ==================== */}
      {effectiveTab === 'tactics' && currentPrep && (
        <div className="stack">
          <div className="row-between">
            <div className="segmented">
              {match.mapPreps.map((mp, idx) => (
                <button
                  key={mp.mapId}
                  type="button"
                  aria-pressed={activeMapIdx === idx}
                  onClick={() => setActiveMapIdx(idx)}
                >
                  图{idx + 1} {catalog.maps[mp.mapId].name}
                </button>
              ))}
            </div>

            <div className="segmented">
              <button type="button" aria-pressed={tacticSide === 'attack'} onClick={() => setTacticSide('attack')}>
                进攻排序 {editedSides.attack ? '✓' : ''}
              </button>
              <button type="button" aria-pressed={tacticSide === 'defense'} onClick={() => setTacticSide('defense')}>
                防守排序 {editedSides.defense ? '✓' : ''}
              </button>
            </div>
          </div>

          <section className="card stack">
            <div className="section-title" style={{ marginBottom: 0 }}>
              <span>{tacticSide === 'attack' ? '进攻五类战术优先级' : '防守五类战术优先级'}（支持拖拽或一键置顶）</span>
              <span className="badge badge-blue">前二顺位占 76%</span>
            </div>
            <TacticalPriorityList
              side={tacticSide}
              order={currentPrep.homePriorities[tacticSide]}
              proficiencies={season.tacticalProfile[tacticSide]}
              onChange={handleTacticOrderChange}
            />
          </section>
        </div>
      )}
    </div>
  );
}
