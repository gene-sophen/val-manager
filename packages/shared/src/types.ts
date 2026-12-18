export type Region = 'CN' | 'AMER' | 'EMEA' | 'PAC';

export type CardTier = '铜' | '银' | '金' | '钻';

export type AgentRole = 'duelist' | 'controller' | 'initiator' | 'sentinel';

export type MapId =
  | 'ascent'
  | 'sunset'
  | 'split'
  | 'haven'
  | 'lotus'
  | 'breeze'
  | 'summit'
  | 'abyss'
  | 'fracture';

export type Side = 'attack' | 'defense';

export type AttackTactic = 'rush' | 'mid' | 'fake' | 'lurk' | 'contact';
export type DefenseTactic = 'push' | 'hold' | 'trap' | 'flank' | 'retake';
export type TacticKey = AttackTactic | DefenseTactic;

export type EconomyDirective = 'normal' | 'force' | 'save';

export type WatchMode = 'summary' | 'highlights' | 'full';

export type AwayTeamType = 'ai_club' | 'player_roster_snapshot' | 'custom_sandbox';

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
  proxy?: boolean;
  portraitFile: string;
  logoFile: string;
}

export interface SeasonalPlayerBuff {
  playerId: string;
  aimBonus: number;
  synBonus: number;
  senBonus: number;
  extraAgents: string[];
  trainedCount: number;
}

export interface TeamStats {
  羁绊: number;
  状态: number;
  熟练: number;
}

export interface CoachStats {
  战术: number;
  临场: number;
  声望: number;
}

export interface TacticalProfile {
  version: 'team-style-2';
  origin: 'fresh-roster' | 'archetype-seeded' | 'player-trained';
  attack: [number, number, number, number, number];
  defense: [number, number, number, number, number];
  settled: string[];
}

export interface TacticalPriorities {
  attack: [number, number, number, number, number];
  defense: [number, number, number, number, number];
}

export interface TeamRosterInput {
  id: string;
  name: string;
  region: Region;
  players: PlayerCard[];
  team: TeamStats;
  coach: CoachStats;
  mapKnowledge: Record<MapId, number>;
  tacticalProfile: TacticalProfile;
  tacticPriorities?: TacticalPriorities;
  seasonalBuffs?: Record<string, SeasonalPlayerBuff>;
  nextMatchBuffs?: Record<string, { aimBonus?: number; synBonus?: number; senBonus?: number }>;
  preferenceRevealedToOpponent?: boolean;
  iglPlayerId?: string;
  archetype?: AiArchetypeId;
}

export type AiArchetypeId =
  | 'tactical-discipline'
  | 'aggressive-duel'
  | 'clutch-retake'
  | 'balanced-pro'
  | 'rising-challenger';

export interface FivePillarBreakdown {
  playerScore: number;
  teamScore: number;
  coachScore: number;
  mapCompScore: number;
  tacticsScore: number;
  totalAdvantage: number;
  expectedRoundWinRate: number;
  details: {
    rawPlayerMean: number;
    compressedPlayerContribution: number;
    bondContribution: number;
    masteryContribution: number;
    formContribution: number;
    coachTacticsContribution: number;
    coachClutchScale: number;
    mapKnowledgeContribution: number;
    agentFitContribution: number;
    roleCoverageCount: number;
    missingCoreRoles: AgentRole[];
    tacticMatchupContribution: number;
    tacticProficiencyContribution: number;
    cardEffectExpectedContribution: number;
  };
}

export type AttributionCategory =
  | 'training'
  | 'bp'
  | 'composition'
  | 'tactics'
  | 'timeout'
  | 'economy'
  | 'igl'
  | 'card_effect'
  | 'reunion';

export interface DecisionAttribution {
  id: string;
  category: AttributionCategory;
  round?: number;
  title: string;
  detail: string;
  impact: 'positive' | 'negative' | 'neutral';
  deltaHint?: string;
}

export interface RoundFrameEvent {
  t: number;
  type: string;
  [key: string]: unknown;
}

export interface RoundFrame {
  round: number;
  mapId: MapId;
  winner: 'atk' | 'def';
  homeWon: boolean;
  scoreHome: number;
  scoreAway: number;
  homeSide: Side;
  homeTactic: TacticKey;
  awayTactic: TacticKey;
  homeTacticName: string;
  awayTacticName: string;
  tacticMatchup: number;
  homeEconomyPlan: string;
  awayEconomyPlan: string;
  homeEconomyDirective: EconomyDirective;
  homeAvgMoney: number;
  awayAvgMoney: number;
  expectedWinProb: number;
  ticks: number;
  summary: string;
  keyRoundTag: string | null;
  thrifty: boolean;
  timeoutActive: boolean;
  attributions: DecisionAttribution[];
  events: RoundFrameEvent[];
}

export interface TacticalMatchupStat {
  side: Side;
  ownTactic: TacticKey;
  ownTacticName: string;
  wins: number;
  losses: number;
  bestAgainst?: string;
  worstAgainst?: string;
}

export interface PlayerBoxScore {
  playerId: string;
  name: string;
  side: 'home' | 'away';
  agent: string;
  kills: number;
  deaths: number;
  assists: number;
  firstKills: number;
  firstDeaths: number;
  headshots: number;
  hsPct: number;
  damage: number;
  adr: number;
  acs: number;
  clutchesWon: number;
}

export interface MatchReviewSummary {
  mapId: MapId;
  scoreHome: number;
  scoreAway: number;
  won: boolean;
  halves: {
    attackWon: number;
    attackLost: number;
    defenseWon: number;
    defenseLost: number;
  };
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
  tacticStats: TacticalMatchupStat[];
  timeoutImpacts: Array<{
    roundCalled: number;
    beforeWinRate: number;
    afterWinRate: number;
    roundsSampled: number;
    summary: string;
  }>;
  cardHighlights: Array<{
    playerName: string;
    kind: 'trait' | 'moment';
    name: string;
    count: number;
  }>;
  attributions: DecisionAttribution[];
  playerStats?: PlayerBoxScore[];
  mvpPlayerId?: string | null;
  mvpSide?: 'home' | 'away' | null;
}

export interface LeagueStandingEntry {
  clubId: string;
  name: string;
  points: number;
  titles: number;
  bestRank: number | null;
  isPlayer: boolean;
  lastStageRank: number | null;
}

export interface BracketMatchNode {
  round: 'semifinal' | 'final';
  label: string;
  teamA: string;
  teamB: string;
  scoreA: number | null;
  scoreB: number | null;
  winner: string | null;
  isPlayerMatch: boolean;
}

export interface StageBracketSummary {
  stageIndex: number;
  stageName: string;
  isInternational: boolean;
  matches: BracketMatchNode[];
  champion: string | null;
  playerStatus: 'upcoming' | 'in_final' | 'completed';
}

export interface OpponentScoutingPreview {
  clubId: string;
  name: string;
  region: Region;
  roundLabel: string;
  bestOf: 3 | 5;
  archetypeLabel: string;
  starPlayers: Array<{
    name: string;
    rating: number;
    signatureAgent: string;
    tier: CardTier;
    traitOrMoment?: string | null;
    traitConditionHint?: string | null;
  }>;
  strongMaps: Array<{ mapId: MapId; score: number }>;
  weakMap: { mapId: MapId; score: number } | null;
  favoriteAttackTactic: string;
  favoriteDefenseTactic: string;
  counterAttackHint: string;
  counterDefenseHint: string;
}

export interface PlayerMomentumTag {
  playerId: string;
  label: string;
  tone: 'hot' | 'calm' | 'new' | 'reunion';
  detail: string;
}

export interface GrandFinalOpportunity {
  stageIndex: number;
  stageName: string;
  semifinalOpponent: string;
  semifinalScoreHome: number;
  semifinalScoreAway: number;
  finalOpponentClubId: string;
  finalOpponentName: string;
  finalOpponentRegion: Region;
}

export type PackKind = 'starter' | 'scout' | 'enhanced' | 'summit';

export type ScoutFocus = 'any' | 'duelist' | 'controller' | 'initiator' | 'sentinel' | 'import';

export interface StageSettlementSummary {
  stageIndex: number;
  stageName: string;
  seriesWon: boolean;
  seriesScoreHome: number;
  seriesScoreAway: number;
  rank: number;
  pointsGain: number;
  totalChampionshipPoints: number;
  prestigeDelta: number;
  honorUnlocked: boolean;
  championClubId?: string | null;
  nextStageName: string | null;
  missedMastersSkipped: { stageName: string; catchupGranted: boolean } | null;
  transferUnlocked: boolean;
  transferRerollGranted?: boolean;
  scoutUnlocked?: boolean;
  mapRotation: { added: MapId[]; removed: MapId[] } | null;
  seasonCompleted: boolean;
}

export type StagePrepActionId =
  | 'player_stat_focus'
  | 'player_agent_expand'
  | 'team_bond_retreat'
  | 'team_intense_scrim'
  | 'map_signature_drill'
  | 'map_weakness_patch'
  | 'tactic_signature_drill'
  | 'coach_tactics_study'
  | 'coach_clutch_drill';

export interface StagePrepRequest {
  actionId: StagePrepActionId;
  targetPlayerId?: string;
  targetStat?: 'AIM' | 'SYN' | 'SEN';
  targetAgent?: string;
  targetMapId?: MapId;
  targetSide?: Side;
  targetTacticIndex?: number;
}

export interface DynamicEventOption {
  id: string;
  label: string;
  tradeoffSummary: string;
  effects: {
    bond?: number;
    mastery?: number;
    form?: number;
    coachTactics?: number;
    coachClutch?: number;
    prestige?: number;
    mapKnowledgeDelta?: number;
    playerAimNextMatch?: number;
    revealOwnPreferenceToOpponent?: boolean;
  };
}

export interface DynamicEventDef {
  id: string;
  title: string;
  prompt: string;
  tag: 'import' | 'scrim' | 'star' | 'media' | 'tactics' | 'fatigue';
  requiresImport?: boolean;
  options: [DynamicEventOption, DynamicEventOption];
}

export interface AwayTeamRef {
  awayTeamType: AwayTeamType;
  clubId?: string;
  snapshotUserId?: string;
  rosterSnapshot: TeamRosterInput;
}

export interface GoldTraitRule {
  name: string;
  condition: string;
  buff: Partial<Record<'aim' | 'syn' | 'sen', number>>;
}

export type DiamondMomentKind =
  | 'event-lock'
  | 'second-chance'
  | 'duel-chain'
  | 'rally'
  | 'giant-killer'
  | 'eco-rifle'
  | 'rush-double-entry'
  | 'kill-ramp'
  | 'loss-reset-counter'
  | 'death-revenge'
  | 'ambush-lock'
  | 'rush-aim-double'
  | 'clutch-immune'
  | 'combo-guarantee'
  | 'anti-rush-flip'
  | 'deficit-scale'
  | 'clutch-halve-penalty'
  | 'rush-shatter-syn'
  | 'flex-shift'
  | 'rush-force-win';

export interface DiamondMomentRule {
  name: string;
  cut: string;
  region: Region;
  trait: string;
  moment: string;
  condition: string;
  kind: DiamondMomentKind;
  senMultiplier?: number;
  aimPerKill?: number;
  cap?: number;
  rounds?: number;
  buff?: Partial<Record<'aim' | 'syn' | 'sen', number>>;
  description: string;
}
