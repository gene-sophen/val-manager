import {
  createRng,
  getAgentRole,
  GLOBAL_PACK_WEIGHTS,
  isImportRegion,
  loadGlobalCatalog,
  MAX_IMPORTS,
  PACK_TIER_ODDS,
  ROSTER_SIZE,
  type AgentRole,
  type CardTier,
  type GlobalCatalog,
  type PlayerCard,
} from '@val-manager/shared';

export type PackKind = 'starter' | 'enhanced' | 'summit';

export interface GeneratedPack {
  packIndex: number;
  kind: PackKind;
  cards: PlayerCard[];
  cnCount: number;
  importCount: number;
  diamondCount: number;
  goldCount: number;
  recommendedLineupIds: string[];
}

export interface RosterValidationResult {
  valid: boolean;
  errors: string[];
  importCount: number;
  maxImports: number;
  cnCount: number;
  coveredRoles: AgentRole[];
  missingRoles: AgentRole[];
  sameTeamPairs: number;
}

const TIERS: readonly CardTier[] = ['钻', '金', '银', '铜'];
const CORE_ROLES: readonly AgentRole[] = ['duelist', 'controller', 'initiator', 'sentinel'];

/**
 * Exact bipartite matching between players and the 4 core roles.
 * Ensures each covered role can be played simultaneously by a distinct player
 * (instead of naive union of all agent pools where 1 flex player counts for 3 roles).
 */
export function computeBipartiteRoleCoverage(players: readonly PlayerCard[]): {
  coveredRoles: AgentRole[];
  missingRoles: AgentRole[];
} {
  const playerRoles = players.map((p) => new Set(p.agents.map((a) => getAgentRole(a))));
  // Augmenting-path maximum matching from CORE_ROLES (size 4) -> players (size <= 5)
  const roleToPlayer = new Map<AgentRole, number>();
  const playerToRole = new Map<number, AgentRole>();

  const tryMatch = (role: AgentRole, visitedPlayers: Set<number>): boolean => {
    for (let i = 0; i < playerRoles.length; i++) {
      if (visitedPlayers.has(i) || !playerRoles[i]!.has(role)) continue;
      visitedPlayers.add(i);
      const prevRole = playerToRole.get(i);
      if (prevRole === undefined || tryMatch(prevRole, visitedPlayers)) {
        playerToRole.set(i, role);
        roleToPlayer.set(role, i);
        return true;
      }
    }
    return false;
  };

  for (const role of CORE_ROLES) {
    tryMatch(role, new Set<number>());
  }

  const coveredRoles = CORE_ROLES.filter((r) => roleToPlayer.has(r));
  const missingRoles = CORE_ROLES.filter((r) => !roleToPlayer.has(r));
  return { coveredRoles, missingRoles };
}

function drawSingleCard(
  pool: readonly PlayerCard[],
  usedCardIds: Set<string>,
  tierOdds: Record<CardTier, number>,
  wantImport: boolean,
  rng: ReturnType<typeof createRng>
): PlayerCard {
  const weights = TIERS.map((t) => tierOdds[t]);
  const chosenTier = rng.weightedPick(TIERS, weights);

  const filterPool = (tier: CardTier | null, isImport: boolean | null) =>
    pool.filter(
      (c) =>
        !usedCardIds.has(c.cardId) &&
        (tier === null || c.tier === tier) &&
        (isImport === null || isImportRegion(c.region) === isImport)
    );

  // Try exact (tier + region preference), then relax tier within region, then relax region
  let candidates = filterPool(chosenTier, wantImport);
  if (!candidates.length) candidates = filterPool(null, wantImport);
  if (!candidates.length) candidates = filterPool(chosenTier, null);
  if (!candidates.length) candidates = filterPool(null, null);
  if (!candidates.length) throw new Error('卡池耗尽，无法生成卡包');

  return rng.pick(candidates);
}

/**
 * Generates a 10-card 2027 CN + Global mixed pool pack (~75% CN / ~25% Overseas).
 * Guarantees >= 5 distinct real players and >= 3 distinct CN players so a legal
 * 5-man roster (max 2 imports) is ALWAYS constructible from any starter pack.
 */
export function generateGlobalMixPack(
  seed: string | number,
  kind: PackKind,
  packIndex = 0,
  catalog: GlobalCatalog = loadGlobalCatalog()
): GeneratedPack {
  const rng = createRng(`${seed}:pack:${kind}:${packIndex}`);
  const tierOdds = PACK_TIER_ODDS[kind];
  const cards: PlayerCard[] = [];
  const usedCardIds = new Set<string>();

  for (let slot = 0; slot < 10; slot++) {
    const distinctCnPlayers = new Set(cards.filter((c) => !isImportRegion(c.region)).map((c) => c.playerId)).size;
    const distinctAllPlayers = new Set(cards.map((c) => c.playerId)).size;
    const remainingSlots = 10 - slot;

    // Guarantee legal starter constraints in the final slots if needed
    const mustPickCn = distinctCnPlayers + remainingSlots <= 3;
    const mustPickNewPlayer = distinctAllPlayers + remainingSlots <= 5;
    const wantImport = mustPickCn ? false : rng.next() < GLOBAL_PACK_WEIGHTS.IMPORT;

    let candidatePool = catalog.allCards;
    if (mustPickCn || mustPickNewPlayer) {
      const seenPlayers = new Set(cards.map((c) => c.playerId));
      const fresh = candidatePool.filter(
        (c) => !seenPlayers.has(c.playerId) && (!mustPickCn || !isImportRegion(c.region))
      );
      if (fresh.length) candidatePool = fresh;
    }

    const picked = drawSingleCard(candidatePool, usedCardIds, tierOdds, wantImport, rng);
    usedCardIds.add(picked.cardId);
    cards.push(picked);
  }

  const recommended = recommendBestLineup(cards);
  return {
    packIndex,
    kind,
    cards,
    cnCount: cards.filter((c) => !isImportRegion(c.region)).length,
    importCount: cards.filter((c) => isImportRegion(c.region)).length,
    diamondCount: cards.filter((c) => c.tier === '钻').length,
    goldCount: cards.filter((c) => c.tier === '金').length,
    recommendedLineupIds: recommended.map((c) => c.cardId),
  };
}

export function generateStarterThreePacks(
  seed: string | number,
  catalog: GlobalCatalog = loadGlobalCatalog()
): [GeneratedPack, GeneratedPack, GeneratedPack] {
  return [
    generateGlobalMixPack(seed, 'starter', 0, catalog),
    generateGlobalMixPack(seed, 'starter', 1, catalog),
    generateGlobalMixPack(seed, 'starter', 2, catalog),
  ];
}

/**
 * Validates 2027 CN Roster Rules:
 * - Exactly 5 players
 * - No duplicate real player (normal + diamond mutually exclusive)
 * - Strictly <= 2 overseas imports (non-CN region)
 */
export function validateRoster(players: readonly PlayerCard[]): RosterValidationResult {
  const errors: string[] = [];
  if (players.length !== ROSTER_SIZE) {
    errors.push(`首发阵容必须为 ${ROSTER_SIZE} 名选手（当前 ${players.length} 名）`);
  }

  const seenPlayers = new Set<string>();
  for (const p of players) {
    if (seenPlayers.has(p.playerId)) {
      errors.push(`同一选手不同版本不可同时上场：${p.name}`);
    }
    seenPlayers.add(p.playerId);
  }

  const importCount = players.filter((p) => isImportRegion(p.region)).length;
  const cnCount = players.length - importCount;
  if (importCount > MAX_IMPORTS) {
    errors.push(`2027 赛制外援上限为 ${MAX_IMPORTS} 名（当前已选 ${importCount} 名海外选手）`);
  }

  const { coveredRoles, missingRoles } = computeBipartiteRoleCoverage(players);

  let sameTeamPairs = 0;
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      if (players[i]!.team === players[j]!.team) sameTeamPairs++;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    importCount,
    maxImports: MAX_IMPORTS,
    cnCount,
    coveredRoles,
    missingRoles,
    sameTeamPairs,
  };
}

/**
 * Picks the strongest legal 5-man lineup (respecting <= 2 imports and unique playerId)
 * from a 10-card pack or combined transfer pool for the "一键推荐首发" action.
 * Uses bipartite role matching and bounds candidate pool size for fast search on large pools.
 */
export function recommendBestLineup(candidates: readonly PlayerCard[]): PlayerCard[] {
  if (candidates.length < ROSTER_SIZE) return candidates.slice();

  const cardPower = (p: PlayerCard) =>
    0.42 * p.AIM + 0.30 * p.SYN + 0.28 * p.SEN + (p.tier === '钻' ? 3 : p.tier === '金' ? 1.5 : 0);

  // 1) Deduplicate by playerId keeping strongest card version per real player
  const bestByPlayer = new Map<string, PlayerCard>();
  for (const c of candidates) {
    const prev = bestByPlayer.get(c.playerId);
    if (!prev || cardPower(c) > cardPower(prev)) {
      bestByPlayer.set(c.playerId, c);
    }
  }
  let pool = [...bestByPlayer.values()].sort((a, b) => cardPower(b) - cardPower(a));

  // 2) Bound search space for large transfer pools (<= 18 curated top candidates across CN/Import & all 4 roles)
  if (pool.length > 18) {
    const keep = new Set<PlayerCard>();
    const cnTop = pool.filter((c) => !isImportRegion(c.region)).slice(0, 10);
    const impTop = pool.filter((c) => isImportRegion(c.region)).slice(0, 6);
    for (const c of cnTop) keep.add(c);
    for (const c of impTop) keep.add(c);
    for (const role of CORE_ROLES) {
      const roleTopCn = pool.filter((c) => !isImportRegion(c.region) && c.agents.some((a) => getAgentRole(a) === role)).slice(0, 2);
      for (const c of roleTopCn) keep.add(c);
    }
    pool = [...keep].sort((a, b) => cardPower(b) - cardPower(a)).slice(0, 18);
  }

  const n = pool.length;
  if (n < ROSTER_SIZE) return pool.slice();

  let bestScore = -Infinity;
  let bestSquad: PlayerCard[] = [];
  const picked: PlayerCard[] = [];

  const search = (start: number, importCount: number) => {
    if (picked.length === ROSTER_SIZE) {
      let statSum = 0;
      let pairBonus = 0;
      for (let i = 0; i < picked.length; i++) {
        const p = picked[i]!;
        statSum += cardPower(p);
        for (let j = i + 1; j < picked.length; j++) {
          if (p.team === picked[j]!.team) pairBonus += 1.2;
        }
      }
      const { coveredRoles } = computeBipartiteRoleCoverage(picked);
      const score = statSum + coveredRoles.length * 5.5 + pairBonus;
      if (score > bestScore) {
        bestScore = score;
        bestSquad = picked.slice();
      }
      return;
    }
    if (n - start < ROSTER_SIZE - picked.length) return;

    for (let i = start; i < n; i++) {
      const c = pool[i]!;
      const nextImports = importCount + (isImportRegion(c.region) ? 1 : 0);
      if (nextImports > MAX_IMPORTS) continue;
      picked.push(c);
      search(i + 1, nextImports);
      picked.pop();
    }
  };

  search(0, 0);
  return bestSquad;
}
