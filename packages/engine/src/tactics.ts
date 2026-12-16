import {
  ATTACK_TACTICS,
  DEFENSE_TACTICS,
  REGULAR_PRIORITY_WEIGHTS,
  TACTIC_NAMES,
  TIMEOUT_BURST_WEIGHTS,
  type AttackTactic,
  type DefenseTactic,
  type SeededRng,
  type Side,
  type TacticKey,
} from '@val-manager/shared';
import type { LoadedMap } from './maps/map-registry.ts';

export interface TacticSelectionResult {
  tactic: TacticKey;
  tacticIndex: number;
  tacticName: string;
  situationalAdjusted: boolean;
  timeoutBoosted: boolean;
  reason?: string;
}

export interface TacticalIntent {
  family: TacticKey;
  side: Side;
  targetSite: string;
  fakeSite?: string;
  roles: string[];
  homes: string[];
  routes: string[][];
  contactSec: number;
  commitSec: number;
  utilPosture: number;
  walkApproach: boolean;
  retakeUtilityReserve: boolean;
}

/**
 * Samples a round tactic using tightened regular weights [52/24/13/7/4],
 * timeout burst weights [76/12/6/4/2], and eco-situational adjustments.
 */
export function selectRoundTactic(
  side: Side,
  priorityOrder: readonly [number, number, number, number, number],
  rng: SeededRng,
  options: {
    economyPlan: 'pistol' | 'eco' | 'half' | 'full';
    timeoutBurstActive: boolean;
  }
): TacticSelectionResult {
  const baseWeights = options.timeoutBurstActive
    ? [...TIMEOUT_BURST_WEIGHTS]
    : [...REGULAR_PRIORITY_WEIGHTS];

  let situationalAdjusted = false;
  let reason: string | undefined;

  if (!options.timeoutBurstActive && (options.economyPlan === 'eco' || options.economyPlan === 'half')) {
    if (side === 'attack') {
      // Boost contact (4) and rush (0) on low-buy attack rounds
      const contactPos = priorityOrder.indexOf(4);
      const rushPos = priorityOrder.indexOf(0);
      if (contactPos >= 0) baseWeights[contactPos] = (baseWeights[contactPos] ?? 0) + 0.16;
      if (rushPos >= 0) baseWeights[rushPos] = (baseWeights[rushPos] ?? 0) + 0.10;
      // Suppress slow fake/lurk slightly
      const fakePos = priorityOrder.indexOf(2);
      if (fakePos >= 0) baseWeights[fakePos] = Math.max(0.02, (baseWeights[fakePos] ?? 0) - 0.08);
      situationalAdjusted = true;
      reason = '经济局自动微调：提高快速接触与强攻比重';
    } else {
      // Boost trap (2) and retake (4) on low-buy defense rounds
      const trapPos = priorityOrder.indexOf(2);
      const retakePos = priorityOrder.indexOf(4);
      if (trapPos >= 0) baseWeights[trapPos] = (baseWeights[trapPos] ?? 0) + 0.16;
      if (retakePos >= 0) baseWeights[retakePos] = (baseWeights[retakePos] ?? 0) + 0.10;
      situationalAdjusted = true;
      reason = '经济局自动微调：提高赌点设伏与放点回防比重';
    }
  }

  const chosenIndex = rng.weightedPick(priorityOrder, baseWeights);
  const tactic = side === 'attack' ? ATTACK_TACTICS[chosenIndex]! : DEFENSE_TACTICS[chosenIndex]!;
  const tacticName = TACTIC_NAMES[side][chosenIndex]!;

  return {
    tactic,
    tacticIndex: chosenIndex,
    tacticName,
    situationalAdjusted,
    timeoutBoosted: options.timeoutBurstActive,
    reason,
  };
}

/**
 * Unified v6 tactical geometry builder across all 9 maps (including Ascent v6).
 * Explicitly differentiates all 5 defense geometries AND differentiates attack contact vs mid.
 */
export function buildTacticalIntent(
  map: LoadedMap,
  side: Side,
  family: TacticKey,
  rng: SeededRng
): TacticalIntent {
  const tp = map.data.tacticalProfile;
  const siteKeys = Object.keys(tp.sites);
  const targetSite = rng.pick(siteKeys);
  const otherSites = siteKeys.filter((s) => s !== targetSite);
  const otherSite = otherSites.length ? rng.pick(otherSites) : targetSite;
  const targetDef = tp.sites[targetSite]!;
  const otherDef = tp.sites[otherSite]!;
  const midNode = tp.mid || 'mid';

  if (side === 'attack') {
    const atk = family as AttackTactic;
    if (atk === 'rush') {
      const splitFracture = map.id === 'fracture';
      const routes = splitFracture
        ? [targetDef.main, targetDef.main, targetDef.main, targetDef.alternate, targetDef.alternate]
        : Array.from({ length: 5 }, () => targetDef.main);
      return {
        family: atk,
        side,
        targetSite,
        roles: splitFracture ? ['entry', 'entry', 'entry', 'pinch', 'pinch'] : ['entry', 'entry', 'trade', 'support', 'support'],
        homes: routes.map((r) => r[0]!),
        routes,
        contactSec: 5,
        commitSec: 10,
        utilPosture: 0.92,
        walkApproach: false,
        retakeUtilityReserve: false,
      };
    }

    if (atk === 'fake') {
      // 1-2 decoys make real noise & utility on fakeSite; 3-4 hit realSite (otherSite)
      const decoyRoute = targetDef.main.slice(0, Math.max(1, targetDef.main.length - 1));
      const realRoute = otherDef.main;
      return {
        family: atk,
        side,
        targetSite: otherSite,
        fakeSite: targetSite,
        roles: ['decoy', 'decoy', 'hit', 'hit', 'hit'],
        homes: [decoyRoute[0]!, decoyRoute[0]!, realRoute[0]!, realRoute[0]!, realRoute[0]!],
        routes: [decoyRoute, decoyRoute, realRoute, realRoute, realRoute],
        contactSec: 12,
        commitSec: 25,
        utilPosture: 0.72,
        walkApproach: false,
        retakeUtilityReserve: false,
      };
    }

    if (atk === 'lurk') {
      const hitRoute = targetDef.main;
      const lurkRoute = [...otherDef.main, ...otherDef.defense.slice(1)];
      return {
        family: atk,
        side,
        targetSite,
        roles: ['hit', 'hit', 'hit', 'hit', 'lurk'],
        homes: [hitRoute[0]!, hitRoute[0]!, hitRoute[0]!, hitRoute[0]!, otherDef.main[0]!],
        routes: [hitRoute, hitRoute, hitRoute, hitRoute, lurkRoute],
        contactSec: 16,
        commitSec: 28,
        utilPosture: 0.48,
        walkApproach: true,
        retakeUtilityReserve: false,
      };
    }

    if (atk === 'contact') {
      // Distinct from mid: silent dry-walk main + alternate pinch, low pre-contact utility, explosive late burst
      const mainRoute = targetDef.main;
      const altRoute = targetDef.alternate;
      return {
        family: atk,
        side,
        targetSite,
        roles: ['contact', 'contact', 'contact', 'pinch', 'pinch'],
        homes: [mainRoute[0]!, mainRoute[0]!, mainRoute[0]!, altRoute[0]!, altRoute[0]!],
        routes: [mainRoute, mainRoute, mainRoute, altRoute, altRoute],
        contactSec: 18,
        commitSec: 27,
        utilPosture: 0.28,
        walkApproach: true,
        retakeUtilityReserve: false,
      };
    }

    // default: 'mid' — 3 mid-split + 2 main pinch
    const altRoute = targetDef.alternate;
    const mainRoute = targetDef.main;
    return {
      family: 'mid',
      side,
      targetSite,
      roles: ['mid', 'mid', 'mid', 'flank', 'flank'],
      homes: [altRoute[0]!, altRoute[0]!, altRoute[0]!, mainRoute[0]!, mainRoute[0]!],
      routes: [altRoute, altRoute, altRoute, mainRoute, mainRoute],
      contactSec: 13,
      commitSec: 24,
      utilPosture: 0.62,
      walkApproach: false,
      retakeUtilityReserve: false,
    };
  }

  // DEFENSE: Distinct 5 formations so each tactical choice visibly alters geometry!
  const def = family as DefenseTactic;
  const baseHomes = (tp.holdHomes ?? []).slice(0, 5);
  while (baseHomes.length < 5) baseHomes.push(map.data.spawns.def);

  const targetSiteNode = map.getSiteNode(targetSite);
  const otherSiteNode = map.getSiteNode(otherSite);
  const targetBack = targetDef.defense[1] ?? targetDef.defense[0] ?? targetSiteNode;
  const otherBack = otherDef.defense[1] ?? otherDef.defense[0] ?? otherSiteNode;
  const targetEntry = targetDef.main.length >= 2 ? targetDef.main[targetDef.main.length - 2]! : targetSiteNode;
  const otherEntry = otherDef.main.length >= 2 ? otherDef.main[otherDef.main.length - 2]! : otherSiteNode;

  if (def === 'push') {
    // 2 forward space-takers contesting main + mid early, 3 site anchors
    const homes = [targetEntry, midNode, targetSiteNode, otherSiteNode, otherBack];
    const routes = [
      [targetEntry, targetDef.main[0]!],
      [midNode, targetDef.alternate[0] ?? midNode],
      [targetSiteNode],
      [otherSiteNode],
      [otherBack],
    ];
    return {
      family: def,
      side,
      targetSite,
      roles: ['push', 'push', 'anchor', 'anchor', 'support'],
      homes,
      routes,
      contactSec: 4,
      commitSec: 12,
      utilPosture: 0.78,
      walkApproach: false,
      retakeUtilityReserve: false,
    };
  }

  if (def === 'trap') {
    // Heavy 3-man stack + crossfire on targetSite, 1 mid rotator, 1 solo anchor on otherSite
    const homes = [targetSiteNode, targetSiteNode, targetBack, midNode, otherSiteNode];
    return {
      family: def,
      side,
      targetSite,
      roles: ['trap', 'trap', 'trap_cross', 'flex', 'anchor'],
      homes,
      routes: homes.map((h) => [h]),
      contactSec: 0,
      commitSec: 18,
      utilPosture: 0.88,
      walkApproach: false,
      retakeUtilityReserve: false,
    };
  }

  if (def === 'flank') {
    // 1 deep flanker routing around opposite main into attacker rear + tight 2+2 site pairs
    const flankRoute = [otherEntry, ...otherDef.main.slice(0, -1).reverse(), map.data.spawns.atk];
    const homes = [otherEntry, targetSiteNode, targetBack, otherSiteNode, midNode];
    return {
      family: def,
      side,
      targetSite,
      roles: ['flank', 'anchor', 'anchor', 'anchor', 'flex'],
      homes,
      routes: [flankRoute, [targetSiteNode], [targetBack], [otherSiteNode], [midNode]],
      contactSec: 8,
      commitSec: 20,
      utilPosture: 0.55,
      walkApproach: true,
      retakeUtilityReserve: false,
    };
  }

  if (def === 'retake') {
    // Disciplined back-site & CT-link positions reserving utility for synchronized 5-man retake
    const ct = map.data.spawns.def;
    const homes = [targetBack, targetSiteNode, ct, otherBack, otherSiteNode];
    return {
      family: def,
      side,
      targetSite,
      roles: ['retake', 'info', 'flex', 'retake', 'info'],
      homes,
      routes: homes.map((h) => [h]),
      contactSec: 0,
      commitSec: 26,
      utilPosture: 0.35,
      walkApproach: false,
      retakeUtilityReserve: true,
    };
  }

  // default: 'hold' — classic balanced crossfire setup
  return {
    family: 'hold',
    side,
    targetSite,
    roles: ['anchor', 'anchor', 'flex', 'anchor', 'anchor'],
    homes: baseHomes,
    routes: baseHomes.map((h) => [h]),
    contactSec: 0,
    commitSec: 20,
    utilPosture: 0.58,
    walkApproach: false,
    retakeUtilityReserve: false,
  };
}
