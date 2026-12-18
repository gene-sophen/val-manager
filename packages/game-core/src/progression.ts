import {
  clamp,
  MAP_IDS,
  type CoachStats,
  type MapId,
  type PlayerCard,
  type RoundFrame,
  type TeamStats,
} from '@val-manager/shared';

export interface HonorRecord {
  year: number;
  stageIndex: number;
  stageName: string;
  rank: number;
  cardIds: string[];
}

export interface SeasonHistoryEntry {
  year: number;
  clubId: string;
  status: 'completed' | 'abandoned';
  stagesCompleted: number;
  bestRank: number | null;
  coachSnapshot: CoachStats;
  championshipPoints: number;
}

export interface CareerProfile {
  coach: CoachStats;
  mapCoach: Record<MapId, number>;
  familiarity: Record<string, number>;
  unlockedCardIds: string[];
  honorRecords: HonorRecord[];
  seasonHistory: SeasonHistoryEntry[];
  ledger: string[];
}

export function createInitialCareer(): CareerProfile {
  return {
    coach: { 战术: 50, 临场: 50, 声望: 50 },
    mapCoach: Object.fromEntries(MAP_IDS.map((m) => [m, 50])) as Record<MapId, number>,
    familiarity: {},
    unlockedCardIds: [],
    honorRecords: [],
    seasonHistory: [],
    ledger: [],
  };
}

/**
 * Prestige-gated out-of-match scouting depth (keeps Prestige rewarding without breaking combat fairness).
 */
export function getPrestigeScoutingPerks(prestige: number): {
  revealedOpponentMaps: number;
  revealOpponentStarCondition: boolean;
  familiarityMultiplier: number;
} {
  return {
    revealedOpponentMaps: prestige >= 62 ? 3 : 2,
    revealOpponentStarCondition: prestige >= 74,
    familiarityMultiplier: 0.75 + 0.005 * clamp(prestige),
  };
}

export interface MapSettlementInput {
  ledgerId: string;
  mapId: MapId;
  rounds: readonly RoundFrame[];
  players: readonly PlayerCard[];
  mapLineup: Record<MapId, number>;
  team: TeamStats;
  plannedExpected: number;
  standardExpected: number;
}

export interface MapSettlementReport {
  won: boolean;
  coachTacticsDelta: number;
  coachClutchDelta: number;
  mapCoachDelta: number;
  mapLineupDelta: number;
  teamBondDelta: number;
  teamMasteryDelta: number;
  familiarityGains: Record<string, number>;
  clinicalScore: number | null;
  tacticalScore: number;
}

/**
 * Settles a completed spatial or quick map into Career & Season state.
 * FIXES legacy bug where `coach.临场` never updated in formal spatial matches because
 * `RoundFrame.expectedWinProb` is now always populated on every spatial round!
 */
export function settleMapProgression(
  career: CareerProfile,
  input: MapSettlementInput
): MapSettlementReport | null {
  if (career.ledger.includes(input.ledgerId)) return null;
  const n = input.rounds.length;
  if (n < 13) throw new Error('未完成的地图不能结算成长');

  const last = input.rounds[n - 1]!;
  const won = last.scoreHome > last.scoreAway;

  // Map coach (60% inherited across years) & lineup familiarity (40% seasonal)
  const beforeCoachMap = career.mapCoach[input.mapId] ?? 50;
  const beforeLineupMap = input.mapLineup[input.mapId] ?? 50;
  const mapCoachDelta = 3.8 * ((won ? 1 : 0) - input.plannedExpected);
  const mapLineupDelta = (won ? 3.5 : 1.6) * (1 - beforeLineupMap / 108);
  career.mapCoach[input.mapId] = clamp(beforeCoachMap + mapCoachDelta);
  input.mapLineup[input.mapId] = clamp(beforeLineupMap + mapLineupDelta);

  // Familiarity scaled by Prestige
  const perks = getPrestigeScoutingPerks(career.coach.声望);
  const familiarityGains: Record<string, number> = {};
  for (const p of input.players) {
    const gain = Math.round((1 + (won ? 0.35 : 0)) * perks.familiarityMultiplier * 100) / 100;
    career.familiarity[p.playerId] = (career.familiarity[p.playerId] ?? 0) + gain;
    familiarityGains[p.playerId] = gain;
  }

  // Coach Tactics & Clutch evaluation:
  // Separates win-floor & outperformance bonus from naive mean-reversion toward 50
  // so winning matches visibly builds coach stats!
  const observedRate = input.rounds.filter((r) => r.homeWon).length / n;
  const probs = input.rounds.map((r) => r.expectedWinProb).filter(Number.isFinite);
  const expectedRate = probs.length === n ? probs.reduce((a, b) => a + b, 0) / n : null;

  const tacticalEdge = input.plannedExpected - input.standardExpected;
  const tacticalScore = clamp(50 + 110 * tacticalEdge);
  const clinicalEdge = expectedRate !== null ? (observedRate - expectedRate) * (n / (n + 10)) : null;
  const clinicalScore = clinicalEdge !== null ? clamp(50 + 130 * clinicalEdge) : null;

  const beforeTactics = career.coach.战术;
  const beforeClutch = career.coach.临场;

  const rawTacticsDelta = 12.5 * tacticalEdge + (won ? 0.7 : -0.35);
  let tacticsDelta = clamp(
    rawTacticsDelta >= 0
      ? rawTacticsDelta * (1 - beforeTactics / 128)
      : rawTacticsDelta * (0.65 + beforeTactics / 140),
    -2.2,
    3.6
  );
  if (won && tacticalEdge >= -0.02) {
    tacticsDelta = Math.max(0.35, tacticsDelta);
  }
  career.coach.战术 = clamp(beforeTactics + tacticsDelta);

  if (clinicalEdge !== null && expectedRate !== null) {
    const rawClutchDelta = 15.0 * clinicalEdge + (won ? 0.7 : -0.35);
    let clutchDelta = clamp(
      rawClutchDelta >= 0
        ? rawClutchDelta * (1 - beforeClutch / 128)
        : rawClutchDelta * (0.65 + beforeClutch / 140),
      -2.2,
      3.6
    );
    if (won && observedRate >= expectedRate - 0.03) {
      clutchDelta = Math.max(0.35, clutchDelta);
    }
    career.coach.临场 = clamp(beforeClutch + clutchDelta);
  }

  // Team steady match-experience growth & softer form recovery toward 50
  const beforeBond = input.team.羁绊;
  const beforeMastery = input.team.熟练;
  input.team.熟练 = clamp(input.team.熟练 + (won ? 2.4 : 1.1) * (1 - input.team.熟练 / 108));
  input.team.羁绊 = clamp(input.team.羁绊 + (won ? 2.2 : 0.9) * (1 - input.team.羁绊 / 108));
  input.team.状态 = clamp(50 + 0.62 * (input.team.状态 - 50));

  career.ledger.push(input.ledgerId);

  return {
    won,
    coachTacticsDelta: Math.round((career.coach.战术 - beforeTactics) * 100) / 100,
    coachClutchDelta: Math.round((career.coach.临场 - beforeClutch) * 100) / 100,
    mapCoachDelta: Math.round(mapCoachDelta * 100) / 100,
    mapLineupDelta: Math.round(mapLineupDelta * 100) / 100,
    teamBondDelta: Math.round((input.team.羁绊 - beforeBond) * 100) / 100,
    teamMasteryDelta: Math.round((input.team.熟练 - beforeMastery) * 100) / 100,
    familiarityGains,
    clinicalScore: clinicalScore !== null ? Math.round(clinicalScore * 10) / 10 : null,
    tacticalScore: Math.round(tacticalScore * 10) / 10,
  };
}

export function settleStagePrestige(
  career: CareerProfile,
  input: {
    ledgerId: string;
    year: number;
    stageIndex: number;
    stageName: string;
    rank: number;
    totalTeams: number;
    participatingCardIds: string[];
  }
): number | null {
  if (career.ledger.includes(input.ledgerId)) return null;
  const score = clamp((100 * (input.totalTeams - input.rank)) / Math.max(1, input.totalTeams - 1));
  const delta = clamp(0.14 * (score - career.coach.声望), -4, 5);
  career.coach.声望 = clamp(career.coach.声望 + delta);

  if (input.rank <= 3) {
    career.honorRecords.push({
      year: input.year,
      stageIndex: input.stageIndex,
      stageName: input.stageName,
      rank: input.rank,
      cardIds: [...new Set(input.participatingCardIds)],
    });
  }
  career.ledger.push(input.ledgerId);
  return Math.round(delta * 100) / 100;
}

/**
 * Properly archives an abandoned season: preserves unlocked album, earned familiarity,
 * and prior stage honors while recording the abandoned run in career history.
 */
export function archiveAbandonedSeason(
  career: CareerProfile,
  entry: Omit<SeasonHistoryEntry, 'status' | 'coachSnapshot'>
): SeasonHistoryEntry {
  const record: SeasonHistoryEntry = {
    ...entry,
    status: 'abandoned',
    coachSnapshot: { ...career.coach },
  };
  career.seasonHistory.push(record);
  return record;
}

export function computeEffectiveMapKnowledge(
  mapCoach: Record<MapId, number>,
  mapLineup: Record<MapId, number>
): Record<MapId, number> {
  const out = {} as Record<MapId, number>;
  for (const m of MAP_IDS) {
    out[m] = clamp(0.6 * (mapCoach[m] ?? 50) + 0.4 * (mapLineup[m] ?? 50));
  }
  return out;
}
