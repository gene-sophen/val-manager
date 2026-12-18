import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAgentRole,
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
  buildCnLeagueRosterList,
  buildCnLeagueStandings,
  buildMapReview,
  buildOpponentScouting,
  buildStageBracketSummary,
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
  generateGlobalMixPack,
  generateScoutMiniPack,
  generateStarterThreePacks,
  getPrestigeScoutingPerks,
  getStagePrepBudget,
  importLegacyV026Backup,
  INTERNATIONAL_CLUBS,
  quickSimulateMap,
  recommendAgents,
  selectFeaturedMatch,
  settleMapProgression,
  simulateOtherSemifinal,
  summarizeTeamFivePillars,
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
  home.mapKnowledge.ascent = 94;
  away.mapKnowledge.ascent = 36;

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

  // Intense scrim: +13 mastery, +5 bond, -8 form trade-off
  const scrimRes = applyStagePrepAction(team, { actionId: 'team_intense_scrim' });
  assert.equal(team.team.熟练, 63);
  assert.equal(team.team.羁绊, 55);
  assert.equal(team.team.状态, 52);
  assert.ok(scrimRes.attribution.title.includes('魔鬼合练'));

  // Player stat focus: +10 primary, +4 secondary on target, +2 primary on all 4 teammates, -2 form
  const p0 = team.players[0]!;
  const p1 = team.players[1]!;
  applyStagePrepAction(team, { actionId: 'player_stat_focus', targetPlayerId: p0.playerId, targetStat: 'AIM' });
  assert.equal(team.seasonalBuffs?.[p0.playerId]?.aimBonus, 10);
  assert.equal(team.seasonalBuffs?.[p0.playerId]?.senBonus, 4);
  assert.equal(team.seasonalBuffs?.[p1.playerId]?.aimBonus, 2);
  assert.equal(team.team.状态, 50);

  // Map signature drill: Ascent 66 -> 82 (+16, becomes signature!), only 2 weakest non-target maps cool by -2
  const beforeMapSummary = summarizeTeamFivePillars(team, undefined, undefined, MAP_IDS.slice(0, 7)).mapComp;
  const mapRes = applyStagePrepAction(team, { actionId: 'map_signature_drill', targetMapId: 'ascent' }, MAP_IDS.slice(0, 7));
  assert.equal(team.mapKnowledge.ascent, 82);
  assert.ok(mapRes.attribution.title.includes('绝活图'));
  const afterMapSummary = summarizeTeamFivePillars(team, undefined, undefined, MAP_IDS.slice(0, 7)).mapComp;
  assert.ok(afterMapSummary >= beforeMapSummary + 2, `Core Top-5 map rating should visibly jump: ${beforeMapSummary} -> ${afterMapSummary}`);

  // Player agent expansion unlocks agent AND grants SYN +4 / SEN +3, rejecting duplicates
  const newAgent = p0.agents.includes('炼狱') ? '哈泊' : '炼狱';
  const synBefore = team.seasonalBuffs?.[p0.playerId]?.synBonus ?? 0;
  const senBefore = team.seasonalBuffs?.[p0.playerId]?.senBonus ?? 0;
  applyStagePrepAction(team, { actionId: 'player_agent_expand', targetPlayerId: p0.playerId, targetAgent: newAgent });
  assert.ok(team.seasonalBuffs?.[p0.playerId]?.extraAgents.includes(newAgent));
  assert.equal(team.seasonalBuffs?.[p0.playerId]?.synBonus, synBefore + 4);
  assert.equal(team.seasonalBuffs?.[p0.playerId]?.senBonus, senBefore + 3);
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
    assert.ok(max - min >= 45, `${p.clubId} map spread too flat: ${min}..${max}`);
    assert.ok(max >= 75 && max <= 85, `${p.clubId} strong map out of expected starting range: ${max}`);
    assert.ok(min >= 22 && min <= 34, `${p.clubId} weak map out of expected starting range: ${min}`);
    const atkSpread = Math.max(...p.attackProfile) - Math.min(...p.attackProfile);
    assert.ok(atkSpread >= 20, `${p.clubId} attack profile spread too flat: ${atkSpread}`);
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

test('INTERNATIONAL_CLUBS regions are accurate and CN clubs define boardGoal & rivals', () => {
  const byId = new Map(INTERNATIONAL_CLUBS.map((c) => [c.id, c.region]));
  assert.equal(byId.get('FNC'), 'EMEA');
  assert.equal(byId.get('TH'), 'EMEA');
  assert.equal(byId.get('PRX'), 'PAC');
  assert.equal(byId.get('GEN'), 'PAC');
  assert.equal(byId.get('T1'), 'PAC');
  assert.equal(byId.get('G2'), 'AMER');
  assert.equal(byId.get('NRG'), 'AMER');

  for (const profile of Object.values(CN_CLUB_STARTING_PROFILES)) {
    assert.ok(profile.boardGoal.trim().length >= 8, `${profile.clubId} missing boardGoal`);
    assert.ok(profile.rivals.length >= 2, `${profile.clubId} missing rivals`);
    assert.ok(!profile.rivals.includes(profile.clubId), `${profile.clubId} cannot rival itself`);
  }
});

test('buildAiTeamRoster & buildCnLeagueRosterList exclude playerIds without duplicates', () => {
  const baseEdg = buildAiTeamRoster('anti-dup-seed', 'EDG', 'CN');
  const excludedIds = new Set(baseEdg.players.slice(0, 3).map((p) => p.playerId));

  const filteredEdg = buildAiTeamRoster('anti-dup-seed', 'EDG', 'CN', excludedIds);
  assert.equal(filteredEdg.players.length, 5);
  assert.equal(new Set(filteredEdg.players.map((p) => p.playerId)).size, 5);
  for (const p of filteredEdg.players) {
    assert.equal(excludedIds.has(p.playerId), false, `Excluded player ${p.playerId} leaked into AI roster`);
  }

  const league = buildCnLeagueRosterList('anti-dup-seed', 'BLG', excludedIds);
  assert.equal(league.length, 11);
  for (const team of league) {
    assert.equal(team.players.length, 5);
    for (const p of team.players) {
      assert.equal(excludedIds.has(p.playerId), false, `Excluded player ${p.playerId} leaked into ${team.id}`);
    }
  }
});

test('buildMapReview populates mvpSide matching MVP player side even with duplicate playerIds', () => {
  const home = buildAiTeamRoster('mvp-side-seed', 'EDG', 'CN');
  const away = buildAiTeamRoster('mvp-side-seed', 'BLG', 'CN');
  const homeComp = recommendAgents(home.players, 'ascent');
  const awayComp = recommendAgents(away.players, 'ascent');
  const P: TacticalPriorities = { attack: [0, 1, 2, 3, 4], defense: [1, 0, 2, 3, 4] };
  const match = runSpatialMatch({
    seed: 'mvp-side-match',
    mapId: 'ascent',
    home,
    away,
    homeInitialSide: 'attack',
    homeAgents: homeComp.agents,
    awayAgents: awayComp.agents,
    homePriorities: P,
    awayPriorities: P,
  });

  const review = buildMapReview('ascent', match.rounds);
  assert.ok(review.playerStats && review.playerStats.length === 10);
  const top = review.playerStats[0]!;
  assert.equal(review.mvpPlayerId, top.playerId);
  assert.equal(review.mvpSide, top.side);

  // Explicit duplicate-playerId check: away's ZmjjKK gets all kills while home also has ZmjjKK
  const dupRound = {
    round: 1,
    mapId: 'ascent' as MapId,
    winner: 'def' as const,
    homeWon: false,
    scoreHome: 0,
    scoreAway: 1,
    homeSide: 'attack' as const,
    homeTactic: 'rush' as const,
    awayTactic: 'trap' as const,
    homeTacticName: '爆弹强攻',
    awayTacticName: '诱敌设伏',
    tacticMatchup: -3,
    homeEconomyPlan: 'pistol',
    awayEconomyPlan: 'pistol',
    homeEconomyDirective: 'normal' as const,
    homeAvgMoney: 800,
    awayAvgMoney: 800,
    expectedWinProb: 0.45,
    ticks: 30,
    summary: 'away ace',
    keyRoundTag: null,
    thrifty: false,
    timeoutActive: false,
    attributions: [],
    events: [
      {
        t: 0,
        type: 'round_start',
        units: [
          { id: 'A:0', name: 'ZmjjKK', playerId: 'zmjjkk', teamSlot: 'home', agent: '捷风' },
          { id: 'B:0', name: 'ZmjjKK', playerId: 'zmjjkk', teamSlot: 'away', agent: '霓虹' },
        ],
      },
      {
        t: 10,
        type: 'kill',
        side: 'defense',
        killerId: 'B:0',
        killer: 'ZmjjKK',
        killerPlayerId: 'zmjjkk',
        victimId: 'A:0',
        victim: 'ZmjjKK',
        victimPlayerId: 'zmjjkk',
        headshot: true,
      },
    ],
  };
  const dupReview = buildMapReview('ascent', [dupRound]);
  assert.equal(dupReview.mvpPlayerId, 'zmjjkk');
  assert.equal(dupReview.mvpSide, 'away');
});

test('simulateOtherSemifinal and buildStageBracketSummary are deterministic across all states', () => {
  const sf2a = simulateOtherSemifinal('bracket-seed', 0, false, 'EDG', 'BLG');
  const sf2b = simulateOtherSemifinal('bracket-seed', 0, false, 'EDG', 'BLG');
  assert.deepEqual(sf2a, sf2b);
  assert.ok(sf2a.teamA !== 'EDG' && sf2a.teamA !== 'BLG');
  assert.ok(sf2a.teamB !== 'EDG' && sf2a.teamB !== 'BLG');
  assert.ok(sf2a.scoreA === 2 || sf2a.scoreB === 2);
  assert.ok(sf2a.scoreA + sf2a.scoreB === 2 || sf2a.scoreA + sf2a.scoreB === 3);

  // Upcoming state
  const upcoming = buildStageBracketSummary({
    seed: 'bracket-seed',
    stageIndex: 0,
    playerClubId: 'EDG',
    semiOpponentClubId: 'BLG',
    playerStatus: 'upcoming',
  });
  assert.equal(upcoming.matches.length, 3);
  assert.equal(upcoming.matches[0]?.label, '半决赛 A');
  assert.equal(upcoming.matches[1]?.label, '半决赛 B');
  assert.equal(upcoming.matches[2]?.label, '总决赛 BO5');
  assert.equal(upcoming.matches[2]?.teamA, '待定');
  assert.equal(upcoming.matches[2]?.teamB, '待定');
  assert.equal(upcoming.champion, null);

  // In-final state
  const inFinal = buildStageBracketSummary({
    seed: 'bracket-seed',
    stageIndex: 0,
    playerClubId: 'EDG',
    semiOpponentClubId: 'BLG',
    semiScoreHome: 2,
    semiScoreAway: 1,
    playerStatus: 'in_final',
  });
  assert.equal(inFinal.matches[0]?.winner, 'EDG');
  assert.equal(inFinal.matches[1]?.winner, sf2a.winnerClubId);
  assert.equal(inFinal.matches[2]?.teamA, 'EDG');
  assert.equal(inFinal.matches[2]?.teamB, sf2a.winnerClubId);
  assert.equal(inFinal.matches[2]?.isPlayerMatch, true);
  assert.equal(inFinal.champion, null);

  // Completed (player wins BO5 final)
  const wonFinal = buildStageBracketSummary({
    seed: 'bracket-seed',
    stageIndex: 0,
    playerClubId: 'EDG',
    semiOpponentClubId: 'BLG',
    semiScoreHome: 2,
    semiScoreAway: 1,
    finalOpponentClubId: sf2a.winnerClubId,
    finalScoreHome: 3,
    finalScoreAway: 1,
    playerStatus: 'completed',
  });
  assert.equal(wonFinal.champion, 'EDG');
  assert.equal(wonFinal.matches[2]?.scoreA, 3);
  assert.equal(wonFinal.matches[2]?.scoreB, 1);

  // Completed (player lost semifinal -> AI-vs-AI BO5 final)
  const lostSemi = buildStageBracketSummary({
    seed: 'bracket-seed',
    stageIndex: 1,
    playerClubId: 'EDG',
    semiOpponentClubId: 'PRX',
    semiScoreHome: 1,
    semiScoreAway: 2,
    playerStatus: 'completed',
  });
  assert.equal(lostSemi.isInternational, true);
  assert.equal(lostSemi.matches[2]?.isPlayerMatch, false);
  assert.equal(lostSemi.matches[2]?.teamA, 'PRX');
  assert.ok(lostSemi.matches[2]?.scoreA === 3 || lostSemi.matches[2]?.scoreB === 3);
  assert.ok(lostSemi.champion === lostSemi.matches[2]?.teamA || lostSemi.champion === lostSemi.matches[2]?.teamB);
});

test('buildCnLeagueStandings returns 12 properly sorted CN clubs and honors player results', () => {
  const playerResults = [
    { stageIndex: 0, rank: 1, pointsGain: 6, championClubId: 'EDG' },
    { stageIndex: 1, rank: 2, pointsGain: 4 },
    { stageIndex: 2, rank: 1, pointsGain: 6, championClubId: 'EDG' },
  ];
  const standingsA = buildCnLeagueStandings('standings-seed', 'EDG', playerResults, 3);
  const standingsB = buildCnLeagueStandings('standings-seed', 'EDG', playerResults, 3);
  assert.deepEqual(standingsA, standingsB);
  assert.equal(standingsA.length, 12);

  const playerEntry = standingsA.find((e) => e.clubId === 'EDG');
  assert.ok(playerEntry);
  assert.equal(playerEntry.isPlayer, true);
  assert.equal(playerEntry.points, 16);
  assert.equal(playerEntry.titles, 2);
  assert.equal(playerEntry.bestRank, 1);
  assert.equal(standingsA.filter((e) => e.isPlayer).length, 1);

  // Verify sorting invariant: points DESC, titles DESC, bestRank ASC
  for (let i = 1; i < standingsA.length; i++) {
    const prev = standingsA[i - 1]!;
    const curr = standingsA[i]!;
    assert.ok(
      prev.points > curr.points ||
        (prev.points === curr.points && prev.titles > curr.titles) ||
        (prev.points === curr.points && prev.titles === curr.titles && (prev.bestRank ?? 999) <= (curr.bestRank ?? 999)),
      `Standings out of order at index ${i}: ${JSON.stringify(prev)} vs ${JSON.stringify(curr)}`
    );
  }
});

test('buildOpponentScouting respects revealedMapCount, revealStarCondition, and TACTIC_MATRIX counters', () => {
  const edg = buildAiTeamRoster('scout-seed', 'EDG', 'CN');
  // Force deterministic tactic priorities: attack[0] = 0 (爆弹强攻), defense[0] = 0 (前压争夺)
  edg.tacticPriorities = { attack: [0, 4, 1, 3, 2], defense: [0, 3, 2, 1, 4] };
  const activeMaps: MapId[] = ['ascent', 'sunset', 'split', 'haven', 'lotus', 'breeze', 'fracture'];

  const basic = buildOpponentScouting(edg, activeMaps, {
    roundLabel: '半决赛 BO3',
    bestOf: 3,
    revealedMapCount: 2,
    revealStarCondition: false,
  });
  assert.equal(basic.clubId, 'EDG');
  assert.equal(basic.strongMaps.length, 2);
  assert.ok(basic.strongMaps[0]!.score >= basic.strongMaps[1]!.score);
  assert.ok(basic.weakMap !== null);
  assert.ok(basic.weakMap.score <= basic.strongMaps[1]!.score);
  assert.equal(basic.starPlayers.length, 2);
  assert.ok(basic.starPlayers.every((sp) => sp.traitConditionHint === null));
  assert.equal(basic.favoriteAttackTactic, '爆弹强攻');
  assert.equal(basic.favoriteDefenseTactic, '前压争夺');
  // TACTIC_MATRIX: defense index 2 (诱敌设伏) beats attack 0 (爆弹强攻) by +3; attack index 0 (爆弹强攻) beats defense 0 (前压争夺) by +3
  assert.ok(basic.counterAttackHint.includes('诱敌设伏'));
  assert.ok(basic.counterDefenseHint.includes('爆弹强攻'));

  const prestige = buildOpponentScouting(edg, activeMaps, {
    roundLabel: '总决赛 BO5',
    bestOf: 5,
    revealedMapCount: 3,
    revealStarCondition: true,
  });
  assert.equal(prestige.strongMaps.length, 3);
  assert.equal(prestige.bestOf, 5);
  assert.ok(
    prestige.starPlayers.some((sp) => sp.traitOrMoment !== null && typeof sp.traitConditionHint === 'string' && sp.traitConditionHint.length > 0),
    `Expected revealed star condition hint for EDG stars, got ${JSON.stringify(prestige.starPlayers)}`
  );
});

test('unified pack system enforces Elite Imports (0% Bronze overseas) and 73-80 starter sweet spot', () => {
  const bestMeans: number[] = [];
  let importTotal = 0;
  let importBronze = 0;
  let importGoldPlus = 0;

  for (let i = 0; i < 80; i++) {
    const packs = generateStarterThreePacks(`elite-imp-${i}`);
    let bestPackMean = 0;
    for (const p of packs) {
      assert.equal(p.cards.length, 8, 'Unified starter pack should contain 8 cards');
      assert.ok(p.goldCount + p.diamondCount >= 1, 'Every starter pack guarantees at least 1 Gold/Diamond centerpiece');
      assert.ok(p.goldCount + p.diamondCount <= 2, 'Starter pack soft cap prevents early bloat');
      assert.ok(p.highestTier === '钻' || p.highestTier === '金', `Expected highestTier 金/钻, got ${p.highestTier}`);

      for (const c of p.cards) {
        if (isImportRegion(c.region)) {
          importTotal++;
          if (c.tier === '铜') importBronze++;
          if (c.tier === '金' || c.tier === '钻') importGoldPlus++;
        }
      }

      const recCards = p.recommendedLineupIds.map((id) => p.cards.find((c) => c.cardId === id)!);
      const mean = recCards.reduce((s, c) => s + 0.42 * c.AIM + 0.30 * c.SYN + 0.28 * c.SEN, 0) / 5;
      if (mean > bestPackMean) bestPackMean = mean;
    }
    bestMeans.push(bestPackMean);
  }

  bestMeans.sort((a, b) => a - b);
  const p50 = bestMeans[Math.floor(bestMeans.length * 0.5)]!;
  assert.equal(importBronze, 0, 'Overseas import slots must NEVER roll Bronze cards');
  assert.ok(importTotal > 0 && importGoldPlus / importTotal >= 0.25, 'Overseas imports should carry strong Gold/Diamond share');
  assert.ok(p50 >= 73.0 && p50 <= 80.0, `Starter P50 mean (${p50.toFixed(1)}) should sit in 73-80 sweet spot`);

  // Also verify enhanced & summit packs maintain 0% Bronze overseas + maxSwaps=2
  for (let i = 0; i < 30; i++) {
    const enh = generateGlobalMixPack(`enh-${i}`, 'enhanced', i);
    const sum = generateGlobalMixPack(`sum-${i}`, 'summit', i);
    assert.equal(enh.cards.length, 8);
    assert.equal(enh.maxSwaps, 2);
    assert.equal(sum.cards.length, 8);
    assert.equal(sum.maxSwaps, 2);
    assert.ok(enh.cards.every((c) => !isImportRegion(c.region) || c.tier !== '铜'));
    assert.ok(sum.cards.every((c) => c.tier !== '铜'), 'Summit pack must contain 0 Bronze cards');
  }
});

test('scout mini-pack generates 3 unique cards, excludes current roster, and respects role/import focus', () => {
  const starter = generateStarterThreePacks('scout-focus-seed')[0]!;
  const roster = starter.recommendedLineupIds.map((id) => starter.cards.find((c) => c.cardId === id)!);
  const exclude = new Set(roster.map((c) => c.playerId));

  const ctrlPack = generateScoutMiniPack('scout-focus-seed', 0, 'controller', exclude);
  assert.equal(ctrlPack.kind, 'scout');
  assert.equal(ctrlPack.cards.length, 3);
  assert.equal(ctrlPack.maxSwaps, 1);
  assert.equal(ctrlPack.focus, 'controller');
  assert.ok(ctrlPack.cards.every((c) => !exclude.has(c.playerId)), 'Scout pack must exclude current roster players');
  assert.ok(
    ctrlPack.cards.filter((c) => c.agents.some((a) => getAgentRole(a) === 'controller')).length >= 2,
    'Controller focus should match at least 2 of 3 scout slots'
  );

  const impPack = generateScoutMiniPack('scout-focus-seed', 2, 'import', exclude);
  assert.equal(impPack.cards.length, 3);
  assert.ok(impPack.importCount >= 2, 'Import focus should heavily favor overseas stars');
  assert.ok(impPack.cards.every((c) => !isImportRegion(c.region) || c.tier !== '铜'), 'Overseas scout cards must never be Bronze');
});
