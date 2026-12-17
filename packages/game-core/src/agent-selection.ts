import {
  ALL_AGENTS,
  FIVE_PILLAR_CONFIG,
  getAgentRole,
  MAPS_META,
  type AgentRole,
  type MapId,
  type PlayerCard,
  type SeasonalPlayerBuff,
} from '@val-manager/shared';

export interface AgentCompositionEval {
  agents: [string, string, string, string, string];
  fitScore: number;
  /** Centered delta around 0 used by both Five-Pillar quick-sim and spatial engine */
  agentFitDelta: number;
  roleCounts: Record<AgentRole, number>;
  coveredRoles: AgentRole[];
  missingCoreRoles: AgentRole[];
  inPoolCount: number;
  signatureCount: number;
}

const CORE_ROLES: readonly AgentRole[] = ['duelist', 'controller', 'initiator', 'sentinel'];

export function getPlayerAgentPool(
  player: PlayerCard,
  seasonalBuffs?: Record<string, SeasonalPlayerBuff>
): string[] {
  const extra = seasonalBuffs?.[player.playerId]?.extraAgents ?? [];
  return extra.length ? [...new Set([...player.agents, ...extra])] : player.agents;
}

export function isSignatureAgent(player: PlayerCard, agent: string): boolean {
  return player.tier !== '铜' && player.agents[0] === agent;
}

export function scoreSingleAgentFit(
  player: PlayerCard,
  agent: string,
  mapId: MapId,
  seasonalBuffs?: Record<string, SeasonalPlayerBuff>
): number {
  const pool = getPlayerAgentPool(player, seasonalBuffs);
  const idx = pool.indexOf(agent);
  const role = getAgentRole(agent);
  const mapMeta = MAPS_META[mapId];

  const poolScore = idx === 0 ? 100 : idx > 0 ? 94 - idx * 2 : 66;
  const metaBonus = mapMeta.metaAgents.includes(agent) ? 4 : 0;
  const statAlign = (role === 'duelist' ? player.AIM : role === 'initiator' ? player.SYN : player.SEN) / 50;
  return poolScore + metaBonus + statAlign;
}

export function evaluateComposition(
  players: readonly PlayerCard[],
  agents: readonly string[],
  mapId: MapId,
  seasonalBuffs?: Record<string, SeasonalPlayerBuff>
): AgentCompositionEval {
  if (players.length !== 5 || agents.length !== 5) {
    throw new Error('阵容评估需要五名选手与五个特工');
  }

  const roleCounts: Record<AgentRole, number> = {
    duelist: 0,
    controller: 0,
    initiator: 0,
    sentinel: 0,
  };

  let personalSum = 0;
  let inPoolCount = 0;
  let signatureCount = 0;

  for (let i = 0; i < 5; i++) {
    const p = players[i]!;
    const a = agents[i]!;
    const role = getAgentRole(a);
    roleCounts[role]++;
    personalSum += scoreSingleAgentFit(p, a, mapId, seasonalBuffs);
    if (getPlayerAgentPool(p, seasonalBuffs).includes(a)) inPoolCount++;
    if (isSignatureAgent(p, a)) signatureCount++;
  }

  const coveredRoles = CORE_ROLES.filter((r) => roleCounts[r] > 0);
  const missingCoreRoles = CORE_ROLES.filter((r) => roleCounts[r] === 0);
  let roleBonus = coveredRoles.length * 12;
  if (MAPS_META[mapId].doubleControllerBonus && roleCounts.controller === 2) {
    roleBonus += 8;
  }

  const fitScore = personalSum + roleBonus;

  // Center around a realistic 4-role, 4/5 in-pool baseline (~510) and apply core-role & excess-duelist penalties
  let delta = (fitScore - 510) / 14;
  if (roleCounts.controller === 0) delta += FIVE_PILLAR_CONFIG.missingControllerPenalty;
  if (roleCounts.initiator === 0) delta += FIVE_PILLAR_CONFIG.missingInitiatorPenalty;
  if (roleCounts.duelist >= 3) delta -= 1.8 * (roleCounts.duelist - 2);
  delta += signatureCount * 0.35;

  return {
    agents: [agents[0]!, agents[1]!, agents[2]!, agents[3]!, agents[4]!],
    fitScore,
    agentFitDelta: Math.max(-8, Math.min(8, Math.round(delta * 100) / 100)),
    roleCounts,
    coveredRoles,
    missingCoreRoles,
    inPoolCount,
    signatureCount,
  };
}

/**
 * Exact branch-and-bound optimal agent assignment over all agents,
 * directly optimizing `evaluateComposition().agentFitDelta` (including controller/initiator
 * penalties, triple-duelist penalty, signature bonuses, and double-controller maps).
 */
export function recommendAgents(
  players: readonly PlayerCard[],
  mapId: MapId,
  seasonalBuffs?: Record<string, SeasonalPlayerBuff>,
  availableAgents: readonly string[] = ALL_AGENTS
): AgentCompositionEval {
  if (players.length !== 5 || availableAgents.length < 5) {
    throw new Error('推荐特工需要五名选手与至少五个可用特工');
  }

  const SIG_WEIGHT = 0.35 * 14;
  const MISSING_CTRL_PEN = FIVE_PILLAR_CONFIG.missingControllerPenalty * 14;
  const MISSING_INIT_PEN = FIVE_PILLAR_CONFIG.missingInitiatorPenalty * 14;
  const TRIPLE_DUELIST_PEN = -1.8 * 14;

  const choices = players.map((p) =>
    availableAgents
      .map((a) => ({
        agent: a,
        role: getAgentRole(a),
        score: scoreSingleAgentFit(p, a, mapId, seasonalBuffs) + (isSignatureAgent(p, a) ? SIG_WEIGHT : 0),
      }))
      .sort((a, b) => b.score - a.score || a.agent.localeCompare(b.agent))
  );

  const suffixMax = new Array<number>(6).fill(0);
  for (let i = 4; i >= 0; i--) {
    suffixMax[i] = suffixMax[i + 1]! + choices[i]![0]!.score;
  }

  const maxCompBonus = MAPS_META[mapId].doubleControllerBonus ? 56 : 48;
  let bestScore = -Infinity;
  let bestAgents: string[] = [];
  const picked: string[] = [];
  const counts: Record<AgentRole, number> = { duelist: 0, controller: 0, initiator: 0, sentinel: 0 };
  const used = new Set<string>();

  const search = (idx: number, accScore: number) => {
    if (accScore + suffixMax[idx]! + maxCompBonus <= bestScore) return;
    if (idx === 5) {
      let bonus = CORE_ROLES.reduce((n, r) => n + (counts[r] > 0 ? 12 : 0), 0);
      if (MAPS_META[mapId].doubleControllerBonus && counts.controller === 2) bonus += 8;
      if (counts.controller === 0) bonus += MISSING_CTRL_PEN;
      if (counts.initiator === 0) bonus += MISSING_INIT_PEN;
      if (counts.duelist >= 3) bonus += TRIPLE_DUELIST_PEN * (counts.duelist - 2);
      const total = accScore + bonus;
      if (total > bestScore) {
        bestScore = total;
        bestAgents = picked.slice();
      }
      return;
    }

    for (const choice of choices[idx]!) {
      if (accScore + choice.score + suffixMax[idx + 1]! + maxCompBonus <= bestScore) break;
      if (used.has(choice.agent)) continue;
      used.add(choice.agent);
      picked.push(choice.agent);
      counts[choice.role]++;
      search(idx + 1, accScore + choice.score);
      counts[choice.role]--;
      picked.pop();
      used.delete(choice.agent);
    }
  };

  search(0, 0);
  return evaluateComposition(players, bestAgents, mapId, seasonalBuffs);
}
