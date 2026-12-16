import fs from 'node:fs';
import path from 'node:path';
import {
  clamp,
  createRng,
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
  evaluateUnitLiveModifiers,
  initUnitEffectState,
  type RoundEffectContext,
  type UnitLiveEffectState,
} from './external-effects.ts';

interface AgentKitSpec {
  role: string;
  abilities?: Array<{ name?: string; kind: string; radius?: number; duration?: number }>;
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
  nextFireSec: number;
}

interface ActiveSmoke {
  x: number;
  y: number;
  radius: number;
  untilSec: number;
  ownerId: string;
}

interface ActiveMolly {
  x: number;
  y: number;
  radius: number;
  untilSec: number;
  ownerSide: Side;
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
  homePreMatchExpected?: number;
  homeSignatureMap?: boolean;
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
  isHalftimeWindow(): boolean;
  applyHomeTimeout(adjustment: TimeoutAdjustmentInput): boolean;
  applyHalftimeAdjustment(adjustment: TimeoutAdjustmentInput): void;
  stepRound(): RoundFrame;
  playToEnd(): RoundFrame[];
}

const TICK_SEC = 0.5;
const ROUND_LIMIT_SEC = 95;
const SPIKE_DETONATE_SEC = 45;
const DEFUSE_FULL_SEC = 7;
const DEFUSE_HALF_SEC = 3.5;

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
      u.money = 800;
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
    plan = avgMoney >= 4400 ? 'full' : 'eco';
  } else if (wonPrevPistol) {
    plan = 'half';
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
  timeoutBurst: boolean
): number {
  const mean3 = (t: TeamRosterInput) =>
    t.players.reduce((s, p) => {
      const b = t.seasonalBuffs?.[p.playerId];
      return s + 0.42 * (p.AIM + (b?.aimBonus ?? 0)) + 0.30 * (p.SYN + (b?.synBonus ?? 0)) + 0.28 * (p.SEN + (b?.senBonus ?? 0));
    }, 0) / 5;

  const cfg = FIVE_PILLAR_CONFIG;
  const pDiff = (mean3(home) - mean3(away)) * cfg.playerCompression;
  const tDiff =
    (home.team.羁绊 - away.team.羁绊) * cfg.bondWeight +
    (home.team.熟练 - away.team.熟练) * cfg.masteryWeight +
    (home.team.状态 - away.team.状态) * cfg.formWeight;
  const cDiff = (home.coach.战术 - away.coach.战术) * cfg.coachTacticsWeight;
  const mDiff =
    ((home.mapKnowledge[mapId] ?? 50) - (away.mapKnowledge[mapId] ?? 50)) * cfg.mapKnowledgeWeight +
    (homeFitDelta - awayFitDelta) * cfg.agentFitWeight;
  const clutchScale = clamp(1 + (home.coach.临场 - away.coach.临场) * cfg.coachClutchMatchupSlope, 0.7, 1.35);
  const tacDiff = tacticMatchup * cfg.tacticMatchupWeight * clutchScale + (timeoutBurst ? cfg.timeoutBurstBonus : 0);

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
  const keyTypes = new Set(['kill', 'plant', 'defuse_checkpoint', 'defuse', 'star_moment', 'round_end']);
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
        effectState: initUnitEffectState(card, team.seasonalBuffs?.[card.playerId]),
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
        nextFireSec: 0,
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

    isHalftimeWindow(): boolean {
      return !this.matchOver && this.rounds.length === 12;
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

      // AI halftime / adaptive timeout
      if ((roundNum === 13 || (awayLossStreak >= 3 && this.awayTimeoutsLeft > 0)) && this.rounds.length >= 3) {
        if (roundNum !== 13 && awayLossStreak >= 3) {
          this.awayTimeoutsLeft--;
          if (awayStateForm < 50) awayStateForm = clamp(awayStateForm + (50 - awayStateForm) * 0.3);
        }
        // AI reads home's recent most-used tactic on this side and promotes its counter
        const recentSameSide = this.rounds.slice(-4).filter((r) => r.homeSide === homeSide);
        if (recentSameSide.length > 0) {
          const lastHomeIdx = TACTIC_NAMES[homeSide].indexOf(recentSameSide[recentSameSide.length - 1]!.homeTacticName);
          if (lastHomeIdx >= 0) {
            let bestCounter = 0;
            let bestScore = -99;
            for (let j = 0; j < 5; j++) {
              const s = getTacticMatchup(awaySide, j, lastHomeIdx);
              if (s > bestScore) {
                bestScore = s;
                bestCounter = j;
              }
            }
            const cur = this.awayPriorities[awaySide].filter((x) => x !== bestCounter);
            this.awayPriorities[awaySide] = [bestCounter, ...cur] as [number, number, number, number, number];
          }
        }
      }

      // Economy phase (wired to Coach Economy Directive!)
      const homeDesperate = this.scoreAway >= 11 && this.scoreAway > this.scoreHome;
      const awayDesperate = this.scoreHome >= 11 && this.scoreHome > this.scoreAway;
      const homeBuy = buyTeamLoadout(
        homeUnits,
        isPistol,
        (roundNum === 2 || roundNum === 14) && homeWonPistol,
        homeDesperate,
        this.homeEconomyDirective,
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
      const homeTac = selectRoundTactic(homeSide, this.homePriorities[homeSide], rng, {
        economyPlan: homeBuy.plan,
        timeoutBurstActive: timeoutActive,
      });
      const awayTac = selectRoundTactic(awaySide, this.awayPriorities[awaySide], rng, {
        economyPlan: awayBuy.plan,
        timeoutBurstActive: false,
      });

      const rawMatchup = getTacticMatchup(homeSide, homeTac.tacticIndex, awayTac.tacticIndex);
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
        timeoutActive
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

      // Place units at initial tactical positions
      const placeTeam = (units: SimUnit[], side: Side, intent: TacticalIntent) => {
        for (let i = 0; i < units.length; i++) {
          const u = units[i]!;
          u.side = side;
          u.alive = true;
          u.roundKills = 0;
          u.holdTicks = 0;
          u.flashUntilSec = -1;
          u.nextFireSec = 0;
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
        homeEconomyDirective: this.homeEconomyDirective,
      });

      const allUnits = [...homeUnits, ...awayUnits];
      emit(0, 'round_start', {
        units: allUnits.map((u) => ({
          id: u.id,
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

      const buildCtx = (slot: 'home' | 'away'): RoundEffectContext => {
        const isHome = slot === 'home';
        const team = isHome ? config.home : config.away;
        const side = isHome ? homeSide : awaySide;
        const ownTac = isHome ? homeTac : awayTac;
        const oppTac = isHome ? awayTac : homeTac;
        const matchup = isHome ? rawMatchup : -rawMatchup;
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
        };
      };

      const homeCtx = buildCtx('home');
      const awayCtx = buildCtx('away');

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
      let lastAbilitySecBySide: Record<Side, number> = { attack: -10, defense: -10 };
      let suppressedSide: Side | null = null;
      let shatteredSynSide: Side | null = null;
      let winner: 'atk' | 'def' = 'def';
      let winReason = '防守方守住时间';

      const announcedEffects = new Set<string>();
      const startMove = (u: SimUnit, targetNode: string, rotating: boolean, walk: boolean) => {
        const pathNodes = map.getShortestPath(u.node, targetNode);
        const nextNode = pathNodes[1] ?? targetNode;
        const post = map.pickPost(nextNode, Number(u.id.split(':')[1] ?? 0));
        const dist = distance2D(u.position, post);
        const speed = walk ? map.data.navigationSpeed.walk : map.data.navigationSpeed.run;
        // BUGFIX #1: Compute base duration from navigationSpeed FIRST, THEN apply rotation/IGL speedup!
        let duration = Math.max(0.5, dist / Math.max(15, speed));
        if (rotating) {
          const teamUnits = u.teamSlot === 'home' ? homeUnits : awayUnits;
          const iglAlive = teamUnits.some((m) => m.alive && m.isIgl);
          const synMult = 1 - clamp(u.card.SYN, 30, 100) * 0.0018;
          const iglMult = iglAlive ? 0.86 : 1.08; // Activated IGL rotation bonus / death penalty!
          const knifeOutMult = u.side === 'defense' ? 0.82 : 0.88; // Knife-out rotation sprint
          duration = Math.max(0.4, duration * synMult * iglMult * knifeOutMult);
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

      const checkAbilityCast = (u: SimUnit, targetPos: Point2D, modsSyn: number, allowLongRange = false) => {
        if (u.utilsLeft <= 0) return;
        const distToTarget = distance2D(u.position, targetPos);
        const role = getAgentRole(u.agent);
        const maxRange = allowLongRange || role === 'controller' ? 380 : 250;
        if (distToTarget > maxRange) return;
        const kit = kits[u.agent];
        const sigMult = u.isSignature ? 1.15 : 1.0;
        const fumbleChance = u.inPool ? 0.02 : 0.07;
        if (rng.next() < fumbleChance) {
          u.utilsLeft--;
          emit(t, 'ability_fumble', { unitId: u.id, unit: u.card.name, side: u.side, agent: u.agent });
          return;
        }
        u.utilsLeft--;
        lastAbilitySecBySide[u.side] = t;
        const abilityName = kit?.abilities?.[0]?.name ?? `${u.agent}技能`;

        // Sound cue from attacker utility triggers only when attackers are already inside site range (prevents instant 5-man pre-stack on compact maps)
        if (u.side === 'attack' && !defRotatedToSite && atkIntent.family !== 'fake' && t >= atkIntent.commitSec + 3) {
          defRotatedToSite = atkIntent.targetSite;
        }

        if (role === 'controller') {
          const radius = Math.round(36 * sigMult);
          const duration = Math.round(13 * sigMult);
          smokes.push({ x: targetPos.x, y: targetPos.y, radius, untilSec: t + duration, ownerId: u.id });
          emit(t, 'smoke', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
            x: Math.round(targetPos.x),
            y: Math.round(targetPos.y),
            radius,
            duration,
          });
        } else if (role === 'initiator') {
          const flashSuccess = clamp(0.42 + (modsSyn - 50) * 0.006, 0.25, 0.82) * sigMult;
          const enemies = (u.side === 'attack' ? defUnits : atkUnits).filter(
            (e) => e.alive && distance2D(e.position, targetPos) <= 170
          );
          let blinded = 0;
          for (const e of enemies) {
            if (rng.next() < flashSuccess) {
              e.flashUntilSec = Math.max(e.flashUntilSec, t + 2.0 * sigMult);
              blinded++;
            }
          }
          emit(t, 'flash', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
            x: Math.round(targetPos.x),
            y: Math.round(targetPos.y),
            hits: blinded,
          });
        } else if (role === 'sentinel' || role === 'duelist') {
          const radius = Math.round(28 * sigMult);
          mollies.push({ x: targetPos.x, y: targetPos.y, radius, untilSec: t + 4.5, ownerSide: u.side });
          emit(t, 'molly', {
            unitId: u.id,
            unit: u.card.name,
            side: u.side,
            ability: abilityName,
            x: Math.round(targetPos.x),
            y: Math.round(targetPos.y),
            radius,
          });
        }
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
        if (aliveDef.length === 0 && !spikePlanted) {
          winner = 'atk';
          winReason = '进攻方全歼防守方';
          break;
        }
        if (spikePlanted && t - spikePlantSec >= SPIKE_DETONATE_SEC) {
          winner = 'atk';
          winReason = '爆能器引爆成功';
          break;
        }

        // Advance active unit movement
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
          // Molly tick damage (realistic stall/chip damage)
          for (const m of mollies) {
            if (!u.alive) break;
            if (m.ownerSide !== u.side && distance2D(u.position, m) <= m.radius) {
              u.hp -= 6;
              if (u.hp <= 0) {
                u.hp = 0;
                u.alive = false;
                totalRoundKills++;
                emit(t, 'kill', {
                  killerId: 'molly',
                  killer: '区域技能',
                  victimId: u.id,
                  victim: u.card.name,
                  side: m.ownerSide,
                  headshot: false,
                  x: Math.round(u.position.x),
                  y: Math.round(u.position.y),
                });
                break;
              }
            }
          }
        }

        // BUGFIX #2: `fake` tactic generates decoy noise/utility on fakeSite; defender IGL + SEN rolls fake_read vs fake_pulled!
        if (atkIntent.family === 'fake' && !fakeTriggered && t >= atkIntent.contactSec && atkIntent.fakeSite) {
          fakeTriggered = true;
          const decoy = aliveAtk.find((u) => u.role === 'decoy');
          if (decoy) {
            const fakePt = getPlantPoint(map, atkIntent.fakeSite);
            checkAbilityCast(decoy, fakePt, decoy.card.SYN, true);
            const defIgl = aliveDef.find((u) => u.isIgl);
            const bestDefSen = Math.max(...aliveDef.map((u) => u.card.SEN), 50);
            const readChance = clamp(0.28 + (bestDefSen - 50) * 0.006 + (defIgl ? 0.16 : -0.08), 0.12, 0.78);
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
              // Pull 2 flex defenders toward fakeSite!
              const targetNode = map.getSiteNode(atkIntent.fakeSite);
              let pulled = 0;
              for (const d of aliveDef) {
                if (pulled >= 2) break;
                if (d.node !== targetNode) {
                  startMove(d, targetNode, true, false);
                  pulled++;
                }
              }
            }
          }
        }

        // Movement progression along attack / defense routes
        for (const u of aliveAtk) {
          if (u.moveTarget) continue;
          if (spikeDroppedPos && !spikePlanted && !aliveAtk.some((a) => a.hasSpike)) {
            const nearest = aliveAtk.slice().sort((a, b) => distance2D(a.position, spikeDroppedPos!) - distance2D(b.position, spikeDroppedPos!))[0];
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
                checkAbilityCast(u, getPlantPoint(map, atkIntent.targetSite), u.card.SYN);
              }
              startMove(u, desiredNode, false, atkIntent.walkApproach && t < atkIntent.commitSec);
            } else if (u.hasSpike && u.node === targetSiteNode && t >= atkIntent.commitSec) {
              // Plant spike when site is clear or contested by at most 1 defender
              const closeDef = aliveDef.filter((d) => d.node === targetSiteNode || distance2D(d.position, u.position) < 95);
              if (closeDef.length === 0 || (closeDef.length === 1 && t >= atkIntent.commitSec + 10)) {
                spikePlanted = true;
                spikePlantSec = t;
                spikeSite = atkIntent.targetSite;
                spikePos = { x: u.position.x, y: u.position.y };
                u.hasSpike = false;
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
            } else if (!u.hasSpike && u.node !== targetSiteNode && t >= atkIntent.commitSec + 6 && u.role !== 'lurk') {
              startMove(u, targetSiteNode, true, false);
            }
          } else if (spikePlanted && u.node !== map.getSiteNode(spikeSite) && u.role !== 'lurk') {
            // Post-plant attackers collapse to defend the planted site
            startMove(u, map.getSiteNode(spikeSite), true, false);
          }
        }

        // Defense movement: push/flank early routes, defensive stall utility, or rotate on plant / contact
        for (const d of aliveDef) {
          if (d.moveTarget) continue;
          // Pre-plant site anchors use defensive stall utility when attackers push their site
          if (!spikePlanted && d.utilsLeft > 0) {
            const nearbyAtk = aliveAtk.find((a) => distance2D(a.position, d.position) <= 220);
            if (nearbyAtk && rng.next() < defIntent.utilPosture * 0.45) {
              checkAbilityCast(d, nearbyAtk.position, d.card.SYN);
            }
          }
          if (!spikePlanted && (d.role === 'push' || d.role === 'flank') && t >= defIntent.contactSec && d.routeIdx < d.route.length - 1) {
            d.routeIdx++;
            startMove(d, d.route[d.routeIdx]!, false, d.role === 'flank');
            continue;
          }
          // Rotate to planted site (or confirmed contact site)
          const siteNode = defRotatedToSite ? map.getSiteNode(defRotatedToSite) : null;
          if (spikePlanted) {
            // Save directive check when severely outnumbered post-plant (1v4 or 1v5)
            const defIsHome = d.teamSlot === 'home';
            const wantsSave =
              (defIsHome && this.homeEconomyDirective === 'save' && aliveDef.length === 1 && aliveAtk.length >= 3) ||
              (aliveDef.length === 1 && aliveAtk.length >= 4 && d.gun === 2);
            if (wantsSave) continue;

            const plantSiteNode = map.getSiteNode(spikeSite);
            if (d.node !== plantSiteNode) {
              if (d.utilsLeft > 0 && defIntent.retakeUtilityReserve && rng.next() < 0.5) {
                checkAbilityCast(d, spikePos, d.card.SYN);
              }
              startMove(d, plantSiteNode, true, false);
            } else if (aliveAtk.length === 0) {
              // Cleared attackers → physically move to spike & defuse
              if (distance2D(d.position, spikePos) > 18) {
                d.moveTarget = { ...spikePos };
                d.moveTotalSec = Math.max(0.5, distance2D(d.position, spikePos) / map.data.navigationSpeed.run);
                d.moveLeftSec = d.moveTotalSec;
              } else if (!defuserId || defuserId === d.id) {
                defuserId = d.id;
                defuserUnit = d;
                defuseProgress += TICK_SEC;
                if (!defuseCheckpointHit && defuseProgress >= DEFUSE_HALF_SEC) {
                  defuseCheckpointHit = true;
                  emit(t, 'defuse_checkpoint', { unitId: d.id, unit: d.card.name, site: spikeSite });
                }
                if (defuseProgress >= DEFUSE_FULL_SEC) {
                  winner = 'def';
                  winReason = `${d.card.name} 完成拆除爆能器`;
                  emit(t, 'defuse', { unitId: d.id, unit: d.card.name, site: spikeSite });
                  break;
                }
              }
            }
          } else if (siteNode && d.node !== siteNode) {
            startMove(d, siteNode, true, false);
          }
        }
        if (winner === 'def' && defuseProgress >= DEFUSE_FULL_SEC) break;

        // Engagement & Combat Resolution (fair randomized unit order to avoid side-traversal bias!)
        const actors = rng.shuffle(allUnits.filter((u) => u.alive));
        const geomState = { doors, smokes };

        for (const shooter of actors) {
          if (!shooter.alive || t < shooter.nextFireSec) continue;
          const enemies = (shooter.side === 'attack' ? defUnits : atkUnits).filter((e) => e.alive);
          if (enemies.length === 0) continue;

          // Find closest visible enemy via prebaked sparse visibility + dynamic geometry
          let target: SimUnit | null = null;
          let bestDist = Infinity;
          for (const enemy of enemies) {
            const d = distance2D(shooter.position, enemy.position);
            if (d > 520) continue;
            const stationary = !shooter.moveTarget && !enemy.moveTarget && smokes.length === 0;
            const sameNodeCqc = shooter.node === enemy.node && smokes.length === 0;
            const vis = sameNodeCqc
              ? 1
              : stationary
                ? map.getStaticVisibility(shooter.post.id, enemy.post.id) || (d < 135 ? 0.67 : 0)
                : map.geometry.visibleFraction(shooter.position, enemy.position, geomState) || (d < 110 && smokes.length === 0 ? 0.5 : 0);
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

          shooter.facingRad = Math.atan2(target.position.y - shooter.position.y, target.position.x - shooter.position.x);

          const shooterCtx = shooter.teamSlot === 'home' ? homeCtx : awayCtx;
          const targetCtx = target.teamSlot === 'home' ? homeCtx : awayCtx;
          const shooterAlliesAlive = (shooter.side === 'attack' ? atkUnits : defUnits).filter((u) => u.alive).length;
          const shooterEnemiesAlive = enemies.length;

          const shooterMods = evaluateUnitLiveModifiers(
            shooter.effectState,
            shooterCtx,
            {
              aliveAllies: shooterAlliesAlive,
              aliveEnemies: shooterEnemiesAlive,
              roundKills: shooter.roundKills,
              totalRoundKills,
              isOpeningContact: totalRoundKills === 0,
              isEcoOrHalf: shooter.gun < 2,
              isComboWindow: t - lastAbilitySecBySide[shooter.side] <= 3.0,
              isTradeWindow: t - lastKillSec <= 2.5 && lastKillSide !== shooter.side,
              isAmbushRole: shooter.role === 'lurk' || shooter.role === 'flank' || shooter.role === 'trap',
              hasRecentInfo: defRotatedToSite !== null,
              holdTicks: shooter.holdTicks,
              enemySuppressed: suppressedSide === shooter.side,
            }
          );

          const targetMods = evaluateUnitLiveModifiers(
            target.effectState,
            targetCtx,
            {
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
            }
          );

          // Announce triggered traits & diamond star moments
          if (shooterMods.triggeredMoment) {
            const key = `m:${shooter.id}:${shooterMods.triggeredMoment}`;
            if (!announcedEffects.has(key)) {
              announcedEffects.add(key);
              emit(t, 'star_moment', {
                unitId: shooter.id,
                unit: shooter.card.name,
                side: shooter.side,
                name: shooterMods.triggeredMoment,
              });
              if (shooter.effectState.momentRule?.kind === 'event-lock') {
                suppressedSide = target.side;
              }
              if (shooter.effectState.momentRule?.kind === 'rush-shatter-syn') {
                shatteredSynSide = target.side;
              }
              if (shooter.teamSlot === 'home') {
                attributions.push({
                  id: `r${roundNum}:moment:${shooter.id}`,
                  category: 'card_effect',
                  round: roundNum,
                  title: `明星时刻 · ${shooterMods.triggeredMoment}`,
                  detail: `${shooter.card.name} 点燃专属明星时刻`,
                  impact: 'positive',
                });
              }
            }
          }
          for (const tr of shooterMods.triggeredTraits) {
            const key = `t:${shooter.id}:${tr}`;
            if (!announcedEffects.has(key)) {
              announcedEffects.add(key);
              emit(t, 'card_trait', { unitId: shooter.id, unit: shooter.card.name, side: shooter.side, name: tr });
            }
          }

          // Gunfire hit probability & headshot model
          const effectiveGun = shooterMods.ecoAsRifle ? 2 : shooter.gun;
          const gunBase = effectiveGun === 2 ? 0.44 : effectiveGun === 1 ? 0.34 : 0.25;
          const distFactor = 1 / (1 + bestDist / 620);
          let aimDiff = shooterMods.aim - targetMods.aim;
          if (shooterMods.rushAimDouble && totalRoundKills === 0) aimDiff *= 1.8;

          const synEffective = shatteredSynSide === shooter.side ? 50 : shooterMods.syn;
          const blindPenalty = shooter.flashUntilSec > t ? -0.26 : 0;
          const holdBonus = shooter.holdTicks >= 2 ? (shooter.side === 'defense' && !spikePlanted ? 0.03 : 0.035) : 0;
          const defRetakeBonus = 0;
          const movePenalty = shooter.moveTarget ? -0.015 : 0;
          const mentalityMod = shooterMods.immuneNegative ? Math.max(0, shooter.mentality) * 0.05 : shooter.mentality * 0.05;
          const comboBonus = shooterMods.comboGuaranteed ? 0.12 : 0;
          const ambushBonus = shooterMods.ambushLocked ? 0.11 : 0;
          const rushWinBonus = shooterMods.rushForceWin ? 0.09 : 0;
          const antiRushBonus = shooterMods.antiRushFlip ? 0.11 : 0;

          // BUGFIX #3: Entry / first-contact shots pass entry=true so pop_off and whiff genuinely fire!
          const isEntry = totalRoundKills === 0 || shooter.role === 'entry';
          const isClutch = shooterAlliesAlive === 1 && shooterEnemiesAlive >= 2;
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

          let hitProb = clamp(
            (gunBase +
              (shooterMods.aim - 70) * 0.0042 +
              aimDiff * 0.0022 +
              (synEffective - 70) * 0.0018 +
              holdBonus +
              defRetakeBonus +
              movePenalty +
              blindPenalty +
              mentalityMod +
              comboBonus +
              ambushBonus +
              rushWinBonus +
              antiRushBonus +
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

          shooter.nextFireSec = t + (effectiveGun === 2 ? 0.5 : 0.55);

          emit(t, 'shot', {
            fromId: shooter.id,
            toId: target.id,
            side: shooter.side,
            x1: Math.round(shooter.position.x),
            y1: Math.round(shooter.position.y),
            x2: Math.round(target.position.x),
            y2: Math.round(target.position.y),
            hit,
          });

          if (!hit) continue;

          const hsProb = clamp(0.18 + (shooterMods.aim - 65) * 0.006 + (shooter.holdTicks >= 2 ? 0.08 : 0), 0.10, 0.54);
          const headshot = rng.next() < hsProb;
          const damage = effectiveGun === 2 ? (headshot ? 160 : 42) : effectiveGun === 1 ? (headshot ? 95 : 28) : headshot ? 82 : 24;
          target.hp -= damage;

          if (target.hp <= 0) {
            target.alive = false;
            shooter.roundKills++;
            shooter.ultPoints = Math.min(7, shooter.ultPoints + 1);
            shooter.mentality = clamp(shooter.mentality + 0.18, -1, 1);
            shooter.effectState.killRampStacks++;
            totalRoundKills++;
            lastKillSec = t;
            lastKillSide = shooter.side;

            // Check Sato death-revenge trigger on first death
            if (!firstDeathHandled) {
              firstDeathHandled = true;
              if (target.effectState.momentRule?.kind === 'death-revenge' && !target.effectState.momentUsed) {
                target.effectState.revengeNextRound = true;
              }
            }

            emit(t, 'kill', {
              killerId: shooter.id,
              killer: shooter.card.name,
              killerAgent: shooter.agent,
              victimId: target.id,
              victim: target.card.name,
              victimAgent: target.agent,
              side: shooter.side,
              headshot,
              opening: totalRoundKills === 1,
              x: Math.round(target.position.x),
              y: Math.round(target.position.y),
            });

            // Drop spike if carrier died
            if (target.hasSpike && !spikePlanted) {
              target.hasSpike = false;
              spikeDroppedPos = { x: target.position.x, y: target.position.y };
              emit(t, 'spike_drop', {
                unitId: target.id,
                unit: target.card.name,
                x: Math.round(target.position.x),
                y: Math.round(target.position.y),
              });
            }

            // Interrupt defuse if defuser died
            if (defuserId === target.id) {
              defuserId = null;
              defuseProgress = defuseCheckpointHit ? DEFUSE_HALF_SEC : 0;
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
        attributions.push({
          id: `r${roundNum}:timeout-burst`,
          category: 'timeout',
          round: roundNum,
          title: '暂停变阵奏效',
          detail: `第 ${homeTimeoutCalledOnRound} 分暂停调整后，【${homeTac.tacticName}】打穿对手防线`,
          impact: 'positive',
        });
      }
      const thrifty =
        (homeWon && homeBuy.plan === 'eco' && awayBuy.plan === 'full') ||
        (!homeWon && awayBuy.plan === 'eco' && homeBuy.plan === 'full');
      if (homeWon && this.homeEconomyDirective === 'force' && homeBuy.plan === 'half' && awayBuy.plan === 'full') {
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
      if (this.homeEconomyDirective !== 'normal') this.homeEconomyDirective = 'normal';

      this.matchOver = Math.max(this.scoreHome, this.scoreAway) >= 13 && Math.abs(this.scoreHome - this.scoreAway) >= 2;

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
        homeEconomyDirective: this.homeEconomyDirective,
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
