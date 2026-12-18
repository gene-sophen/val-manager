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
  DIAMOND_MOMENT_RULES,
  getAgentRole,
  GOLD_TRAIT_RULES,
  ROLE_LABELS,
  TACTIC_MATRIX,
  TACTIC_NAMES,
  type AgentRole,
  type CatalogResponse,
  type MapId,
  type MatchView,
  type OpponentScoutingPreview,
  type SeasonView,
  type Side,
  type TacticalPriorities,
} from '../types';

const GOLD_CONDITION_HINTS: Record<string, string> = {
  opening: '开局首杀对枪触发枪法爆发',
  rush: '爆弹强攻提速局触发双维强化',
  multikill: '连杀起势时触发火力加成',
  'match-point': '赛点/关键分触发全维强化',
  clutch: '残局单挑阶段触发意识强化',
  combo: '团队技能联动时触发协同强化',
  trade: '队友倒地补枪时触发协同强化',
  'loss-streak': '连败逆风局触发稳盘强化',
  ambush: '绕后/设伏偷袭触发意识强化',
  defense: '防守方架点守包触发协同/意识',
  information: '控图侦察局触发意识洞察',
};

function findBestDefenseCounter(oppAtkIdx: number): number {
  let bestIdx = 0;
  let minVal = Infinity;
  for (let d = 0; d < 5; d++) {
    const v = TACTIC_MATRIX[oppAtkIdx]?.[d] ?? 0;
    if (v < minVal) {
      minVal = v;
      bestIdx = d;
    }
  }
  return bestIdx;
}

function findBestAttackCounter(oppDefIdx: number): number {
  let bestIdx = 0;
  let maxVal = -Infinity;
  for (let a = 0; a < 5; a++) {
    const v = TACTIC_MATRIX[a]?.[oppDefIdx] ?? 0;
    if (v > maxVal) {
      maxVal = v;
      bestIdx = a;
    }
  }
  return bestIdx;
}

function buildFallbackScouting(
  match: MatchView,
  activeMaps: MapId[],
  scoutingPerks?: { revealedOpponentMaps: number; revealOpponentStarCondition: boolean }
): OpponentScoutingPreview {
  const away = match.awayRoster;
  const mapEntries = (activeMaps.length > 0 ? activeMaps : (Object.keys(away.mapKnowledge) as MapId[]))
    .map((mapId) => ({ mapId, score: Math.round(away.mapKnowledge[mapId] ?? 50) }))
    .sort((a, b) => b.score - a.score);

  const revealCount = Math.max(2, scoutingPerks?.revealedOpponentMaps ?? 2);
  const strongMaps = mapEntries.slice(0, Math.min(2, revealCount));
  const weakMap = mapEntries.length >= 3 ? mapEntries[mapEntries.length - 1]! : null;

  const atkProf = away.tacticalProfile?.attack ?? [50, 50, 50, 50, 50];
  const defProf = away.tacticalProfile?.defense ?? [50, 50, 50, 50, 50];
  let favAtkIdx = 0;
  let favDefIdx = 0;
  for (let i = 1; i < 5; i++) {
    if ((atkProf[i] ?? 0) > (atkProf[favAtkIdx] ?? 0)) favAtkIdx = i;
    if ((defProf[i] ?? 0) > (defProf[favDefIdx] ?? 0)) favDefIdx = i;
  }

  const counterDefIdx = findBestDefenseCounter(favAtkIdx);
  const counterAtkIdx = findBestAttackCounter(favDefIdx);

  const starPlayers = [...away.players]
    .sort((a, b) => b.rating - a.rating)
    .slice(0, 2)
    .map((p) => {
      const traitOrMoment = p.moment ?? p.trait ?? null;
      let traitConditionHint: string | null = null;
      if (scoutingPerks?.revealOpponentStarCondition && traitOrMoment) {
        const dRule = DIAMOND_MOMENT_RULES.find((r) => r.moment === p.moment);
        if (dRule) {
          traitConditionHint = dRule.condition;
        } else if (p.trait && GOLD_TRAIT_RULES[p.trait]) {
          const cond = GOLD_TRAIT_RULES[p.trait]!.condition;
          traitConditionHint = GOLD_CONDITION_HINTS[cond] ?? cond;
        }
      }
      return {
        name: p.name,
        rating: p.rating,
        signatureAgent: p.agents[0] ?? '捷风',
        tier: p.tier,
        traitOrMoment,
        traitConditionHint,
      };
    });

  const maxAtk = atkProf[favAtkIdx] ?? 50;
  const maxDef = defProf[favDefIdx] ?? 50;
  const archetypeLabel =
    favAtkIdx === 0 && maxAtk >= 65
      ? '提速爆弹流'
      : favDefIdx === 4 && maxDef >= 65
        ? '稳守残局流'
        : favAtkIdx === 1 && maxAtk >= 65
          ? '纪律控图流'
          : '均衡职业体系';

  return {
    clubId: away.id,
    name: away.name,
    region: away.region,
    roundLabel: match.roundLabel ?? (match.bestOf === 5 ? '总决赛 BO5' : '半决赛 BO3'),
    bestOf: match.bestOf === 5 ? 5 : 3,
    archetypeLabel,
    starPlayers,
    strongMaps,
    weakMap,
    favoriteAttackTactic: TACTIC_NAMES.attack[favAtkIdx] ?? '爆弹强攻',
    favoriteDefenseTactic: TACTIC_NAMES.defense[favDefIdx] ?? '前压争夺',
    counterAttackHint: TACTIC_NAMES.defense[counterDefIdx] ?? '诱敌设伏',
    counterDefenseHint: TACTIC_NAMES.attack[counterAtkIdx] ?? '爆弹强攻',
  };
}

interface PrepRoomProps {
  catalog: CatalogResponse;
  season: SeasonView;
  match: MatchView;
  busy: boolean;
  scoutingPerks?: { revealedOpponentMaps: number; revealOpponentStarCondition: boolean };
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
  scoutingPerks,
  onSubmitVeto,
  onUpdatePrep,
  onBackHub,
}: PrepRoomProps) {
  const veto = match.vetoState;
  const isVetoDone = veto.done || match.status !== 'veto';
  const prevVetoDoneRef = useRef<boolean>(isVetoDone);

  const [stepTab, setStepTab] = useState<'bp' | 'agents' | 'tactics'>(isVetoDone ? 'agents' : 'bp');
  const [scoutingOpen, setScoutingOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 720 : true
  );
  const [activeMapIdx, setActiveMapIdx] = useState<number>(0);
  const [tacticSide, setTacticSide] = useState<Side>('attack');
  const [editedSidesByMap, setEditedSidesByMap] = useState<Record<number, { attack: boolean; defense: boolean }>>({});
  const [agentDrawerPlayerIdx, setAgentDrawerPlayerIdx] = useState<number | null>(null);
  const [agentRoleFilter, setAgentRoleFilter] = useState<'all' | AgentRole>('all');
  const [agentQuery, setAgentQuery] = useState<string>('');
  const [localIglId, setLocalIglId] = useState<string | null>(season.iglPlayerId);
  const [lastAiMapId, setLastAiMapId] = useState<MapId | null>(null);
  const [fitChangeDelta, setFitChangeDelta] = useState<number | null>(null);

  const seenAiMapsRef = useRef<Set<MapId>>(
    new Set([
      ...veto.banned.filter((b) => b.by === 'away').map((b) => b.mapId),
      ...veto.picked.filter((p) => p.by === 'away').map((p) => p.mapId),
    ])
  );
  const aiPulseTimerRef = useRef<number | null>(null);
  const prevFitRef = useRef<{ mapId: MapId; value: number } | null>(null);
  const fitDeltaTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setLocalIglId(season.iglPlayerId);
  }, [season.iglPlayerId]);

  useEffect(() => {
    return () => {
      if (aiPulseTimerRef.current !== null) window.clearTimeout(aiPulseTimerRef.current);
      if (fitDeltaTimerRef.current !== null) window.clearTimeout(fitDeltaTimerRef.current);
    };
  }, []);

  // Track the latest map AI banned or picked so we can pulse it visually
  useEffect(() => {
    const aiActionMaps: MapId[] = [
      ...veto.banned.filter((b) => b.by === 'away').map((b) => b.mapId),
      ...veto.picked.filter((p) => p.by === 'away').map((p) => p.mapId),
    ];
    let newlyActed: MapId | null = null;
    for (const m of aiActionMaps) {
      if (!seenAiMapsRef.current.has(m)) {
        seenAiMapsRef.current.add(m);
        newlyActed = m;
      }
    }
    if (newlyActed) {
      setLastAiMapId(newlyActed);
      if (aiPulseTimerRef.current !== null) window.clearTimeout(aiPulseTimerRef.current);
      aiPulseTimerRef.current = window.setTimeout(() => {
        setLastAiMapId(null);
        aiPulseTimerRef.current = null;
      }, 2400);
    }
  }, [veto.banned, veto.picked]);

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
  const recentVetoAttributions = veto.attributions.slice(-2);

  const scoutingReport = useMemo<OpponentScoutingPreview>(
    () => match.scouting ?? buildFallbackScouting(match, season.activeMaps, scoutingPerks),
    [match, season.activeMaps, scoutingPerks]
  );
  const resolvedRoundLabel =
    match.roundLabel ?? scoutingReport.roundLabel ?? (match.bestOf === 5 ? '总决赛 BO5' : '半决赛 BO3');

  // Track homeAgentFitDelta changes on the active map and flash a delta badge
  useEffect(() => {
    if (!currentPrep) return;
    const prev = prevFitRef.current;
    if (prev && prev.mapId === currentPrep.mapId && prev.value !== currentPrep.homeAgentFitDelta) {
      const diff = Number((currentPrep.homeAgentFitDelta - prev.value).toFixed(1));
      if (diff !== 0) {
        setFitChangeDelta(diff);
        if (fitDeltaTimerRef.current !== null) window.clearTimeout(fitDeltaTimerRef.current);
        fitDeltaTimerRef.current = window.setTimeout(() => {
          setFitChangeDelta(null);
          fitDeltaTimerRef.current = null;
        }, 2600);
      }
    } else if (!prev || prev.mapId !== currentPrep.mapId) {
      setFitChangeDelta(null);
    }
    prevFitRef.current = { mapId: currentPrep.mapId, value: currentPrep.homeAgentFitDelta };
  }, [currentPrep?.mapId, currentPrep?.homeAgentFitDelta]);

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
            <span className={`badge ${match.bestOf === 5 ? 'badge-amber' : 'badge-blue'}`} style={{ flexShrink: 0 }}>
              {resolvedRoundLabel}
            </span>
          </div>
        </div>
      </div>

      {/* Collapsible Opponent Scouting War Room Card */}
      <section className="scouting-war-card">
        <button
          type="button"
          className="scouting-war-head"
          aria-expanded={scoutingOpen}
          onClick={() => {
            sfx.playUiTap();
            setScoutingOpen((v) => !v);
          }}
        >
          <div className="row" style={{ gap: 7, minWidth: 0, flexWrap: 'nowrap' }}>
            <img
              src={clubLogoUrl(scoutingReport.clubId)}
              alt={scoutingReport.name}
              style={{ width: 22, height: 22, objectFit: 'contain', flexShrink: 0 }}
              onError={applyImageFallback(CLUB_LOGO_FALLBACK_DATA_URI)}
            />
            <strong className="truncate-text" style={{ fontSize: 13 }}>
              赛前球探报告 · {scoutingReport.name}（{scoutingReport.region}）
            </strong>
            <span className="badge badge-cyan" style={{ flexShrink: 0 }}>
              {scoutingReport.archetypeLabel}
            </span>
          </div>
          <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--blue)', flexShrink: 0 }}>
            {scoutingOpen ? '收起 ▴' : '展开情报 ▾'}
          </span>
        </button>

        {scoutingOpen && (
          <div className="scouting-war-body stack" style={{ gap: 8 }}>
            {/* Strong Maps & Weak Map */}
            <div className="scouting-row-grid">
              <div className="scouting-block">
                <span className="scouting-label">对手强图 / 弱图（禁选参考）</span>
                <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                  {scoutingReport.strongMaps.map((m) => (
                    <span key={m.mapId} className="badge badge-red num">
                      强·{catalog.maps[m.mapId]?.name ?? m.mapId} {Math.round(m.score)}
                    </span>
                  ))}
                  {scoutingReport.weakMap && (
                    <span className="badge badge-green num">
                      弱·{catalog.maps[scoutingReport.weakMap.mapId]?.name ?? scoutingReport.weakMap.mapId}{' '}
                      {Math.round(scoutingReport.weakMap.score)}
                    </span>
                  )}
                </div>
              </div>

              {/* Star Players Alert */}
              <div className="scouting-block">
                <span className="scouting-label">头号球星警示</span>
                <div className="stack" style={{ gap: 4 }}>
                  {scoutingReport.starPlayers.map((sp) => (
                    <div key={sp.name} className="scouting-star-line">
                      <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 12 }}>{sp.name}</strong>
                        <span className={`tier-chip tier-${sp.tier}`} style={{ fontSize: 11, padding: '0 5px' }}>
                          {sp.tier} {sp.rating}
                        </span>
                        <span className="badge" style={{ padding: '0 5px', fontSize: 11 }}>
                          {sp.signatureAgent}
                        </span>
                        {sp.traitOrMoment && (
                          <span className={`badge ${sp.tier === '钻' ? 'badge-cyan' : 'badge-amber'}`} style={{ padding: '0 5px', fontSize: 11 }}>
                            {sp.tier === '钻' ? '★' : '◆'} {sp.traitOrMoment}
                          </span>
                        )}
                      </div>
                      {sp.traitConditionHint && (
                        <div style={{ fontSize: 11, color: 'var(--ink-secondary)', fontWeight: 700 }}>
                          触发情报：{sp.traitConditionHint}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Attack/Defense Habits & Counter Recommendations */}
            <div className="scouting-counter-strip">
              <div className="scouting-counter-item">
                <span>敌方惯用进攻</span>
                <strong>
                  【{scoutingReport.favoriteAttackTactic}】→ 我方防守推荐置顶【{scoutingReport.counterAttackHint}】
                </strong>
              </div>
              <div className="scouting-counter-item">
                <span>敌方惯用防守</span>
                <strong>
                  【{scoutingReport.favoriteDefenseTactic}】→ 我方进攻推荐置顶【{scoutingReport.counterDefenseHint}】
                </strong>
              </div>
            </div>
          </div>
        )}
      </section>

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

      {/* BP Last 2 Moves Attribution Banner (Your Move + AI Counter-Response) */}
      {effectiveTab === 'bp' && recentVetoAttributions.length > 0 && (
        <div className="stack" style={{ gap: 5 }}>
          {recentVetoAttributions.map((attr, idx) => {
            const isLatest = idx === recentVetoAttributions.length - 1;
            return (
              <div
                key={attr.id}
                className={`attribution-banner ${isLatest ? 'blue' : ''}`}
                style={{
                  padding: '6px 10px',
                  opacity: isLatest ? 1 : 0.84,
                }}
              >
                <strong>{attr.title}</strong>
                <span>{attr.detail}</span>
              </div>
            );
          })}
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
              const isJustActedByAi = lastAiMapId === mapId;
              const pickBaseLabel = pickInfo
                ? pickInfo.by === 'decider'
                  ? '决胜图'
                  : `图${pickIdx + 1}（${pickInfo.by === 'home' ? '我选图' : '敌选图'}）`
                : null;
              const sideLabel = pickInfo?.homeInitialSide
                ? pickInfo.homeInitialSide === 'attack'
                  ? '我先攻'
                  : '我先防'
                : null;
              const pickBadgeLabel = pickBaseLabel
                ? sideLabel
                  ? `${pickBaseLabel} · ${sideLabel}`
                  : pickBaseLabel
                : null;

              return (
                <button
                  key={mapId}
                  type="button"
                  className={`map-bp-card ${banInfo ? 'banned' : ''} ${pickInfo ? 'picked' : ''} ${
                    isJustActedByAi ? 'veto-map-just-acted' : ''
                  }`}
                  disabled={busy || !clickable}
                  onClick={() => void onSubmitVeto({ mapId })}
                >
                  <div className="map-bp-art" style={{ height: 68 }}>
                    <img src={mapPosterUrl(mapId)} alt={meta.name} loading="lazy" />
                    {banInfo && (
                      <span className="badge badge-red" style={{ position: 'absolute', top: 4, right: 4 }}>
                        {banInfo.by === 'home' ? '我方禁用' : '对手禁用'}
                      </span>
                    )}
                    {pickBadgeLabel && (
                      <span
                        className="badge badge-blue"
                        style={{
                          position: 'absolute',
                          bottom: 4,
                          right: 4,
                          maxWidth: 'calc(100% - 8px)',
                          fontSize: 11,
                          padding: '2px 6px',
                          background: 'rgba(237, 243, 255, 0.96)',
                        }}
                      >
                        {pickBadgeLabel}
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
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void handleResetRecommended()}
            >
              一键推荐
            </button>
          </div>

          {/* Clarified Agent Fit Summary + Live Swap Delta Flash */}
          <div className="card-subtle row-between" style={{ padding: '7px 10px', gap: 8 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="badge badge-blue num">
                阵容适配 {currentPrep.homeAgentFitDelta >= 0 ? `+${currentPrep.homeAgentFitDelta}` : currentPrep.homeAgentFitDelta}
              </span>
              {fitChangeDelta !== null && (
                <span className={`badge num ${fitChangeDelta > 0 ? 'badge-green' : 'badge-red'}`}>
                  适配 {fitChangeDelta > 0 ? `+${fitChangeDelta}` : fitChangeDelta}
                </span>
              )}
              <span style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 700 }}>
                涵盖职责完整度与特工池熟练度
              </span>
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
              <span className="badge">{currentPrep.homeInitialSide === 'attack' ? '我先攻' : '我先防'}</span>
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
                <div
                  key={player.playerId}
                  className="card-subtle stack"
                  style={{ padding: '8px 10px', gap: 7 }}
                >
                  {/* Row 1: Portrait + Name + Tier + IGL Control */}
                  <div className="row-between" style={{ gap: 8, flexWrap: 'nowrap' }}>
                    <div className="row" style={{ gap: 8, minWidth: 0, flex: 1, flexWrap: 'nowrap' }}>
                      <div className="agent-player-thumb">
                        <img
                          src={cardPortraitUrl(player)}
                          alt={player.name}
                          onError={applyImageFallback(PORTRAIT_FALLBACK_DATA_URI)}
                        />
                      </div>
                      <div className="row" style={{ gap: 5, minWidth: 0, flexWrap: 'wrap' }}>
                        <strong className="truncate-text" style={{ fontSize: 14 }}>
                          {player.name}
                        </strong>
                        <span className={`tier-chip tier-${player.tier}`}>
                          {player.tier} {player.rating}
                        </span>
                        {player.igl && <span className="badge badge-blue">自带指挥</span>}
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`btn btn-sm ${isIgl ? 'btn-primary' : ''}`}
                      style={{ flexShrink: 0, minHeight: 32, padding: '0 10px', fontSize: 12 }}
                      disabled={busy || isIgl}
                      aria-pressed={isIgl}
                      title={isIgl ? '当前场上指挥 (IGL)' : `指定 ${player.name} 为场上指挥`}
                      onClick={() => void handleSelectIgl(player.playerId)}
                    >
                      {isIgl ? 'IGL 指挥' : '设IGL'}
                    </button>
                  </div>

                  {/* Row 2: Agent Icon + Agent Name + Proficiency Status + Swap Trigger */}
                  <button
                    type="button"
                    className="row-between"
                    style={{
                      width: '100%',
                      padding: '6px 8px',
                      borderRadius: 10,
                      border: '1.5px solid var(--border)',
                      background: 'var(--bg-canvas)',
                      gap: 8,
                      flexWrap: 'nowrap',
                      textAlign: 'left',
                    }}
                    onClick={() => {
                      setAgentRoleFilter('all');
                      setAgentQuery('');
                      setAgentDrawerPlayerIdx(idx);
                    }}
                  >
                    <div className="row" style={{ gap: 8, minWidth: 0, flex: 1, flexWrap: 'nowrap' }}>
                      <img
                        src={agentAvatarUrl(chosen)}
                        alt={chosen}
                        className="agent-icon-chip"
                        onError={applyImageFallback(AGENT_FALLBACK_DATA_URI)}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
                          <strong style={{ fontSize: 13, color: 'var(--ink)' }}>{chosen}</strong>
                          <span
                            className={`badge ${isSig ? 'badge-green' : !inPool ? 'badge-red' : 'badge-blue'}`}
                            style={{ padding: '1px 6px' }}
                          >
                            {ROLE_LABELS[getAgentRole(chosen)]}
                          </span>
                        </div>
                        <div
                          className="truncate-text"
                          style={{
                            fontSize: 12,
                            color: !inPool ? 'var(--red-lip)' : isSig ? 'var(--green-lip)' : 'var(--ink-muted)',
                            fontWeight: 700,
                          }}
                        >
                          {isSig ? '★ 招牌特工 ×1.15' : isTrained ? '特训解锁' : inPool ? '熟练池内' : '池外补位（轻微折损）'}
                        </div>
                      </div>
                    </div>

                    <span className="btn btn-sm" style={{ minHeight: 30, padding: '0 9px', fontSize: 12, flexShrink: 0, pointerEvents: 'none' }}>
                      更换特工
                    </span>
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
                style={{ padding: '4px 10px', fontSize: 12 }}
                aria-pressed={tacticSide === 'attack'}
                onClick={() => setTacticSide('attack')}
              >
                进攻战术{currentMapEdited.attack ? ' ✓' : ''}
              </button>
              <button
                type="button"
                style={{ padding: '4px 10px', fontSize: 12 }}
                aria-pressed={tacticSide === 'defense'}
                onClick={() => setTacticSide('defense')}
              >
                防守战术{currentMapEdited.defense ? ' ✓' : ''}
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
