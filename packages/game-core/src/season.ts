import {
  CN_CLUBS,
  createRng,
  loadGlobalCatalog,
  MAP_IDS,
  type AiArchetypeId,
  type AwayTeamRef,
  type MapId,
  type Region,
  type TacticalPriorities,
  type TacticalProfile,
  type TeamRosterInput,
} from '@val-manager/shared';
import { quickSimulateMap } from './five-pillar.ts';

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

const CLUB_ARCHETYPES: Record<string, AiArchetypeId> = {
  EDG: 'aggressive-duel',
  BLG: 'clutch-retake',
  DRG: 'tactical-discipline',
  XLG: 'balanced-pro',
  TE: 'tactical-discipline',
  FPX: 'aggressive-duel',
  WOL: 'clutch-retake',
  AG: 'rising-challenger',
  NOVA: 'balanced-pro',
  JDG: 'balanced-pro',
  TEC: 'rising-challenger',
  TYL: 'rising-challenger',
  FNC: 'tactical-discipline',
  PRX: 'aggressive-duel',
  G2: 'tactical-discipline',
  GEN: 'clutch-retake',
  TH: 'aggressive-duel',
  NRG: 'clutch-retake',
  T1: 'balanced-pro',
};

function priorityFromScores(scores: readonly number[]): [number, number, number, number, number] {
  return ([0, 1, 2, 3, 4].sort((a, b) => scores[b]! - scores[a]! || a - b)) as [number, number, number, number, number];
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

  const players = teamCards.slice(0, 5);
  const used = new Set(players.map((p) => p.playerId));
  for (const fallback of rng.shuffle(regionPool)) {
    if (players.length >= 5) break;
    if (used.has(fallback.playerId)) continue;
    used.add(fallback.playerId);
    players.push(fallback);
  }

  const archetype: AiArchetypeId = CLUB_ARCHETYPES[clubId.toUpperCase()] ?? rng.pick(Object.keys(ARCHETYPES) as AiArchetypeId[]);
  const tpl = ARCHETYPES[archetype];
  const coachTactics = rng.int(tpl.coachRange[0], tpl.coachRange[1]);
  const coachClutch = rng.int(tpl.coachRange[0], tpl.coachRange[1]);

  const jitter = (v: number) => Math.max(30, Math.min(88, v + rng.int(-5, 5)));
  const attack = tpl.attackBias.map(jitter) as [number, number, number, number, number];
  const defense = tpl.defenseBias.map(jitter) as [number, number, number, number, number];

  const tacticalProfile: TacticalProfile = {
    version: 'team-style-2',
    origin: 'archetype-seeded',
    attack,
    defense,
    settled: [],
  };

  const mapScoresList = rng.shuffle(MAP_IDS);
  const mapKnowledge = {} as Record<MapId, number>;
  mapScoresList.forEach((m, i) => {
    mapKnowledge[m] = Math.round(38 + (36 * i) / (MAP_IDS.length - 1));
  });

  return {
    id: clubId,
    name: clubId,
    region,
    players,
    team: {
      羁绊: tpl.bondBase + rng.int(-6, 6),
      状态: 50,
      熟练: tpl.masteryBase + rng.int(-6, 6),
    },
    coach: {
      战术: coachTactics,
      临场: coachClutch,
      声望: rng.int(45, 78),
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

export function quickSimulateSeries(
  seed: string | number,
  home: TeamRosterInput,
  away: TeamRosterInput,
  bestOf: 3 | 5,
  maps: readonly MapId[]
): { scoreHome: number; scoreAway: number; homeWon: boolean } {
  const target = (bestOf + 1) / 2;
  let scoreHome = 0;
  let scoreAway = 0;
  for (let i = 0; i < bestOf && scoreHome < target && scoreAway < target; i++) {
    const res = quickSimulateMap(`${seed}:m${i}`, maps[i] ?? 'ascent', home, away);
    if (res.homeWon) scoreHome++;
    else scoreAway++;
  }
  return { scoreHome, scoreAway, homeWon: scoreHome > scoreAway };
}

export function buildCnLeagueRosterList(seed: string | number, excludeClubId?: string): TeamRosterInput[] {
  return CN_CLUBS.filter((c) => c.id !== excludeClubId).map((c) => buildAiTeamRoster(seed, c.id, 'CN'));
}
