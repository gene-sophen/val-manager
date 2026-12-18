import {
  CN_CLUBS,
  createRng,
  DIAMOND_MOMENT_RULES,
  getAgentRole,
  GOLD_TRAIT_RULES,
  loadGlobalCatalog,
  MAP_IDS,
  TACTIC_MATRIX,
  TACTIC_NAMES,
  type AgentRole,
  type AiArchetypeId,
  type AwayTeamRef,
  type BracketMatchNode,
  type LeagueStandingEntry,
  type MapId,
  type OpponentScoutingPreview,
  type PlayerCard,
  type Region,
  type StageBracketSummary,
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
  hasScoutAfter: boolean;
  mapRotationCount: number;
}

export const SEASON_2027_STAGES: readonly StageDefinition[] = [
  { index: 0, id: 'kickoff', name: 'CN 启点赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, hasScoutAfter: true, mapRotationCount: 0 },
  { index: 1, id: 'masters-1', name: '第一大师赛', isInternational: true, isMasters: true, isChampions: false, hasTransferAfter: true, transferPackKind: 'enhanced', hasScoutAfter: false, mapRotationCount: 0 },
  { index: 2, id: 'stage-1-reg', name: '第一赛段常规赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, hasScoutAfter: true, mapRotationCount: 2 },
  { index: 3, id: 'stage-1-po', name: '第一赛段季后赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, hasScoutAfter: false, mapRotationCount: 0 },
  { index: 4, id: 'masters-2', name: '第二大师赛', isInternational: true, isMasters: true, isChampions: false, hasTransferAfter: true, transferPackKind: 'summit', hasScoutAfter: false, mapRotationCount: 0 },
  { index: 5, id: 'stage-2-reg', name: '第二赛段常规赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, hasScoutAfter: true, mapRotationCount: 2 },
  { index: 6, id: 'stage-2-po', name: '第二赛段季后赛', isInternational: false, isMasters: false, isChampions: false, hasTransferAfter: false, hasScoutAfter: false, mapRotationCount: 0 },
  { index: 7, id: 'champions', name: '全球冠军赛', isInternational: true, isMasters: false, isChampions: true, hasTransferAfter: false, hasScoutAfter: false, mapRotationCount: 0 },
];

interface ArchetypeTemplate {
  coachRange: [number, number];
  bondBase: number;
  masteryBase: number;
  attackBias: [number, number, number, number, number];
  defenseBias: [number, number, number, number, number];
}

/**
 * Distinct AI Team & Coach Archetypes with sharp style polarization (28-86).
 */
const ARCHETYPES: Record<AiArchetypeId, ArchetypeTemplate> = {
  'tactical-discipline': {
    coachRange: [66, 86],
    bondBase: 68,
    masteryBase: 76,
    attackBias: [34, 84, 72, 58, 42],
    defenseBias: [36, 84, 66, 38, 76],
  },
  'aggressive-duel': {
    coachRange: [50, 74],
    bondBase: 60,
    masteryBase: 58,
    attackBias: [86, 38, 34, 52, 78],
    defenseBias: [84, 36, 56, 76, 30],
  },
  'clutch-retake': {
    coachRange: [60, 82],
    bondBase: 74,
    masteryBase: 68,
    attackBias: [40, 68, 56, 82, 46],
    defenseBias: [32, 66, 76, 44, 86],
  },
  'balanced-pro': {
    coachRange: [54, 74],
    bondBase: 62,
    masteryBase: 64,
    attackBias: [64, 70, 56, 54, 60],
    defenseBias: [58, 70, 62, 52, 64],
  },
  'rising-challenger': {
    coachRange: [36, 58],
    bondBase: 46,
    masteryBase: 44,
    attackBias: [76, 34, 32, 54, 70],
    defenseBias: [74, 36, 62, 64, 34],
  },
};

export const INTERNATIONAL_CLUBS: readonly { id: string; name: string; region: Region }[] = [
  { id: 'FNC', name: 'FNC', region: 'EMEA' },
  { id: 'TH', name: 'TH', region: 'EMEA' },
  { id: 'PRX', name: 'PRX', region: 'PAC' },
  { id: 'GEN', name: 'GEN', region: 'PAC' },
  { id: 'T1', name: 'T1', region: 'PAC' },
  { id: 'G2', name: 'G2', region: 'AMER' },
  { id: 'NRG', name: 'NRG', region: 'AMER' },
];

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

const ARCHETYPE_LABELS: Record<AiArchetypeId, string> = {
  'tactical-discipline': '严密纪律',
  'aggressive-duel': '强攻爆发',
  'clutch-retake': '残局反清',
  'balanced-pro': '均衡控场',
  'rising-challenger': '青年锐气',
};

const GOLD_TRAIT_CONDITION_HINTS: Record<string, string> = {
  opening: '首杀对决触发（枪法 +6）',
  rush: '爆弹强攻触发（枪法 +4 / 协同 +4）',
  multikill: '多杀爆发触发（枪法 +6）',
  'match-point': '赛点局触发（全属性 +4）',
  clutch: '残局触发（意识 +6）',
  combo: '技能协同触发（协同 +6）',
  trade: '补枪联动触发（协同 +6）',
  'loss-streak': '连败逆风触发（全属性 +3）',
  ambush: '埋伏绕后触发（意识 +6）',
  defense: '防守回合触发（协同 +4 / 意识 +4）',
  information: '信息探测触发（意识 +6）',
};

export interface ClubStartingProfile {
  clubId: string;
  styleTag: string;
  archetype: AiArchetypeId;
  boardGoal: string;
  rivals: string[];
  team: { 羁绊: number; 状态: number; 熟练: number };
  coach: { 战术: number; 临场: number; 声望: number };
  mapKnowledge: Record<MapId, number>;
  attackProfile: [number, number, number, number, number];
  defenseProfile: [number, number, number, number, number];
  strongMaps: [MapId, MapId];
}

/**
 * Distinct, high-contrast starting DNA for all 12 VCT CN clubs:
 * - Maps span 24-84 (2 true signature strong maps 74-84, 3 mid maps 46-65, 2-4 permaban weak maps 24-38)
 * - Tactical profiles span 26-84 with unmistakable club identity
 * - Team (32-72) & Coach (36-76) separate seasoned contenders from raw high-upside challengers
 */
export const CN_CLUB_STARTING_PROFILES: Record<string, ClubStartingProfile> = {
  EDG: {
    clubId: 'EDG',
    styleTag: '强攻爆发',
    archetype: 'aggressive-duel',
    boardGoal: '卫冕 CN 王座，冲击大师赛四强与全球冠军赛',
    rivals: ['BLG', 'FPX', 'XLG'],
    team: { 羁绊: 58, 状态: 66, 熟练: 62 },
    coach: { 战术: 60, 临场: 72, 声望: 76 },
    mapKnowledge: { ascent: 54, sunset: 68, split: 48, haven: 78, lotus: 84, breeze: 28, summit: 38, abyss: 62, fracture: 26 },
    attackProfile: [84, 40, 32, 52, 78],
    defenseProfile: [82, 38, 56, 74, 30],
    strongMaps: ['lotus', 'haven'],
  },
  BLG: {
    clubId: 'BLG',
    styleTag: '残局反清',
    archetype: 'clutch-retake',
    boardGoal: '以头号种子冲击赛区首冠，突破国际赛淘汰赛',
    rivals: ['EDG', 'DRG', 'FPX'],
    team: { 羁绊: 64, 状态: 58, 熟练: 66 },
    coach: { 战术: 66, 临场: 68, 声望: 70 },
    mapKnowledge: { ascent: 82, sunset: 58, split: 32, haven: 66, lotus: 48, breeze: 78, summit: 44, abyss: 26, fracture: 36 },
    attackProfile: [38, 70, 52, 80, 44],
    defenseProfile: [30, 68, 74, 42, 84],
    strongMaps: ['ascent', 'breeze'],
  },
  DRG: {
    clubId: 'DRG',
    styleTag: '严密纪律',
    archetype: 'tactical-discipline',
    boardGoal: '稳守赛区前三席位，以严密纪律叩开大师赛大门',
    rivals: ['BLG', 'XLG', 'TE'],
    team: { 羁绊: 54, 状态: 54, 熟练: 70 },
    coach: { 战术: 74, 临场: 58, 声望: 64 },
    mapKnowledge: { ascent: 64, sunset: 34, split: 82, haven: 52, lotus: 58, breeze: 26, summit: 77, abyss: 32, fracture: 48 },
    attackProfile: [32, 82, 72, 58, 38],
    defenseProfile: [36, 83, 66, 34, 74],
    strongMaps: ['split', 'summit'],
  },
  XLG: {
    clubId: 'XLG',
    styleTag: '均衡控场',
    archetype: 'balanced-pro',
    boardGoal: '延续晋升黑马奇迹，力争双赛段季后赛与世界赛名额',
    rivals: ['EDG', 'DRG', 'WOL'],
    team: { 羁绊: 56, 状态: 62, 熟练: 60 },
    coach: { 战术: 64, 临场: 64, 声望: 62 },
    mapKnowledge: { ascent: 58, sunset: 81, split: 62, haven: 32, lotus: 46, breeze: 28, summit: 54, abyss: 52, fracture: 76 },
    attackProfile: [62, 74, 54, 62, 56],
    defenseProfile: [56, 76, 60, 48, 68],
    strongMaps: ['sunset', 'fracture'],
  },
  TE: {
    clubId: 'TE',
    styleTag: '战术大师',
    archetype: 'tactical-discipline',
    boardGoal: '以战术体系杀入季后赛四强，重返国际大赛舞台',
    rivals: ['DRG', 'FPX', 'BLG'],
    team: { 羁绊: 48, 状态: 50, 熟练: 68 },
    coach: { 战术: 73, 临场: 60, 声望: 56 },
    mapKnowledge: { ascent: 62, sunset: 38, split: 76, haven: 82, lotus: 52, breeze: 30, summit: 58, abyss: 25, fracture: 36 },
    attackProfile: [32, 76, 82, 54, 34],
    defenseProfile: [36, 78, 72, 30, 74],
    strongMaps: ['haven', 'split'],
  },
  FPX: {
    clubId: 'FPX',
    styleTag: '双核乱斗',
    archetype: 'aggressive-duel',
    boardGoal: '重燃凤凰双核火力，夺回大师赛入场券并挑战传统豪门',
    rivals: ['EDG', 'BLG', 'TE'],
    team: { 羁绊: 44, 状态: 70, 熟练: 50 },
    coach: { 战术: 48, 临场: 68, 声望: 64 },
    mapKnowledge: { ascent: 34, sunset: 62, split: 46, haven: 52, lotus: 80, breeze: 58, summit: 28, abyss: 77, fracture: 32 },
    attackProfile: [82, 36, 56, 44, 78],
    defenseProfile: [80, 32, 60, 76, 28],
    strongMaps: ['lotus', 'abyss'],
  },
  WOL: {
    clubId: 'WOL',
    styleTag: '韧性防守',
    archetype: 'clutch-retake',
    boardGoal: '凭铁血韧性挺进季后赛深轮次，在国际赛场证明狼队锋芒',
    rivals: ['XLG', 'NOVA', 'TYL'],
    team: { 羁绊: 58, 状态: 56, 熟练: 52 },
    coach: { 战术: 54, 临场: 70, 声望: 54 },
    mapKnowledge: { ascent: 79, sunset: 46, split: 60, haven: 38, lotus: 28, breeze: 32, summit: 56, abyss: 50, fracture: 75 },
    attackProfile: [36, 66, 48, 76, 54],
    defenseProfile: [34, 70, 74, 38, 82],
    strongMaps: ['ascent', 'fracture'],
  },
  NOVA: {
    clubId: 'NOVA',
    styleTag: '节奏拉扯',
    archetype: 'balanced-pro',
    boardGoal: '打磨拉扯运营体系，打破中游瓶颈冲击季后赛六强',
    rivals: ['WOL', 'JDG', 'AG'],
    team: { 羁绊: 48, 状态: 58, 熟练: 54 },
    coach: { 战术: 60, 临场: 52, 声望: 48 },
    mapKnowledge: { ascent: 38, sunset: 75, split: 32, haven: 56, lotus: 62, breeze: 78, summit: 50, abyss: 36, fracture: 26 },
    attackProfile: [40, 64, 72, 78, 46],
    defenseProfile: [44, 68, 66, 70, 52],
    strongMaps: ['breeze', 'sunset'],
  },
  JDG: {
    clubId: 'JDG',
    styleTag: '稳健推进',
    archetype: 'balanced-pro',
    boardGoal: '以稳健推进建立常胜框架，锁定季后赛席位并伺机争冠',
    rivals: ['TYL', 'NOVA', 'BLG'],
    team: { 羁绊: 46, 状态: 54, 熟练: 58 },
    coach: { 战术: 62, 临场: 50, 声望: 50 },
    mapKnowledge: { ascent: 76, sunset: 52, split: 58, haven: 46, lotus: 30, breeze: 34, summit: 80, abyss: 28, fracture: 52 },
    attackProfile: [44, 78, 56, 60, 42],
    defenseProfile: [40, 76, 58, 38, 70],
    strongMaps: ['summit', 'ascent'],
  },
  AG: {
    clubId: 'AG',
    styleTag: '青年锐气',
    archetype: 'rising-challenger',
    boardGoal: '释放青年锐气掀起青春风暴，完成从挑战者到季后赛常客的蜕变',
    rivals: ['TEC', 'NOVA', 'TYL'],
    team: { 羁绊: 36, 状态: 72, 熟练: 40 },
    coach: { 战术: 42, 临场: 54, 声望: 42 },
    mapKnowledge: { ascent: 32, sunset: 75, split: 50, haven: 28, lotus: 56, breeze: 40, summit: 52, abyss: 78, fracture: 24 },
    attackProfile: [78, 34, 30, 56, 74],
    defenseProfile: [78, 32, 64, 62, 30],
    strongMaps: ['abyss', 'sunset'],
  },
  TEC: {
    clubId: 'TEC',
    styleTag: '奇招突袭',
    archetype: 'rising-challenger',
    boardGoal: '以奇招突袭专克强队，力争完成下克上并闯入季后赛淘汰赛',
    rivals: ['AG', 'WOL', 'JDG'],
    team: { 羁绊: 34, 状态: 66, 熟练: 42 },
    coach: { 战术: 44, 临场: 52, 声望: 40 },
    mapKnowledge: { ascent: 28, sunset: 40, split: 36, haven: 56, lotus: 52, breeze: 76, summit: 46, abyss: 60, fracture: 78 },
    attackProfile: [60, 32, 76, 72, 42],
    defenseProfile: [56, 34, 74, 78, 30],
    strongMaps: ['fracture', 'breeze'],
  },
  TYL: {
    clubId: 'TYL',
    styleTag: '热血拼枪',
    archetype: 'aggressive-duel',
    boardGoal: '以热血拼枪重塑豪门荣光，杀入赛区前四争夺国际赛资格',
    rivals: ['JDG', 'EDG', 'AG'],
    team: { 羁绊: 54, 状态: 70, 熟练: 58 },
    coach: { 战术: 56, 临场: 66, 声望: 60 },
    mapKnowledge: { ascent: 46, sunset: 54, split: 80, haven: 34, lotus: 60, breeze: 26, summit: 34, abyss: 77, fracture: 48 },
    attackProfile: [78, 38, 32, 52, 82],
    defenseProfile: [78, 40, 58, 72, 34],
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

function cardPowerScore(c: PlayerCard): number {
  const tierRank = c.tier === '钻' ? 4 : c.tier === '金' ? 3 : c.tier === '银' ? 2 : 1;
  return tierRank * 20 + 0.42 * c.AIM + 0.30 * c.SYN + 0.28 * c.SEN;
}

function selectClubFive(teamCards: readonly PlayerCard[]): PlayerCard[] {
  const sorted = teamCards.slice().sort((a, b) => cardPowerScore(b) - cardPowerScore(a) || b.rating - a.rating);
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

function fillRemainingRosterSlots(
  players: PlayerCard[],
  candidates: readonly PlayerCard[],
  used: Set<string>
): void {
  if (players.length >= 5) return;
  const coreRoles: readonly AgentRole[] = ['controller', 'initiator', 'duelist', 'sentinel'];
  const covered = new Set<AgentRole>();
  for (const p of players) {
    if (p.agents[0]) covered.add(getAgentRole(p.agents[0]));
  }

  const sorted = candidates
    .filter((c) => !used.has(c.playerId))
    .sort((a, b) => cardPowerScore(b) - cardPowerScore(a) || b.rating - a.rating);

  for (const role of coreRoles) {
    if (players.length >= 5 || covered.has(role)) continue;
    const cand = sorted.find(
      (c) => !used.has(c.playerId) && c.agents.some((a) => getAgentRole(a) === role)
    );
    if (cand) {
      used.add(cand.playerId);
      covered.add(role);
      players.push(cand);
    }
  }

  for (const cand of sorted) {
    if (players.length >= 5) break;
    if (used.has(cand.playerId)) continue;
    used.add(cand.playerId);
    players.push(cand);
  }
}

export function buildAiTeamRoster(
  seed: string | number,
  clubId: string,
  region: Region = 'CN',
  excludePlayerIds?: ReadonlySet<string>
): TeamRosterInput {
  const rng = createRng(`${seed}:ai-club:${clubId}`);
  const catalog = loadGlobalCatalog();
  const excluded = excludePlayerIds && excludePlayerIds.size > 0 ? excludePlayerIds : null;
  const teamCards = catalog.normalCards.filter(
    (c) => c.team.toUpperCase() === clubId.toUpperCase() && !excluded?.has(c.playerId)
  );
  const regionPool = catalog.normalCards.filter(
    (c) => c.region === region && !excluded?.has(c.playerId)
  );

  const players = selectClubFive(teamCards);
  const used = new Set(players.map((p) => p.playerId));
  fillRemainingRosterSlots(players, regionPool, used);
  if (players.length < 5) {
    const globalFallback = catalog.normalCards.filter((c) => !excluded?.has(c.playerId));
    fillRemainingRosterSlots(players, globalFallback, used);
  }

  const cnProfile = CN_CLUB_STARTING_PROFILES[clubId.toUpperCase()];
  const archetype: AiArchetypeId =
    cnProfile?.archetype ??
    INTERNATIONAL_CLUB_ARCHETYPES[clubId.toUpperCase()] ??
    rng.pick(Object.keys(ARCHETYPES) as AiArchetypeId[]);
  const tpl = ARCHETYPES[archetype];
  const coachTactics = cnProfile ? Math.max(35, Math.min(86, cnProfile.coach.战术 + rng.int(-3, 5))) : rng.int(tpl.coachRange[0], tpl.coachRange[1]);
  const coachClutch = cnProfile ? Math.max(35, Math.min(86, cnProfile.coach.临场 + rng.int(-3, 5))) : rng.int(tpl.coachRange[0], tpl.coachRange[1]);

  const jitter = (v: number) => Math.max(22, Math.min(92, v + rng.int(-4, 4)));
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
      mapKnowledge[m] = Math.max(22, Math.min(88, Math.round(cnProfile.mapKnowledge[m] + rng.int(-3, 3))));
    }
  } else {
    // International powerhouses have crisp 28 -> 88 map spread (2 signature bombs, 2 permaban traps)
    const mapScoresList = rng.shuffle(MAP_IDS);
    const intlTierScores = [28, 34, 44, 54, 62, 70, 76, 83, 88];
    mapScoresList.forEach((m, i) => {
      mapKnowledge[m] = Math.max(24, Math.min(90, (intlTierScores[i] ?? 58) + rng.int(-2, 2)));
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

export function buildCnLeagueRosterList(
  seed: string | number,
  excludeClubId?: string,
  excludePlayerIds?: ReadonlySet<string>
): TeamRosterInput[] {
  return CN_CLUBS.filter((c) => c.id !== excludeClubId).map((c) =>
    buildAiTeamRoster(seed, c.id, 'CN', excludePlayerIds)
  );
}

function evaluateRosterStrength(t: TeamRosterInput): number {
  const playerAvg =
    t.players.length > 0
      ? t.players.reduce((s, p) => s + 0.42 * p.AIM + 0.30 * p.SYN + 0.28 * p.SEN, 0) / t.players.length
      : 50;
  return (
    playerAvg +
    (t.coach.战术 - 50) * 0.22 +
    (t.coach.临场 - 50) * 0.14 +
    (t.team.羁绊 - 50) * 0.18 +
    (t.team.熟练 - 50) * 0.16
  );
}

function resolveClubRegion(clubId: string, isInternational: boolean): Region {
  const upper = clubId.toUpperCase();
  const intl = INTERNATIONAL_CLUBS.find((c) => c.id === upper);
  if (intl) return intl.region;
  if (CN_CLUBS.some((c) => c.id === upper)) return 'CN';
  return isInternational ? 'EMEA' : 'CN';
}

function simulateSeriesScore(
  rng: ReturnType<typeof createRng>,
  strengthA: number,
  strengthB: number,
  winsNeeded: 2 | 3
): { scoreA: number; scoreB: number } {
  const rawProb = 1 / (1 + Math.exp(-(strengthA - strengthB) / 8));
  const probA = Math.max(0.22, Math.min(0.78, rawProb));
  let scoreA = 0;
  let scoreB = 0;
  while (scoreA < winsNeeded && scoreB < winsNeeded) {
    if (rng.next() < probA) scoreA++;
    else scoreB++;
  }
  return { scoreA, scoreB };
}

export interface OtherSemifinalResult {
  teamA: string;
  teamB: string;
  teamARegion: Region;
  teamBRegion: Region;
  scoreA: number;
  scoreB: number;
  winnerClubId: string;
  winnerRegion: Region;
}

/**
 * Deterministically picks the two strongest remaining clubs for Semifinal B (SF2)
 * and simulates a rating-weighted BO3 result (2:0 or 2:1).
 */
export function simulateOtherSemifinal(
  seed: string | number,
  stageIndex: number,
  isInternational: boolean,
  playerClubId: string,
  semiOpponentClubId: string,
  excludePlayerIds?: ReadonlySet<string>
): OtherSemifinalResult {
  const excludedClubs = new Set([playerClubId.toUpperCase(), semiOpponentClubId.toUpperCase()]);
  const pool: Array<{ id: string; region: Region }> = isInternational
    ? INTERNATIONAL_CLUBS.filter((c) => !excludedClubs.has(c.id.toUpperCase())).map((c) => ({
        id: c.id,
        region: c.region,
      }))
    : CN_CLUBS.filter((c) => !excludedClubs.has(c.id.toUpperCase())).map((c) => ({
        id: c.id,
        region: 'CN' as Region,
      }));

  const pickRng = createRng(`${seed}:s${stageIndex}:sf2-pick:${playerClubId}:${semiOpponentClubId}`);
  const ranked = pool
    .map((entry) => {
      const roster = buildAiTeamRoster(`${seed}:s${stageIndex}`, entry.id, entry.region, excludePlayerIds);
      const strength = evaluateRosterStrength(roster);
      const stageRoll = strength + (pickRng.next() * 3.6 - 1.8);
      return { ...entry, strength, stageRoll };
    })
    .sort((a, b) => b.stageRoll - a.stageRoll || a.id.localeCompare(b.id));

  const teamA = ranked[0] ?? { id: 'FNC', region: 'EMEA' as Region, strength: 70 };
  const teamB = ranked[1] ?? { id: 'PRX', region: 'PAC' as Region, strength: 69 };

  const simRng = createRng(`${seed}:s${stageIndex}:sf2-sim:${teamA.id}:${teamB.id}`);
  const { scoreA, scoreB } = simulateSeriesScore(simRng, teamA.strength, teamB.strength, 2);
  const aWon = scoreA > scoreB;

  return {
    teamA: teamA.id,
    teamB: teamB.id,
    teamARegion: teamA.region,
    teamBRegion: teamB.region,
    scoreA,
    scoreB,
    winnerClubId: aWon ? teamA.id : teamB.id,
    winnerRegion: aWon ? teamA.region : teamB.region,
  };
}

export interface BuildStageBracketParams {
  seed: string | number;
  stageIndex: number;
  playerClubId: string;
  semiOpponentClubId: string;
  semiScoreHome?: number | null;
  semiScoreAway?: number | null;
  finalOpponentClubId?: string | null;
  finalScoreHome?: number | null;
  finalScoreAway?: number | null;
  playerStatus: 'upcoming' | 'in_final' | 'completed';
  excludePlayerIds?: ReadonlySet<string>;
}

/**
 * Builds a complete 3-match StageBracketSummary (半决赛 A, 半决赛 B, 总决赛 BO5)
 * across upcoming, in_final, and completed (including AI-vs-AI final if player lost SF1).
 */
export function buildStageBracketSummary(params: BuildStageBracketParams): StageBracketSummary {
  const stage = SEASON_2027_STAGES[params.stageIndex] ?? SEASON_2027_STAGES[0]!;
  const sf2 = simulateOtherSemifinal(
    params.seed,
    stage.index,
    stage.isInternational,
    params.playerClubId,
    params.semiOpponentClubId,
    params.excludePlayerIds
  );

  const hasSemiScore =
    typeof params.semiScoreHome === 'number' && typeof params.semiScoreAway === 'number';
  const hasFinalScore =
    typeof params.finalScoreHome === 'number' && typeof params.finalScoreAway === 'number';

  const sf1Winner =
    params.playerStatus === 'upcoming' || !hasSemiScore
      ? null
      : params.semiScoreHome! > params.semiScoreAway!
        ? params.playerClubId
        : params.semiOpponentClubId;

  const sf1Node: BracketMatchNode = {
    round: 'semifinal',
    label: '半决赛 A',
    teamA: params.playerClubId,
    teamB: params.semiOpponentClubId,
    scoreA: params.playerStatus === 'upcoming' ? null : (params.semiScoreHome ?? null),
    scoreB: params.playerStatus === 'upcoming' ? null : (params.semiScoreAway ?? null),
    winner: sf1Winner,
    isPlayerMatch: true,
  };

  const sf2Node: BracketMatchNode = {
    round: 'semifinal',
    label: '半决赛 B',
    teamA: sf2.teamA,
    teamB: sf2.teamB,
    scoreA: params.playerStatus === 'upcoming' ? null : sf2.scoreA,
    scoreB: params.playerStatus === 'upcoming' ? null : sf2.scoreB,
    winner: params.playerStatus === 'upcoming' ? null : sf2.winnerClubId,
    isPlayerMatch: false,
  };

  let finalNode: BracketMatchNode;
  let champion: string | null = null;

  if (params.playerStatus === 'upcoming') {
    finalNode = {
      round: 'final',
      label: '总决赛 BO5',
      teamA: '待定',
      teamB: '待定',
      scoreA: null,
      scoreB: null,
      winner: null,
      isPlayerMatch: false,
    };
  } else if (params.playerStatus === 'in_final') {
    const finalOpp = params.finalOpponentClubId ?? sf2.winnerClubId;
    finalNode = {
      round: 'final',
      label: '总决赛 BO5',
      teamA: params.playerClubId,
      teamB: finalOpp,
      scoreA: null,
      scoreB: null,
      winner: null,
      isPlayerMatch: true,
    };
  } else {
    const playerReachedFinal =
      hasFinalScore || (hasSemiScore && params.semiScoreHome! > params.semiScoreAway!);

    if (playerReachedFinal) {
      const finalOpp = params.finalOpponentClubId ?? sf2.winnerClubId;
      let scoreA: number;
      let scoreB: number;
      if (hasFinalScore) {
        scoreA = params.finalScoreHome!;
        scoreB = params.finalScoreAway!;
      } else {
        const fallbackRng = createRng(`${params.seed}:s${stage.index}:final-fallback:${params.playerClubId}:${finalOpp}`);
        const sim = simulateSeriesScore(fallbackRng, 65, 65, 3);
        scoreA = sim.scoreA;
        scoreB = sim.scoreB;
      }
      const winner = scoreA >= scoreB ? params.playerClubId : finalOpp;
      champion = winner;
      finalNode = {
        round: 'final',
        label: '总决赛 BO5',
        teamA: params.playerClubId,
        teamB: finalOpp,
        scoreA,
        scoreB,
        winner,
        isPlayerMatch: true,
      };
    } else {
      // Player lost SF1 -> simulate AI-vs-AI BO5 Grand Final between SF1 winner and SF2 winner
      const aiA = params.semiOpponentClubId;
      const aiB = sf2.winnerClubId;
      const aiARegion = resolveClubRegion(aiA, stage.isInternational);
      const aiBRegion = sf2.winnerRegion;
      const rosterA = buildAiTeamRoster(`${params.seed}:s${stage.index}`, aiA, aiARegion, params.excludePlayerIds);
      const rosterB = buildAiTeamRoster(`${params.seed}:s${stage.index}`, aiB, aiBRegion, params.excludePlayerIds);
      const finalRng = createRng(`${params.seed}:s${stage.index}:ai-final:${aiA}:${aiB}`);
      const { scoreA, scoreB } = simulateSeriesScore(
        finalRng,
        evaluateRosterStrength(rosterA),
        evaluateRosterStrength(rosterB),
        3
      );
      const winner = scoreA > scoreB ? aiA : aiB;
      champion = winner;
      finalNode = {
        round: 'final',
        label: '总决赛 BO5',
        teamA: aiA,
        teamB: aiB,
        scoreA,
        scoreB,
        winner,
        isPlayerMatch: false,
      };
    }
  }

  return {
    stageIndex: stage.index,
    stageName: stage.name,
    isInternational: stage.isInternational,
    matches: [sf1Node, sf2Node, finalNode],
    champion,
    playerStatus: params.playerStatus,
  };
}

export interface PlayerStageResultInput {
  stageIndex: number;
  rank?: number | null;
  pointsGain?: number | null;
  qualified?: boolean;
  championClubId?: string | null;
  runnerUpClubId?: string | null;
}

function pointsForStageRank(rank: number, isInternational: boolean): number {
  if (rank === 1) return 6;
  if (rank === 2) return 4;
  if (rank === 3) return 3;
  if (rank === 4) return 2;
  if (!isInternational && rank <= 6) return 1;
  return 0;
}

function cnClubPowerBaseline(clubId: string): number {
  const p = getClubStartingProfile(clubId);
  const clubMeta = CN_CLUBS.find((c) => c.id === clubId);
  const seedBonus = clubMeta ? (13 - clubMeta.kickoffSeed) * 0.7 : 0;
  return (
    (p.team.羁绊 + p.team.状态 + p.team.熟练) / 3 +
    ((p.coach.战术 + p.coach.临场 + p.coach.声望) / 3) * 0.6 +
    seedBonus
  );
}

/**
 * Deterministically computes full 12-club VCT CN Championship Standings across all completed stages,
 * sorted by points DESC, titles DESC, bestRank ASC.
 */
export function buildCnLeagueStandings(
  seed: string | number,
  playerClubId: string,
  playerStageResults: readonly PlayerStageResultInput[],
  currentStageIndex: number
): LeagueStandingEntry[] {
  const playerUpper = playerClubId.toUpperCase();
  const entries = new Map<string, LeagueStandingEntry>();
  const seedOrder = new Map<string, number>();

  CN_CLUBS.forEach((club, idx) => {
    seedOrder.set(club.id, idx);
    entries.set(club.id, {
      clubId: club.id,
      name: club.name,
      points: 0,
      titles: 0,
      bestRank: null,
      isPlayer: club.id.toUpperCase() === playerUpper,
      lastStageRank: null,
    });
  });

  const resultByStage = new Map<number, PlayerStageResultInput>();
  for (const res of playerStageResults) {
    if (Number.isInteger(res.stageIndex) && res.stageIndex >= 0 && res.stageIndex < SEASON_2027_STAGES.length) {
      resultByStage.set(res.stageIndex, res);
    }
  }

  const completedStages = new Set<number>();
  const upperBound = Math.max(0, Math.min(currentStageIndex, SEASON_2027_STAGES.length));
  for (let i = 0; i < upperBound; i++) completedStages.add(i);
  for (const idx of resultByStage.keys()) completedStages.add(idx);

  const sortedStageIndices = [...completedStages].sort((a, b) => a - b);

  const recordPlacement = (entry: LeagueStandingEntry, rank: number, pointsGain: number) => {
    entry.points += pointsGain;
    if (rank === 1) entry.titles += 1;
    entry.bestRank = entry.bestRank === null ? rank : Math.min(entry.bestRank, rank);
    entry.lastStageRank = rank;
  };

  for (const stageIdx of sortedStageIndices) {
    const stage = SEASON_2027_STAGES[stageIdx]!;
    const playerRes = resultByStage.get(stageIdx);
    const rng = createRng(`${seed}:cn-standings:s${stageIdx}`);

    const playerEntry = [...entries.values()].find((e) => e.isPlayer);
    const aiClubs = CN_CLUBS.filter((c) => c.id.toUpperCase() !== playerUpper);
    const scoredAi = aiClubs
      .map((c) => {
        const currentPts = entries.get(c.id)?.points ?? 0;
        const power = cnClubPowerBaseline(c.id) + currentPts * 0.35 + (rng.next() * 15 - 7.5);
        return { clubId: c.id, power };
      })
      .sort((a, b) => b.power - a.power || (seedOrder.get(a.clubId) ?? 99) - (seedOrder.get(b.clubId) ?? 99));

    const explicitChamp = playerRes?.championClubId?.toUpperCase() ?? null;
    const explicitRunnerUp = playerRes?.runnerUpClubId?.toUpperCase() ?? null;

    if (!stage.isInternational) {
      // All 12 CN clubs compete domestically and receive unique ranks 1..12
      const takenRanks = new Set<number>();
      if (playerEntry) {
        const hasValidPlayerRank =
          typeof playerRes?.rank === 'number' && Number.isFinite(playerRes.rank) && playerRes.rank >= 1 && playerRes.rank <= 12;
        const pRank = hasValidPlayerRank ? Math.round(playerRes!.rank!) : 6;
        const pPts =
          typeof playerRes?.pointsGain === 'number' && Number.isFinite(playerRes.pointsGain)
            ? playerRes.pointsGain
            : pointsForStageRank(pRank, false);
        recordPlacement(playerEntry, pRank, pPts);
        takenRanks.add(pRank);
      }

      const assignedAi = new Set<string>();
      if (explicitChamp && explicitChamp !== playerUpper && entries.has(explicitChamp) && !takenRanks.has(1)) {
        recordPlacement(entries.get(explicitChamp)!, 1, pointsForStageRank(1, false));
        takenRanks.add(1);
        assignedAi.add(explicitChamp);
      }
      if (explicitRunnerUp && explicitRunnerUp !== playerUpper && entries.has(explicitRunnerUp) && !assignedAi.has(explicitRunnerUp) && !takenRanks.has(2)) {
        recordPlacement(entries.get(explicitRunnerUp)!, 2, pointsForStageRank(2, false));
        takenRanks.add(2);
        assignedAi.add(explicitRunnerUp);
      }

      const remainingRanks: number[] = [];
      for (let r = 1; r <= 12; r++) {
        if (!takenRanks.has(r)) remainingRanks.push(r);
      }

      let rankCursor = 0;
      for (const ai of scoredAi) {
        if (assignedAi.has(ai.clubId)) continue;
        const rank = remainingRanks[rankCursor++] ?? 12;
        recordPlacement(entries.get(ai.clubId)!, rank, pointsForStageRank(rank, false));
      }
    } else {
      // International Masters / Champions: top CN representatives earn points based on international finish
      const playerQualified = Boolean(
        playerEntry &&
          playerRes &&
          playerRes.qualified !== false &&
          typeof playerRes.rank === 'number' &&
          Number.isFinite(playerRes.rank) &&
          playerRes.rank > 0
      );

      const usedIntlRanks = new Set<number>();
      if (playerEntry && playerQualified && playerRes) {
        const pRank = Math.round(playerRes.rank!);
        const pPts =
          typeof playerRes.pointsGain === 'number' && Number.isFinite(playerRes.pointsGain)
            ? playerRes.pointsGain
            : pointsForStageRank(pRank, true);
        recordPlacement(playerEntry, pRank, pPts);
        usedIntlRanks.add(pRank);
      }

      // 2 AI CN reps if player qualified, else 3 AI CN reps
      const aiRepCount = playerQualified ? 2 : 3;
      const aiReps = scoredAi.slice(0, aiRepCount);
      for (const rep of aiReps) {
        const entry = entries.get(rep.clubId)!;
        let intlRank: number;
        if (explicitChamp === rep.clubId && !usedIntlRanks.has(1)) {
          intlRank = 1;
        } else if (explicitRunnerUp === rep.clubId && !usedIntlRanks.has(2)) {
          intlRank = 2;
        } else {
          // Deterministic international placement weighted by strength (ranges 1..8)
          const roll = rng.next();
          intlRank = roll < 0.14 ? 1 : roll < 0.30 ? 2 : roll < 0.48 ? 3 : roll < 0.68 ? 4 : rng.int(5, 8);
          while (usedIntlRanks.has(intlRank) && intlRank < 8) intlRank++;
        }
        usedIntlRanks.add(intlRank);
        recordPlacement(entry, intlRank, pointsForStageRank(intlRank, true));
      }
    }
  }

  return [...entries.values()].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.titles !== a.titles) return b.titles - a.titles;
    const aBest = a.bestRank ?? 999;
    const bBest = b.bestRank ?? 999;
    if (aBest !== bBest) return aBest - bBest;
    return (seedOrder.get(a.clubId) ?? 99) - (seedOrder.get(b.clubId) ?? 99);
  });
}

export interface BuildOpponentScoutingOptions {
  roundLabel: string;
  bestOf: 3 | 5;
  revealedMapCount: number;
  revealStarCondition: boolean;
}

function resolveStarConditionHint(player: PlayerCard): string | null {
  if (player.moment) {
    const dRule = DIAMOND_MOMENT_RULES.find((d) => d.moment === player.moment);
    if (dRule) return dRule.description;
  }
  if (player.trait) {
    const gRule = GOLD_TRAIT_RULES[player.trait];
    if (gRule) {
      return GOLD_TRAIT_CONDITION_HINTS[gRule.condition] ?? `${gRule.name}（${gRule.condition}）`;
    }
  }
  return null;
}

/**
 * Builds a structured Opponent Scouting Report respecting Prestige perks
 * (2 vs 3 revealed strong maps, star trait/moment trigger condition reveal)
 * and direct TACTIC_MATRIX counter recommendations.
 */
export function buildOpponentScouting(
  opponent: TeamRosterInput,
  activeMaps: readonly MapId[],
  options: BuildOpponentScoutingOptions
): OpponentScoutingPreview {
  const sortedMaps = activeMaps
    .map((mapId) => ({
      mapId,
      score: Math.round(opponent.mapKnowledge[mapId] ?? 50),
    }))
    .sort((a, b) => b.score - a.score || a.mapId.localeCompare(b.mapId));

  const revealCount = Math.max(0, Math.min(options.revealedMapCount, sortedMaps.length));
  const strongMaps = sortedMaps.slice(0, revealCount);
  const weakMap = sortedMaps.length > 0 ? sortedMaps[sortedMaps.length - 1]! : null;

  const starPlayers = opponent.players
    .slice()
    .sort((a, b) => b.rating - a.rating || b.TOT - a.TOT || a.name.localeCompare(b.name))
    .slice(0, 2)
    .map((p) => {
      const traitOrMoment = p.moment ?? p.trait ?? null;
      return {
        name: p.name,
        rating: p.rating,
        signatureAgent: p.agents[0] ?? '捷风',
        tier: p.tier,
        traitOrMoment,
        traitConditionHint: options.revealStarCondition ? resolveStarConditionHint(p) : null,
      };
    });

  const favAtkIdx =
    opponent.tacticPriorities?.attack[0] ?? priorityFromScores(opponent.tacticalProfile.attack)[0];
  const favDefIdx =
    opponent.tacticPriorities?.defense[0] ?? priorityFromScores(opponent.tacticalProfile.defense)[0];

  const favoriteAttackTactic = TACTIC_NAMES.attack[favAtkIdx] ?? TACTIC_NAMES.attack[0]!;
  const favoriteDefenseTactic = TACTIC_NAMES.defense[favDefIdx] ?? TACTIC_NAMES.defense[0]!;

  // Best defense tactic to beat opponent's favorite attack: minimize TACTIC_MATRIX[favAtkIdx][d]
  let bestDefIdx = 0;
  let bestDefScore = -Infinity;
  for (let d = 0; d < 5; d++) {
    const defEdge = -(TACTIC_MATRIX[favAtkIdx]?.[d] ?? 0);
    if (defEdge > bestDefScore) {
      bestDefScore = defEdge;
      bestDefIdx = d;
    }
  }

  // Best attack tactic to crack opponent's favorite defense: maximize TACTIC_MATRIX[a][favDefIdx]
  let bestAtkIdx = 0;
  let bestAtkScore = -Infinity;
  for (let a = 0; a < 5; a++) {
    const atkEdge = TACTIC_MATRIX[a]?.[favDefIdx] ?? 0;
    if (atkEdge > bestAtkScore) {
      bestAtkScore = atkEdge;
      bestAtkIdx = a;
    }
  }

  const counterDefName = TACTIC_NAMES.defense[bestDefIdx] ?? TACTIC_NAMES.defense[0]!;
  const counterAtkName = TACTIC_NAMES.attack[bestAtkIdx] ?? TACTIC_NAMES.attack[0]!;

  const cnProfile = CN_CLUB_STARTING_PROFILES[opponent.id.toUpperCase()];
  const archetypeLabel =
    cnProfile?.styleTag ??
    (opponent.archetype ? ARCHETYPE_LABELS[opponent.archetype] : '均衡控场');

  return {
    clubId: opponent.id,
    name: opponent.name,
    region: opponent.region,
    roundLabel: options.roundLabel,
    bestOf: options.bestOf,
    archetypeLabel,
    starPlayers,
    strongMaps,
    weakMap,
    favoriteAttackTactic,
    favoriteDefenseTactic,
    counterAttackHint: `推荐防守「${counterDefName}」克制其「${favoriteAttackTactic}」`,
    counterDefenseHint: `推荐进攻「${counterAtkName}」破解其「${favoriteDefenseTactic}」`,
  };
}
