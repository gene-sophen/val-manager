import {
  clamp,
  FIVE_PILLAR_CONFIG,
  resolveCardEffect,
  type DiamondMomentRule,
  type GoldTraitRule,
  type PlayerCard,
  type SeasonalPlayerBuff,
  type Side,
  type TacticKey,
  type TeamStats,
  type CoachStats,
} from '@val-manager/shared';

export interface SpatialUnitModifiers {
  aim: number;
  syn: number;
  sen: number;
  secondChance: boolean;
  duelChain: boolean;
  ecoAsRifle: boolean;
  doubleEntryRoll: boolean;
  rushAimDouble: boolean;
  immuneNegative: boolean;
  comboGuaranteed: boolean;
  ambushLocked: boolean;
  halveClutchPenalty: boolean;
  antiRushFlip: boolean;
  rushForceWin: boolean;
  triggeredTraits: string[];
  triggeredMoment: string | null;
}

export interface NextMatchPlayerBuff {
  aimBonus?: number;
  synBonus?: number;
  senBonus?: number;
}

export interface RoundEffectContext {
  roundNumber: number;
  isSecondHalf: boolean;
  isMatchPoint: boolean;
  scoreGap: number;
  lossStreak: number;
  enemyStronger: boolean;
  ownSide: Side;
  ownTactic: TacticKey;
  oppTactic: TacticKey;
  tacticMatchup: number;
  tacticProficiency: number;
  timeoutBurstActive: boolean;
  agentFitDelta: number;
  mapKnowledge: number;
  team: TeamStats;
  coach: CoachStats;
  /** Optional team-wide live buffs (e.g. Spring rally, Dambi rush, brawk counter, preference read penalty) */
  teamAimBonus?: number;
  teamSynBonus?: number;
  teamSenBonus?: number;
}

export interface UnitLiveEffectState {
  card: PlayerCard;
  seasonalBuff?: SeasonalPlayerBuff;
  nextMatchBuff?: NextMatchPlayerBuff;
  traitRule: GoldTraitRule | null;
  momentRule: DiamondMomentRule | null;
  momentUsed: boolean;
  momentRound: number | null;
  momentKillsAtTrigger: number;
  rallyActive: boolean;
  revengeNextRound: boolean;
  killRampStacks: number;
  giantKillerUntilRound: number;
}

export function initUnitEffectState(
  card: PlayerCard,
  seasonalBuff?: SeasonalPlayerBuff,
  nextMatchBuff?: NextMatchPlayerBuff
): UnitLiveEffectState {
  const resolved = resolveCardEffect(card);
  return {
    card,
    seasonalBuff,
    nextMatchBuff,
    traitRule: resolved?.traitRule ?? null,
    momentRule: resolved?.momentRule ?? null,
    momentUsed: false,
    momentRound: null,
    momentKillsAtTrigger: 0,
    rallyActive: false,
    revengeNextRound: false,
    killRampStacks: 0,
    giantKillerUntilRound: -1,
  };
}

/**
 * Computes Five-Pillar calibrated base combat stats for a unit in the spatial engine.
 * Preserves authored card identity while ensuring Team, Coach, Map/Comp, and Tactics
 * each exert real, observable leverage aligned with the 5-pillar budget.
 */
export function computeCalibratedUnitBase(
  card: PlayerCard,
  seasonalBuff: SeasonalPlayerBuff | undefined,
  ctx: RoundEffectContext,
  nextMatchBuff?: NextMatchPlayerBuff
): { aim: number; syn: number; sen: number } {
  const sp = FIVE_PILLAR_CONFIG.spatial;
  const anchor = FIVE_PILLAR_CONFIG.playerAnchor;

  const rawAim = clamp(card.AIM + (seasonalBuff?.aimBonus ?? 0) + (nextMatchBuff?.aimBonus ?? 0));
  const rawSyn = clamp(card.SYN + (seasonalBuff?.synBonus ?? 0) + (nextMatchBuff?.synBonus ?? 0));
  const rawSen = clamp(card.SEN + (seasonalBuff?.senBonus ?? 0) + (nextMatchBuff?.senBonus ?? 0));

  // Gentle compression around 70 so 5-pillar balance holds without modifying authored card numbers
  const baseAim = anchor + (rawAim - anchor) * sp.playerSlope;
  const baseSyn = anchor + (rawSyn - anchor) * sp.playerSlope;
  const baseSen = anchor + (rawSen - anchor) * sp.playerSlope;

  const clutchMult = clamp(1 + (ctx.coach.临场 - 50) * 0.008, 0.72, 1.35);
  const effMatchup = ctx.tacticMatchup * clutchMult;
  const burst = ctx.timeoutBurstActive ? sp.timeoutBurstBonus : 0;

  const aim = clamp(
    baseAim +
      (ctx.team.状态 - 50) * sp.formAimCoef +
      ctx.agentFitDelta * 0.45 +
      (effMatchup > 0 ? effMatchup * 0.85 : effMatchup * 0.55) +
      burst * 0.4 +
      (ctx.teamAimBonus ?? 0)
  );

  const syn = clamp(
    baseSyn +
      (ctx.team.羁绊 - 40) * sp.bondSynCoef +
      (ctx.team.熟练 - 50) * sp.masterySynCoef +
      (ctx.coach.战术 - 50) * sp.coachTacticsSynCoef +
      (ctx.tacticProficiency - 50) * sp.tacticProfSynCoef +
      effMatchup * sp.tacticMatchupSynCoef +
      ctx.agentFitDelta * 0.55 +
      burst +
      (ctx.teamSynBonus ?? 0)
  );

  const sen = clamp(
    baseSen +
      (ctx.mapKnowledge - 50) * sp.mapSenCoef +
      (ctx.coach.战术 - 50) * sp.coachTacticsSenCoef +
      effMatchup * sp.tacticMatchupSenCoef +
      burst * 0.65 +
      (ctx.teamSenBonus ?? 0)
  );

  return { aim, syn, sen };
}

export interface LiveConditionSnapshot {
  aliveAllies: number;
  aliveEnemies: number;
  roundKills: number;
  totalRoundKills: number;
  isOpeningContact: boolean;
  isEcoOrHalf: boolean;
  isComboWindow: boolean;
  isTradeWindow: boolean;
  isAmbushRole: boolean;
  hasRecentInfo: boolean;
  holdTicks: number;
  enemySuppressed: boolean;
}

export function evaluateCondition(
  condition: string,
  ctx: RoundEffectContext,
  snap: LiveConditionSnapshot,
  unitState: UnitLiveEffectState
): boolean {
  switch (condition) {
    case 'opening':
      return snap.isOpeningContact && snap.totalRoundKills === 0;
    case 'rush':
      return ctx.ownSide === 'attack' && ctx.ownTactic === 'rush';
    case 'rush-first-kill':
      return ctx.ownSide === 'attack' && ctx.ownTactic === 'rush' && snap.roundKills >= 1 && snap.totalRoundKills <= 2;
    case 'def-vs-rush':
      return ctx.ownSide === 'defense' && ctx.oppTactic === 'rush';
    case 'multikill':
      return snap.roundKills >= 2;
    case 'match-point':
      return ctx.isMatchPoint;
    case 'clutch':
      return snap.aliveAllies <= 2 && snap.aliveEnemies >= snap.aliveAllies;
    case 'last-alive':
      return snap.aliveAllies === 1 && snap.aliveEnemies >= 2;
    case 'combo':
      return snap.isComboWindow;
    case 'trade':
      return snap.isTradeWindow;
    case 'loss-streak':
      return ctx.lossStreak >= 2;
    case 'loss-streak-3':
      return ctx.lossStreak >= 3;
    case 'ambush':
      return snap.isAmbushRole || snap.holdTicks >= 2;
    case 'defense':
      return ctx.ownSide === 'defense';
    case 'information':
      return snap.hasRecentInfo;
    case 'eco':
      return snap.isEcoOrHalf;
    case 'trailing-three':
      return ctx.scoreGap <= -3;
    case 'second-half-trailing':
      return ctx.isSecondHalf && ctx.scoreGap < 0;
    case 'stronger-opponent':
      return ctx.enemyStronger;
    case 'first-death-revenge':
      return unitState.revengeNextRound;
    case 'always-once':
      return true;
    default:
      return false;
  }
}

/**
 * Evaluates all 13 Gold Traits & 20 Diamond Star Moments for a unit at the current tick.
 */
export function evaluateUnitLiveModifiers(
  unitState: UnitLiveEffectState,
  ctx: RoundEffectContext,
  snap: LiveConditionSnapshot
): SpatialUnitModifiers {
  const base = computeCalibratedUnitBase(unitState.card, unitState.seasonalBuff, ctx, unitState.nextMatchBuff);
  const out: SpatialUnitModifiers = {
    aim: base.aim,
    syn: base.syn,
    sen: base.sen,
    secondChance: false,
    duelChain: false,
    ecoAsRifle: false,
    doubleEntryRoll: false,
    rushAimDouble: false,
    immuneNegative: false,
    comboGuaranteed: false,
    ambushLocked: false,
    halveClutchPenalty: false,
    antiRushFlip: false,
    rushForceWin: false,
    triggeredTraits: [],
    triggeredMoment: null,
  };

  if (snap.enemySuppressed) return out;

  // 1) Gold Trait (or Diamond's inherited trait)
  if (unitState.traitRule && evaluateCondition(unitState.traitRule.condition, ctx, snap, unitState)) {
    const b = unitState.traitRule.buff;
    if (b.aim) out.aim = clamp(out.aim + b.aim);
    if (b.syn) out.syn = clamp(out.syn + b.syn);
    if (b.sen) out.sen = clamp(out.sen + b.sen);
    out.triggeredTraits.push(unitState.traitRule.name);
  }

  // 2) Diamond Star Moment (at most 1 trigger per map)
  const m = unitState.momentRule;
  if (!m) return out;

  if (!unitState.momentUsed && evaluateCondition(m.condition, ctx, snap, unitState)) {
    unitState.momentUsed = true;
    unitState.momentRound = ctx.roundNumber;
    unitState.momentKillsAtTrigger = snap.roundKills;
    if (m.kind === 'rally') unitState.rallyActive = true;
    if (m.kind === 'giant-killer') unitState.giantKillerUntilRound = ctx.roundNumber + (m.rounds ?? 3) - 1;
    if (m.kind === 'death-revenge') unitState.revengeNextRound = false;
    out.triggeredMoment = m.moment;
  }

  const activeThisRound = unitState.momentUsed && unitState.momentRound === ctx.roundNumber;

  // Persistent multi-round diamond effects (applied once, never double-buffed on trigger round)
  if (m.kind === 'kill-ramp' && unitState.momentUsed) {
    const bonus = Math.min(m.cap ?? 10, unitState.killRampStacks * (m.aimPerKill ?? 2.5));
    out.aim = clamp(out.aim + bonus);
  }
  if (m.kind === 'giant-killer' && unitState.momentUsed && ctx.roundNumber <= unitState.giantKillerUntilRound) {
    if (m.buff?.aim) out.aim = clamp(out.aim + m.buff.aim);
    if (m.buff?.syn) out.syn = clamp(out.syn + m.buff.syn);
    if (m.buff?.sen) out.sen = clamp(out.sen + m.buff.sen);
  }
  if (m.kind === 'rally' && unitState.rallyActive) {
    if (ctx.scoreGap >= 0) {
      unitState.rallyActive = false;
    } else {
      // Rally buff is applied at team-level via ctx.teamAimBonus / ctx.teamSynBonus when active;
      // fallback personally only if team bonus wasn't already injected.
      if (!ctx.teamAimBonus && m.buff?.aim) out.aim = clamp(out.aim + m.buff.aim);
      if (!ctx.teamSynBonus && m.buff?.syn) out.syn = clamp(out.syn + m.buff.syn);
    }
  }

  if (!activeThisRound) return out;

  // Apply single-round m.buff for non-persistent kinds (giant-killer & rally already handled above)
  if (m.buff && m.kind !== 'giant-killer' && m.kind !== 'rally') {
    if (m.buff.aim) out.aim = clamp(out.aim + m.buff.aim);
    if (m.buff.syn) out.syn = clamp(out.syn + m.buff.syn);
    if (m.buff.sen) out.sen = clamp(out.sen + m.buff.sen);
  }

  switch (m.kind) {
    case 'event-lock':
      out.sen = clamp(out.sen * (m.senMultiplier ?? 1.3));
      break;
    case 'second-chance':
      out.secondChance = true;
      break;
    case 'duel-chain': {
      out.duelChain = true;
      const chainBonus = Math.min(
        m.cap ?? 12,
        Math.max(0, snap.roundKills - unitState.momentKillsAtTrigger) * (m.aimPerKill ?? 4)
      );
      out.aim = clamp(out.aim + chainBonus);
      break;
    }
    case 'eco-rifle':
      out.ecoAsRifle = true;
      break;
    case 'rush-double-entry':
      out.doubleEntryRoll = true;
      break;
    case 'ambush-lock':
      out.ambushLocked = true;
      break;
    case 'rush-aim-double':
      out.rushAimDouble = true;
      break;
    case 'clutch-immune':
      out.immuneNegative = true;
      break;
    case 'combo-guarantee':
      out.comboGuaranteed = true;
      break;
    case 'anti-rush-flip':
      out.antiRushFlip = true;
      break;
    case 'deficit-scale': {
      const defBonus = Math.min(m.cap ?? 10, Math.abs(Math.min(0, ctx.scoreGap)) * (m.aimPerKill ?? 2));
      out.aim = clamp(out.aim + defBonus);
      break;
    }
    case 'clutch-halve-penalty':
      out.halveClutchPenalty = true;
      out.sen = clamp(out.sen * (m.senMultiplier ?? 1.2));
      break;
    case 'flex-shift':
      if (ctx.ownSide === 'attack') out.aim = clamp(out.aim + 5);
      else out.sen = clamp(out.sen + 5);
      break;
    case 'rush-force-win':
      out.rushForceWin = true;
      break;
    default:
      break;
  }

  return out;
}
