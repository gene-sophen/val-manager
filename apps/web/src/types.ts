export type Region = 'CN' | 'AMER' | 'EMEA' | 'PAC';
export type CardTier = '铜' | '银' | '金' | '钻';
export type AgentRole = 'duelist' | 'controller' | 'initiator' | 'sentinel';
export type MapId = 'ascent' | 'sunset' | 'split' | 'haven' | 'lotus' | 'breeze' | 'summit' | 'abyss' | 'fracture';
export type Side = 'attack' | 'defense';
export type EconomyDirective = 'normal' | 'force' | 'save';
export type WatchMode = 'summary' | 'highlights' | 'full';

export interface PlayerCard {
  cardId: string;
  playerId: string;
  name: string;
  team: string;
  region: Region;
  tier: CardTier;
  AIM: number;
  SYN: number;
  SEN: number;
  TOT: number;
  rating: number;
  agents: string[];
  igl: boolean;
  cut?: string;
  trait?: string | null;
  moment?: string | null;
  portraitFile: string;
  logoFile: string;
}

export interface TacticalPriorities {
  attack: [number, number, number, number, number];
  defense: [number, number, number, number, number];
}

export interface DecisionAttribution {
  id: string;
  category: string;
  round?: number;
  title: string;
  detail: string;
  impact: 'positive' | 'negative' | 'neutral';
  deltaHint?: string;
}

export interface AuthUser {
  id: string;
  username: string | null;
  isGuest: boolean;
  createdAt: string;
}

export interface CareerProfile {
  coach: { 战术: number; 临场: number; 声望: number };
  mapCoach: Record<MapId, number>;
  familiarity: Record<string, number>;
  unlockedCardIds: string[];
  honorRecords: Array<{
    year: number;
    stageIndex: number;
    stageName: string;
    rank: number;
    cardIds: string[];
  }>;
  seasonHistory: Array<{
    year: number;
    clubId: string;
    status: 'completed' | 'abandoned';
    stagesCompleted: number;
    bestRank: number | null;
    championshipPoints: number;
  }>;
}

export interface GeneratedPack {
  packIndex: number;
  kind: string;
  cards: PlayerCard[];
  cnCount: number;
  importCount: number;
  diamondCount: number;
  goldCount: number;
  recommendedLineupIds: string[];
}

export interface RosterValidation {
  valid: boolean;
  errors: string[];
  importCount: number;
  maxImports: number;
  cnCount: number;
  coveredRoles: AgentRole[];
  missingRoles: AgentRole[];
  sameTeamPairs: number;
}

export interface StagePrepItem {
  id: string;
  pillar: 'player' | 'team' | 'map' | 'tactics' | 'coach';
  title: string;
  gainSummary: string;
  tradeoffSummary: string;
}

export interface MapMeta {
  id: MapId;
  name: string;
  enName: string;
  sites: number;
  attackBaseline: number;
  sideBiasLabel: '偏攻' | '均衡' | '偏防';
  metaAgents: string[];
  visualAsset: string;
}

export interface CatalogResponse {
  rulesVersion: string;
  clubs: Array<{
    id: string;
    name: string;
    kickoffSeed: number;
    bye: boolean;
    styleTag: string;
    initialTeam: { 羁绊: number; 状态: number; 熟练: number };
    initialCoach: { 战术: number; 临场: number; 声望: number };
    strongMaps: [MapId, MapId];
  }>;
  maps: Record<MapId, MapMeta>;
  agents: string[];
  stages: Array<{ index: number; id: string; name: string; isInternational: boolean; isMasters: boolean }>;
  stagePrepCatalog: StagePrepItem[];
  counts: { normalCards: number; diamondCards: number };
  cards: PlayerCard[];
}

export interface SeasonView {
  id: string;
  year: number;
  clubId: string;
  seed: string;
  rulesVersion: string;
  status: 'drafting' | 'active' | 'completed' | 'abandoned';
  stageIndex: number;
  stage: { index: number; id: string; name: string; isInternational: boolean };
  activeMaps: MapId[];
  roster: PlayerCard[];
  rosterValidation: RosterValidation | null;
  team: { 羁绊: number; 状态: number; 熟练: number };
  coach: { 战术: number; 临场: number; 声望: number };
  mapKnowledge: Record<MapId, number>;
  tacticalProfile: {
    attack: [number, number, number, number, number];
    defense: [number, number, number, number, number];
  };
  tacticPriorities: TacticalPriorities;
  seasonalBuffs: Record<string, { aimBonus: number; synBonus: number; senBonus: number; extraAgents: string[] }>;
  fivePillars: {
    player: number;
    team: number;
    coach: number;
    mapComp: number;
    tactics: number;
    overall: number;
  } | null;
  starterPacks?: GeneratedPack[];
  draftLineupsByPack?: Record<string, string[]>;
  reinforcePack: GeneratedPack | null;
  championshipPoints: number;
  stageResults: Array<Record<string, any>>;
  missedMastersCatchup: boolean;
  iglPlayerId: string | null;
  stagePrep: {
    budgetTotal: number;
    pointsSpent: number;
    pointsRemaining: number;
    actions: Array<{ req: any; deltas: Record<string, any>; attribution: DecisionAttribution }>;
    event: {
      id: string;
      title: string;
      prompt: string;
      options: Array<{ id: string; label: string; tradeoffSummary: string }>;
    };
    eventChoiceId: string | null;
    attributions: DecisionAttribution[];
  } | null;
  currentMatch: {
    id: string;
    status: string;
    best_of: number;
    score_home_maps: number;
    score_away_maps: number;
    away_club_id: string | null;
  } | null;
}

export interface RoundFrameSummary {
  round: number;
  mapId: MapId;
  winner: 'atk' | 'def';
  homeWon: boolean;
  scoreHome: number;
  scoreAway: number;
  homeSide: Side;
  homeTactic: string;
  awayTactic: string;
  homeTacticName: string;
  awayTacticName: string;
  tacticMatchup: number;
  homeEconomyPlan: string;
  awayEconomyPlan: string;
  homeAvgMoney: number;
  awayAvgMoney: number;
  ticks: number;
  summary: string;
  keyRoundTag: string | null;
  thrifty: boolean;
  timeoutActive: boolean;
  attributions: DecisionAttribution[];
  eventCount?: number;
  events?: Array<{ t: number; type: string; [key: string]: any }>;
}

export interface MatchReviewSummary {
  mapId: MapId;
  scoreHome: number;
  scoreAway: number;
  won: boolean;
  halves: { attackWon: number; attackLost: number; defenseWon: number; defenseLost: number };
  conversions: {
    pistolWon: number;
    pistolTotal: number;
    openingDuelWins: number;
    openingDuelTotal: number;
    plantWon: number;
    plantTotal: number;
    defuseWon: number;
    defuseTotal: number;
    thriftyWins: number;
  };
  tacticStats: Array<{
    side: Side;
    ownTacticName: string;
    wins: number;
    losses: number;
    bestAgainst?: string;
    worstAgainst?: string;
  }>;
  timeoutImpacts: Array<{
    roundCalled: number;
    beforeWinRate: number;
    afterWinRate: number;
    summary: string;
  }>;
  cardHighlights: Array<{ playerName: string; kind: 'trait' | 'moment'; name: string; count: number }>;
  attributions: DecisionAttribution[];
}

export interface MatchView {
  id: string;
  seasonId: string;
  stageIndex: number;
  bestOf: number;
  status: 'veto' | 'prep' | 'live' | 'completed';
  awayTeamType: string;
  awayClubId: string | null;
  awayRoster: {
    id: string;
    name: string;
    region: Region;
    players: PlayerCard[];
    coach: { 战术: number; 临场: number; 声望: number };
    mapKnowledge: Record<MapId, number>;
    tacticalProfile: { attack: number[]; defense: number[] };
  };
  vetoState: {
    bestOf: number;
    pool: MapId[];
    homeRole: 'A' | 'B';
    banned: Array<{ mapId: MapId; by: 'home' | 'away' }>;
    picked: Array<{ mapId: MapId; by: 'home' | 'away' | 'decider'; homeInitialSide?: Side }>;
    steps: Array<{ actor: 'A' | 'B'; action: 'ban' | 'pick' | 'side' | 'decider'; mapId?: MapId; side?: Side }>;
    stepIndex: number;
    done: boolean;
    attributions: DecisionAttribution[];
  };
  seriesMaps: Array<{ mapId: MapId; pickedBy: string; homeInitialSide: Side }>;
  currentMapIndex: number;
  scoreHomeMaps: number;
  scoreAwayMaps: number;
  mapPreps: Array<{
    mapId: MapId;
    homeInitialSide: Side;
    homeAgents: [string, string, string, string, string];
    awayAgents: [string, string, string, string, string];
    homePriorities: TacticalPriorities;
    awayPriorities: TacticalPriorities;
    homeAgentFitDelta: number;
  }>;
  liveMapState: {
    completedRounds: number;
    scoreHome: number;
    scoreAway: number;
    matchOver: boolean;
    homeTimeoutsLeft: number;
    awayTimeoutsLeft: number;
    homeOtTimeoutUsed: boolean;
    timeoutBurstRoundsLeft: number;
    pendingEconomyDirective: EconomyDirective;
  };
  roundsByMap: Record<string, RoundFrameSummary[]>;
  reviews: MatchReviewSummary[];
}

export const TACTIC_NAMES: Record<Side, readonly string[]> = {
  attack: ['爆弹强攻', '默认控图', '佯攻转点', '分路渗透', '接触反打'],
  defense: ['前压争夺', '分区控图', '诱敌设伏', '侧翼绕后', '稳守反清'],
};

export const TACTIC_HINTS: Record<Side, readonly string[]> = {
  attack: ['克前压 / 惧设伏', '克设伏 / 惧前压', '克控图 / 惧绕后', '克反清 / 惧控图', '克绕后 / 惧反清'],
  defense: ['克控图 / 惧强攻', '克渗透 / 惧佯攻', '克强攻 / 惧控图', '克佯攻 / 惧反打', '克反打 / 惧渗透'],
};

export const ROLE_LABELS: Record<AgentRole, string> = {
  duelist: '决斗',
  controller: '控场',
  initiator: '先锋',
  sentinel: '哨位',
};

export const AGENT_ROLES: Record<AgentRole, readonly string[]> = {
  duelist: ['捷风', '雷兹', '霓虹', '壹决', '不死鸟', '夜露', '芮娜'],
  controller: ['幽影', '炼狱', '蝰蛇', '星礈', '哈泊', '暮蝶'],
  initiator: ['猎枭', '铁臂', '斯凯', 'K/O', '盖可', '黑梦', '钛狐', '禁灭'],
  sentinel: ['零', '奇乐', '尚勃勒', '贤者', '钢锁', '薇丝', '幻棱', '迷核'],
};
