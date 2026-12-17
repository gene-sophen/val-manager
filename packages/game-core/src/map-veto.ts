import {
  MAPS_META,
  type DecisionAttribution,
  type MapId,
  type Side,
  type TeamRosterInput,
} from '@val-manager/shared';

export interface VetoStep {
  actor: 'A' | 'B';
  action: 'ban' | 'pick' | 'side' | 'decider';
  mapId?: MapId;
  side?: Side;
}

export interface VetoMatchMap {
  mapId: MapId;
  pickedBy: 'home' | 'away' | 'decider';
  homeInitialSide: Side;
}

export interface MapVetoState {
  bestOf: 3 | 5;
  pool: MapId[];
  homeRole: 'A' | 'B';
  banned: Array<{ mapId: MapId; by: 'home' | 'away' }>;
  picked: Array<{ mapId: MapId; by: 'home' | 'away' | 'decider'; homeInitialSide?: Side }>;
  steps: VetoStep[];
  stepIndex: number;
  done: boolean;
  attributions: DecisionAttribution[];
}

export const SIGNATURE_MAP_THRESHOLD = 75;

function buildSteps(bestOf: 3 | 5): VetoStep[] {
  if (bestOf === 5) {
    // Fair symmetric BO5 veto: 1 ban each (A ban, B ban), then alternating picks + sides + decider
    return [
      { actor: 'A', action: 'ban' },
      { actor: 'B', action: 'ban' },
      { actor: 'A', action: 'pick' },
      { actor: 'B', action: 'side' },
      { actor: 'B', action: 'pick' },
      { actor: 'A', action: 'side' },
      { actor: 'A', action: 'pick' },
      { actor: 'B', action: 'side' },
      { actor: 'B', action: 'pick' },
      { actor: 'A', action: 'side' },
      { actor: 'A', action: 'decider' },
    ];
  }
  return [
    { actor: 'A', action: 'ban' },
    { actor: 'B', action: 'ban' },
    { actor: 'A', action: 'pick' },
    { actor: 'B', action: 'side' },
    { actor: 'B', action: 'pick' },
    { actor: 'A', action: 'side' },
    { actor: 'A', action: 'ban' },
    { actor: 'B', action: 'ban' },
    { actor: 'A', action: 'decider' },
  ];
}

export function createMapVeto(pool: readonly MapId[], bestOf: 3 | 5, homeRole: 'A' | 'B' = 'A'): MapVetoState {
  if (pool.length !== 7) throw new Error('地图 BP 池必须包含 7 张图');
  return {
    bestOf,
    pool: pool.slice(),
    homeRole,
    banned: [],
    picked: [],
    steps: buildSteps(bestOf),
    stepIndex: 0,
    done: false,
    attributions: [],
  };
}

export function getRemainingMaps(state: MapVetoState): MapId[] {
  const used = new Set<MapId>([
    ...state.banned.map((b) => b.mapId),
    ...state.picked.map((p) => p.mapId),
  ]);
  return state.pool.filter((m) => !used.has(m));
}

export function getCurrentActorTeam(state: MapVetoState): 'home' | 'away' | null {
  const step = state.steps[state.stepIndex];
  if (!step) return null;
  return step.actor === state.homeRole ? 'home' : 'away';
}

/**
 * Smart AI side selection: combines map's empirical attack/defense bias with
 * AI team's own attack vs defense tactical proficiency (no longer hardcoded 'attack'!).
 */
export function chooseSmartAiSide(aiTeam: TeamRosterInput, mapId: MapId): Side {
  const mapAttackBias = (MAPS_META[mapId].attackBaseline - 0.5) * 100; // positive = attack favored
  const atkPeak = Math.max(...aiTeam.tacticalProfile.attack);
  const defPeak = Math.max(...aiTeam.tacticalProfile.defense);
  const styleBias = (atkPeak - defPeak) * 0.25;
  return mapAttackBias + styleBias >= 0 ? 'attack' : 'defense';
}

/**
 * Smart AI ban/pick choice: respects opponent's signature map threat (75+ -> high ban priority!)
 * and otherwise bans its own weakest map or picks its strongest map.
 */
export function chooseSmartAiMap(
  state: MapVetoState,
  action: 'ban' | 'pick',
  homeTeam: TeamRosterInput,
  aiTeam: TeamRosterInput
): MapId {
  const remaining = getRemainingMaps(state);
  if (!remaining.length) throw new Error('没有可选地图');

  if (action === 'ban') {
    // Check if player has an intimidating 75+ signature map that AI isn't equally strong on
    const playerSignatureThreat = remaining
      .filter((m) => (homeTeam.mapKnowledge[m] ?? 50) >= SIGNATURE_MAP_THRESHOLD && (homeTeam.mapKnowledge[m] ?? 50) - (aiTeam.mapKnowledge[m] ?? 50) >= 8)
      .sort((a, b) => (homeTeam.mapKnowledge[b] ?? 50) - (homeTeam.mapKnowledge[a] ?? 50))[0];
    if (playerSignatureThreat) return playerSignatureThreat;

    return remaining
      .slice()
      .sort((a, b) => (aiTeam.mapKnowledge[a] ?? 50) - (aiTeam.mapKnowledge[b] ?? 50) || a.localeCompare(b))[0]!;
  }

  // Smart AI pick optimizes relative edge (aiMap - homeMap) to punish player weaknesses while valuing own strength
  const pickScore = (m: MapId) => {
    const aiVal = aiTeam.mapKnowledge[m] ?? 50;
    const homeVal = homeTeam.mapKnowledge[m] ?? 50;
    return (aiVal - homeVal) + aiVal * 0.25;
  };
  return remaining
    .slice()
    .sort((a, b) => pickScore(b) - pickScore(a) || (aiTeam.mapKnowledge[b] ?? 50) - (aiTeam.mapKnowledge[a] ?? 50) || a.localeCompare(b))[0]!;
}

export function applyVetoDecision(
  state: MapVetoState,
  input: { mapId?: MapId; side?: Side },
  homeTeam: TeamRosterInput,
  aiTeam: TeamRosterInput
): MapVetoState {
  if (state.done) return state;
  const step = state.steps[state.stepIndex]!;
  const team = getCurrentActorTeam(state)!;
  const remaining = getRemainingMaps(state);

  if (step.action === 'ban') {
    const mapId = input.mapId ?? chooseSmartAiMap(state, 'ban', homeTeam, aiTeam);
    if (!remaining.includes(mapId)) throw new Error(`非法禁用地图：${mapId}`);
    state.banned.push({ mapId, by: team });
    step.mapId = mapId;

    // Decision Attribution: Opponent fears & first-bans player's trained signature map!
    if (team === 'away' && (homeTeam.mapKnowledge[mapId] ?? 50) >= SIGNATURE_MAP_THRESHOLD) {
      state.attributions.push({
        id: `bp:respect-ban:${mapId}`,
        category: 'bp',
        title: `对手忌惮我方 ${MAPS_META[mapId].name} 绝活`,
        detail: `你打磨的 ${Math.round(homeTeam.mapKnowledge[mapId] ?? 50)} 分绝活图迫使对手交出宝贵 Ban 位`,
        impact: 'positive',
      });
    }
  } else if (step.action === 'pick') {
    const mapId = input.mapId ?? chooseSmartAiMap(state, 'pick', homeTeam, aiTeam);
    if (!remaining.includes(mapId)) throw new Error(`非法选择地图：${mapId}`);
    state.picked.push({ mapId, by: team });
    step.mapId = mapId;

    if (team === 'home' && (homeTeam.mapKnowledge[mapId] ?? 50) >= SIGNATURE_MAP_THRESHOLD) {
      state.attributions.push({
        id: `bp:signature-pick:${mapId}`,
        category: 'bp',
        title: `成功抢下绝活图 ${MAPS_META[mapId].name}`,
        detail: `本图我方地图战力 ${Math.round(homeTeam.mapKnowledge[mapId] ?? 50)}，赛前建立明确选图优势`,
        impact: 'positive',
      });
    }
  } else if (step.action === 'side') {
    const lastPick = state.picked[state.picked.length - 1]!;
    const chosenSide: Side =
      input.side ?? (team === 'away' ? chooseSmartAiSide(aiTeam, lastPick.mapId) : 'attack');
    lastPick.homeInitialSide = team === 'home' ? chosenSide : chosenSide === 'attack' ? 'defense' : 'attack';
    step.side = chosenSide;
  } else if (step.action === 'decider') {
    const deciderMap = remaining[0]!;
    const chosenSide: Side =
      input.side ?? (team === 'away' ? chooseSmartAiSide(aiTeam, deciderMap) : 'attack');
    state.picked.push({
      mapId: deciderMap,
      by: 'decider',
      homeInitialSide: team === 'home' ? chosenSide : chosenSide === 'attack' ? 'defense' : 'attack',
    });
    step.mapId = deciderMap;
    step.side = chosenSide;
  }

  state.stepIndex++;
  if (state.stepIndex >= state.steps.length) {
    state.done = true;
  }
  return state;
}

export function finalizeVetoMaps(state: MapVetoState): VetoMatchMap[] {
  if (!state.done) throw new Error('地图 BP 尚未完成');
  return state.picked.map((p) => ({
    mapId: p.mapId,
    pickedBy: p.by,
    homeInitialSide: p.homeInitialSide ?? 'attack',
  }));
}
