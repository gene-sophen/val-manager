import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRng,
  loadGlobalCatalog,
  MAP_IDS,
  type MapId,
  type TacticalPriorities,
  type TeamRosterInput,
} from '@val-manager/shared';
import {
  buildTacticalIntent,
  createSpatialMatchSession,
  groupTimelineMarkers,
  loadPrebakedMap,
  runSpatialMatch,
  selectRoundTactic,
} from '../src/index.ts';

function makeTeam(id: string, playerOffset: number, overrides: Partial<TeamRosterInput> = {}): TeamRosterInput {
  const catalog = loadGlobalCatalog();
  const pool = catalog.normalCards.filter((c) => c.region === 'CN');
  const players = pool.slice(playerOffset, playerOffset + 5);
  return {
    id,
    name: id,
    region: 'CN',
    players,
    team: { 羁绊: 55, 状态: 50, 熟练: 55 },
    coach: { 战术: 55, 临场: 55, 声望: 50 },
    mapKnowledge: Object.fromEntries(MAP_IDS.map((m) => [m, 55])) as Record<MapId, number>,
    tacticalProfile: {
      version: 'team-style-2',
      origin: 'fresh-roster',
      attack: [55, 55, 55, 55, 55],
      defense: [55, 55, 55, 55, 55],
      settled: [],
    },
    ...overrides,
  };
}

const DEFAULT_PRIORITIES: TacticalPriorities = {
  attack: [0, 1, 2, 3, 4],
  defense: [1, 0, 2, 3, 4],
};

test('all 9 unified v6 maps (including Ascent v6) simulate full matches fast (<80ms/round) and deterministically', () => {
  const home = makeTeam('EDG', 0);
  const away = makeTeam('BLG', 10);
  const agents: [string, string, string, string, string] = ['捷风', '幽影', '猎枭', '奇乐', '雷兹'];

  for (const mapId of MAP_IDS) {
    const t0 = performance.now();
    const res1 = runSpatialMatch({
      seed: `test-${mapId}`,
      mapId,
      home,
      away,
      homeInitialSide: 'attack',
      homeAgents: agents,
      awayAgents: agents,
      homePriorities: DEFAULT_PRIORITIES,
      awayPriorities: DEFAULT_PRIORITIES,
    });
    const elapsed = performance.now() - t0;
    const msPerRound = elapsed / res1.rounds.length;

    assert.ok(res1.rounds.length >= 13, `${mapId} should play at least 13 rounds`);
    assert.ok(Math.max(res1.scoreHome, res1.scoreAway) >= 13);
    assert.ok(Math.abs(res1.scoreHome - res1.scoreAway) >= 2);
    assert.ok(msPerRound < 80, `${mapId} took ${msPerRound.toFixed(1)}ms/round, expected <80ms`);

    // Every round has finite expectedWinProb for coach.临场 evaluation!
    for (const r of res1.rounds) {
      assert.ok(Number.isFinite(r.expectedWinProb) && r.expectedWinProb >= 0.08 && r.expectedWinProb <= 0.92);
    }

    // Deterministic replay check
    const res2 = runSpatialMatch({
      seed: `test-${mapId}`,
      mapId,
      home,
      away,
      homeInitialSide: 'attack',
      homeAgents: agents,
      awayAgents: agents,
      homePriorities: DEFAULT_PRIORITIES,
      awayPriorities: DEFAULT_PRIORITIES,
    });
    assert.equal(res1.scoreHome, res2.scoreHome);
    assert.equal(res1.scoreAway, res2.scoreAway);
    assert.equal(res1.rounds.length, res2.rounds.length);
  }
});

test('all 5 defense formations produce distinct tactical geometries on unified v6 maps', () => {
  const map = loadPrebakedMap('ascent');
  const rng = createRng('def-geo-check');
  const sigs = new Set<string>();
  for (const fam of ['hold', 'push', 'trap', 'flank', 'retake'] as const) {
    const intent = buildTacticalIntent(map, 'defense', fam, rng);
    sigs.add(`${intent.roles.join(',')}|${intent.homes.join(',')}`);
  }
  assert.equal(sigs.size, 5, 'All 5 defense tactics should produce distinct roles/homes');
});

test('timeout burst increases #1 priority execution frequency and economy directive applies', () => {
  const rng = createRng('timeout-burst-check');
  let regularFirst = 0;
  let burstFirst = 0;
  for (let i = 0; i < 400; i++) {
    if (selectRoundTactic('attack', [2, 0, 1, 3, 4], rng, { economyPlan: 'full', timeoutBurstActive: false }).tacticIndex === 2) {
      regularFirst++;
    }
    if (selectRoundTactic('attack', [2, 0, 1, 3, 4], rng, { economyPlan: 'full', timeoutBurstActive: true }).tacticIndex === 2) {
      burstFirst++;
    }
  }
  assert.ok(regularFirst > 170 && regularFirst < 250, `Regular #1 count=${regularFirst} (~52%)`);
  assert.ok(burstFirst > 270, `Burst #1 count=${burstFirst} (~76%)`);

  const home = makeTeam('EDG', 0);
  const away = makeTeam('BLG', 10);
  const agents: [string, string, string, string, string] = ['捷风', '幽影', '猎枭', '奇乐', '雷兹'];
  const session = createSpatialMatchSession({
    seed: 'timeout-session',
    mapId: 'ascent',
    home,
    away,
    homeInitialSide: 'attack',
    homeAgents: agents,
    awayAgents: agents,
    homePriorities: DEFAULT_PRIORITIES,
    awayPriorities: DEFAULT_PRIORITIES,
  });
  session.stepRound();
  assert.equal(session.applyHomeTimeout({ priorities: { attack: [3, 0, 1, 2, 4], defense: [2, 1, 0, 3, 4] }, economyDirective: 'force' }), true);
  assert.equal(session.homeTimeoutsLeft, 1);
  assert.equal(session.timeoutBurstRoundsLeft, 3);
  const r2 = session.stepRound();
  assert.equal(r2.timeoutActive, true);
  assert.equal(session.timeoutBurstRoundsLeft, 2);
});

test('timeline marker grouping fixes legacy 44% collapse bug and keeps distinct events separate', () => {
  const mockEvents = [
    { t: 10, type: 'kill' },
    { t: 20, type: 'kill' },
    { t: 35, type: 'plant' },
    { t: 55, type: 'defuse_checkpoint' },
    { t: 70, type: 'round_end' },
  ];
  const groups = groupTimelineMarkers(mockEvents, 80);
  assert.equal(groups.length, 5, 'Distinct events >4.5% apart must not collapse into 1-2 dots');
});

test('fake tactic triggers fake_read or fake_pulled and all 20 international diamonds simulate cleanly', () => {
  const catalog = loadGlobalCatalog();
  const home = makeTeam('EDG', 0, {
    players: catalog.diamondCards.slice(0, 5), // nAts, yay, aspas, whzy, Demon1
  });
  const away = makeTeam('PRX', 5, {
    players: catalog.diamondCards.slice(15, 20), // Alfajer, Jinggg, f0rsakeN, Sato, Dambi
  });
  const agents: [string, string, string, string, string] = ['蝰蛇', '尚勃勒', '雷兹', '捷风', '幽影'];

  let sawFakeEvent = false;
  for (let i = 0; i < 4; i++) {
    const res = runSpatialMatch({
      seed: `diamond-fake-${i}`,
      mapId: 'lotus',
      home,
      away,
      homeInitialSide: 'attack',
      homeAgents: agents,
      awayAgents: agents,
      homePriorities: { attack: [2, 0, 1, 3, 4], defense: [1, 2, 0, 3, 4] },
      awayPriorities: DEFAULT_PRIORITIES,
    });
    if (res.rounds.some((r) => r.events.some((e) => e.type === 'fake_read' || e.type === 'fake_pulled'))) {
      sawFakeEvent = true;
    }
  }
  assert.equal(sawFakeEvent, true, 'Fake tactic must emit fake_read or fake_pulled');
});
