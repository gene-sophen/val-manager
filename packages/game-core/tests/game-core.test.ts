import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isImportRegion,
  loadGlobalCatalog,
  MAP_IDS,
  type MapId,
  type TacticalPriorities,
} from '@val-manager/shared';
import { runSpatialMatch } from '@val-manager/engine';
import {
  applyDynamicEventOption,
  applyStagePrepAction,
  applyVetoDecision,
  archiveAbandonedSeason,
  buildAiTeamRoster,
  buildMapReview,
  chooseSmartAiMap,
  chooseSmartAiSide,
  CN_CLUB_STARTING_PROFILES,
  computeBipartiteRoleCoverage,
  createInitialCareer,
  createMapVeto,
  drawStageDynamicEvent,
  DYNAMIC_EVENTS,
  evaluateFivePillars,
  evaluateVeteranReunion,
  finalizeVetoMaps,
  generateStarterThreePacks,
  getPrestigeScoutingPerks,
  getStagePrepBudget,
  importLegacyV026Backup,
  quickSimulateMap,
  recommendAgents,
  selectFeaturedMatch,
  settleMapProgression,
  validateRoster,
} from '../src/index.ts';

test('five-pillar model balances Player ≈ Team ≈ Coach + Map/Comp + Tactics', () => {
  const starPug = buildAiTeamRoster('five-pillar-seed', 'EDG', 'CN');
  starPug.team = { 羁绊: 35, 状态: 45, 熟练: 40 };
  starPug.coach = { 战术: 42, 临场: 42, 声望: 50 };
  starPug.mapKnowledge.ascent = 45;

  const coachedSystem = buildAiTeamRoster('five-pillar-seed', 'AG', 'CN');
  coachedSystem.team = { 羁绊: 82, 状态: 62, 熟练: 82 };
  coachedSystem.coach = { 战术: 80, 临场: 80, 声望: 65 };
  coachedSystem.mapKnowledge.ascent = 82;

  const evalRes = evaluateFivePillars(coachedSystem, starPug, {
    mapId: 'ascent',
    homeSide: 'attack',
    homeTacticIndex: 0,
    awayTacticIndex: 0, // rush vs push (+3 counter)
    timeoutBurstActive: true,
  });

  // Even against stronger raw cards, well-coached team + map + counter + timeout achieves >55% expected win rate!
  assert.ok(evalRes.teamScore > 5, `Team pillar contribution should be substantial: ${evalRes.teamScore}`);
  assert.ok(evalRes.coachScore > 5, `Coach pillar contribution should be substantial: ${evalRes.coachScore}`);
  assert.ok(evalRes.tacticsScore > 5, `Tactics pillar contribution should be substantial: ${evalRes.tacticsScore}`);
  assert.ok(evalRes.expectedRoundWinRate > 0.55, `Expected coached upset win rate >55%, got ${evalRes.expectedRoundWinRate}`);
});

test('2027 global mix packs follow ~75/25 CN/Import split and enforce max 2 imports strictly', () => {
  let cn = 0;
  let imp = 0;
  for (let i = 0; i < 120; i++) {
    const packs = generateStarterThreePacks(`mix-${i}`);
    for (const p of packs) {
      cn += p.cnCount;
      imp += p.importCount;
      const recCards = p.recommendedLineupIds.map((id) => p.cards.find((c) => c.cardId === id)!);
      const val = validateRoster(recCards);
      assert.equal(val.valid, true, `Recommended lineup must always be legal: ${val.errors.join('; ')}`);
      assert.ok(val.importCount <= 2);
    }
  }
  const importRatio = imp / (cn + imp);
  assert.ok(importRatio >= 0.18 && importRatio <= 0.32, `Import share ${(importRatio * 100).toFixed(1)}% should be near 25%`);

  // Explicit 3-import rejection test
  const catalog = loadGlobalCatalog();
  const threeImports = catalog.normalCards.filter((c) => isImportRegion(c.region)).slice(0, 3);
  const twoCn = catalog.normalCards.filter((c) => !isImportRegion(c.region)).slice(0, 2);
  const invalid = validateRoster([...threeImports, ...twoCn]);
  assert.equal(invalid.valid, false);
  assert.equal(invalid.importCount, 3);
  assert.ok(invalid.errors.some((e) => e.includes('外援上限')));
});

test('smart map veto uses empirical side baselines, non-hardcoded AI side, and triggers respect-ban attribution', () => {
  const home = buildAiTeamRoster('veto-seed', 'EDG', 'CN');
  const away = buildAiTeamRoster('veto-seed', 'BLG', 'CN');
  home.mapKnowledge.ascent = 82;
  away.mapKnowledge.ascent = 50;

  // Defense-favored Ascent + defense-leaning AI should choose defense!
  away.tacticalProfile.attack = [45, 45, 45, 45, 45];
  away.tacticalProfile.defense = [75, 72, 68, 60, 65];
  assert.equal(chooseSmartAiSide(away, 'ascent'), 'defense');

  const pool: MapId[] = ['ascent', 'sunset', 'split', 'haven', 'lotus', 'breeze', 'summit'];
  const veto = createMapVeto(pool, 3, 'A');
  // A (home) bans sunset, B (away) should respect-ban home's 82-point Ascent!
  applyVetoDecision(veto, { mapId: 'sunset' }, home, away);
  applyVetoDecision(veto, {}, home, away);
  assert.equal(veto.banned[1]?.mapId, 'ascent');
  assert.ok(veto.attributions.some((a) => a.category === 'bp' && a.title.includes('绝活')));

  while (!veto.done) {
    applyVetoDecision(veto, {}, home, away);
  }
  const finalMaps = finalizeVetoMaps(veto);
  assert.equal(finalMaps.length, 3);
});

test('stage 2-point prep actions enforce real trade-offs, unlock seasonal agents, and missed Masters gives +1 catch-up', () => {
  assert.equal(getStagePrepBudget(false), 2);
  assert.equal(getStagePrepBudget(true), 3);

  const team = buildAiTeamRoster('prep-seed', 'EDG', 'CN');
  team.team = { 羁绊: 50, 状态: 60, 熟练: 50 };
  team.mapKnowledge.ascent = 66;
  team.mapKnowledge.split = 50;

  // Intense scrim: +8 mastery, +3 bond, -9 form trade-off
  const scrimRes = applyStagePrepAction(team, { actionId: 'team_intense_scrim' });
  assert.equal(team.team.熟练, 58);
  assert.equal(team.team.羁绊, 53);
  assert.equal(team.team.状态, 51);
  assert.ok(scrimRes.attribution.title.includes('魔鬼合练'));

  // Player stat focus: +6 primary, +2 secondary, -1 form
  const p0 = team.players[0]!;
  applyStagePrepAction(team, { actionId: 'player_stat_focus', targetPlayerId: p0.playerId, targetStat: 'AIM' });
  assert.equal(team.seasonalBuffs?.[p0.playerId]?.aimBonus, 6);
  assert.equal(team.seasonalBuffs?.[p0.playerId]?.senBonus, 2);
  assert.equal(team.team.状态, 50);

  // Map signature drill: Ascent 66 -> 77 (becomes signature!), Split cools 50 -> 48.5
  const mapRes = applyStagePrepAction(team, { actionId: 'map_signature_drill', targetMapId: 'ascent' });
  assert.equal(team.mapKnowledge.ascent, 77);
  assert.equal(team.mapKnowledge.split, 48.5);
  assert.ok(mapRes.attribution.title.includes('绝活图'));

  // Player agent expansion feeds directly into agent recommender & rejects duplicates
  const newAgent = p0.agents.includes('炼狱') ? '哈泊' : '炼狱';
  applyStagePrepAction(team, { actionId: 'player_agent_expand', targetPlayerId: p0.playerId, targetAgent: newAgent });
  assert.ok(team.seasonalBuffs?.[p0.playerId]?.extraAgents.includes(newAgent));
  assert.throws(() =>
    applyStagePrepAction(team, { actionId: 'player_agent_expand', targetPlayerId: p0.playerId, targetAgent: newAgent })
  );

  // Zero-extra-combat 2-choice dynamic event
  const ev = drawStageDynamicEvent('prep-seed', 1, team.players);
  assert.equal(ev.options.length, 2);
  const evRes = applyDynamicEventOption(team, ev, ev.options[0].id);
  assert.ok(evRes.attribution.title.includes(ev.title));

  // Veteran reunion bonus
  const fam: Record<string, number> = { [p0.playerId]: 22 };
  const reunion = evaluateVeteranReunion(team.players, fam);
  assert.equal(reunion.bondBonus, 5);
  assert.ok(reunion.attribution?.title.includes('老部下重逢'));
});

test('formal spatial match updates coach.临场, generates real Coach Review, and prestige unlocks scouting', () => {
  const career = createInitialCareer();
  const home = buildAiTeamRoster('prog-seed', 'EDG', 'CN');
  const away = buildAiTeamRoster('prog-seed', 'BLG', 'CN');
  const homeComp = recommendAgents(home.players, 'ascent');
  const awayComp = recommendAgents(away.players, 'ascent');
  const defaultP: TacticalPriorities = { attack: [0, 1, 2, 3, 4], defense: [1, 0, 2, 3, 4] };

  const match = runSpatialMatch({
    seed: 'prog-spatial-1',
    mapId: 'ascent',
    home,
    away,
    homeInitialSide: 'attack',
    homeAgents: homeComp.agents,
    awayAgents: awayComp.agents,
    homePriorities: defaultP,
    awayPriorities: defaultP,
    homeAgentFitDelta: homeComp.agentFitDelta,
    awayAgentFitDelta: awayComp.agentFitDelta,
  });

  const mapLineup = Object.fromEntries(MAP_IDS.map((m) => [m, 50])) as Record<MapId, number>;
  const settle = settleMapProgression(career, {
    ledgerId: '2027:s0:m1:ascent',
    mapId: 'ascent',
    rounds: match.rounds,
    players: home.players,
    mapLineup,
    team: home.team,
    plannedExpected: 0.52,
    standardExpected: 0.48,
  });

  assert.ok(settle !== null);
  // CRITICAL BUGFIX CHECK: clinicalScore MUST be non-null on formal spatial matches!
  assert.ok(settle.clinicalScore !== null && Number.isFinite(settle.clinicalScore));
  assert.notEqual(settle.coachClutchDelta, 0);

  // Coach Review summary
  const review = buildMapReview('ascent', match.rounds);
  assert.equal(review.scoreHome, match.scoreHome);
  assert.equal(review.scoreAway, match.scoreAway);
  assert.ok(review.tacticStats.length >= 1);
  assert.ok(review.conversions.pistolTotal >= 1);

  // Prestige scouting perks
  assert.equal(getPrestigeScoutingPerks(50).revealedOpponentMaps, 2);
  assert.equal(getPrestigeScoutingPerks(65).revealedOpponentMaps, 3);
  assert.equal(getPrestigeScoutingPerks(76).revealOpponentStarCondition, true);

  // Abandon season archives properly without wiping career
  const archived = archiveAbandonedSeason(career, {
    year: 2027,
    clubId: 'EDG',
    stagesCompleted: 3,
    bestRank: 4,
    championshipPoints: 6,
  });
  assert.equal(archived.status, 'abandoned');
  assert.equal(career.seasonHistory.length, 1);
});

test('AI teams have distinct non-clone coaches, featured match weights stakes, and quickSimulateMap completes cleanly', () => {
  const edg = buildAiTeamRoster('season-2027', 'EDG', 'CN');
  const drg = buildAiTeamRoster('season-2027', 'DRG', 'CN');
  const tyl = buildAiTeamRoster('season-2027', 'TYL', 'CN');

  // Coaches are no longer all 50/50/50 clones
  const coaches = [edg.coach.战术, drg.coach.战术, tyl.coach.战术];
  assert.ok(new Set(coaches).size >= 2, `Expected varied AI coach ratings, got ${coaches.join(',')}`);

  const chosen = selectFeaturedMatch(edg, [
    {
      matchId: 'r1',
      roundLabel: '常规赛第一轮',
      opponent: { awayTeamType: 'ai_club', clubId: 'DRG', rosterSnapshot: drg },
      isElimination: false,
      isQualificationDecider: false,
      isGrandFinal: false,
    },
    {
      matchId: 'elim',
      roundLabel: '败者组生死战',
      opponent: { awayTeamType: 'ai_club', clubId: 'TYL', rosterSnapshot: tyl },
      isElimination: true,
      isQualificationDecider: true,
      isGrandFinal: false,
    },
  ]);
  assert.equal(chosen.matchId, 'elim');

  const quick = quickSimulateMap('q-seed', 'haven', edg, drg);
  assert.ok(quick.rounds.length >= 13);
});

test('legacy v0.26 PWA JSON backup migrates cleanly into CareerProfile', () => {
  const legacyBackup = {
    state: {
      run: 'active',
      coach: { 战术: 64, 临场: 59, 声望: 71 },
      mapCoach: { ascent: 73, lotus: 61 },
      familiarity: { zmjjkk: 28, chichoo: 19 },
      unlocked: ['zmjjkk-金', 'chichoo-金'],
      honorRecords: [{ year: 2026, phase: 1, event: '第一大师赛', rank: 1, cards: ['zmjjkk-金'] }],
      seasons: [{ year: 2026, club: 'EDG', bestRank: 1, points: 24 }],
    },
  };

  const imported = importLegacyV026Backup(legacyBackup);
  assert.equal(imported.career.coach.战术, 64);
  assert.equal(imported.career.coach.临场, 59);
  assert.equal(imported.career.coach.声望, 71);
  assert.equal(imported.career.mapCoach.ascent, 73);
  assert.equal(imported.importedFamiliarityCount, 2);
  assert.equal(imported.importedUnlockedCount, 2);
  assert.equal(imported.importedHonorsCount, 1);
  assert.equal(imported.importedSeasonsCount, 1);
  assert.ok(imported.warnings.length === 1);
});

test('all 12 CN clubs have distinct non-flat team, coach, tactic, and 9-map starting profiles', () => {
  const profiles = Object.values(CN_CLUB_STARTING_PROFILES);
  assert.equal(profiles.length, 12);

  const coachTriples = new Set<string>();
  const teamTriples = new Set<string>();
  for (const p of profiles) {
    const scores = Object.values(p.mapKnowledge);
    const min = Math.min(...scores);
    const max = Math.max(...scores);
    assert.ok(max - min >= 25, `${p.clubId} map spread too flat: ${min}..${max}`);
    assert.ok(max >= 66 && max <= 72, `${p.clubId} strong map out of expected starting range: ${max}`);
    assert.ok(min >= 35 && min <= 44, `${p.clubId} weak map out of expected starting range: ${min}`);
    coachTriples.add(`${p.coach.战术}/${p.coach.临场}/${p.coach.声望}`);
    teamTriples.add(`${p.team.羁绊}/${p.team.状态}/${p.team.熟练}`);
  }
  assert.ok(coachTriples.size >= 10, 'clubs should have clearly distinct coach baselines');
  assert.ok(teamTriples.size >= 10, 'clubs should have clearly distinct team baselines');
});

test('recommendAgents avoids 0-controller / 3-duelist trap even on duelist-heavy rosters', () => {
  const catalog = loadGlobalCatalog();
  const duelists = catalog.normalCards
    .filter((c) => c.agents.every((a) => ['捷风', '雷兹', '霓虹', '不死鸟', '夜露', '壹决', '芮娜', '幻棱'].includes(a)))
    .slice(0, 5);
  assert.equal(duelists.length, 5);
  const rec = recommendAgents(duelists, 'ascent');
  assert.ok(rec.roleCounts.controller >= 1, `Must recommend at least 1 controller, got ${JSON.stringify(rec.roleCounts)}`);
  assert.ok(rec.roleCounts.duelist < 3, `Must avoid triple duelist penalty, got ${JSON.stringify(rec.roleCounts)}`);
});

test('DYNAMIC_EVENTS has >= 16 varied events and 8-stage all-CN season never repeats', () => {
  assert.ok(DYNAMIC_EVENTS.length >= 16, `Expected >= 16 dynamic events, got ${DYNAMIC_EVENTS.length}`);
  const cnTeam = buildAiTeamRoster('events-cn', 'EDG', 'CN');
  const seen: string[] = [];
  for (let stage = 0; stage < 8; stage++) {
    const ev = drawStageDynamicEvent('season-cn-no-repeat', stage, cnTeam.players, seen);
    assert.ok(!seen.includes(ev.id), `Event ${ev.id} repeated during 8-stage all-CN season`);
    seen.push(ev.id);
  }
  // star-duelist-ego scopes into nextMatchBuffs instead of permanent seasonalBuffs
  const starEv = DYNAMIC_EVENTS.find((e) => e.id === 'star-duelist-ego')!;
  const beforeSeasonal = JSON.stringify(cnTeam.seasonalBuffs ?? {});
  applyDynamicEventOption(cnTeam, starEv, 'greenlight-star');
  assert.equal(JSON.stringify(cnTeam.seasonalBuffs ?? {}), beforeSeasonal, 'star-duelist-ego must not mutate seasonalBuffs');
  assert.ok(Object.keys(cnTeam.nextMatchBuffs ?? {}).length === 1, 'star-duelist-ego must write to nextMatchBuffs');
});

test('high-rated 75+ coach winning an expected 13-9 game does not regress in settleMapProgression', () => {
  const career = createInitialCareer();
  career.coach = { 战术: 76, 临场: 76, 声望: 70 };
  const team = buildAiTeamRoster('coach-floor', 'EDG', 'CN');
  const mapLineup = Object.fromEntries(MAP_IDS.map((m) => [m, 65])) as Record<MapId, number>;

  // Build a realistic 13-9 win where observedRate (13/22 ≈ 0.591) matches expectedWinProb (0.59)
  const rounds = Array.from({ length: 22 }, (_, i) => {
    const homeWon = i < 13;
    return {
      round: i + 1,
      mapId: 'ascent' as MapId,
      winner: (homeWon ? 'atk' : 'def') as 'atk' | 'def',
      homeWon,
      scoreHome: Math.min(13, i + 1),
      scoreAway: Math.max(0, i + 1 - 13),
      homeSide: 'attack' as const,
      homeTactic: 'rush' as const,
      awayTactic: 'hold' as const,
      homeTacticName: '爆弹强攻',
      awayTacticName: '分区控图',
      tacticMatchup: 1.5,
      homeEconomyPlan: 'full',
      awayEconomyPlan: 'full',
      homeEconomyDirective: 'normal' as const,
      homeAvgMoney: 4200,
      awayAvgMoney: 4200,
      expectedWinProb: 0.59,
      ticks: 40,
      summary: 'ok',
      keyRoundTag: null,
      thrifty: false,
      timeoutActive: false,
      attributions: [],
      events: [],
    };
  });

  const rep = settleMapProgression(career, {
    ledgerId: 'coach-floor-test',
    mapId: 'ascent',
    rounds,
    players: team.players,
    mapLineup,
    team: team.team,
    plannedExpected: 0.59,
    standardExpected: 0.58,
  });
  assert.ok(rep !== null);
  assert.ok(rep.coachClutchDelta >= 0, `76-rated coach winning expected 13-9 must not regress clutch: ${rep.coachClutchDelta}`);
  assert.ok(rep.coachTacticsDelta >= 0, `76-rated coach winning expected 13-9 must not regress tactics: ${rep.coachTacticsDelta}`);
});

test('buildMapReview aggregates full 10-player Box Score + MVP and formats pre-R1 timeout cleanly', () => {
  const home = buildAiTeamRoster('box-seed', 'EDG', 'CN');
  const away = buildAiTeamRoster('box-seed', 'BLG', 'CN');
  const homeComp = recommendAgents(home.players, 'haven');
  const awayComp = recommendAgents(away.players, 'haven');
  const P: TacticalPriorities = { attack: [0, 1, 2, 3, 4], defense: [1, 0, 2, 3, 4] };
  const match = runSpatialMatch({
    seed: 'box-match-1',
    mapId: 'haven',
    home,
    away,
    homeInitialSide: 'attack',
    homeAgents: homeComp.agents,
    awayAgents: awayComp.agents,
    homePriorities: P,
    awayPriorities: P,
  });

  // Mark R1 as timeoutActive to verify pre-R1 timeout never says "第 0 分叫暂停后"
  match.rounds[0]!.timeoutActive = true;
  const review = buildMapReview('haven', match.rounds);
  assert.equal(review.playerStats?.length, 10, 'Box score must include all 10 players');
  assert.ok(review.mvpPlayerId && review.playerStats?.some((p) => p.playerId === review.mvpPlayerId));
  assert.ok(review.playerStats!.some((p) => p.damage > 0 && p.adr > 0 && p.acs > 0));
  assert.ok(review.timeoutImpacts.every((ti) => !ti.summary.includes('第 0 分叫暂停后')));
});

test('bipartite role coverage prevents one flex player from falsely covering 4 roles', () => {
  const catalog = loadGlobalCatalog();
  const sample = catalog.normalCards.slice(0, 5);
  const flexSquad = [
    { ...sample[0]!, playerId: 'flex-1', agents: ['捷风', '幽影', '猎枭', '奇乐'] },
    { ...sample[1]!, playerId: 'd-2', agents: ['捷风', '雷兹'] },
    { ...sample[2]!, playerId: 'd-3', agents: ['霓虹', '不死鸟'] },
    { ...sample[3]!, playerId: 'd-4', agents: ['夜露', '壹决'] },
    { ...sample[4]!, playerId: 'd-5', agents: ['芮娜', '幻棱'] },
  ];
  const cov = computeBipartiteRoleCoverage(flexSquad);
  assert.equal(cov.coveredRoles.length, 2, `1 flex + 4 mono-duelists can only simultaneously cover 2 roles, got ${cov.coveredRoles.join(',')}`);
  const val = validateRoster(flexSquad);
  assert.equal(val.coveredRoles.length, 2);
});

test('BO5 map veto grants 1 ban each and legacy import matches diamonds cleanly without prototype pollution', () => {
  const pool: MapId[] = ['ascent', 'sunset', 'split', 'haven', 'lotus', 'breeze', 'summit'];
  const bo5 = createMapVeto(pool, 5, 'A');
  assert.equal(bo5.steps[0]?.actor, 'A');
  assert.equal(bo5.steps[0]?.action, 'ban');
  assert.equal(bo5.steps[1]?.actor, 'B');
  assert.equal(bo5.steps[1]?.action, 'ban');

  // AI pick optimizes relative edge (aiMap - homeMap)
  const home = buildAiTeamRoster('veto-rel', 'EDG', 'CN');
  const away = buildAiTeamRoster('veto-rel', 'BLG', 'CN');
  for (const m of pool) {
    home.mapKnowledge[m] = 60;
    away.mapKnowledge[m] = 60;
  }
  home.mapKnowledge.breeze = 30;
  away.mapKnowledge.breeze = 68; // +38 edge!
  home.mapKnowledge.ascent = 72;
  away.mapKnowledge.ascent = 70; // -2 edge even though 70 > 68!
  assert.equal(chooseSmartAiMap(bo5, 'pick', home, away), 'breeze');

  // Legacy import diamond matching, familiarity clamp, prototype pollution guard
  const imported = importLegacyV026Backup({
    state: {
      familiarity: { zmjjkk: 999, __proto__: 50, constructor: 50, prototype: 50 },
      unlocked: ['zmjjkk-24首尔', 'chichoo-25曼谷'],
    },
  });
  assert.equal(imported.career.familiarity.zmjjkk, 100);
  assert.equal(Object.prototype.hasOwnProperty.call(imported.career.familiarity, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(imported.career.familiarity, 'constructor'), false);
  assert.ok(imported.career.unlockedCardIds.some((id) => id.includes('diamond') && id.includes('24首尔')));
  assert.ok(imported.career.unlockedCardIds.some((id) => id.includes('diamond') && id.includes('25曼谷')));
});
