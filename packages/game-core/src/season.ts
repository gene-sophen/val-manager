import {
  CN_CLUBS,
  createRng,
  getAgentRole,
  loadGlobalCatalog,
  MAP_IDS,
  type AgentRole,
  type AiArchetypeId,
  type AwayTeamRef,
  type MapId,
  type PlayerCard,
  type Region,
  type TacticalProfile,
  type TeamRosterInput,
} from '@val-manager/shared';

export interface StageDefinition {
  index: number;
  id: string;
  name: string;
  isInternational: boolean;
  isMasters: boolean;
  isChampions: boolean;
  hasTransferAfter: boolean;
  transferPackKind?: 'enhanced' | 'summit';
  mapRotationCount: number;
}

export const SEASON_2027_STAGES: readonly StageDefinition[] = [
  { index: 0, id: 'kickoff', name: 'CN 启点赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, mapRotationCount: 0 },
  { index: 1, id: 'masters-1', name: '第一大师赛', isInternational: true, isMasters: true, isChampions: false, hasTransferAfter: true, transferPackKind: 'enhanced', mapRotationCount: 0 },
  { index: 2, id: 'stage-1-reg', name: '第一赛段常规赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, mapRotationCount: 2 },
  { index: 3, id: 'stage-1-po', name: '第一赛段季后赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, mapRotationCount: 0 },
  { index: 4, id: 'masters-2', name: '第二大师赛', isInternational: true, isMasters: true, isChampions: false, hasTransferAfter: true, transferPackKind: 'summit', mapRotationCount: 0 },
  { index: 5, id: 'stage-2-reg', name: '第二赛段常规赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, mapRotationCount: 2 },
  { index: 6, id: 'stage-2-po', name: '第二赛段季后赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, mapRotationCount: 0 },
  { index: 7, id: 'champions', name: '全球冠军赛', isInternational: true, isMasters: false, isChampions: true, hasTransferAfter: false, mapRotationCount: 0 },
];

interface ArchetypeTemplate {
  coachRange: [number, number];
  bondBase: number;
  masteryBase: number;
  attackBias: [number, number, number, number, number];
  defenseBias: [number, number, number, number, number];
}

/**
 * Distinct AI Team & Coach Archetypes (replaces legacy 50/50/50 clone coaches!).
 */
const ARCHETYPES: Record<AiArchetypeId, ArchetypeTemplate> = {
  'tactical-discipline': {
    coachRange: [64, 82],
    bondBase: 66,
    masteryBase: 72,
    attackBias: [48, 72, 64, 58, 52],
    defenseBias: [52, 72, 60, 48, 68],
  },
  'aggressive-duel': {
    coachRange: [48, 68],
    bondBase: 58,
    masteryBase: 56,
    attackBias: [76, 52, 46, 54, 68],
    defenseBias: [74, 50, 56, 66, 44],
  },
  'clutch-retake': {
    coachRange: [58, 76],
    bondBase: 70,
    masteryBase: 64,
    attackBias: [52, 64, 56, 68, 54],
    defenseBias: [46, 62, 68, 52, 76],
  },
  'balanced-pro': {
    coachRange: [54, 70],
    bondBase: 60,
    masteryBase: 60,
    attackBias: [60, 62, 56, 56, 58],
    defenseBias: [58, 62, 58, 56, 60],
  },
  'rising-challenger': {
    coachRange: [38, 56],
    bondBase: 48,
    masteryBase: 48,
    attackBias: [64, 48, 44, 52, 60],
    defenseBias: [62, 48, 58, 54, 46],
  },
};

// International club archetypes (all 12 CN clubs have explicit entries in CN_CLUB_STARTING_PROFILES)
const INTERNATIONAL_CLUB_ARCHETYPES: Record<string, AiArchetypeId> = {
  FNC: 'tactical-discipline',
  PRX: 'aggressive-duel',
  G2: 'tactical-discipline',
  GEN: 'clutch-retake',
  TH: 'aggressive-duel',
  NRG: 'clutch-retake',
  T1: 'balanced-pro',
};

export interface ClubStartingProfile {
  clubId: string;
  styleTag: string;
  archetype: AiArchetypeId;
  team: { 羁绊: number; 状态: number; 熟练: number };
  coach: { 战术: number; 临场: number; 声望: number };
  mapKnowledge: Record<MapId, number>;
  attackProfile: [number, number, number, number, number];
  defenseProfile: [number, number, number, number, number];
  strongMaps: [MapId, MapId];
}

/**
 * Distinct, balanced starting DNA for all 12 VCT CN clubs.
 * Eliminates flat 50/50/50 starts: every club begins with 2 strong maps (66-71,
 * 1 training drill away from 75+ signature), clear weak maps (36-44) for real BP
 * decisions, and differentiated team/coach/tactic baselines.
 */
export const CN_CLUB_STARTING_PROFILES: Record<string, ClubStartingProfile> = {
  EDG: {
    clubId: 'EDG',
    styleTag: '强攻爆发',
    archetype: 'aggressive-duel',
    team: { 羁绊: 48, 状态: 58, 熟练: 54 },
    coach: { 战术: 54, 临场: 62, 声望: 66 },
    mapKnowledge: { ascent: 54, sunset: 64, split: 52, haven: 68, lotus: 71, breeze: 40, summit: 46, abyss: 58, fracture: 39 },
    attackProfile: [69, 50, 44, 52, 65],
    defenseProfile: [67, 48, 55, 62, 43],
    strongMaps: ['lotus', 'haven'],
  },
  BLG: {
    clubId: 'BLG',
    styleTag: '残局反清',
    archetype: 'clutch-retake',
    team: { 羁绊: 52, 状态: 54, 熟练: 56 },
    coach: { 战术: 58, 临场: 60, 声望: 62 },
    mapKnowledge: { ascent: 70, sunset: 56, split: 43, haven: 60, lotus: 50, breeze: 67, summit: 48, abyss: 38, fracture: 44 },
    attackProfile: [50, 62, 54, 65, 52],
    defenseProfile: [44, 60, 64, 50, 70],
    strongMaps: ['ascent', 'breeze'],
  },
  DRG: {
    clubId: 'DRG',
    styleTag: '严密纪律',
    archetype: 'tactical-discipline',
    team: { 羁绊: 46, 状态: 52, 熟练: 60 },
    coach: { 战术: 64, 临场: 54, 声望: 58 },
    mapKnowledge: { ascent: 60, sunset: 44, split: 69, haven: 52, lotus: 56, breeze: 38, summit: 67, abyss: 42, fracture: 50 },
    attackProfile: [46, 68, 62, 56, 48],
    defenseProfile: [49, 69, 58, 46, 63],
    strongMaps: ['split', 'summit'],
  },
  XLG: {
    clubId: 'XLG',
    styleTag: '均衡控场',
    archetype: 'balanced-pro',
    team: { 羁绊: 49, 状态: 56, 熟练: 55 },
    coach: { 战术: 58, 临场: 58, 声望: 58 },
    mapKnowledge: { ascent: 55, sunset: 69, split: 58, haven: 42, lotus: 47, breeze: 40, summit: 54, abyss: 52, fracture: 67 },
    attackProfile: [56, 64, 55, 58, 54],
    defenseProfile: [54, 65, 56, 52, 60],
    strongMaps: ['sunset', 'fracture'],
  },
  TE: {
    clubId: 'TE',
    styleTag: '战术大师',
    archetype: 'tactical-discipline',
    team: { 羁绊: 44, 状态: 50, 熟练: 59 },
    coach: { 战术: 63, 临场: 56, 声望: 54 },
    mapKnowledge: { ascent: 58, sunset: 46, split: 66, haven: 70, lotus: 52, breeze: 41, summit: 56, abyss: 37, fracture: 45 },
    attackProfile: [45, 65, 68, 54, 46],
    defenseProfile: [48, 66, 62, 44, 64],
    strongMaps: ['haven', 'split'],
  },
  FPX: {
    clubId: 'FPX',
    styleTag: '双核乱斗',
    archetype: 'aggressive-duel',
    team: { 羁绊: 42, 状态: 60, 熟练: 50 },
    coach: { 战术: 50, 临场: 60, 声望: 58 },
    mapKnowledge: { ascent: 44, sunset: 58, split: 48, haven: 52, lotus: 69, breeze: 55, summit: 39, abyss: 67, fracture: 42 },
    attackProfile: [68, 48, 56, 50, 64],
    defenseProfile: [66, 46, 58, 64, 42],
    strongMaps: ['lotus', 'abyss'],
  },
  WOL: {
    clubId: 'WOL',
    styleTag: '韧性防守',
    archetype: 'clutch-retake',
    team: { 羁绊: 50, 状态: 53, 熟练: 51 },
    coach: { 战术: 54, 临场: 61, 声望: 52 },
    mapKnowledge: { ascent: 68, sunset: 48, split: 56, haven: 45, lotus: 39, breeze: 42, summit: 54, abyss: 50, fracture: 66 },
    attackProfile: [48, 58, 52, 64, 55],
    defenseProfile: [46, 62, 64, 48, 69],
    strongMaps: ['ascent', 'fracture'],
  },
  NOVA: {
    clubId: 'NOVA',
    styleTag: '节奏拉扯',
    archetype: 'balanced-pro',
    team: { 羁绊: 45, 状态: 54, 熟练: 52 },
    coach: { 战术: 56, 临场: 52, 声望: 49 },
    mapKnowledge: { ascent: 46, sunset: 66, split: 42, haven: 54, lotus: 58, breeze: 68, summit: 50, abyss: 44, fracture: 38 },
    attackProfile: [50, 58, 62, 66, 52],
    defenseProfile: [52, 60, 58, 60, 54],
    strongMaps: ['breeze', 'sunset'],
  },
  JDG: {
    clubId: 'JDG',
    styleTag: '稳健推进',
    archetype: 'balanced-pro',
    team: { 羁绊: 43, 状态: 52, 熟练: 53 },
    coach: { 战术: 57, 临场: 51, 声望: 50 },
    mapKnowledge: { ascent: 66, sunset: 52, split: 54, haven: 48, lotus: 41, breeze: 44, summit: 69, abyss: 39, fracture: 52 },
    attackProfile: [52, 66, 54, 56, 50],
    defenseProfile: [50, 64, 55, 48, 62],
    strongMaps: ['summit', 'ascent'],
  },
  AG: {
    clubId: 'AG',
    styleTag: '青年锐气',
    archetype: 'rising-challenger',
    team: { 羁绊: 38, 状态: 62, 熟练: 45 },
    coach: { 战术: 47, 临场: 53, 声望: 45 },
    mapKnowledge: { ascent: 42, sunset: 66, split: 50, haven: 40, lotus: 54, breeze: 46, summit: 52, abyss: 68, fracture: 37 },
    attackProfile: [65, 46, 44, 54, 62],
    defenseProfile: [66, 45, 58, 56, 44],
    strongMaps: ['abyss', 'sunset'],
  },
  TEC: {
    clubId: 'TEC',
    styleTag: '奇招突袭',
    archetype: 'rising-challenger',
    team: { 羁绊: 36, 状态: 58, 熟练: 46 },
    coach: { 战术: 49, 临场: 52, 声望: 44 },
    mapKnowledge: { ascent: 40, sunset: 46, split: 44, haven: 54, lotus: 52, breeze: 67, summit: 48, abyss: 56, fracture: 68 },
    attackProfile: [56, 45, 64, 62, 50],
    defenseProfile: [54, 46, 62, 66, 44],
    strongMaps: ['fracture', 'breeze'],
  },
  TYL: {
    clubId: 'TYL',
    styleTag: '热血拼枪',
    archetype: 'aggressive-duel',
    team: { 羁绊: 47, 状态: 61, 熟练: 53 },
    coach: { 战术: 55, 临场: 59, 声望: 56 },
    mapKnowledge: { ascent: 48, sunset: 52, split: 68, haven: 44, lotus: 56, breeze: 37, summit: 43, abyss: 67, fracture: 48 },
    attackProfile: [66, 48, 44, 52, 68],
    defenseProfile: [65, 50, 56, 61, 45],
    strongMaps: ['split', 'abyss'],
  },
};

export function getClubStartingProfile(clubId: string): ClubStartingProfile {
  return CN_CLUB_STARTING_PROFILES[clubId.toUpperCase()] ?? CN_CLUB_STARTING_PROFILES.XLG!;
}

export function getClubDefaultPriorities(profile: ClubStartingProfile) {
  return {
    attack: priorityFromScores(profile.attackProfile),
    defense: priorityFromScores(profile.defenseProfile),
  };
}

function priorityFromScores(scores: readonly number[]): [number, number, number, number, number] {
  return ([0, 1, 2, 3, 4].sort((a, b) => scores[b]! - scores[a]! || a - b)) as [number, number, number, number, number];
}

function selectClubFive(teamCards: readonly PlayerCard[]): PlayerCard[] {
  const tierRank = (t: PlayerCard['tier']) => (t === '钻' ? 4 : t === '金' ? 3 : t === '银' ? 2 : 1);
  const scoreCard = (c: PlayerCard) =>
    tierRank(c.tier) * 20 + 0.42 * c.AIM + 0.30 * c.SYN + 0.28 * c.SEN;
  const sorted = teamCards.slice().sort((a, b) => scoreCard(b) - scoreCard(a) || b.rating - a.rating);
  if (sorted.length <= 5) return sorted;

  // Greedily pick strongest cards ensuring core role diversity before filling remaining slots
  const coreRoles: readonly AgentRole[] = ['controller', 'initiator', 'duelist', 'sentinel'];
  const picked: PlayerCard[] = [];
  const usedIds = new Set<string>();
  const covered = new Set<AgentRole>();

  // Always lock the #1 rated franchise star first
  const star = sorted[0]!;
  picked.push(star);
  usedIds.add(star.playerId);
  if (star.agents[0]) covered.add(getAgentRole(star.agents[0]));

  for (const role of coreRoles) {
    if (picked.length >= 5 || covered.has(role)) continue;
    const cand = sorted.find(
      (c) => !usedIds.has(c.playerId) && c.agents.some((a) => getAgentRole(a) === role)
    );
    if (cand) {
      picked.push(cand);
      usedIds.add(cand.playerId);
      covered.add(role);
    }
  }

  for (const c of sorted) {
    if (picked.length >= 5) break;
    if (usedIds.has(c.playerId)) continue;
    picked.push(c);
    usedIds.add(c.playerId);
  }
  return picked;
}

export function buildAiTeamRoster(
  seed: string | number,
  clubId: string,
  region: Region = 'CN'
): TeamRosterInput {
  const rng = createRng(`${seed}:ai-club:${clubId}`);
  const catalog = loadGlobalCatalog();
  const teamCards = catalog.normalCards.filter((c) => c.team.toUpperCase() === clubId.toUpperCase());
  const regionPool = catalog.normalCards.filter((c) => c.region === region);

  const players = selectClubFive(teamCards);
  const used = new Set(players.map((p) => p.playerId));
  for (const fallback of rng.shuffle(regionPool)) {
    if (players.length >= 5) break;
    if (used.has(fallback.playerId)) continue;
    used.add(fallback.playerId);
    players.push(fallback);
  }

  const cnProfile = CN_CLUB_STARTING_PROFILES[clubId.toUpperCase()];
  const archetype: AiArchetypeId =
    cnProfile?.archetype ??
    INTERNATIONAL_CLUB_ARCHETYPES[clubId.toUpperCase()] ??
    rng.pick(Object.keys(ARCHETYPES) as AiArchetypeId[]);
  const tpl = ARCHETYPES[archetype];
  const coachTactics = cnProfile ? Math.max(35, Math.min(86, cnProfile.coach.战术 + rng.int(-3, 5))) : rng.int(tpl.coachRange[0], tpl.coachRange[1]);
  const coachClutch = cnProfile ? Math.max(35, Math.min(86, cnProfile.coach.临场 + rng.int(-3, 5))) : rng.int(tpl.coachRange[0], tpl.coachRange[1]);

  const jitter = (v: number) => Math.max(30, Math.min(88, v + rng.int(-4, 4)));
  const attack = (cnProfile ? cnProfile.attackProfile : tpl.attackBias).map(jitter) as [number, number, number, number, number];
  const defense = (cnProfile ? cnProfile.defenseProfile : tpl.defenseBias).map(jitter) as [number, number, number, number, number];

  const tacticalProfile: TacticalProfile = {
    version: 'team-style-2',
    origin: 'archetype-seeded',
    attack,
    defense,
    settled: [],
  };

  const mapKnowledge = {} as Record<MapId, number>;
  if (cnProfile) {
    for (const m of MAP_IDS) {
      mapKnowledge[m] = Math.max(32, Math.min(80, Math.round(cnProfile.mapKnowledge[m] + rng.int(-3, 3))));
    }
  } else {
    const mapScoresList = rng.shuffle(MAP_IDS);
    mapScoresList.forEach((m, i) => {
      mapKnowledge[m] = Math.round(38 + (36 * i) / (MAP_IDS.length - 1));
    });
  }

  return {
    id: clubId,
    name: clubId,
    region,
    players,
    team: {
      羁绊: cnProfile ? cnProfile.team.羁绊 + rng.int(2, 7) : tpl.bondBase + rng.int(-5, 5),
      状态: cnProfile ? cnProfile.team.状态 : 50,
      熟练: cnProfile ? cnProfile.team.熟练 + rng.int(1, 6) : tpl.masteryBase + rng.int(-5, 5),
    },
    coach: {
      战术: coachTactics,
      临场: coachClutch,
      声望: cnProfile ? cnProfile.coach.声望 : rng.int(45, 78),
    },
    mapKnowledge,
    tacticalProfile,
    tacticPriorities: {
      attack: priorityFromScores(attack),
      defense: priorityFromScores(defense),
    },
    archetype,
  };
}

export interface CandidateMatchNode {
  matchId: string;
  roundLabel: string;
  opponent: AwayTeamRef;
  isElimination: boolean;
  isQualificationDecider: boolean;
  isGrandFinal: boolean;
}

/**
 * Stakes-weighted Featured Match Selection:
 * Combines strength closeness with match drama (elimination / qualification / playoff stakes).
 */
export function selectFeaturedMatch(
  home: TeamRosterInput,
  candidates: readonly CandidateMatchNode[]
): CandidateMatchNode {
  if (!candidates.length) throw new Error('没有可选焦点战');
  const strength = (t: TeamRosterInput) =>
    t.players.reduce((s, p) => s + 0.42 * p.AIM + 0.30 * p.SYN + 0.28 * p.SEN, 0) / 5 +
    (t.coach.战术 - 50) * 0.25 +
    (t.team.羁绊 - 50) * 0.2;

  const homeStr = strength(home);
  const scoreNode = (node: CandidateMatchNode): number => {
    const gap = Math.abs(homeStr - strength(node.opponent.rosterSnapshot));
    const stakesBonus =
      (node.isGrandFinal ? 25 : 0) +
      (node.isQualificationDecider ? 12 : 0) +
      (node.isElimination ? 10 : 0);
    return stakesBonus - gap;
  };

  return candidates.slice().sort((a, b) => scoreNode(b) - scoreNode(a))[0]!;
}

export function drawActiveSevenMapPool(seed: string | number): MapId[] {
  return createRng(`${seed}:map-pool`).shuffle(MAP_IDS).slice(0, 7);
}

export function rotateMapPool(
  seed: string | number,
  currentPool: readonly MapId[],
  swapCount = 2
): { nextPool: MapId[]; added: MapId[]; removed: MapId[] } {
  const rng = createRng(`${seed}:rotate:${currentPool.join(',')}`);
  const bench = MAP_IDS.filter((m) => !currentPool.includes(m));
  const actualSwap = Math.min(swapCount, bench.length);
  const removed = rng.shuffle(currentPool).slice(0, actualSwap);
  const added = rng.shuffle(bench).slice(0, actualSwap);
  const nextPool = [...currentPool.filter((m) => !removed.includes(m)), ...added];
  return { nextPool, added, removed };
}

export function buildCnLeagueRosterList(seed: string | number, excludeClubId?: string): TeamRosterInput[] {
  return CN_CLUBS.filter((c) => c.id !== excludeClubId).map((c) => buildAiTeamRoster(seed, c.id, 'CN'));
}
