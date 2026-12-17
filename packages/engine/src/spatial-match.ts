import fs from 'node:fs';
import path from 'node:path';
import {
  clamp,
  createRng,
  estimateCardEffectValue,
  FIVE_PILLAR_CONFIG,
  getAgentRole,
  getTacticMatchup,
  MAPS_META,
  REPO_ROOT,
  TACTIC_NAMES,
  TIMEOUT_BURST_ROUNDS,
  type DecisionAttribution,
  type EconomyDirective,
  type MapId,
  type PlayerCard,
  type RoundFrame,
  type RoundFrameEvent,
  type SeededRng,
  type Side,
  type TacticalPriorities,
  type TeamRosterInput,
} from '@val-manager/shared';
import { distance2D, type Point2D } from './geometry.ts';
import { getPlantPoint, loadPrebakedMap, type LoadedMap, type MapPost } from './maps/map-registry.ts';
import { buildTacticalIntent, selectRoundTactic, type TacticalIntent } from './tactics.ts';
import {
  computeCalibratedUnitBase,
  evaluateUnitLiveModifiers,
  initUnitEffectState,
  type RoundEffectContext,
  type SpatialUnitModifiers,
  type UnitLiveEffectState,
} from './external-effects.ts';

interface AgentSkillSpec {
  key: 'c' | 'q' | 'e' | 'x';
  name: string;
  archetype: string;
  charges: number;
  cost: number;
  params?: Record<string, unknown>;
}

interface AgentKitSpec {
  role: string;
  skills?: AgentSkillSpec[];
}

let cachedAgentKits: Record<string, AgentKitSpec> | null = null;
function loadAgentKits(): Record<string, AgentKitSpec> {
  if (cachedAgentKits) return cachedAgentKits;
  const raw = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, '引擎/agent_kits.json'), 'utf8')
  ) as Record<string, AgentKitSpec>;
  cachedAgentKits = raw;
  return raw;
}

interface SimUnit {
  id: string;
  teamSlot: 'home' | 'away';
  side: Side;
  card: PlayerCard;
  agent: string;
  inPool: boolean;
  isSignature: boolean;
  isIgl: boolean;
  effectState: UnitLiveEffectState;
  money: number;
  savedGun: { gun: 0 | 1 | 2; armor: 'none' | 'light' | 'heavy' } | null;
  gun: 0 | 1 | 2;
  armor: 'none' | 'light' | 'heavy';
  utilsLeft: number;
  ultPoints: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  mentality: number;
  node: string;
  post: MapPost;
  position: Point2D;
  facingRad: number;
  route: string[];
  routeIdx: number;
  moveTarget: Point2D | null;
  moveLeftSec: number;
  moveTotalSec: number;
  holdTicks: number;
  roundKills: number;
  hasSpike: boolean;
  role: string;
  flashUntilSec: number;
  stunUntilSec: number;
  reconRevealedUntilSec: number;
  dashDodgeUntilSec: number;
  aimBuffUntilSec: number;
  nextFireSec: number;
  planting: boolean;
  damagedBy: Map<string, number>;
  lastDebuffedBy: { unitId: string; untilSec: number } | null;
}

interface ActiveSmoke {
  x: number;
  y: number;
  radius: number;
  untilSec: number;
}

interface ActiveMolly {
  x: number;
  y: number;
  radius: number;
  untilSec: number;
  ownerId: string;
  ownerName: string;
  ownerSide: Side;
  abilityName: string;
  dpsPerTick?: number;
}

export interface SpatialMatchConfig {
  seed: string | number;
  mapId: MapId;
  home: TeamRosterInput;
  away: TeamRosterInput;
  homeInitialSide: Side;
  homeAgents: [string, string, string, string, string];
  awayAgents: [string, string, string, string, string];
  homePriorities: TacticalPriorities;
  awayPriorities: TacticalPriorities;
  homeAgentFitDelta?: number;
  awayAgentFitDelta?: number;
  /** Disables one-sided away AI timeout/tactic adaptation (useful for symmetric mirror balance sweeps) */
  disableAwayAutoAdaptation?: boolean;
  /** Enables symmetric AI adaptation for both sides */
  symmetricAiAdaptation?: boolean;
}

export interface TimeoutAdjustmentInput {
  priorities?: TacticalPriorities;
  economyDirective?: EconomyDirective;
  iglPlayerId?: string;
}

export interface SpatialMatchSession {
  readonly mapId: MapId;
  readonly rounds: RoundFrame[];
  scoreHome: number;
  scoreAway: number;
  matchOver: boolean;
  homeTimeoutsLeft: number;
  awayTimeoutsLeft: number;
  homeOtTimeoutUsed: boolean;
  homeEconomyDirective: EconomyDirective;
  timeoutBurstRoundsLeft: number;
  homePriorities: TacticalPriorities;
  awayPriorities: TacticalPriorities;
  canCallTimeout(): boolean;
  applyHomeTimeout(adjustment: TimeoutAdjustmentInput): boolean;
  applyHalftimeAdjustment(adjustment: TimeoutAdjustmentInput): void;
  stepRound(): RoundFrame;
  playToEnd(): RoundFrame[];
}

const TICK_SEC = 0.5;
const ROUND_LIMIT_SEC = 95;
const SPIKE_DETONATE_SEC = 45;
const PLANT_DURATION_SEC = 4.0;
const DEFUSE_FULL_SEC = 7;
const DEFUSE_HALF_SEC = 3.5;
const MAX_MATCH_ROUNDS = 60;

function chooseIglIndex(team: TeamRosterInput): number {
  if (team.iglPlayerId) {
    const explicit = team.players.findIndex((p) => p.playerId === team.iglPlayerId);
    if (explicit >= 0) return explicit;
  }
  const flagged = team.players.findIndex((p) => p.igl);
  if (flagged >= 0) return flagged;
  let best = 0;
  for (let i = 1; i < team.players.length; i++) {
    if (team.players[i]!.SEN + team.players[i]!.SYN > team.players[best]!.SEN + team.players[best]!.SYN) {
      best = i;
    }
  }
  return best;
}

function getEffectiveAgentPool(team: TeamRosterInput, card: PlayerCard): string[] {
  const extra = team.seasonalBuffs?.[card.playerId]?.extraAgents ?? [];
  return extra.length ? [...new Set([...card.agents, ...extra])] : card.agents;
}

function buyTeamLoadout(
  units: SimUnit[],
  isPistol: boolean,
  wonPrevPistol: boolean,
  desperate: boolean,
  directive: EconomyDirective,
  isOvertime: boolean
): { plan: 'pistol' | 'eco' | 'half' | 'full'; avgMoney: number } {
  if (isOvertime) {
    for (const u of units) {
      u.money = 5000;
      u.gun = 2;
      u.armor = 'heavy';
      u.utilsLeft = 3;
      u.hp = 150;
      u.maxHp = 150;
    }
    return { plan: 'full', avgMoney: 5000 };
  }
  if (isPistol) {
    for (const u of units) {
      // Standard Valorant pistol spend: $800 starting credit -> spend $600 (light armor $400 + 1 util $200), keep $200
      u.money = 200;
      u.savedGun = null;
      u.gun = 0;
      u.armor = 'light';
      u.utilsLeft = 1;
      u.hp = 125;
      u.maxHp = 125;
    }
    return { plan: 'pistol', avgMoney: 800 };
  }

  const avgMoney = Math.round(units.reduce((s, u) => s + u.money, 0) / units.length);
  let plan: 'eco' | 'half' | 'full';

  if (directive === 'force') {
    plan = avgMoney >= 3900 ? 'full' : avgMoney >= 1800 ? 'half' : 'eco';
  } else if (directive === 'save') {
    // Respect explicit save directive (even at $4400) so coach save calls truly preserve economy
    plan = 'eco';
  } else if (wonPrevPistol) {
    // After winning pistol, buy full if rich enough (>=3900), otherwise standard anti-eco half buy
    plan = avgMoney >= 3900 ? 'full' : 'half';
  } else if (desperate && avgMoney < 3900) {
    plan = 'half';
  } else if (avgMoney >= 3900) {
    plan = 'full';
  } else {
    plan = 'eco';
  }

  for (const u of units) {
    if (plan === 'full') {
      if (u.savedGun?.gun === 2) {
        const armor: 'heavy' | 'light' | 'none' = u.money >= 1000 ? 'heavy' : u.money >= 400 ? 'light' : 'none';
        u.money -= armor === 'heavy' ? 1000 : armor === 'light' ? 400 : 0;
        u.gun = 2;
        u.armor = armor;
      } else if (u.money >= 3900) {
        u.money -= 3900;
        u.gun = 2;
        u.armor = 'heavy';
      } else if (u.money >= 2900) {
        u.money -= 2900;
        u.gun = 2;
        u.armor = 'none';
      } else if (u.money >= 2000) {
        u.money -= 2000;
        u.gun = 1;
        u.armor = 'light';
      } else {
        u.gun = 0;
        u.armor = 'none';
      }
      u.utilsLeft = u.money >= 600 ? 3 : u.money >= 300 ? 2 : 1;
      u.money = Math.max(0, u.money - u.utilsLeft * 200);
    } else if (plan === 'half') {
      if (u.savedGun && u.savedGun.gun >= 1) {
        u.gun = u.savedGun.gun;
        u.armor = u.savedGun.armor;
      } else if (u.money >= 2200) {
        u.money -= 2200;
        u.gun = 1;
        u.armor = 'light';
      } else if (u.money >= 1600) {
        u.money -= 1600;
        u.gun = 1;
        u.armor = 'none';
      } else {
        u.gun = 0;
        u.armor = 'none';
      }
      u.utilsLeft = u.money >= 400 ? 2 : 1;
      u.money = Math.max(0, u.money - u.utilsLeft * 200);
    } else {
      u.gun = u.savedGun?.gun ?? 0;
      u.armor = u.savedGun?.armor ?? 'none';
      u.utilsLeft = u.money >= 2500 ? 1 : 0;
    }
    u.maxHp = u.armor === 'heavy' ? 150 : u.armor === 'light' ? 125 : 100;
    u.hp = u.maxHp;
  }

  return { plan, avgMoney };
}

function estimatePreRoundWinProb(
  home: TeamRosterInput,
  away: TeamRosterInput,
  mapId: MapId,
  homeSide: Side,
  homeFitDelta: number,
  awayFitDelta: number,
  homePlan: string,
  awayPlan: string,
  tacticMatchup: number,
  timeoutBurst: boolean,
  homeTacticIndex = 0,
  awayTacticIndex = 0
): number {
  const mean3 = (t: TeamRosterInput) =>
    t.players.reduce((s, p) => {
      const b = t.seasonalBuffs?.[p.playerId];
      const nb = t.nextMatchBuffs?.[p.playerId];
      const aim = clamp(p.AIM + (b?.aimBonus ?? 0) + (nb?.aimBonus ?? 0));
      const syn = clamp(p.SYN + (b?.synBonus ?? 0) + (nb?.synBonus ?? 0));
      const sen = clamp(p.SEN + (b?.senBonus ?? 0) + (nb?.senBonus ?? 0));
      return s + 0.42 * aim + 0.30 * syn + 0.28 * sen;
    }, 0) / Math.max(1, t.players.length);

  const cardEffMean = (t: TeamRosterInput) =>
    t.players.reduce((s, p) => s + estimateCardEffectValue(p), 0);

  const cfg = FIVE_PILLAR_CONFIG;
  const pDiff = (mean3(home) - mean3(away)) * cfg.playerCompression + (cardEffMean(home) - cardEffMean(away));
  const tDiff =
    (home.team.羁绊 - away.team.羁绊) * cfg.bondWeight +
    (home.team.熟练 - away.team.熟练) * cfg.masteryWeight +
    (home.team.状态 - away.team.状态) * cfg.formWeight;
  const cDiff =
    (home.coach.战术 - away.coach.战术) * cfg.coachTacticsWeight +
    (home.coach.临场 - away.coach.临场) * 0.04;
  const mDiff =
    ((home.mapKnowledge[mapId] ?? 50) - (away.mapKnowledge[mapId] ?? 50)) * cfg.mapKnowledgeWeight +
    (homeFitDelta - awayFitDelta) * cfg.agentFitWeight;
  const clutchScale = clamp(1 + (home.coach.临场 - away.coach.临场) * cfg.coachClutchMatchupSlope, 0.7, 1.35);
  const awaySide: Side = homeSide === 'attack' ? 'defense' : 'attack';
  const homeProf = home.tacticalProfile[homeSide][homeTacticIndex] ?? 50;
  const awayProf = away.tacticalProfile[awaySide][awayTacticIndex] ?? 50;
  const tacDiff =
    tacticMatchup * cfg.tacticMatchupWeight * clutchScale +
    (homeProf - awayProf) * cfg.tacticProficiencyWeight +
    (timeoutBurst ? cfg.timeoutBurstBonus : 0);

  const gunRank = (plan: string) => (plan === 'full' ? 2 : plan === 'half' ? 1 : 0);
  const ecoDiff = (gunRank(homePlan) - gunRank(awayPlan)) * 2.2;
  const baseRate = MAPS_META[mapId].attackBaseline;
  const sideBias = cfg.roundScale * Math.log(baseRate / (1 - baseRate)) * (homeSide === 'attack' ? 1 : -1);

  const totalAdv = pDiff + tDiff + cDiff + mDiff + tacDiff + ecoDiff + sideBias;
  return clamp(1 / (1 + Math.exp(-totalAdv / cfg.roundScale)), 0.08, 0.92);
}

/**
 * Fixed timeline marker grouping helper (fixes legacy spatial-view.js:104 `< 44` bug).
 * Threshold is 4.5% of timeline width so key kills, plants, defuses remain individually legible.
 */
export function groupTimelineMarkers(
  events: readonly RoundFrameEvent[],
  totalTicks: number,
  minGapPercent = 4.5
): Array<{ leftPercent: number; events: RoundFrameEvent[] }> {
  const keyTypes = new Set(['kill', 'plant', 'defuse_checkpoint', 'defuse', 'star_moment', 'ult', 'round_end']);
  const groups: Array<{ leftPercent: number; events: RoundFrameEvent[] }> = [];
  for (const ev of events) {
    if (!keyTypes.has(ev.type)) continue;
    const leftPercent = totalTicks > 0 ? (ev.t / totalTicks) * 100 : 0;
    const last = groups[groups.length - 1];
    if (last && leftPercent - last.leftPercent < minGapPercent) {
      last.events.push(ev);
    } else {
      groups.push({ leftPercent, events: [ev] });
    }
  }
  return groups;
}

export function createSpatialMatchSession(config: SpatialMatchConfig): SpatialMatchSession {
  const map: LoadedMap = loadPrebakedMap(config.mapId);
  const kits = loadAgentKits();
  const homeIglIdx = chooseIglIndex(config.home);
  const awayIglIdx = chooseIglIndex(config.away);

  const buildTeamUnits = (
    team: TeamRosterInput,
    slot: 'home' | 'away',
    agents: readonly string[],
    iglIdx: number
  ): SimUnit[] =>
    team.players.map((card, i) => {
      const agent = agents[i] ?? card.agents[0] ?? '幽影';
      const pool = getEffectiveAgentPool(team, card);
      const inPool = pool.includes(agent);
      const isSignature = card.tier !== '铜' && card.agents[0] === agent;
      const startNode = map.data.spawns.atk;
      const post = map.pickPost(startNode, i);
      return {
        id: `${slot === 'home' ? 'A' : 'B'}:${i}`,
        teamSlot: slot,
        side: 'attack',
        card,
        agent,
        inPool,
        isSignature,
        isIgl: i === iglIdx,
        effectState: initUnitEffectState(
          card,
          team.seasonalBuffs?.[card.playerId],
          team.nextMatchBuffs?.[card.playerId]
        ),
        money: 800,
        savedGun: null,
        gun: 0,
        armor: 'none',
        utilsLeft: 1,
        ultPoints: 0,
        hp: 100,
        maxHp: 100,
        alive: true,
        mentality: 0,
        node: startNode,
        post,
        position: { x: post.x, y: post.y },
        facingRad: 0,
        route: [startNode],
        routeIdx: 0,
        moveTarget: null,
        moveLeftSec: 0,
        moveTotalSec: 0,
        holdTicks: 0,
        roundKills: 0,
        hasSpike: false,
        role: 'hit',
        flashUntilSec: -1,
        stunUntilSec: -1,
        reconRevealedUntilSec: -1,
        dashDodgeUntilSec: -1,
        aimBuffUntilSec: -1,
        nextFireSec: 0,
        planting: false,
        damagedBy: new Map<string, number>(),
        lastDebuffedBy: null,
      };
    });

  const homeUnits = buildTeamUnits(config.home, 'home', config.homeAgents, homeIglIdx);
  const awayUnits = buildTeamUnits(config.away, 'away', config.awayAgents, awayIglIdx);
  const homeTeamPowerProxy = config.home.players.reduce((s, p) => s + p.AIM + p.SYN + p.SEN, 0);
  const awayTeamPowerProxy = config.away.players.reduce((s, p) => s + p.AIM + p.SYN + p.SEN, 0);

  let homeLossStreak = 0;
  let awayLossStreak = 0;
  let homeWonPistol = false;
  let awayWonPistol = false;
  let homeStateForm = config.home.team.状态;
  let awayStateForm = config.away.team.状态;
  let homeTimeoutCalledOnRound = -1;
  let homeTimeoutJustCalled = false;
  let homeBrawkCounterNextRound = false;
  let awayBrawkCounterNextRound = false;
  let prefRevealedAttributed = false;

  const session: SpatialMatchSession = {
    mapId: config.mapId,
    rounds: [],
    scoreHome: 0,
    scoreAway: 0,
    matchOver: false,
    homeTimeoutsLeft: 2,
    awayTimeoutsLeft: 2,
    homeOtTimeoutUsed: false,
    homeEconomyDirective: 'normal',
    timeoutBurstRoundsLeft: 0,
    homePriorities: {
      attack: [...config.homePriorities.attack],
      defense: [...config.homePriorities.defense],
    },
    awayPriorities: {
      attack: [...config.awayPriorities.attack],
      defense: [...config.awayPriorities.defense],
    },

    canCallTimeout(): boolean {
      if (this.matchOver) return false;
      const inOt = this.rounds.length >= 24;
      return inOt ? !this.homeOtTimeoutUsed : this.homeTimeoutsLeft > 0;
    },

    applyHomeTimeout(adjustment: TimeoutAdjustmentInput): boolean {
      if (!this.canCallTimeout()) return false;
      const inOt = this.rounds.length >= 24;
      if (inOt) this.homeOtTimeoutUsed = true;
      else this.homeTimeoutsLeft--;

      if (adjustment.priorities) {
        this.homePriorities = {
          attack: [...adjustment.priorities.attack],
          defense: [...adjustment.priorities.defense],
        };
      }
      if (adjustment.economyDirective) {
        this.homeEconomyDirective = adjustment.economyDirective;
      }
      if (adjustment.iglPlayerId) {
        for (const u of homeUnits) {
          u.isIgl = u.card.playerId === adjustment.iglPlayerId;
        }
      }
      // Recover negative form & mentality scaled by coach.临场
      const clutchRecovery = 0.25 + 0.004 * config.home.coach.临场;
      if (homeStateForm < 50) {
        homeStateForm = clamp(homeStateForm + (50 - homeStateForm) * clutchRecovery);
      }
      for (const u of homeUnits) {
        if (u.mentality < 0) u.mentality = u.mentality * (1 - clutchRecovery);
      }
      this.timeoutBurstRoundsLeft = TIMEOUT_BURST_ROUNDS;
      homeTimeoutCalledOnRound = this.rounds.length;
      homeTimeoutJustCalled = true;
      return true;
    },

    applyHalftimeAdjustment(adjustment: TimeoutAdjustmentInput): void {
      if (adjustment.priorities) {
        this.homePriorities = {
          attack: [...adjustment.priorities.attack],
          defense: [...adjustment.priorities.defense],
        };
      }
      if (adjustment.economyDirective) {
        this.homeEconomyDirective = adjustment.economyDirective;
      }
      if (adjustment.iglPlayerId) {
        for (const u of homeUnits) {
          u.isIgl = u.card.playerId === adjustment.iglPlayerId;
        }
      }
    },

    stepRound(): RoundFrame {
      if (this.matchOver) throw new Error('地图已结束');

      const roundNum = this.rounds.length + 1;
      const rng: SeededRng = createRng(`${config.seed}:${config.mapId}:r${roundNum}`);
      const isSecondHalf = roundNum > 12;
      const isOvertime = roundNum > 24;
      const isPistol = roundNum === 1 || roundNum === 13;

      // Reset loss streaks and ult points at halftime (Round 13)
      if (roundNum === 13) {
        homeLossStreak = 0;
        awayLossStreak = 0;
        for (const u of [...homeUnits, ...awayUnits]) {
          u.ultPoints = 0;
        }
      }

      const homeSide: Side =
        roundNum <= 12
          ? config.homeInitialSide
          : roundNum <= 24
            ? config.homeInitialSide === 'attack'
              ? 'defense'
              : 'attack'
            : (roundNum - 25) % 2 === 0
              ? config.homeInitialSide
              : config.homeInitialSide === 'attack'
                ? 'defense'
                : 'attack';
      const awaySide: Side = homeSide === 'attack' ? 'defense' : 'attack';

      // AI halftime / adaptive timeout (optional disable or symmetric mode for mirror sweeps)
      const adaptTeamPriorities = (
        targetPriorities: TacticalPriorities,
        ownSide: Side,
        oppSide: Side,
        oppIsHome: boolean
      ) => {
        const recentSameSide = this.rounds
          .slice(-4)
          .filter((r) => (oppIsHome ? r.homeSide === oppSide : r.homeSide !== oppSide));
        if (recentSameSide.length > 0) {
          const lastRound = recentSameSide[recentSameSide.length - 1]!;
          const oppTacName = oppIsHome ? lastRound.homeTacticName : lastRound.awayTacticName;
          const lastOppIdx = TACTIC_NAMES[oppSide].indexOf(oppTacName);
          if (lastOppIdx >= 0) {
            let bestCounter = 0;
            let bestScore = -99;
            for (let j = 0; j < 5; j++) {
              const s = getTacticMatchup(ownSide, j, lastOppIdx);
              if (s > bestScore) {
                bestScore = s;
                bestCounter = j;
              }
            }
            const cur = targetPriorities[ownSide].filter((x) => x !== bestCounter);
            targetPriorities[ownSide] = [bestCounter, ...cur] as [number, number, number, number, number];
          }
        }
      };

      if (!config.disableAwayAutoAdaptation) {
        if ((roundNum === 13 || (awayLossStreak >= 3 && this.awayTimeoutsLeft > 0)) && this.rounds.length >= 3) {
          if (roundNum !== 13 && awayLossStreak >= 3) {
            this.awayTimeoutsLeft--;
            if (awayStateForm < 50) awayStateForm = clamp(awayStateForm + (50 - awayStateForm) * 0.3);
          }
          adaptTeamPriorities(this.awayPriorities, awaySide, homeSide, true);
        }
      }
      if (config.symmetricAiAdaptation && !config.disableAwayAutoAdaptation) {
        if ((roundNum === 13 || (homeLossStreak >= 3 && this.homeTimeoutsLeft > 0)) && this.rounds.length >= 3) {
          if (roundNum !== 13 && homeLossStreak >= 3) {
            this.homeTimeoutsLeft--;
            if (homeStateForm < 50) homeStateForm = clamp(homeStateForm + (50 - homeStateForm) * 0.3);
          }
          adaptTeamPriorities(this.homePriorities, homeSide, awaySide, false);
        }
      }

      // Economy phase (wired to Coach Economy Directive!)
      const usedHomeDirective: EconomyDirective = this.homeEconomyDirective;
      const homeDesperate = this.scoreAway >= 11 && this.scoreAway > this.scoreHome;
      const awayDesperate = this.scoreHome >= 11 && this.scoreHome > this.scoreAway;
      const homeBuy = buyTeamLoadout(
        homeUnits,
        isPistol,
        (roundNum === 2 || roundNum === 14) && homeWonPistol,
        homeDesperate,
        usedHomeDirective,
        isOvertime
      );
      const awayBuy = buyTeamLoadout(
        awayUnits,
        isPistol,
        (roundNum === 2 || roundNum === 14) && awayWonPistol,
        awayDesperate,
        'normal',
        isOvertime
      );

      // Tactic selection with situational + timeout burst weighting
      const timeoutActive = this.timeoutBurstRoundsLeft > 0;
      const timeoutJustCalledThisRound = homeTimeoutJustCalled;
      homeTimeoutJustCalled = false;

      const homeTac = selectRoundTactic(homeSide, this.homePriorities[homeSide], rng, {
        economyPlan: homeBuy.plan,
        timeoutBurstActive: timeoutActive,
      });
      const awayTac = selectRoundTactic(awaySide, this.awayPriorities[awaySide], rng, {
        economyPlan: awayBuy.plan,
        timeoutBurstActive: false,
      });

      let rawMatchup = getTacticMatchup(homeSide, homeTac.tacticIndex, awayTac.tacticIndex);

      // Apply brawk next-round full tactical counter if armed
      if (homeBrawkCounterNextRound) {
        rawMatchup = Math.max(rawMatchup, 3);
        homeBrawkCounterNextRound = false;
      }
      if (awayBrawkCounterNextRound) {
        rawMatchup = Math.min(rawMatchup, -3);
        awayBrawkCounterNextRound = false;
      }

      // Wire preferenceRevealedToOpponent: opponent gets a read/counter edge when our #1 tactic is called
      let homePrefReadPenalty = 0;
      let awayPrefReadPenalty = 0;
      const homeRevealedHit =
        Boolean(config.home.preferenceRevealedToOpponent) &&
        homeTac.tacticIndex === this.homePriorities[homeSide][0];
      const awayRevealedHit =
        Boolean(config.away.preferenceRevealedToOpponent) &&
        awayTac.tacticIndex === this.awayPriorities[awaySide][0];
      if (homeRevealedHit) {
        rawMatchup = clamp(rawMatchup - 0.85, -3, 3);
        homePrefReadPenalty = -3.5;
      }
      if (awayRevealedHit) {
        rawMatchup = clamp(rawMatchup + 0.85, -3, 3);
        awayPrefReadPenalty = -3.5;
      }

      const expectedWinProb = estimatePreRoundWinProb(
        { ...config.home, team: { ...config.home.team, 状态: homeStateForm } },
        { ...config.away, team: { ...config.away.team, 状态: awayStateForm } },
        config.mapId,
        homeSide,
        config.homeAgentFitDelta ?? 0,
        config.awayAgentFitDelta ?? 0,
        homeBuy.plan,
        awayBuy.plan,
        rawMatchup,
        timeoutActive,
        homeTac.tacticIndex,
        awayTac.tacticIndex
      );

      // Build unified v6 tactical intents for attack & defense
      const atkUnits = homeSide === 'attack' ? homeUnits : awayUnits;
      const defUnits = homeSide === 'defense' ? homeUnits : awayUnits;
      const atkTac = homeSide === 'attack' ? homeTac : awayTac;
      const defTac = homeSide === 'defense' ? homeTac : awayTac;
      const atkIntent: TacticalIntent = buildTacticalIntent(map, 'attack', atkTac.tactic, rng);
      const defIntent: TacticalIntent = buildTacticalIntent(map, 'defense', defTac.tactic, rng);

      const events: RoundFrameEvent[] = [];
      const attributions: DecisionAttribution[] = [];
      const emit = (t: number, type: string, payload: Record<string, unknown> = {}) => {
        events.push({ t: Math.round(t * 100) / 100, type, ...payload });
      };

      if (homeRevealedHit && !prefRevealedAttributed) {
        prefRevealedAttributed = true;
        attributions.push({
          id: `r${roundNum}:pref-revealed`,
          category: 'tactics',
          round: roundNum,
          title: '对手识破我方首选偏好',
          detail: `此前闭门复盘泄露了底牌，对手针对我方首选【${homeTac.tacticName}】做出预判反制`,
          impact: 'negative',
          deltaHint: '预判劣势',
        });
      }

      // Place units at initial tactical positions
      const placeTeam = (units: SimUnit[], side: Side, intent: TacticalIntent) => {
        for (let i = 0; i < units.length; i++) {
          const u = units[i]!;
          u.side = side;
          u.alive = true;
          u.roundKills = 0;
          u.holdTicks = 0;
          u.flashUntilSec = -1;
          u.stunUntilSec = -1;
          u.reconRevealedUntilSec = -1;
          u.dashDodgeUntilSec = -1;
          u.aimBuffUntilSec = -1;
          u.nextFireSec = 0;
          u.planting = false;
          u.damagedBy.clear();
          u.lastDebuffedBy = null;
          u.role = intent.roles[i] ?? 'hit';
          u.hasSpike = side === 'attack' && i === (intent.family === 'fake' ? 2 : 0);
          const homeNode = intent.homes[i] ?? (side === 'attack' ? map.data.spawns.atk : map.data.spawns.def);
          const post = map.pickPost(homeNode, i);
          u.node = post.node;
          u.post = post;
          u.position = { x: post.x, y: post.y };
          u.route = intent.routes[i]?.slice() ?? [homeNode];
          u.routeIdx = 0;
          u.moveTarget = null;
          u.moveLeftSec = 0;
          u.moveTotalSec = 0;
          const sitePt = getPlantPoint(map, intent.targetSite);
          u.facingRad = Math.atan2(sitePt.y - post.y, sitePt.x - post.x);
        }
      };

      placeTeam(atkUnits, 'attack', atkIntent);
      placeTeam(defUnits, 'defense', defIntent);

      emit(0, 'round_meta', {
        round: roundNum,
        mapId: config.mapId,
        atkTeam: homeSide === 'attack' ? config.home.id : config.away.id,
        defTeam: homeSide === 'defense' ? config.home.id : config.away.id,
        atkFamily: atkTac.tactic,
        defFamily: defTac.tactic,
        atkPlan: homeSide === 'attack' ? homeBuy.plan : awayBuy.plan,
        defPlan: homeSide === 'defense' ? homeBuy.plan : awayBuy.plan,
        atkMoney: homeSide === 'attack' ? homeBuy.avgMoney : awayBuy.avgMoney,
        defMoney: homeSide === 'defense' ? homeBuy.avgMoney : awayBuy.avgMoney,
        tacticMatchup: rawMatchup,
        timeoutBurstActive: timeoutActive,
        timeoutCalledOnRound: timeoutActive ? homeTimeoutCalledOnRound : -1,
        timeoutJustCalled: timeoutJustCalledThisRound,
        homeEconomyDirective: usedHomeDirective,
      });

      const allUnits = [...homeUnits, ...awayUnits];
      emit(0, 'round_start', {
        units: allUnits.map((u) => ({
          id: u.id,
          playerId: u.card.playerId,
          teamSlot: u.teamSlot,
          name: u.card.name,
          side: u.side,
          agent: u.agent,
          hp: u.hp,
          maxHp: u.maxHp,
          gun: u.gun,
          armor: u.armor,
          utils: u.utilsLeft,
          ult: u.ultPoints,
          igl: u.isIgl,
          carrier: u.hasSpike,
          x: Math.round(u.position.x),
          y: Math.round(u.position.y),
          facing: Math.round(u.facingRad * 100) / 100,
        })),
      });

      const isMatchPoint =
        this.scoreHome >= 12 || this.scoreAway >= 12 || (isOvertime && Math.abs(this.scoreHome - this.scoreAway) >= 1);

      // Check Spring rally persistent team buff
      const checkRallyActive = (units: SimUnit[], gap: number): boolean => {
        let active = false;
        for (const u of units) {
          if (u.effectState.rallyActive) {
            if (gap >= 0) u.effectState.rallyActive = false;
            else active = true;
          }
        }
        return active;
      };
      let homeRallyActive = checkRallyActive(homeUnits, this.scoreHome - this.scoreAway);
      let awayRallyActive = checkRallyActive(awayUnits, this.scoreAway - this.scoreHome);

      // Dynamic round-level team diamond effects
      let antiRushFlippedSide: Side | null = null;
      let rushForceWinSide: Side | null = null;
      let leoComboSide: Side | null = null;
      let leoUnitId: string | null = null;
      let ambushLockSide: Side | null = null;

      const buildCtx = (slot: 'home' | 'away'): RoundEffectContext => {
        const isHome = slot === 'home';
        const team = isHome ? config.home : config.away;
        const side = isHome ? homeSide : awaySide;
        const ownTac = isHome ? homeTac : awayTac;
        const oppTac = isHome ? awayTac : homeTac;
        let matchup = isHome ? rawMatchup : -rawMatchup;
        if (antiRushFlippedSide === side && side === 'defense' && oppTac.tactic === 'rush') {
          matchup = Math.max(matchup, 2.5);
        }
        if (rushForceWinSide === side && side === 'attack' && ownTac.tactic === 'rush') {
          matchup = Math.max(matchup, 3.0);
        }
        const rally = isHome ? homeRallyActive : awayRallyActive;
        const rushTeam = rushForceWinSide === side;
        const prefSenPenalty = isHome ? homePrefReadPenalty : awayPrefReadPenalty;
        const prefSenBonus = isHome ? (awayRevealedHit ? 3.5 : 0) : (homeRevealedHit ? 3.5 : 0);
        return {
          roundNumber: roundNum,
          isSecondHalf,
          isMatchPoint,
          scoreGap: isHome ? this.scoreHome - this.scoreAway : this.scoreAway - this.scoreHome,
          lossStreak: isHome ? homeLossStreak : awayLossStreak,
          enemyStronger: isHome ? awayTeamPowerProxy > homeTeamPowerProxy : homeTeamPowerProxy > awayTeamPowerProxy,
          ownSide: side,
          ownTactic: ownTac.tactic,
          oppTactic: oppTac.tactic,
          tacticMatchup: matchup,
          tacticProficiency: team.tacticalProfile[side][ownTac.tacticIndex] ?? 50,
          timeoutBurstActive: isHome && timeoutActive,
          agentFitDelta: isHome ? (config.homeAgentFitDelta ?? 0) : (config.awayAgentFitDelta ?? 0),
          mapKnowledge: team.mapKnowledge[config.mapId] ?? 50,
          team: { ...team.team, 状态: isHome ? homeStateForm : awayStateForm },
          coach: team.coach,
          teamAimBonus: (rally ? 4 : 0) + (rushTeam ? 4 : 0),
          teamSynBonus: (rally ? 4 : 0) + (rushTeam ? 3 : 0),
          teamSenBonus: prefSenPenalty + prefSenBonus,
        };
      };

      const getUnitCtx = (u: SimUnit): RoundEffectContext => buildCtx(u.teamSlot);
      const getUnitCalibratedBase = (u: SimUnit) =>
        computeCalibratedUnitBase(u.card, u.effectState.seasonalBuff, getUnitCtx(u), u.effectState.nextMatchBuff);

      // Simulation state
      const smokes: ActiveSmoke[] = [];
      const mollies: ActiveMolly[] = [];
      const doors: Record<string, string> = {};
      for (const d of map.data.doorDefinitions) {
        if (typeof d.id === 'string') doors[d.id] = 'closed';
      }

      let t = 0;
      let totalRoundKills = 0;
      let firstDeathHandled = false;
      let spikePlanted = false;
      let spikePlantSec = 0;
      let spikeSite = atkIntent.targetSite;
      let spikePos: Point2D = getPlantPoint(map, spikeSite);
      let spikeDroppedPos: Point2D | null = null;
      let plantingUnitId: string | null = null;
      let plantProgress = 0;
      let defuseProgress = 0;
      let defuseCheckpointHit = false;
      let defuserId: string | null = null;
      let planterUnit: SimUnit | null = null;
      let defuserUnit: SimUnit | null = null;
      let fakeTriggered = false;
      let fakePulled = false;
      let defRotatedToSite: string | null = null;
      let lastKillSec = -10;
      let lastKillSide: Side | null = null;
      const lastAbilitySecBySide: Record<Side, number> = { attack: -10, defense: -10 };
      let suppressedSide: Side | null = null;
      let shatteredSynSide: Side | null = null;
      let winner: 'atk' | 'def' = 'def';
      let winReason = '防守方守住时间';

      const announcedEffects = new Set<string>();
      const unitById = new Map<string, SimUnit>(allUnits.map((u) => [u.id, u]));

      const hasDirectLos = (a: SimUnit, b: SimUnit, geomState: { doors: Record<string, string>; smokes: ActiveSmoke[] }): number => {
        const d = distance2D(a.position, b.position);
        if (d > 520) return 0;
        if (d < 24 && smokes.length === 0) return 1;
        // Point-blank inside a smoke (e.g. contesting a smoke-stick defuser) allows close-range spray if no wall blocks
        if (d < 48 && smokes.length > 0) {
          if (map.geometry.visibleFraction(a.position, b.position, { doors: geomState.doors, smokes: [] }) > 0) {
            return 0.55;
          }
        }
        const stationary = !a.moveTarget && !b.moveTarget && smokes.length === 0;
        if (stationary) {
          return map.getStaticVisibility(a.post.id, b.post.id) || map.geometry.visibleFraction(a.position, b.position, geomState);
        }
        return map.geometry.visibleFraction(a.position, b.position, geomState);
      };

      const hasPosLos = (viewer: SimUnit, targetPt: Point2D, geomState: { doors: Record<string, string>; smokes: ActiveSmoke[] }): boolean => {
        const d = distance2D(viewer.position, targetPt);
        if (d > 480) return false;
        if (d < 20 && smokes.length === 0) return true;
        return map.geometry.visibleFraction(viewer.position, targetPt, geomState) > 0;
      };

      const handleUnitDeath = (
        victim: SimUnit,
        killer: SimUnit | null,
        opts: { headshot: boolean; abilityName?: string; killerSide: Side }
      ) => {
        if (!victim.alive) return;
        victim.hp = 0;
        victim.alive = false;
        victim.planting = false;
        totalRoundKills++;
        lastKillSec = t;
        lastKillSide = opts.killerSide;

        // Collect assisters: teammates of killer who dealt >= 25 damage OR recently flashed/stunned/reconned victim
        const assisterIds = new Set<string>();
        for (const [attackerId, dmg] of victim.damagedBy.entries()) {
          if (dmg >= 25 && attackerId !== killer?.id) {
            const attacker = unitById.get(attackerId);
            if (attacker && attacker.side === opts.killerSide) assisterIds.add(attackerId);
          }
        }
        if (victim.lastDebuffedBy && victim.lastDebuffedBy.untilSec >= t && victim.lastDebuffedBy.unitId !== killer?.id) {
          const debuffer = unitById.get(victim.lastDebuffedBy.unitId);
          if (debuffer && debuffer.side === opts.killerSide) assisterIds.add(debuffer.id);
        }
        const assisters = [...assisterIds];
        const assisterPlayerIds = assisters
          .map((id) => unitById.get(id)?.card.playerId)
          .filter((pid): pid is string => Boolean(pid));

        if (killer) {
          killer.roundKills++;
          killer.ultPoints = Math.min(7, killer.ultPoints + 1);
          killer.mentality = clamp(killer.mentality + 0.18, -1, 1);
          // Gate Demon1 killRampStacks cleanly: only accumulate once moment is unlocked!
          if (killer.effectState.momentRule?.kind === 'kill-ramp' && killer.effectState.momentUsed) {
            killer.effectState.killRampStacks++;
          }
        }

        // Check Sato death-revenge trigger on first death
        if (!firstDeathHandled) {
          firstDeathHandled = true;
          if (victim.effectState.momentRule?.kind === 'death-revenge' && !victim.effectState.momentUsed) {
            victim.effectState.revengeNextRound = true;
          }
        }

        emit(t, 'kill', {
          killerId: killer?.id ?? 'unknown',
          killerPlayerId: killer?.card.playerId ?? null,
          killer: killer?.card.name ?? '未知',
          killerAgent: killer?.agent ?? null,
          victimId: victim.id,
          victimPlayerId: victim.card.playerId,
          victim: victim.card.name,
          victimAgent: victim.agent,
          side: opts.killerSide,
          headshot: opts.headshot,
          ability: opts.abilityName ?? null,
          opening: totalRoundKills === 1,
          assisters,
          assisterPlayerIds,
          x: Math.round(victim.position.x),
          y: Math.round(victim.position.y),
        });

        // Cancel spike plant channel if planter died
        if (plantingUnitId === victim.id) {
          plantingUnitId = null;
          plantProgress = 0;
        }

        // Drop spike if carrier died
        if (victim.hasSpike && !spikePlanted) {
          victim.hasSpike = false;
          spikeDroppedPos = { x: victim.position.x, y: victim.position.y };
          emit(t, 'spike_drop', {
            unitId: victim.id,
            unit: victim.card.name,
            x: Math.round(victim.position.x),
            y: Math.round(victim.position.y),
          });
        }

        // Interrupt defuse if defuser died (prevents soft-lock on both gunfire & molly deaths!)
        if (defuserId === victim.id) {
          defuserId = null;
          defuseProgress = defuseCheckpointHit ? DEFUSE_HALF_SEC : 0;
        }
      };

      const processTriggeredEffects = (unit: SimUnit, enemySide: Side, mods: SpatialUnitModifiers) => {
        if (mods.triggeredMoment) {
          const key = `m:${unit.id}:${mods.triggeredMoment}`;
          if (!announcedEffects.has(key)) {
            announcedEffects.add(key);
            emit(t, 'star_moment', {
              unitId: unit.id,
              unit: unit.card.name,
              side: unit.side,
              name: mods.triggeredMoment,
            });
            const kind = unit.effectState.momentRule?.kind;
            if (kind === 'event-lock') {
              suppressedSide = enemySide;
            } else if (kind === 'rush-shatter-syn') {
              shatteredSynSide = enemySide;
            } else if (kind === 'rally') {
              if (unit.teamSlot === 'home') homeRallyActive = true;
              else awayRallyActive = true;
            } else if (kind === 'loss-reset-counter') {
              // brawk: clear team negative mentality immediately & guarantee next-round full tactical counter
              const teammates = unit.teamSlot === 'home' ? homeUnits : awayUnits;
              for (const m of teammates) {
                if (m.mentality < 0) m.mentality = 0;
              }
              if (unit.teamSlot === 'home') homeBrawkCounterNextRound = true;
              else awayBrawkCounterNextRound = true;
            } else if (kind === 'anti-rush-flip') {
              antiRushFlippedSide = unit.side;
            } else if (kind === 'rush-force-win') {
              rushForceWinSide = unit.side;
            } else if (kind === 'combo-guarantee') {
              leoComboSide = unit.side;
              leoUnitId = unit.id;
            } else if (kind === 'ambush-lock') {
              ambushLockSide = unit.side;
            }
            if (unit.teamSlot === 'home') {
              attributions.push({
                id: `r${roundNum}:moment:${unit.id}`,
                category: 'card_effect',
                round: roundNum,
                title: `明星时刻 · ${mods.triggeredMoment}`,
                detail: `${unit.card.name} 点燃专属明星时刻`,
                impact: 'positive',
              });
            }
          }
        }
        for (const tr of mods.triggeredTraits) {
          const key = `t:${unit.id}:${tr}`;
          if (!announcedEffects.has(key)) {
            announcedEffects.add(key);
            emit(t, 'card_trait', { unitId: unit.id, unit: unit.card.name, side: unit.side, name: tr });
          }
        }
      };

      const startMove = (u: SimUnit, targetNode: string, rotating: boolean, walk: boolean) => {
        if (plantingUnitId === u.id) {
          plantingUnitId = null;
          plantProgress = 0;
          u.planting = false;
        }
        const pathNodes = map.getShortestPath(u.node, targetNode);
        const nextNode = pathNodes[1] ?? targetNode;
        const post = map.pickPost(nextNode, Number(u.id.split(':')[1] ?? 0));
        const dist = distance2D(u.position, post);
        const speed = walk ? map.data.navigationSpeed.walk : map.data.navigationSpeed.run;
        // Compute base duration from navigationSpeed FIRST, THEN apply rotation/IGL/SEN speedup!
        let duration = Math.max(0.5, dist / Math.max(15, speed));
        if (rotating) {
          const teamUnits = u.teamSlot === 'home' ? homeUnits : awayUnits;
          const iglAlive = teamUnits.some((m) => m.alive && m.isIgl);
          const calBase = getUnitCalibratedBase(u);
          const synMult = clamp(1 - (calBase.syn - 65) * 0.0020, 0.88, 1.12);
          const senMult = clamp(1 - (calBase.sen - 65) * 0.0024, 0.86, 1.14);
          const iglMult = iglAlive ? 0.90 : 1.08;
          const largeMapDefSprint =
            u.side === 'defense'
              ? map.id === 'abyss'
                ? 0.58
                : map.id === 'fracture'
                  ? 0.54
                  : map.id === 'breeze'
                    ? 0.74
                    : map.id === 'lotus' || map.id === 'haven'
                      ? 0.94
                      : map.id === 'ascent'
                        ? 1.05
                        : 0.82
              : 0.88;
          duration = Math.max(0.4, duration * synMult * senMult * iglMult * largeMapDefSprint);
        }
        u.node = nextNode;
        u.post = post;
        u.moveTarget = { x: post.x, y: post.y };
        u.moveTotalSec = duration;
        u.moveLeftSec = duration;
        u.holdTicks = 0;
        u.facingRad = Math.atan2(post.y - u.position.y, post.x - u.position.x);
        emit(t, 'move', {
          unitId: u.id,
          unit: u.card.name,
          side: u.side,
          to: nextNode,
          x: Math.round(post.x),
          y: Math.round(post.y),
          duration: Math.round(duration * 10) / 10,
        });
      };

      const checkAbilityCast = (u: SimUnit, targetPos: Point2D, allowLongRange = false) => {
        if (u.utilsLeft <= 0 || u.planting) return;
        const distToTarget = distance2D(u.position, targetPos);
        const role = getAgentRole(u.agent);
        const maxRange = allowLongRange || role === 'controller' ? 380 : 260;
        if (distToTarget > maxRange) return;

        const kit = kits[u.agent];
        const basicSkills = (kit?.skills ?? []).filter((s) => s.key !== 'x');
        const sigMult = u.isSignature ? 1.15 : 1.0;
        const calBase = getUnitCalibratedBase(u);
        const leoActive = leoComboSide === u.side && leoUnitId === u.id;
        const fumbleChance = leoActive ? 0 : u.inPool ? 0.02 : 0.07;

        if (rng.next() < fumbleChance) {
          u.utilsLeft--;
          emit(t, 'ability_fumble', { unitId: u.id, unit: u.card.name, side: u.side, agent: u.agent });
          return;
        }
        u.utilsLeft--;
        lastAbilitySecBySide[u.side] = t;

        // Pick an authentic skill from kit.skills based on remaining utility charges
        const chosenSkill: AgentSkillSpec | undefined = basicSkills.length
          ? basicSkills[(3 - u.utilsLeft + basicSkills.length) % basicSkills.length]
          : undefined;
        const archetype = chosenSkill?.archetype ?? (role === 'controller' ? 'smoke' : role === 'initiator' ? 'flash' : role === 'duelist' ? 'dash' : 'trap');
        const abilityName = chosenSkill?.name ?? `${u.agent}技能`;

        // Sound cue from attacker utility triggers rotation on execute
        if (u.side === 'attack' && !defRotatedToSite && atkIntent.family !== 'fake' && t >= atkIntent.commitSec + 1) {
          defRotatedToSite = atkIntent.targetSite;
        }

        const enemies = (u.side === 'attack' ? defUnits : atkUnits).filter((e) => e.alive);
        const allies = (u.side === 'attack' ? atkUnits : defUnits).filter((a) => a.alive);

        if (archetype === 'smoke' || archetype === 'wall') {
          const radius = Math.round((archetype === 'wall' ? 42 : 36) * sigMult);
          const duration = Math.round((archetype === 'wall' ? 14 : 13) * sigMult);
          smokes.push({ x: targetPos.x, y: targetPos.y, radius, untilSec: t + duration });
          emit(t, 'smoke', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
            archetype,
            x: Math.round(targetPos.x),
            y: Math.round(targetPos.y),
            radius,
            duration,
          });
        } else if (archetype === 'flash' || archetype === 'stun') {
          const successProb = leoActive
            ? 1.0
            : clamp(0.42 + (calBase.syn - 50) * 0.006, 0.25, 0.84) * sigMult;
          const hitEnemies = enemies.filter((e) => distance2D(e.position, targetPos) <= 175);
          let affected = 0;
          for (const e of hitEnemies) {
            if (rng.next() < successProb) {
              if (archetype === 'flash') {
                e.flashUntilSec = Math.max(e.flashUntilSec, t + 2.0 * sigMult);
              } else {
                e.stunUntilSec = Math.max(e.stunUntilSec, t + 2.2 * sigMult);
              }
              e.lastDebuffedBy = { unitId: u.id, untilSec: t + 4.5 };
              affected++;
            }
          }
          emit(t, 'flash', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
            archetype,
            x: Math.round(targetPos.x),
            y: Math.round(targetPos.y),
            hits: affected,
          });
        } else if (archetype === 'molly' || archetype === 'turret') {
          const radius = Math.round(28 * sigMult);
          mollies.push({
            x: targetPos.x,
            y: targetPos.y,
            radius,
            untilSec: t + 4.5,
            ownerId: u.id,
            ownerName: u.card.name,
            ownerSide: u.side,
            abilityName,
            dpsPerTick: archetype === 'turret' ? 5 : 7,
          });
          emit(t, 'molly', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
            archetype,
            x: Math.round(targetPos.x),
            y: Math.round(targetPos.y),
            radius,
          });
        } else if (archetype === 'recon' || archetype === 'decoy') {
          const scanned = enemies.filter((e) => distance2D(e.position, targetPos) <= 230);
          for (const e of scanned) {
            e.reconRevealedUntilSec = Math.max(e.reconRevealedUntilSec, t + 4.5 * sigMult);
            e.lastDebuffedBy = { unitId: u.id, untilSec: t + 5.0 };
          }
          if (u.side === 'defense' && scanned.length > 0 && !defRotatedToSite) {
            const reg = map.getNodeRegion(scanned[0]!.node);
            if (reg === 'A' || reg === 'B' || reg === 'C') defRotatedToSite = reg;
          }
          emit(t, 'recon', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
            archetype,
            x: Math.round(targetPos.x),
            y: Math.round(targetPos.y),
            hits: scanned.length,
          });
        } else if (archetype === 'trap') {
          const caught = enemies.filter((e) => distance2D(e.position, targetPos) <= 150);
          for (const e of caught) {
            e.stunUntilSec = Math.max(e.stunUntilSec, t + 2.0 * sigMult);
            e.reconRevealedUntilSec = Math.max(e.reconRevealedUntilSec, t + 3.5);
            e.lastDebuffedBy = { unitId: u.id, untilSec: t + 4.5 };
          }
          emit(t, 'trap', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
            x: Math.round(targetPos.x),
            y: Math.round(targetPos.y),
            hits: caught.length,
          });
        } else if (archetype === 'dash') {
          u.dashDodgeUntilSec = Math.max(u.dashDodgeUntilSec, t + 2.5 * sigMult);
          emit(t, 'dash', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
            x: Math.round(u.position.x),
            y: Math.round(u.position.y),
          });
        } else if (archetype === 'heal') {
          const injured = allies
            .filter((a) => a.hp < a.maxHp)
            .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0] ?? u;
          const healAmt = Math.min(injured.maxHp - injured.hp, Math.round(35 * sigMult));
          injured.hp += healAmt;
          injured.mentality = clamp(injured.mentality + 0.1, -1, 1);
          emit(t, 'heal', {
            unitId: u.id,
            unit: u.card.name,
            targetId: injured.id,
            side: u.side,
            ability: abilityName,
            amount: healAmt,
          });
        } else if (archetype === 'aimbuff') {
          u.aimBuffUntilSec = Math.max(u.aimBuffUntilSec, t + 5.0 * sigMult);
          emit(t, 'aimbuff', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
          });
        }
      };

      const checkUltCast = (u: SimUnit, targetPos: Point2D) => {
        if (u.ultPoints < 7 || u.planting) return;
        const kit = kits[u.agent];
        const ultSkill = kit?.skills?.find((s) => s.key === 'x');
        if (!ultSkill) return;

        u.ultPoints = 0;
        lastAbilitySecBySide[u.side] = t;
        const enemies = (u.side === 'attack' ? defUnits : atkUnits).filter((e) => e.alive);
        const allies = u.side === 'attack' ? atkUnits : defUnits;

        switch (ultSkill.archetype) {
          case 'ult_aimbuff':
            u.aimBuffUntilSec = Math.max(u.aimBuffUntilSec, t + 10.0);
            break;
          case 'ult_molly':
            mollies.push({
              x: targetPos.x,
              y: targetPos.y,
              radius: 44,
              untilSec: t + 5.5,
              ownerId: u.id,
              ownerName: u.card.name,
              ownerSide: u.side,
              abilityName: ultSkill.name,
              dpsPerTick: 12,
            });
            break;
          case 'ult_stun':
            for (const e of enemies) {
              if (distance2D(e.position, targetPos) <= 220) {
                e.stunUntilSec = Math.max(e.stunUntilSec, t + 3.5);
                e.lastDebuffedBy = { unitId: u.id, untilSec: t + 5.0 };
              }
            }
            break;
          case 'ult_recon':
            for (const e of enemies) {
              e.reconRevealedUntilSec = Math.max(e.reconRevealedUntilSec, t + 6.0);
              e.lastDebuffedBy = { unitId: u.id, untilSec: t + 6.0 };
            }
            break;
          case 'ult_smoke':
          case 'ult_wall':
            smokes.push({ x: targetPos.x, y: targetPos.y, radius: 54, untilSec: t + 16 });
            break;
          case 'ult_dash':
            u.dashDodgeUntilSec = Math.max(u.dashDodgeUntilSec, t + 5.0);
            break;
          case 'ult_revive': {
            const isSelf = Boolean(ultSkill.params?.self);
            if (!isSelf) {
              const fallen = allies.find((a) => !a.alive);
              if (fallen) {
                fallen.alive = true;
                fallen.hp = 100;
                fallen.maxHp = 100;
                fallen.position = { x: u.position.x, y: u.position.y };
                fallen.node = u.node;
                fallen.post = u.post;
                fallen.moveTarget = null;
                fallen.nextFireSec = t + 1.0;
              } else {
                u.hp = Math.min(150, u.hp + 40);
              }
            } else {
              u.hp = Math.min(150, u.hp + 45);
              u.aimBuffUntilSec = Math.max(u.aimBuffUntilSec, t + 6.0);
            }
            break;
          }
          default:
            u.aimBuffUntilSec = Math.max(u.aimBuffUntilSec, t + 8.0);
            break;
        }

        emit(t, 'ult', {
          unitId: u.id,
          unit: u.card.name,
          side: u.side,
          agent: u.agent,
          ability: ultSkill.name,
          archetype: ultSkill.archetype,
          x: Math.round(targetPos.x),
          y: Math.round(targetPos.y),
        });
      };

      // Main 0.5s spatial tick loop
      while (t <= ROUND_LIMIT_SEC) {
        t += TICK_SEC;

        // Expire smokes & mollies
        for (let i = smokes.length - 1; i >= 0; i--) {
          if (smokes[i]!.untilSec <= t) smokes.splice(i, 1);
        }
        for (let i = mollies.length - 1; i >= 0; i--) {
          if (mollies[i]!.untilSec <= t) mollies.splice(i, 1);
        }

        const aliveAtk = atkUnits.filter((u) => u.alive);
        const aliveDef = defUnits.filter((u) => u.alive);
        if (aliveAtk.length === 0 && !spikePlanted) {
          winner = 'def';
          winReason = '防守方全歼进攻方';
          break;
        }
        // End immediately when all defenders are eliminated (both pre-plant AND post-plant!)
        if (aliveDef.length === 0) {
          winner = 'atk';
          winReason = '进攻方全歼防守方';
          break;
        }
        if (spikePlanted && t - spikePlantSec >= SPIKE_DETONATE_SEC) {
          winner = 'atk';
          winReason = '爆能器引爆成功';
          break;
        }

        // Advance active unit movement & molly chip/kill damage
        for (const u of allUnits) {
          if (!u.alive) continue;
          if (u.moveTarget && u.moveLeftSec > 0) {
            const frac = Math.min(1, TICK_SEC / u.moveLeftSec);
            u.position = {
              x: u.position.x + (u.moveTarget.x - u.position.x) * frac,
              y: u.position.y + (u.moveTarget.y - u.position.y) * frac,
            };
            u.moveLeftSec = Math.max(0, u.moveLeftSec - TICK_SEC);
            if (u.moveLeftSec === 0) u.moveTarget = null;
          } else {
            u.holdTicks++;
          }
          // Molly tick damage with full owner attribution & shared death handling
          for (const m of mollies) {
            if (!u.alive) break;
            if (m.ownerSide !== u.side && distance2D(u.position, m) <= m.radius) {
              const rawDmg = m.dpsPerTick ?? 7;
              const actualDmg = Math.min(u.hp, rawDmg);
              u.hp -= actualDmg;
              u.damagedBy.set(m.ownerId, (u.damagedBy.get(m.ownerId) ?? 0) + actualDmg);
              emit(t, 'molly_damage', {
                unitId: m.ownerId,
                unit: m.ownerName,
                victimId: u.id,
                victim: u.card.name,
                side: m.ownerSide,
                ability: m.abilityName,
                damage: actualDmg,
                victimHp: Math.max(0, u.hp),
              });
              if (u.hp <= 0) {
                const ownerUnit = unitById.get(m.ownerId) ?? null;
                handleUnitDeath(u, ownerUnit, {
                  headshot: false,
                  abilityName: m.abilityName,
                  killerSide: m.ownerSide,
                });
                break;
              }
            }
          }
        }

        // Re-check wipe immediately after molly deaths
        const postMollyAtk = atkUnits.filter((u) => u.alive);
        const postMollyDef = defUnits.filter((u) => u.alive);
        if (postMollyAtk.length === 0 && !spikePlanted) {
          winner = 'def';
          winReason = '防守方全歼进攻方';
          break;
        }
        if (postMollyDef.length === 0) {
          winner = 'atk';
          winReason = '进攻方全歼防守方';
          break;
        }

        // Early noisy-rush defender rotation: once rush attackers approach the site choke, pull 1-2 flex rotators (not instant 5-stack at spawn)
        if (!spikePlanted && !defRotatedToSite && !atkIntent.walkApproach && atkIntent.family === 'rush' && t >= atkIntent.contactSec + 4) {
          const rushTargetNode = map.getSiteNode(atkIntent.targetSite);
          const atkNearSite = postMollyAtk.some((a) => a.routeIdx >= Math.max(1, a.route.length - 2));
          if (atkNearSite) {
            let rotated = 0;
            for (const d of postMollyDef) {
              if (rotated >= 2) break;
              if (!d.moveTarget && d.node !== rushTargetNode && (d.role === 'flex' || d.role === 'support' || d.role === 'retake' || d.role === 'anchor')) {
                startMove(d, rushTargetNode, true, false);
                rotated++;
              }
            }
            if (t >= atkIntent.commitSec + 3) {
              defRotatedToSite = atkIntent.targetSite;
            }
          }
        }

        // `fake` tactic generates decoy noise/utility on fakeSite; defender IGL + calibrated SEN rolls fake_read vs fake_pulled!
        if (atkIntent.family === 'fake' && !fakeTriggered && t >= atkIntent.contactSec && atkIntent.fakeSite) {
          fakeTriggered = true;
          const decoy = postMollyAtk.find((u) => u.role === 'decoy');
          if (decoy) {
            const fakePt = getPlantPoint(map, atkIntent.fakeSite);
            checkAbilityCast(decoy, fakePt, true);
            const defIgl = postMollyDef.find((u) => u.isIgl);
            const bestDefSen = Math.max(
              ...postMollyDef.map((u) => getUnitCalibratedBase(u).sen),
              50
            );
            // nAts ambush-lock guarantees immunity to fake pulls
            const immuneToFake = ambushLockSide === 'defense' ||
              postMollyDef.some((d) => d.effectState.momentRule?.kind === 'ambush-lock' && d.effectState.momentUsed && d.effectState.momentRound === roundNum);
            const readChance = immuneToFake
              ? 1.0
              : clamp(0.28 + (bestDefSen - 50) * 0.0085 + (defIgl ? 0.16 : -0.08), 0.12, 0.86);
            if (rng.next() < readChance) {
              emit(t, 'fake_read', {
                site: atkIntent.fakeSite,
                igl: defIgl?.card.name ?? null,
              });
              if (defIgl && defIgl.teamSlot === 'home') {
                attributions.push({
                  id: `r${roundNum}:igl-fake-read`,
                  category: 'igl',
                  round: roundNum,
                  title: '指挥识破佯攻',
                  detail: `IGL ${defIgl.card.name} 看穿对手 ${atkIntent.fakeSite} 点佯攻，稳住防线未盲目转点`,
                  impact: 'positive',
                });
              }
            } else {
              fakePulled = true;
              defRotatedToSite = atkIntent.fakeSite;
              emit(t, 'fake_pulled', { site: atkIntent.fakeSite });
              const targetNode = map.getSiteNode(atkIntent.fakeSite);
              let pulled = 0;
              for (const d of postMollyDef) {
                if (pulled >= 2) break;
                if (d.node !== targetNode) {
                  startMove(d, targetNode, true, false);
                  pulled++;
                }
              }
            }
          }
        }

        const geomState = { doors, smokes };

        // Movement progression, 4.0s spike plant channel, and attacker ults/abilities
        for (const u of postMollyAtk) {
          if (u.ultPoints >= 7 && (t >= atkIntent.contactSec || spikePlanted) && rng.next() < 0.25) {
            checkUltCast(u, getPlantPoint(map, spikePlanted ? spikeSite : atkIntent.targetSite));
          }
          if (u.moveTarget) continue;

          // Continue active 4.0s spike plant channel
          if (plantingUnitId === u.id) {
            if (spikePlanted || !u.hasSpike) {
              plantingUnitId = null;
              plantProgress = 0;
              u.planting = false;
            } else {
              plantProgress += TICK_SEC;
              if (plantProgress >= PLANT_DURATION_SEC) {
                spikePlanted = true;
                spikePlantSec = t;
                spikeSite = atkIntent.targetSite;
                spikePos = { x: u.position.x, y: u.position.y };
                u.hasSpike = false;
                u.planting = false;
                plantingUnitId = null;
                plantProgress = 0;
                planterUnit = u;
                u.ultPoints = Math.min(7, u.ultPoints + 1);
                defRotatedToSite = spikeSite;
                emit(t, 'plant', {
                  unitId: u.id,
                  unit: u.card.name,
                  site: spikeSite,
                  x: Math.round(spikePos.x),
                  y: Math.round(spikePos.y),
                });
              }
              continue;
            }
          }

          if (spikeDroppedPos && !spikePlanted && !postMollyAtk.some((a) => a.hasSpike)) {
            const nearest = postMollyAtk
              .slice()
              .sort((a, b) => distance2D(a.position, spikeDroppedPos!) - distance2D(b.position, spikeDroppedPos!))[0];
            if (nearest === u) {
              if (distance2D(u.position, spikeDroppedPos) <= 28) {
                u.hasSpike = true;
                spikeDroppedPos = null;
                emit(t, 'spike_pickup', { unitId: u.id, unit: u.card.name, x: Math.round(u.position.x), y: Math.round(u.position.y) });
              } else {
                const targetSiteNode = map.getSiteNode(atkIntent.targetSite);
                startMove(u, targetSiteNode, true, false);
                continue;
              }
            }
          }

          if (!spikePlanted && t >= atkIntent.contactSec) {
            const targetSiteNode = map.getSiteNode(atkIntent.targetSite);
            if (u.routeIdx < u.route.length && u.node === u.route[u.routeIdx]) {
              const canAdvance = t >= atkIntent.commitSec || u.routeIdx < u.route.length - 2;
              if (canAdvance && u.routeIdx < u.route.length - 1) u.routeIdx++;
            }
            const desiredNode = u.route[Math.min(u.routeIdx, u.route.length - 1)] ?? targetSiteNode;
            const shouldMoveToGoal = u.node !== desiredNode && (t >= atkIntent.commitSec || desiredNode !== targetSiteNode);
            if (shouldMoveToGoal) {
              if (u.utilsLeft > 0 && rng.next() < atkIntent.utilPosture * 0.45) {
                checkAbilityCast(u, getPlantPoint(map, atkIntent.targetSite));
              }
              startMove(u, desiredNode, false, atkIntent.walkApproach && t < atkIntent.commitSec);
            } else if (u.hasSpike && u.node === targetSiteNode && t >= atkIntent.commitSec && !plantingUnitId) {
              // Expanded closeDef check: defenders in site node, within 95u, OR holding direct LOS to plant zone
              const losDef = postMollyDef.filter(
                (d) => distance2D(d.position, u.position) < 360 && hasDirectLos(d, u, geomState) > 0
              );
              const closeDef = postMollyDef.filter(
                (d) =>
                  d.node === targetSiteNode ||
                  distance2D(d.position, u.position) < 95 ||
                  losDef.includes(d)
              );
              const canSafeCoverPlant =
                losDef.length === 0 &&
                (closeDef.length === 0 || (closeDef.length === 1 && (smokes.length > 0 || t >= atkIntent.commitSec + 7)));
              if (canSafeCoverPlant) {
                plantingUnitId = u.id;
                plantProgress = TICK_SEC;
                u.planting = true;
              } else if (closeDef.length > 0 && losDef.length === 0) {
                // Site defender is tucked behind a box in the same site node: swing toward them to clear site (prevents stalemate!)
                const blocker = closeDef[0]!;
                u.moveTarget = { x: blocker.position.x, y: blocker.position.y };
                u.moveTotalSec = Math.max(0.5, distance2D(u.position, blocker.position) / Math.max(15, map.data.navigationSpeed.run));
                u.moveLeftSec = u.moveTotalSec;
                u.holdTicks = 0;
              }
            } else if (!u.hasSpike && u.node === targetSiteNode && !spikePlanted) {
              // Non-carrier attacker on site swings to clear hidden site defender behind cover box
              const hiddenSiteDef = postMollyDef.find(
                (d) => d.node === targetSiteNode && hasDirectLos(u, d, geomState) === 0
              );
              if (hiddenSiteDef && u.holdTicks >= 2) {
                u.moveTarget = { x: hiddenSiteDef.position.x, y: hiddenSiteDef.position.y };
                u.moveTotalSec = Math.max(0.5, distance2D(u.position, hiddenSiteDef.position) / Math.max(15, map.data.navigationSpeed.run));
                u.moveLeftSec = u.moveTotalSec;
                u.holdTicks = 0;
              }
            } else if (!u.hasSpike && u.node !== targetSiteNode && t >= atkIntent.commitSec + 5 && u.role !== 'lurk') {
              startMove(u, targetSiteNode, true, false);
            }
          } else if (spikePlanted) {
            const pSiteNode = map.getSiteNode(spikeSite);
            if (u.node !== pSiteNode) {
              // Post-plant attackers collapse to defend the planted site (including lurker if defender is defusing!)
              if (u.role !== 'lurk' || defuserId !== null) {
                startMove(u, pSiteNode, true, false);
              }
            } else if (defuserId !== null && !hasPosLos(u, spikePos, geomState)) {
              // Attacker hears defuse sound on site -> swing toward spikePos to contest defuser!
              u.moveTarget = { ...spikePos };
              u.moveTotalSec = Math.max(0.5, distance2D(u.position, spikePos) / Math.max(15, map.data.navigationSpeed.run));
              u.moveLeftSec = u.moveTotalSec;
              u.holdTicks = 0;
            }
          }
        }

        // Defense movement: push/flank early routes, defensive stall utility, coordinated retake & half-defuse/smoke-stick
        const plantSiteNode = spikePlanted ? map.getSiteNode(spikeSite) : null;
        const atkHasSpikeLos = spikePlanted
          ? postMollyAtk.some((a) => hasPosLos(a, spikePos, geomState))
          : false;
        const smokeCoversSpike = spikePlanted
          ? smokes.some((s) => distance2D(s, spikePos) <= s.radius + 18)
          : false;

        for (const d of postMollyDef) {
          if (d.ultPoints >= 7 && (t >= atkIntent.contactSec + 2 || spikePlanted) && rng.next() < 0.25) {
            checkUltCast(d, spikePlanted ? spikePos : getPlantPoint(map, atkIntent.targetSite));
          }
          if (d.moveTarget) continue;

          // Pre-plant site anchors use defensive stall utility when attackers push their site
          if (!spikePlanted && d.utilsLeft > 0) {
            const nearbyAtk = postMollyAtk.find((a) => distance2D(a.position, d.position) <= 230);
            if (nearbyAtk && rng.next() < defIntent.utilPosture * 0.45) {
              checkAbilityCast(d, nearbyAtk.position);
            }
          }
          if (!spikePlanted && (d.role === 'push' || d.role === 'flank') && t >= defIntent.contactSec && d.routeIdx < d.route.length - 1) {
            d.routeIdx++;
            startMove(d, d.route[d.routeIdx]!, false, d.role === 'flank');
            continue;
          }

          // Rotate to planted site (or confirmed contact site)
          const siteNode = defRotatedToSite ? map.getSiteNode(defRotatedToSite) : null;
          if (spikePlanted && plantSiteNode) {
            // Save directive check when severely outnumbered post-plant (1v4 or 1v5)
            const defIsHome = d.teamSlot === 'home';
            const wantsSave =
              (defIsHome && usedHomeDirective === 'save' && postMollyDef.length === 1 && postMollyAtk.length >= 3) ||
              (postMollyDef.length === 1 && postMollyAtk.length >= 4 && d.gun === 2);
            if (wantsSave) continue;

            if (d.node !== plantSiteNode) {
              if (d.utilsLeft > 0 && (defIntent.retakeUtilityReserve || rng.next() < 0.35)) {
                checkAbilityCast(d, spikePos);
              }
              startMove(d, plantSiteNode, true, false);
            } else {
              // Use smoke/flash retake utility on site before sticking defuse
              if (d.utilsLeft > 0 && postMollyAtk.length > 0 && rng.next() < 0.45) {
                checkAbilityCast(d, spikePos);
              }
              // Defuse if all attackers cleared OR half-defuse / smoke-stick pressure when attackers lack direct LOS to spike!
              // If attackers are alive on-site without smoke, only stick up to half-defuse (3.5s) to bait peeks;
              // if smoke covers spike or no attacker is on-site, can stick full defuse!
              const atkOnSite = postMollyAtk.some((a) => a.node === plantSiteNode);
              const canFullStick = postMollyAtk.length === 0 || (!atkHasSpikeLos && (smokeCoversSpike || !atkOnSite));
              const canHalfTap = !atkHasSpikeLos && !defuseCheckpointHit;
              const canStickDefuse = (canFullStick || canHalfTap) && (!defuserId || defuserId === d.id);

              if (canStickDefuse) {
                if (distance2D(d.position, spikePos) > 18) {
                  d.moveTarget = { ...spikePos };
                  d.moveTotalSec = Math.max(0.5, distance2D(d.position, spikePos) / map.data.navigationSpeed.run);
                  d.moveLeftSec = d.moveTotalSec;
                } else {
                  defuserId = d.id;
                  defuserUnit = d;
                  defuseProgress += TICK_SEC;
                  if (!defuseCheckpointHit && defuseProgress >= DEFUSE_HALF_SEC) {
                    defuseCheckpointHit = true;
                    emit(t, 'defuse_checkpoint', { unitId: d.id, unit: d.card.name, site: spikeSite });
                    // If this was a half-defuse tap under live on-site pressure, release to fight swinging attackers
                    if (!canFullStick) {
                      defuserId = null;
                    }
                  }
                  if (defuseProgress >= DEFUSE_FULL_SEC) {
                    winner = 'def';
                    winReason = `${d.card.name} 完成拆除爆能器`;
                    emit(t, 'defuse', { unitId: d.id, unit: d.card.name, site: spikeSite });
                    break;
                  }
                }
              } else if (postMollyAtk.length > 0 && d.holdTicks >= 2) {
                // Defender on site swings to clear hidden post-plant attacker behind cover box
                const hiddenAtk = postMollyAtk.find(
                  (a) => a.node === plantSiteNode && hasDirectLos(d, a, geomState) === 0
                );
                if (hiddenAtk) {
                  d.moveTarget = { x: hiddenAtk.position.x, y: hiddenAtk.position.y };
                  d.moveTotalSec = Math.max(0.5, distance2D(d.position, hiddenAtk.position) / Math.max(15, map.data.navigationSpeed.run));
                  d.moveLeftSec = d.moveTotalSec;
                  d.holdTicks = 0;
                }
              }
            }
          } else if (siteNode && d.node !== siteNode) {
            startMove(d, siteNode, true, false);
          }
        }
        if (winner === 'def' && defuseProgress >= DEFUSE_FULL_SEC) break;

        // Engagement & Combat Resolution (SEN-biased initiative ordering for realistic pre-aim priority!)
        const aliveList = allUnits.filter((u) => u.alive);
        const actorScores = aliveList.map((u) => ({
          unit: u,
          init: getUnitCalibratedBase(u).sen * 0.16 + rng.next() * 45,
        }));
        actorScores.sort((a, b) => b.init - a.init);
        const actors = actorScores.map((x) => x.unit);

        const retakingDefCount = spikePlanted && plantSiteNode
          ? defUnits.filter((d) => d.alive && (d.node === plantSiteNode || distance2D(d.position, spikePos) <= 220)).length
          : 0;

        for (const shooter of actors) {
          if (!shooter.alive || shooter.planting || t < shooter.nextFireSec) continue;
          // Defuser cannot fire while actively sticking defuse
          if (defuserId === shooter.id && distance2D(shooter.position, spikePos) <= 18 && postMollyAtk.length === 0) continue;

          const enemies = (shooter.side === 'attack' ? defUnits : atkUnits).filter((e) => e.alive);
          if (enemies.length === 0) continue;

          // Find closest visible enemy via genuine geometric LOS (no wall-hack CQC fallback!)
          let target: SimUnit | null = null;
          let bestDist = Infinity;
          for (const enemy of enemies) {
            const d = distance2D(shooter.position, enemy.position);
            if (d > 520) continue;
            const vis = hasDirectLos(shooter, enemy, geomState);
            if (vis > 0 && d < bestDist) {
              bestDist = d;
              target = enemy;
            }
          }
          if (!target) continue;

          // Alert defenders of real site contact regardless of who shoots first
          if (!defRotatedToSite) {
            const reg = map.getNodeRegion(shooter.side === 'attack' ? shooter.node : target.node);
            if (reg === 'A' || reg === 'B' || reg === 'C') defRotatedToSite = reg;
          }

          // If defuser gets into a direct LOS firefight, release defuse to shoot back
          if (defuserId === shooter.id) {
            defuserId = null;
            defuseProgress = defuseCheckpointHit ? DEFUSE_HALF_SEC : 0;
          }

          shooter.facingRad = Math.atan2(target.position.y - shooter.position.y, target.position.x - shooter.position.x);

          const shooterCtx = getUnitCtx(shooter);
          const targetCtx = getUnitCtx(target);
          const shooterAlliesAlive = (shooter.side === 'attack' ? atkUnits : defUnits).filter((u) => u.alive).length;
          const shooterEnemiesAlive = enemies.length;
          const inTradeWindow = t - lastKillSec <= 2.5 && lastKillSide !== shooter.side;

          const shooterMods = evaluateUnitLiveModifiers(shooter.effectState, shooterCtx, {
            aliveAllies: shooterAlliesAlive,
            aliveEnemies: shooterEnemiesAlive,
            roundKills: shooter.roundKills,
            totalRoundKills,
            isOpeningContact: totalRoundKills === 0,
            isEcoOrHalf: shooter.gun < 2,
            isComboWindow: t - lastAbilitySecBySide[shooter.side] <= 3.0,
            isTradeWindow: inTradeWindow,
            isAmbushRole: shooter.role === 'lurk' || shooter.role === 'flank' || shooter.role === 'trap',
            hasRecentInfo: defRotatedToSite !== null || target.reconRevealedUntilSec > t,
            holdTicks: shooter.holdTicks,
            enemySuppressed: suppressedSide === shooter.side,
          });

          const targetMods = evaluateUnitLiveModifiers(target.effectState, targetCtx, {
            aliveAllies: shooterEnemiesAlive,
            aliveEnemies: shooterAlliesAlive,
            roundKills: target.roundKills,
            totalRoundKills,
            isOpeningContact: totalRoundKills === 0,
            isEcoOrHalf: target.gun < 2,
            isComboWindow: t - lastAbilitySecBySide[target.side] <= 3.0,
            isTradeWindow: t - lastKillSec <= 2.5 && lastKillSide !== target.side,
            isAmbushRole: target.role === 'lurk' || target.role === 'flank' || target.role === 'trap',
            hasRecentInfo: true,
            holdTicks: target.holdTicks,
            enemySuppressed: suppressedSide === target.side,
          });

          // Announce & apply side effects for BOTH shooter AND target!
          processTriggeredEffects(shooter, target.side, shooterMods);
          processTriggeredEffects(target, shooter.side, targetMods);

          // Gunfire hit probability & headshot model (AIM double-counting removed; SEN & SYN fully wired!)
          const effectiveGun = shooterMods.ecoAsRifle ? 2 : shooter.gun;
          const gunBase = effectiveGun === 2 ? 0.44 : effectiveGun === 1 ? 0.34 : 0.25;
          const distFactor = 1 / (1 + bestDist / 620);
          let aimDiff = shooterMods.aim - targetMods.aim;
          if (shooterMods.rushAimDouble && totalRoundKills === 0) aimDiff *= 1.8;

          const senDiff = shooterMods.sen - targetMods.sen;
          const synEffective = shatteredSynSide === shooter.side ? 50 : shooterMods.syn;
          const targetSynEffective = shatteredSynSide === target.side ? 50 : targetMods.syn;
          const synDiff = synEffective - targetSynEffective;
          const blindPenalty = shooter.flashUntilSec > t ? -0.25 : 0;
          const stunPenalty = shooter.stunUntilSec > t ? -0.14 : 0;
          const targetDashPenalty = target.dashDodgeUntilSec > t ? -0.10 : 0;
          const reconBonus = target.reconRevealedUntilSec > t ? 0.07 : 0;
          const aimBuffBonus = shooter.aimBuffUntilSec > t ? 0.07 : 0;
          const holdBonus = shooter.holdTicks >= 2 ? (shooter.side === 'defense' && !spikePlanted ? 0.028 : 0.036) : 0;
          const defRetakeBonus =
            spikePlanted && shooter.side === 'defense'
              ? retakingDefCount >= 2
                ? defIntent.family === 'retake'
                  ? 0.055
                  : 0.04
                : defIntent.family === 'retake'
                  ? 0.025
                  : 0
              : 0;
          const preAimBonus =
            shooter.holdTicks >= 1 || totalRoundKills === 0
              ? clamp(senDiff * 0.0007, -0.018, 0.018)
              : 0;
          const tradeBonus = inTradeWindow
            ? clamp(0.025 + (synEffective + shooterMods.sen - 140) * 0.0007, 0.005, 0.07)
            : 0;
          const movePenalty = shooter.moveTarget ? -0.015 : 0;
          const mentalityMod = shooterMods.immuneNegative ? Math.max(0, shooter.mentality) * 0.05 : shooter.mentality * 0.05;
          const comboBonus = shooterMods.comboGuaranteed ? 0.11 : 0;
          const leoUnit = leoUnitId ? unitById.get(leoUnitId) : null;
          const leoTeammateBonus =
            leoComboSide === shooter.side &&
            leoUnit &&
            leoUnit.id !== shooter.id &&
            leoUnit.alive &&
            distance2D(shooter.position, leoUnit.position) <= 280
              ? 0.055
              : 0;
          const ambushBonus = shooterMods.ambushLocked ? 0.10 : 0;
          const rushWinBonus = shooterMods.rushForceWin ? 0.08 : 0;
          const antiRushBonus = shooterMods.antiRushFlip ? 0.10 : 0;
          const targetPlantingBonus = target.planting ? 0.14 : 0;

          // Realistic 1vN clutch pressure penalty (Meteor's clutch-halve-penalty halves it!)
          const isClutch = shooterAlliesAlive === 1 && shooterEnemiesAlive >= 2;
          const rawClutchPenalty = isClutch ? -(shooterEnemiesAlive - 1) * 0.032 : 0;
          const clutchPenalty = shooterMods.halveClutchPenalty ? rawClutchPenalty * 0.5 : rawClutchPenalty;

          const isEntry = totalRoundKills === 0 || shooter.role === 'entry';
          let keyEventMod = 0;
          if (isEntry || isClutch) {
            const popChance = shooter.inPool ? 0.045 : 0.015;
            const whiffChance = shooter.inPool ? 0.02 : 0.075;
            const roll = rng.next();
            if (roll < popChance) {
              keyEventMod = 0.14;
              emit(t, 'pop_off', { unitId: shooter.id, unit: shooter.card.name, side: shooter.side, entry: isEntry });
            } else if (roll < popChance + whiffChance) {
              keyEventMod = -0.14;
              emit(t, 'whiff', { unitId: shooter.id, unit: shooter.card.name, side: shooter.side, entry: isEntry });
            }
          }

          const hitProb = clamp(
            (gunBase +
              (shooterMods.aim - 70) * 0.0018 +
              aimDiff * 0.0008 +
              (synEffective - 70) * 0.0020 +
              synDiff * 0.0010 +
              (shooterMods.sen - 70) * 0.0014 +
              senDiff * 0.0009 +
              preAimBonus +
              holdBonus +
              defRetakeBonus +
              tradeBonus +
              movePenalty +
              blindPenalty +
              stunPenalty +
              targetDashPenalty +
              reconBonus +
              aimBuffBonus +
              mentalityMod +
              comboBonus +
              leoTeammateBonus +
              ambushBonus +
              rushWinBonus +
              antiRushBonus +
              targetPlantingBonus +
              clutchPenalty +
              keyEventMod) *
              distFactor,
            0.08,
            0.88
          );

          // Two-roll advantage for secondChance / rush-double-entry
          let hit = rng.next() < hitProb;
          if (!hit && (shooterMods.secondChance || (shooterMods.doubleEntryRoll && isEntry))) {
            hit = rng.next() < hitProb;
          }

          // Consistent fire cadence (avoids discrete 0.5s tick-boundary cliff)
          shooter.nextFireSec = t + (effectiveGun === 2 ? 0.5 : 0.55);

          if (!hit) {
            emit(t, 'shot', {
              fromId: shooter.id,
              toId: target.id,
              side: shooter.side,
              x1: Math.round(shooter.position.x),
              y1: Math.round(shooter.position.y),
              x2: Math.round(target.position.x),
              y2: Math.round(target.position.y),
              hit: false,
              damage: 0,
            });
            continue;
          }

          const hsProb = clamp(0.18 + (shooterMods.aim - 65) * 0.0055 + (shooter.holdTicks >= 2 ? 0.08 : 0), 0.10, 0.54);
          const headshot = rng.next() < hsProb;
          const rawDamage =
            effectiveGun === 2 ? (headshot ? 160 : 42) : effectiveGun === 1 ? (headshot ? 95 : 28) : headshot ? 82 : 24;
          const actualDamage = Math.min(target.hp, rawDamage);
          target.hp -= actualDamage;
          target.damagedBy.set(shooter.id, (target.damagedBy.get(shooter.id) ?? 0) + actualDamage);

          emit(t, 'shot', {
            fromId: shooter.id,
            toId: target.id,
            side: shooter.side,
            x1: Math.round(shooter.position.x),
            y1: Math.round(shooter.position.y),
            x2: Math.round(target.position.x),
            y2: Math.round(target.position.y),
            hit: true,
            headshot,
            damage: actualDamage,
            victimHp: Math.max(0, target.hp),
          });

          if (target.hp <= 0) {
            handleUnitDeath(target, shooter, {
              headshot,
              killerSide: shooter.side,
            });
            // CHICHOO duel-chain: faster follow-up acquisition after each 1vN kill
            if (shooterMods.duelChain) {
              shooter.nextFireSec = t + 0.25;
            }
          }
        }
      }

      // Update scores, economy rewards, loss streaks, form, and timeout burst countdown
      const homeWon = (homeSide === 'attack' && winner === 'atk') || (homeSide === 'defense' && winner === 'def');
      if (homeWon) {
        this.scoreHome++;
        homeLossStreak = 0;
        awayLossStreak++;
        homeStateForm = clamp(50 + 0.9 * (homeStateForm - 50) + 2.5);
        awayStateForm = clamp(50 + 0.9 * (awayStateForm - 50) - 2.5);
      } else {
        this.scoreAway++;
        awayLossStreak = 0;
        homeLossStreak++;
        homeStateForm = clamp(50 + 0.9 * (homeStateForm - 50) - 2.5);
        awayStateForm = clamp(50 + 0.9 * (awayStateForm - 50) + 2.5);
      }
      if (isPistol) {
        homeWonPistol = homeWon;
        awayWonPistol = !homeWon;
      }

      // Settle unit wallets
      const settleTeam = (units: SimUnit[], won: boolean, streak: number) => {
        for (const u of units) {
          const baseReward = won ? 3000 : 1900 + Math.min(2, Math.max(0, streak - 1)) * 500;
          const killReward = u.roundKills * 200;
          const objReward = (u === planterUnit ? 300 : 0) + (u === defuserUnit && won ? 300 : 0);
          const lossPlant = !won && spikePlanted && u.side === 'attack' ? 300 : 0;
          u.money = Math.min(9000, u.money + baseReward + killReward + objReward + lossPlant);
          u.savedGun = u.alive ? { gun: u.gun, armor: u.armor } : null;
          if (!won) u.mentality = clamp(u.mentality - 0.15, -1, 1);
          else u.mentality = clamp(u.mentality + 0.12, -1, 1);
        }
      };
      settleTeam(homeUnits, homeWon, homeLossStreak);
      settleTeam(awayUnits, !homeWon, awayLossStreak);

      // Decision attributions for transparent player feedback!
      if (rawMatchup >= 1.5 && homeWon) {
        attributions.push({
          id: `r${roundNum}:tactic-counter`,
          category: 'tactics',
          round: roundNum,
          title: '战术克制生效',
          detail: `我方【${homeTac.tacticName}】精准反制对手【${awayTac.tacticName}】`,
          impact: 'positive',
          deltaHint: `+${rawMatchup.toFixed(1)} 克制`,
        });
      }
      if (timeoutActive && homeWon) {
        const label = homeTimeoutCalledOnRound > 0 ? `第 ${homeTimeoutCalledOnRound} 分后` : '开局前';
        attributions.push({
          id: `r${roundNum}:timeout-burst`,
          category: 'timeout',
          round: roundNum,
          title: '暂停变阵奏效',
          detail: `${label}暂停调整后，【${homeTac.tacticName}】打穿对手防线`,
          impact: 'positive',
        });
      }
      const thrifty =
        (homeWon && homeBuy.plan === 'eco' && awayBuy.plan === 'full') ||
        (!homeWon && awayBuy.plan === 'eco' && homeBuy.plan === 'full');
      if (homeWon && usedHomeDirective === 'force' && homeBuy.plan === 'half' && awayBuy.plan === 'full') {
        attributions.push({
          id: `r${roundNum}:force-buy-win`,
          category: 'economy',
          round: roundNum,
          title: '强起赌赢！',
          detail: '暂停强起指令奏效，以半起火力翻盘对手长枪局',
          impact: 'positive',
        });
      }
      if (thrifty && homeWon) {
        attributions.push({
          id: `r${roundNum}:thrifty`,
          category: 'economy',
          round: roundNum,
          title: 'THRIFTY 经济局翻盘',
          detail: '低经济完成逆袭，重创对手经济链',
          impact: 'positive',
        });
      }

      if (this.timeoutBurstRoundsLeft > 0) this.timeoutBurstRoundsLeft--;

      // Standard win condition + defensive overtime hard cap at MAX_MATCH_ROUNDS
      const standardWin = Math.max(this.scoreHome, this.scoreAway) >= 13 && Math.abs(this.scoreHome - this.scoreAway) >= 2;
      const otHardCapReached = roundNum >= MAX_MATCH_ROUNDS && this.scoreHome !== this.scoreAway;
      this.matchOver = standardWin || otHardCapReached;

      const maxKills = Math.max(...allUnits.map((u) => u.roundKills));
      const keyRoundTag = isPistol
        ? '手枪局'
        : isOvertime
          ? '加时赛'
          : this.matchOver
            ? '决胜回合'
            : maxKills >= 4
              ? '四杀时刻'
              : thrifty
                ? '经济翻盘'
                : isMatchPoint
                  ? '赛点局'
                  : null;

      emit(t, 'round_end', {
        winner,
        homeWon,
        scoreHome: this.scoreHome,
        scoreAway: this.scoreAway,
        summary: winReason,
        thrifty,
      });

      const frame: RoundFrame = {
        round: roundNum,
        mapId: config.mapId,
        winner,
        homeWon,
        scoreHome: this.scoreHome,
        scoreAway: this.scoreAway,
        homeSide,
        homeTactic: homeTac.tactic,
        awayTactic: awayTac.tactic,
        homeTacticName: homeTac.tacticName,
        awayTacticName: awayTac.tacticName,
        tacticMatchup: rawMatchup,
        homeEconomyPlan: homeBuy.plan,
        awayEconomyPlan: awayBuy.plan,
        homeEconomyDirective: usedHomeDirective,
        homeAvgMoney: homeBuy.avgMoney,
        awayAvgMoney: awayBuy.avgMoney,
        expectedWinProb,
        ticks: Math.round(t * 100) / 100,
        summary: `${winReason}${fakePulled ? '（佯攻成功拉扯防线）' : ''}`,
        keyRoundTag,
        thrifty,
        timeoutActive,
        attributions,
        events,
      };

      // Reset economy directive AFTER recording actual directive in RoundFrame!
      if (this.homeEconomyDirective !== 'normal') this.homeEconomyDirective = 'normal';

      this.rounds.push(frame);
      return frame;
    },

    playToEnd(): RoundFrame[] {
      while (!this.matchOver) {
        this.stepRound();
      }
      return this.rounds;
    },
  };

  return session;
}

export function runSpatialMatch(config: SpatialMatchConfig): {
  scoreHome: number;
  scoreAway: number;
  homeWon: boolean;
  rounds: RoundFrame[];
} {
  const session = createSpatialMatchSession(config);
  const rounds = session.playToEnd();
  return {
    scoreHome: session.scoreHome,
    scoreAway: session.scoreAway,
    homeWon: session.scoreHome > session.scoreAway,
    rounds,
  };
}
