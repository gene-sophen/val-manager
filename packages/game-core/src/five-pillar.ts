import {
  clamp,
  createRng,
  estimateCardEffectValue,
  FIVE_PILLAR_CONFIG,
  getTacticMatchup,
  MAPS_META,
  TACTIC_NAMES,
  type FivePillarBreakdown,
  type MapId,
  type Side,
  type TacticalPriorities,
  type TeamRosterInput,
} from '@val-manager/shared';
import { selectRoundTactic } from '@val-manager/engine';
import { evaluateComposition, recommendAgents, type AgentCompositionEval } from './agent-selection.ts';

export interface PillarInputContext {
  mapId: MapId;
  homeSide: Side;
  homeAgents?: readonly string[];
  awayAgents?: readonly string[];
  homeTacticIndex?: number;
  awayTacticIndex?: number;
  timeoutBurstActive?: boolean;
}

function teamPlayerMean(team: TeamRosterInput): number {
  let sum = 0;
  for (const p of team.players) {
    const buff = team.seasonalBuffs?.[p.playerId];
    const nextBuff = team.nextMatchBuffs?.[p.playerId];
    const aim = clamp(p.AIM + (buff?.aimBonus ?? 0) + (nextBuff?.aimBonus ?? 0));
    const syn = clamp(p.SYN + (buff?.synBonus ?? 0) + (nextBuff?.synBonus ?? 0));
    const sen = clamp(p.SEN + (buff?.senBonus ?? 0) + (nextBuff?.senBonus ?? 0));
    sum += 0.42 * aim + 0.30 * syn + 0.28 * sen;
  }
  return sum / team.players.length;
}

function teamCardEffectsMean(team: TeamRosterInput): number {
  return team.players.reduce((s, p) => s + estimateCardEffectValue(p), 0);
}

/**
 * Evaluates the Five-Pillar Power Model between Home and Away for a map/round.
 * Authored card stats stay untouched; Player ≈ Team ≈ Coach + Map/Comp + Tactics.
 * Shared identically by quick-simulation, UI power meters, and spatial match priors.
 */
export function evaluateFivePillars(
  home: TeamRosterInput,
  away: TeamRosterInput,
  ctx: PillarInputContext
): FivePillarBreakdown {
  const cfg = FIVE_PILLAR_CONFIG;
  const homeComp: AgentCompositionEval = ctx.homeAgents
    ? evaluateComposition(home.players, ctx.homeAgents, ctx.mapId, home.seasonalBuffs)
    : recommendAgents(home.players, ctx.mapId, home.seasonalBuffs);
  const awayComp: AgentCompositionEval = ctx.awayAgents
    ? evaluateComposition(away.players, ctx.awayAgents, ctx.mapId, away.seasonalBuffs)
    : recommendAgents(away.players, ctx.mapId, away.seasonalBuffs);

  // Pillar 1: Player 3D + Gold/Diamond expected value
  const homeRawMean = teamPlayerMean(home);
  const awayRawMean = teamPlayerMean(away);
  const compressedPlayerContribution = (homeRawMean - awayRawMean) * cfg.playerCompression;
  const cardEffectExpectedContribution = teamCardEffectsMean(home) - teamCardEffectsMean(away);
  const playerScore = compressedPlayerContribution + cardEffectExpectedContribution;

  // Pillar 2: Team 3D (Bond + Mastery + Form)
  const bondContribution = (home.team.羁绊 - away.team.羁绊) * cfg.bondWeight;
  const masteryContribution = (home.team.熟练 - away.team.熟练) * cfg.masteryWeight;
  const formContribution = (home.team.状态 - away.team.状态) * cfg.formWeight;
  const teamScore = bondContribution + masteryContribution + formContribution;

  // Pillar 3: Coach 3D (Tactics + Clutch scaling; Prestige is strictly out-of-match!)
  const coachTacticsContribution = (home.coach.战术 - away.coach.战术) * cfg.coachTacticsWeight;
  const coachClutchScale = clamp(1 + (home.coach.临场 - away.coach.临场) * cfg.coachClutchMatchupSlope, 0.70, 1.35);
  const coachScore = coachTacticsContribution + (home.coach.临场 - away.coach.临场) * 0.04;

  // Pillar 4: Map Knowledge + Agent Composition
  const homeMap = home.mapKnowledge[ctx.mapId] ?? 50;
  const awayMap = away.mapKnowledge[ctx.mapId] ?? 50;
  const mapKnowledgeContribution = (homeMap - awayMap) * cfg.mapKnowledgeWeight;
  const agentFitContribution = (homeComp.agentFitDelta - awayComp.agentFitDelta) * cfg.agentFitWeight;
  const mapCompScore = mapKnowledgeContribution + agentFitContribution;

  // Pillar 5: Tactics (Matchup * Clutch + Proficiency + Timeout Burst)
  const awaySide: Side = ctx.homeSide === 'attack' ? 'defense' : 'attack';
  const homeTIdx = ctx.homeTacticIndex ?? home.tacticPriorities?.[ctx.homeSide]?.[0] ?? 0;
  const awayTIdx = ctx.awayTacticIndex ?? away.tacticPriorities?.[awaySide]?.[0] ?? 0;
  const matchup = getTacticMatchup(ctx.homeSide, homeTIdx, awayTIdx);
  const homeProf = home.tacticalProfile[ctx.homeSide][homeTIdx] ?? 50;
  const awayProf = away.tacticalProfile[awaySide][awayTIdx] ?? 50;

  const tacticMatchupContribution = matchup * cfg.tacticMatchupWeight * coachClutchScale;
  const tacticProficiencyContribution = (homeProf - awayProf) * cfg.tacticProficiencyWeight;
  const tacticsScore =
    tacticMatchupContribution +
    tacticProficiencyContribution +
    (ctx.timeoutBurstActive ? cfg.timeoutBurstBonus : 0);

  // Empirical map side baseline
  const baseAttack = MAPS_META[ctx.mapId].attackBaseline;
  const sideBias =
    cfg.roundScale * Math.log(baseAttack / (1 - baseAttack)) * (ctx.homeSide === 'attack' ? 1 : -1);

  const totalAdvantage = playerScore + teamScore + coachScore + mapCompScore + tacticsScore + sideBias;
  const expectedRoundWinRate = clamp(1 / (1 + Math.exp(-totalAdvantage / cfg.roundScale)), 0.08, 0.92);

  return {
    playerScore: Math.round(playerScore * 100) / 100,
    teamScore: Math.round(teamScore * 100) / 100,
    coachScore: Math.round(coachScore * 100) / 100,
    mapCompScore: Math.round(mapCompScore * 100) / 100,
    tacticsScore: Math.round(tacticsScore * 100) / 100,
    totalAdvantage: Math.round(totalAdvantage * 100) / 100,
    expectedRoundWinRate: Math.round(expectedRoundWinRate * 10000) / 10000,
    details: {
      rawPlayerMean: Math.round(homeRawMean * 10) / 10,
      compressedPlayerContribution,
      bondContribution,
      masteryContribution,
      formContribution,
      coachTacticsContribution,
      coachClutchScale,
      mapKnowledgeContribution,
      agentFitContribution,
      roleCoverageCount: homeComp.coveredRoles.length,
      missingCoreRoles: homeComp.missingCoreRoles,
      tacticMatchupContribution,
      tacticProficiencyContribution,
      cardEffectExpectedContribution,
    },
  };
}

/** Displayable 0–100 summary of a single team's five pillars for UI bars & prep feedback */
export function summarizeTeamFivePillars(
  team: TeamRosterInput,
  mapId?: MapId,
  agents?: readonly string[],
  activeMaps?: readonly MapId[]
): {
  player: number;
  team: number;
  coach: number;
  mapComp: number;
  tactics: number;
  overall: number;
} {
  const player = clamp(Math.round(teamPlayerMean(team)));
  const teamVal = clamp(Math.round(0.45 * team.team.羁绊 + 0.35 * team.team.熟练 + 0.20 * team.team.状态));
  const coach = clamp(Math.round(0.55 * team.coach.战术 + 0.45 * team.coach.临场));

  let mapComp = 50;
  if (mapId) {
    const comp = agents
      ? evaluateComposition(team.players, agents, mapId, team.seasonalBuffs)
      : recommendAgents(team.players, mapId, team.seasonalBuffs);
    mapComp = clamp(Math.round(0.65 * (team.mapKnowledge[mapId] ?? 50) + 0.35 * clamp(50 + comp.agentFitDelta * 6)));
  } else {
    // Evaluate core Top-5 playable maps inside the active 7-map pool (excluding the 2 permaban weak maps)
    const poolKeys = activeMaps && activeMaps.length > 0
      ? activeMaps
      : (Object.keys(team.mapKnowledge) as MapId[]);
    const sortedScores = poolKeys
      .map((m) => team.mapKnowledge[m] ?? 50)
      .sort((a, b) => b - a);
    const coreCount = Math.min(5, Math.max(1, sortedScores.length));
    const coreAvg =
      sortedScores.slice(0, coreCount).reduce((s, v) => s + v, 0) / coreCount;
    mapComp = clamp(Math.round(coreAvg));
  }

  const topAtk = Math.max(...team.tacticalProfile.attack);
  const topDef = Math.max(...team.tacticalProfile.defense);
  const tactics = clamp(Math.round((topAtk + topDef) / 2));

  const overall = Math.round(0.24 * player + 0.22 * teamVal + 0.22 * coach + 0.16 * mapComp + 0.16 * tactics);
  return { player, team: teamVal, coach, mapComp, tactics, overall };
}

export interface QuickMapRoundResult {
  round: number;
  homeWon: boolean;
  homeSide: Side;
  homeTacticName: string;
  awayTacticName: string;
  probability: number;
}

export interface QuickMapResult {
  mapId: MapId;
  scoreHome: number;
  scoreAway: number;
  homeWon: boolean;
  rounds: QuickMapRoundResult[];
}

/**
 * Unified Five-Pillar quick map simulation (for AI-vs-AI & non-featured season matches).
 * Incorporates agent composition, gold/diamond effects, tactics, and empirical map side bias.
 */
export function quickSimulateMap(
  seed: string | number,
  mapId: MapId,
  home: TeamRosterInput,
  away: TeamRosterInput,
  homeInitialSide: Side = 'attack',
  homePriorities?: TacticalPriorities,
  awayPriorities?: TacticalPriorities
): QuickMapResult {
  const rng = createRng(`${seed}:quick:${mapId}`);
  const homeP: TacticalPriorities = homePriorities ?? home.tacticPriorities ?? {
    attack: [0, 1, 2, 3, 4],
    defense: [1, 0, 2, 3, 4],
  };
  const awayP: TacticalPriorities = awayPriorities ?? away.tacticPriorities ?? {
    attack: [1, 0, 4, 2, 3],
    defense: [1, 4, 2, 0, 3],
  };
  const homeComp = recommendAgents(home.players, mapId, home.seasonalBuffs);
  const awayComp = recommendAgents(away.players, mapId, away.seasonalBuffs);

  let scoreHome = 0;
  let scoreAway = 0;
  let homeMoney = 800;
  let awayMoney = 800;
  let homeLoss = 0;
  let awayLoss = 0;
  let homeForm = home.team.状态;
  let awayForm = away.team.状态;
  const rounds: QuickMapRoundResult[] = [];

  while (!(Math.max(scoreHome, scoreAway) >= 13 && Math.abs(scoreHome - scoreAway) >= 2)) {
    const rNum = rounds.length + 1;
    if (rNum === 13) {
      homeMoney = 800;
      awayMoney = 800;
      homeLoss = 0;
      awayLoss = 0;
    } else if (rNum >= 25) {
      homeMoney = 5000;
      awayMoney = 5000;
    }

    const homeSide: Side =
      rNum <= 12
        ? homeInitialSide
        : rNum <= 24
          ? homeInitialSide === 'attack'
            ? 'defense'
            : 'attack'
          : (rNum - 25) % 2 === 0
            ? homeInitialSide
            : homeInitialSide === 'attack'
              ? 'defense'
              : 'attack';
    const awaySide: Side = homeSide === 'attack' ? 'defense' : 'attack';

    const homeEco = rNum === 1 || rNum === 13 ? 'pistol' : homeMoney >= 3900 ? 'full' : homeMoney >= 2400 ? 'half' : 'eco';
    const awayEco = rNum === 1 || rNum === 13 ? 'pistol' : awayMoney >= 3900 ? 'full' : awayMoney >= 2400 ? 'half' : 'eco';

    const ht = selectRoundTactic(homeSide, homeP[homeSide], rng, { economyPlan: homeEco, timeoutBurstActive: false });
    const at = selectRoundTactic(awaySide, awayP[awaySide], rng, { economyPlan: awayEco, timeoutBurstActive: false });

    const breakdown = evaluateFivePillars(
      { ...home, team: { ...home.team, 状态: homeForm } },
      { ...away, team: { ...away.team, 状态: awayForm } },
      {
        mapId,
        homeSide,
        homeAgents: homeComp.agents,
        awayAgents: awayComp.agents,
        homeTacticIndex: ht.tacticIndex,
        awayTacticIndex: at.tacticIndex,
      }
    );

    const ecoRank = (e: string) => (e === 'full' ? 2 : e === 'half' ? 1 : 0);
    const ecoAdj = (ecoRank(homeEco) - ecoRank(awayEco)) * 2.0;
    const prob = clamp(
      1 / (1 + Math.exp(-(breakdown.totalAdvantage + ecoAdj) / FIVE_PILLAR_CONFIG.roundScale)),
      0.08,
      0.92
    );
    const homeWon = rng.next() < prob;
    if (homeWon) {
      scoreHome++;
      homeLoss = 0;
      awayLoss = Math.min(4, awayLoss + 1);
      homeForm = clamp(50 + 0.9 * (homeForm - 50) + 2);
      awayForm = clamp(50 + 0.9 * (awayForm - 50) - 2);
    } else {
      scoreAway++;
      awayLoss = 0;
      homeLoss = Math.min(4, homeLoss + 1);
      homeForm = clamp(50 + 0.9 * (homeForm - 50) - 2);
      awayForm = clamp(50 + 0.9 * (awayForm - 50) + 2);
    }

    const spend = (m: number) => (m >= 3900 ? 3900 : m >= 2400 ? 2400 : m > 1000 ? 800 : 0);
    const lossBonus = [0, 1900, 2400, 2900, 2900];
    homeMoney = clamp(homeMoney - spend(homeMoney) + (homeWon ? 3000 : lossBonus[homeLoss]!), 0, 9000);
    awayMoney = clamp(awayMoney - spend(awayMoney) + (!homeWon ? 3000 : lossBonus[awayLoss]!), 0, 9000);

    rounds.push({
      round: rNum,
      homeWon,
      homeSide,
      homeTacticName: TACTIC_NAMES[homeSide][ht.tacticIndex]!,
      awayTacticName: TACTIC_NAMES[awaySide][at.tacticIndex]!,
      probability: prob,
    });
  }

  return {
    mapId,
    scoreHome,
    scoreAway,
    homeWon: scoreHome > scoreAway,
    rounds,
  };
}
