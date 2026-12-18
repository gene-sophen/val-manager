export type {
  AgentRole,
  BracketMatchNode,
  CardTier,
  EconomyDirective,
  GrandFinalOpportunity,
  LeagueStandingEntry,
  MapId,
  MatchReviewSummary,
  OpponentScoutingPreview,
  PackKind,
  PlayerBoxScore,
  PlayerCard,
  PlayerMomentumTag,
  Region,
  RoundFrameEvent,
  ScoutFocus,
  Side,
  StageBracketSummary,
  StageSettlementSummary,
  TacticalPriorities,
  WatchMode,
} from '../../../packages/shared/src/types.ts';

export {
  AGENT_ROLES,
  ATTACK_TACTICS,
  DEFENSE_TACTICS,
  getAgentRole,
  getTacticMatchup,
  TACTIC_MATRIX,
  TACTIC_NAMES,
  type MapMeta,
} from '../../../packages/shared/src/constants.ts';

export {
  DIAMOND_MOMENT_RULES,
  GOLD_TRAIT_RULES,
} from '../../../packages/shared/src/card-effects.ts';

import type {
  AgentRole,
  CardTier,
  CoachStats,
  DecisionAttribution,
  EconomyDirective,
  GrandFinalOpportunity,
  LeagueStandingEntry,
  MapId,
  MatchReviewSummary,
  OpponentScoutingPreview,
  PackKind,
  PlayerCard,
  PlayerMomentumTag,
  Region,
  RoundFrameEvent,
  ScoutFocus,
  Side,
  StageBracketSummary,
  StageSettlementSummary,
  TacticalPriorities,
  TeamStats,
} from '../../../packages/shared/src/types.ts';
import type { MapMeta } from '../../../packages/shared/src/constants.ts';

export interface AuthUser {
  id: string;
  username: string | null;
  isGuest: boolean;
  createdAt: string;
}

export interface CareerProfile {
  coach: CoachStats;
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
  kind: PackKind;
  cards: PlayerCard[];
  cnCount: number;
  importCount: number;
  diamondCount: number;
  goldCount: number;
  highestTier?: CardTier;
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

export interface CatalogResponse {
  rulesVersion: string;
  clubs: Array<{
    id: string;
    name: string;
    kickoffSeed: number;
    bye: boolean;
    styleTag: string;
    initialTeam: TeamStats;
    initialCoach: CoachStats;
    strongMaps: [MapId, MapId];
    boardGoal?: string;
    rivals?: string[];
  }>;
  maps: Record<MapId, MapMeta>;
  agents: string[];
  stages: Array<{ index: number; id: string; name: string; isInternational: boolean; isMasters: boolean }>;
  stagePrepCatalog: StagePrepItem[];
  counts: { normalCards: number; diamondCards: number };
  cards: PlayerCard[];
}

export interface StageResultRecord {
  stageIndex: number;
  stageId?: string;
  stageName?: string;
  wonFeatured?: boolean;
  seriesScoreHome?: number;
  seriesScoreAway?: number;
  rank: number;
  pointsGain: number;
  prestigeDelta?: number;
  honorUnlocked?: boolean;
  championClubId?: string | null;
  transferUnlocked?: boolean;
  scoutUnlocked?: boolean;
  mapRotation?: { added: MapId[]; removed: MapId[] } | null;
  qualified?: boolean;
  catchupGranted?: boolean;
  [key: string]: unknown;
}

export interface MapSettlementSummary {
  coachTacticsDelta: number;
  coachClutchDelta: number;
  mapCoachDelta: number;
  mapLineupDelta?: number;
  teamBondDelta?: number;
  teamMasteryDelta?: number;
  [key: string]: unknown;
}

export interface LegacyImportSummary {
  importedUnlockedCount: number;
  importedFamiliarityCount: number;
  [key: string]: unknown;
}

export interface PrepActionResult {
  attribution: DecisionAttribution;
  deltas?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface EventOutcomeResult {
  attribution: DecisionAttribution;
  [key: string]: unknown;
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
  team: TeamStats;
  coach: CoachStats;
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
  pendingScoutPack?: PendingScoutPack | null;
  transferRerollsLeft?: number;
  championshipPoints: number;
  stageResults: StageResultRecord[];
  missedMastersCatchup: boolean;
  iglPlayerId: string | null;
  stagePrep: {
    budgetTotal: number;
    pointsSpent: number;
    pointsRemaining: number;
    actions: Array<{
      req: Record<string, unknown>;
      deltas: Record<string, unknown>;
      attribution: DecisionAttribution;
    }>;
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
  leagueStandings?: LeagueStandingEntry[];
  stageBracket?: StageBracketSummary | null;
  nextOpponentPreview?: OpponentScoutingPreview | null;
  pendingGrandFinal?: GrandFinalOpportunity | null;
  playerMomentum?: PlayerMomentumTag[];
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
  events?: RoundFrameEvent[];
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
    coach: CoachStats;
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
  scouting?: OpponentScoutingPreview | null;
  roundLabel?: string;
}

export interface StepRoundResponse {
  newRounds: RoundFrameSummary[];
  mapReview: MatchReviewSummary | null;
  mapSettlement: MapSettlementSummary | null;
  stageSettlement?: StageSettlementSummary | null;
  grandFinalUnlocked?: GrandFinalOpportunity | null;
  seriesCompleted: boolean;
  match: MatchView;
}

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
