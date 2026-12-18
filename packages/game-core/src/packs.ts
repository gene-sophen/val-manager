import {
  createRng,
  getAgentRole,
  GLOBAL_PACK_WEIGHTS,
  IMPORT_PACK_TIER_ODDS,
  IMPORT_SILVER_POWER_FLOOR,
  isImportRegion,
  loadGlobalCatalog,
  MAX_IMPORTS,
  PACK_CARD_COUNTS,
  PACK_MAX_SWAPS,
  PACK_TIER_ODDS,
  ROSTER_SIZE,
  type AgentRole,
  type CardTier,
  type GlobalCatalog,
  type PackKind,
  type PlayerCard,
  type ScoutFocus,
} from '@val-manager/shared';

export type { PackKind, ScoutFocus };

export interface GeneratedPack {
  packIndex: number;
  kind: PackKind;
  cards: PlayerCard[];
  cnCount: number;
  importCount: number;
  diamondCount: number;
  goldCount: number;
  highestTier: CardTier;
  maxSwaps?: number;
  focus?: ScoutFocus;
  recommendedLineupIds: string[];
}

export interface PendingScoutPack {
  stageIndex: number;
  stageName: string;
  focus: ScoutFocus | null;
  pack: GeneratedPack | null;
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

export interface GeneratePackOptions {
  catalog?: GlobalCatalog;
  excludePlayerIds?: ReadonlySet<string>;
  focus?: ScoutFocus;
  stageIndex?: number;
  rerollCount?: number;
}

const TIERS: readonly CardTier[] = ['钻', '金', '银', '铜'];
const CORE_ROLES: readonly AgentRole[] = ['duelist', 'controller', 'initiator', 'sentinel'];

function cardThreeDimMean(p: PlayerCard): number {
  return 0.42 * p.AIM + 0.30 * p.SYN + 0.28 * p.SEN;
}

function resolveHighestTier(cards: readonly PlayerCard[]): CardTier {
  if (cards.some((c) => c.tier === '钻')) return '钻';
  if (cards.some((c) => c.tier === '金')) return '金';
  if (cards.some((c) => c.tier === '银')) return '银';
  return '铜';
}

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

function isEliteImportCandidate(card: PlayerCard): boolean {
  if (!isImportRegion(card.region)) return true;
  if (card.tier === '铜') return false;
  if (card.tier === '银') return cardThreeDimMean(card) >= IMPORT_SILVER_POWER_FLOOR;
  return true;
}

function matchesFocus(card: PlayerCard, focus: ScoutFocus | undefined): boolean {
  if (!focus || focus === 'any') return true;
  if (focus === 'import') return isImportRegion(card.region);
  return card.agents.some((a) => getAgentRole(a) === focus);
}

interface PackBounds {
  size: number;
  importRate: number;
  minGoldPlus: number;
  maxGoldPlus: number;
  maxDiamond: number;
  minSilverPlus: number;
}

function resolvePackBounds(
  kind: PackKind,
  rng: ReturnType<typeof createRng>,
  focus?: ScoutFocus,
  stageIndex = 0
): PackBounds {
  if (kind === 'starter') {
    // Unified 8-card starter pack: guaranteed 1 centerpiece Gold/Diamond, 25% lucky double-Gold+ roll,
    // >= 5 Silver+ so zero trash-Bronze starts while staying in the 74-78 sweet spot!
    return {
      size: PACK_CARD_COUNTS.starter,
      importRate: GLOBAL_PACK_WEIGHTS.IMPORT,
      minGoldPlus: 1,
      maxGoldPlus: rng.next() < 0.25 ? 2 : 1,
      maxDiamond: 1,
      minSilverPlus: 5,
    };
  }
  if (kind === 'scout') {
    const lateStage = stageIndex >= 4;
    return {
      size: PACK_CARD_COUNTS.scout,
      importRate: focus === 'import' ? 0.85 : lateStage ? 0.28 : 0.24,
      minGoldPlus: 0,
      maxGoldPlus: 1,
      maxDiamond: 1,
      minSilverPlus: lateStage ? 3 : 2,
    };
  }
  if (kind === 'enhanced') {
    return {
      size: PACK_CARD_COUNTS.enhanced,
      importRate: 0.28,
      minGoldPlus: 1,
      maxGoldPlus: 1,
      maxDiamond: 1,
      minSilverPlus: 6,
    };
  }
  // summit
  return {
    size: PACK_CARD_COUNTS.summit,
    importRate: 0.30,
    minGoldPlus: 1,
    maxGoldPlus: 2,
    maxDiamond: 1,
    minSilverPlus: PACK_CARD_COUNTS.summit,
  };
}

function getEffectiveTierOdds(kind: PackKind, wantImport: boolean, stageIndex = 0): Record<CardTier, number> {
  if (wantImport) {
    const base = { ...IMPORT_PACK_TIER_ODDS[kind] };
    if (kind === 'scout' && stageIndex >= 4) {
      base['钻'] = 0.12;
      base['金'] = 0.48;
      base['银'] = 0.40;
      base['铜'] = 0;
    }
    return base;
  }
  const base = { ...PACK_TIER_ODDS[kind] };
  if (kind === 'scout') {
    if (stageIndex <= 0) {
      return { 钻: 0.01, 金: 0.08, 银: 0.71, 铜: 0.20 };
    }
    if (stageIndex >= 4) {
      return { 钻: 0.03, 金: 0.12, 银: 0.85, 铜: 0.0 };
    }
  }
  return base;
}

function drawControlledCard(
  pool: readonly PlayerCard[],
  usedCardIds: Set<string>,
  usedPlayerIds: Set<string>,
  tierOdds: Record<CardTier, number>,
  wantImport: boolean,
  rng: ReturnType<typeof createRng>,
  focus?: ScoutFocus
): PlayerCard {
  const weights = TIERS.map((t) => Math.max(0, tierOdds[t] ?? 0));
  const sumW = weights.reduce((a, b) => a + b, 0);
  const chosenTier: CardTier = sumW > 0 ? rng.weightedPick(TIERS, weights) : '银';

  const query = (
    tier: CardTier | null,
    isImport: boolean | null,
    enforceEliteImport: boolean,
    enforceFocus: boolean,
    enforceDistinctPlayer: boolean
  ) =>
    pool.filter(
      (c) =>
        !usedCardIds.has(c.cardId) &&
        (!enforceDistinctPlayer || !usedPlayerIds.has(c.playerId)) &&
        (tier === null || c.tier === tier) &&
        (isImport === null || isImportRegion(c.region) === isImport) &&
        (!enforceEliteImport || !isImportRegion(c.region) || isEliteImportCandidate(c)) &&
        (!enforceFocus || matchesFocus(c, focus))
    );

  // Strict preference ladder: exact tier + region + elite import + focus -> relax gracefully while NEVER breaking 0-Bronze imports
  const attempts: Array<() => PlayerCard[]> = [
    () => query(chosenTier, wantImport, true, true, true),
    () => query(chosenTier, wantImport, true, false, true),
    () => query(wantImport ? '银' : null, wantImport, true, true, true),
    () => query(null, wantImport, true, false, true),
    () => query(null, wantImport, false, false, true).filter((c) => !isImportRegion(c.region) || c.tier !== '铜'),
    () => query(chosenTier, null, true, false, true),
    () => query(null, null, true, false, true),
    () => query(null, null, false, false, false),
  ];

  for (const fn of attempts) {
    const candidates = fn();
    if (candidates.length > 0) {
      return rng.pick(candidates);
    }
  }
  throw new Error('卡池耗尽，无法生成卡包');
}

/**
 * Unified 2027 VCT CN Pack Generator:
 * - Free cross-club player mashups (no forced same-club cards)
 * - Elite Import Pool ("洋爹外援池"): overseas draws NEVER roll Bronze and favor Gold/Diamond + upper Silver
 * - Sweet-spot power guardrails (min/max Gold+ & Silver+ floors) preventing both trash starts and late-season bloat
 */
export function generateGlobalMixPack(
  seed: string | number,
  kind: PackKind,
  packIndex = 0,
  catalogOrOpts: GlobalCatalog | GeneratePackOptions = {}
): GeneratedPack {
  const isCatalog = 'allCards' in catalogOrOpts;
  const opts: GeneratePackOptions = isCatalog ? { catalog: catalogOrOpts } : catalogOrOpts;
  const catalog = opts.catalog ?? loadGlobalCatalog();
  const focus = opts.focus;
  const stageIndex = opts.stageIndex ?? 0;
  const rerollSuffix = opts.rerollCount ? `:r${opts.rerollCount}` : '';
  const focusSuffix = focus && focus !== 'any' ? `:f:${focus}` : '';

  const rng = createRng(`${seed}:pack:${kind}:${packIndex}${focusSuffix}${rerollSuffix}`);
  const bounds = resolvePackBounds(kind, rng, focus, stageIndex);
  const cards: PlayerCard[] = [];
  const usedCardIds = new Set<string>();
  const usedPlayerIds = new Set<string>(opts.excludePlayerIds ?? []);

  let goldPlusCount = 0;
  let diamondCount = 0;
  let silverPlusCount = 0;

  for (let slot = 0; slot < bounds.size; slot++) {
    const remainingSlots = bounds.size - slot;
    const distinctCnPlayers = new Set(cards.filter((c) => !isImportRegion(c.region)).map((c) => c.playerId)).size;

    // Guarantee legal 5-man CN starter constraints (>= 3 CN players) in starter packs
    const mustPickCn = kind === 'starter' && distinctCnPlayers + remainingSlots <= 3;
    // Focus slot bias for scout mini-packs: slots 0 & 1 honor focus strongly
    const applyFocusThisSlot = kind === 'scout' && focus && focus !== 'any' && (slot < 2 || focus === 'import');
    const wantImport =
      mustPickCn
        ? false
        : focus === 'import' && applyFocusThisSlot
          ? true
          : rng.next() < bounds.importRate;

    const odds = getEffectiveTierOdds(kind, wantImport, stageIndex);

    // Enforce anti-bloat ceilings
    if (diamondCount >= bounds.maxDiamond) odds['钻'] = 0;
    if (goldPlusCount >= bounds.maxGoldPlus) {
      odds['钻'] = 0;
      odds['金'] = 0;
    }

    // Enforce anti-trash floors in remaining slots
    if (goldPlusCount + remainingSlots <= bounds.minGoldPlus) {
      odds['银'] = 0;
      odds['铜'] = 0;
      if (odds['钻'] + odds['金'] <= 0) {
        odds['金'] = 1;
      }
    } else if (silverPlusCount + remainingSlots <= bounds.minSilverPlus) {
      odds['铜'] = 0;
    }

    const picked = drawControlledCard(
      catalog.allCards,
      usedCardIds,
      usedPlayerIds,
      odds,
      wantImport,
      rng,
      applyFocusThisSlot ? focus : undefined
    );
    usedCardIds.add(picked.cardId);
    usedPlayerIds.add(picked.playerId);
    cards.push(picked);

    if (picked.tier === '钻') {
      diamondCount++;
      goldPlusCount++;
      silverPlusCount++;
    } else if (picked.tier === '金') {
      goldPlusCount++;
      silverPlusCount++;
    } else if (picked.tier === '银') {
      silverPlusCount++;
    }
  }

  // Shuffle display order slightly so guaranteed high-tier cards aren't always stuck in slot 7,
  // while keeping deterministic seed reproducibility
  const orderedCards = rng.shuffle(cards);
  const recommended = orderedCards.length >= ROSTER_SIZE ? recommendBestLineup(orderedCards) : [];

  return {
    packIndex,
    kind,
    cards: orderedCards,
    cnCount: orderedCards.filter((c) => !isImportRegion(c.region)).length,
    importCount: orderedCards.filter((c) => isImportRegion(c.region)).length,
    diamondCount: orderedCards.filter((c) => c.tier === '钻').length,
    goldCount: orderedCards.filter((c) => c.tier === '金').length,
    highestTier: resolveHighestTier(orderedCards),
    maxSwaps: kind === 'starter' ? undefined : PACK_MAX_SWAPS[kind],
    focus,
    recommendedLineupIds: recommended.map((c) => c.cardId),
  };
}

export function generateStarterThreePacks(
  seed: string | number,
  catalog: GlobalCatalog = loadGlobalCatalog()
): [GeneratedPack, GeneratedPack, GeneratedPack] {
  return [
    generateGlobalMixPack(seed, 'starter', 0, { catalog }),
    generateGlobalMixPack(seed, 'starter', 1, { catalog }),
    generateGlobalMixPack(seed, 'starter', 2, { catalog }),
  ];
}

export function generateScoutMiniPack(
  seed: string | number,
  stageIndex: number,
  focus: ScoutFocus = 'any',
  excludePlayerIds?: ReadonlySet<string>,
  catalog: GlobalCatalog = loadGlobalCatalog()
): GeneratedPack {
  return generateGlobalMixPack(`${seed}:scout:s${stageIndex}`, 'scout', stageIndex, {
    catalog,
    excludePlayerIds,
    focus,
    stageIndex,
  });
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
 * from a pack or combined transfer pool for the "一键推荐首发" action.
 */
export function recommendBestLineup(candidates: readonly PlayerCard[]): PlayerCard[] {
  if (candidates.length < ROSTER_SIZE) return candidates.slice();

  const cardPower = (p: PlayerCard) =>
    cardThreeDimMean(p) + (p.tier === '钻' ? 3 : p.tier === '金' ? 1.5 : 0);

  const bestByPlayer = new Map<string, PlayerCard>();
  for (const c of candidates) {
    const prev = bestByPlayer.get(c.playerId);
    if (!prev || cardPower(c) > cardPower(prev)) {
      bestByPlayer.set(c.playerId, c);
    }
  }
  let pool = [...bestByPlayer.values()].sort((a, b) => cardPower(b) - cardPower(a));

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
