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
    if (mustPickNewPlayer) {
      const seenPlayers = new Set(cards.map((c) => c.playerId));
      const fresh = candidatePool.filter((c) => !seenPlayers.has(c.playerId));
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

  const roleSet = new Set<AgentRole>();
  for (const p of players) {
    for (const a of p.agents) roleSet.add(getAgentRole(a));
  }
  const coveredRoles = CORE_ROLES.filter((r) => roleSet.has(r));
  const missingRoles = CORE_ROLES.filter((r) => !roleSet.has(r));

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
 */
export function recommendBestLineup(candidates: readonly PlayerCard[]): PlayerCard[] {
  const n = candidates.length;
  if (n < ROSTER_SIZE) return candidates.slice();

  // Deduplicate by playerId keeping highest rating version first if huge pool
  let bestScore = -Infinity;
  let bestSquad: PlayerCard[] = [];
  const picked: PlayerCard[] = [];
  const usedPlayers = new Set<string>();

  const search = (start: number, importCount: number) => {
    if (picked.length === ROSTER_SIZE) {
      const roleSet = new Set<AgentRole>();
      let statSum = 0;
      let pairBonus = 0;
      for (let i = 0; i < picked.length; i++) {
        const p = picked[i]!;
        statSum += 0.42 * p.AIM + 0.30 * p.SYN + 0.28 * p.SEN + (p.tier === '钻' ? 3 : p.tier === '金' ? 1.5 : 0);
        for (const a of p.agents) roleSet.add(getAgentRole(a));
        for (let j = i + 1; j < picked.length; j++) {
          if (p.team === picked[j]!.team) pairBonus += 1.2;
        }
      }
      const score = statSum + roleSet.size * 5 + pairBonus;
      if (score > bestScore) {
        bestScore = score;
        bestSquad = picked.slice();
      }
      return;
    }
    if (n - start < ROSTER_SIZE - picked.length) return;

    for (let i = start; i < n; i++) {
      const c = candidates[i]!;
      const nextImports = importCount + (isImportRegion(c.region) ? 1 : 0);
      if (nextImports > MAX_IMPORTS) continue;
      if (usedPlayers.has(c.playerId)) continue;
      usedPlayers.add(c.playerId);
      picked.push(c);
      search(i + 1, nextImports);
      picked.pop();
      usedPlayers.delete(c.playerId);
    }
  };

  search(0, 0);
  return bestSquad;
}
