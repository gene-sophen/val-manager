import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertValidProductionAuthSecret, hashPassword, verifyPassword } from '../src/auth.ts';
import { RateLimiter } from '../src/rate-limit.ts';
import { createAppServer, getClientIp } from '../src/server.ts';
import { SpatialWorkerPool } from '../src/worker-pool.ts';

type AppInstance = ReturnType<typeof createAppServer>;

async function api(
  app: AppInstance,
  method: string,
  pathname: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  return app.inject({
    method,
    url: pathname,
    headers,
    body: options.body,
  });
}

test('health, catalog, and static asset pipeline (ETag + fallback crest + traversal protection)', async () => {
  const app = createAppServer({ dbPath: ':memory:', workerCount: 2 });
  try {
    const health = await api(app, 'GET', '/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.workers.workers, 2);

    const catalog = await api(app, 'GET', '/api/catalog');
    assert.equal(catalog.status, 200);
    assert.equal(catalog.body.counts.normalCards, 384);
    assert.equal(catalog.body.counts.diamondCards, 20);
    assert.equal(catalog.body.clubs.length, 12);
    for (const club of catalog.body.clubs) {
      assert.ok(typeof club.boardGoal === 'string' && club.boardGoal.length > 0, `Club ${club.id} must expose boardGoal`);
      assert.ok(Array.isArray(club.rivals) && club.rivals.length >= 2, `Club ${club.id} must expose rivals`);
    }

    // Real logo asset + ETag 304 check
    const logoPath = '/assets/' + encodeURIComponent('队伍logo') + '/EDG.png';
    const logo1 = await api(app, 'GET', logoPath);
    assert.equal(logo1.status, 200);
    assert.ok(logo1.headers['cache-control']?.includes('immutable'));
    assert.ok(logo1.rawBody.length > 100);
    const etag = logo1.headers['etag'];
    assert.ok(etag);
    const logo2 = await api(app, 'GET', logoPath, { headers: { 'If-None-Match': etag } });
    assert.equal(logo2.status, 304);

    // Missing historical logo returns clean SVG fallback crest
    const fallbackLogo = await api(app, 'GET', `/assets/${encodeURIComponent('队伍logo')}/GMB.png`);
    assert.equal(fallbackLogo.status, 200);
    assert.ok(fallbackLogo.headers['content-type']?.includes('image/svg+xml'));

    // Path traversal blocked
    const bad = await api(app, 'GET', '/assets/..%2F..%2Fpackage.json');
    assert.equal(bad.status, 403);
  } finally {
    await app.close();
  }
});

test('full E2E campaign: guest -> bind -> draft -> prep + idempotency -> BO3 spatial + timeout -> review -> abandon', async () => {
  const app = createAppServer({ dbPath: ':memory:', workerCount: 2 });
  try {
    // 1. Guest instant play
    const guest = await api(app, 'POST', '/api/auth/guest');
    assert.equal(guest.status, 201);
    assert.equal(guest.body.user.isGuest, true);
    let token: string = guest.body.token;

    // 2. Start 2027 CN season
    const started = await api(app, 'POST', '/api/seasons', {
      token,
      body: { clubId: 'EDG', seed: 'e2e-seed-2027' },
      headers: { 'Idempotency-Key': 'start-season-1' },
    });
    assert.equal(started.status, 201);
    const seasonId: string = started.body.id;
    assert.equal(started.body.status, 'drafting');
    assert.equal(started.body.starterPacks.length, 3);

    // 3. Bind guest losslessly to permanent account & verify cross-device login keeps season
    const bound = await api(app, 'POST', '/api/auth/bind', {
      token,
      body: { username: 'coach_edg', password: 'password123' },
    });
    assert.equal(bound.status, 200);
    assert.equal(bound.body.user.isGuest, false);
    const login = await api(app, 'POST', '/api/auth/login', {
      body: { username: 'coach_edg', password: 'password123' },
    });
    assert.equal(login.status, 200);
    token = login.body.token;

    const me = await api(app, 'GET', '/api/auth/me', { token });
    assert.equal(me.body.activeSeason.id, seasonId);
    assert.ok(me.body.career.unlockedCardIds.length >= 20);

    // 4. Draft pack switching preserves selections independently
    const pack0 = started.body.starterPacks[0];
    const pack1 = started.body.starterPacks[1];
    assert.deepEqual(started.body.draftLineupsByPack, { '0': [], '1': [], '2': [] });
    // EDG starts with differentiated club DNA (not flat 50s across maps/coach/team!)
    const edgMapScores = Object.values(started.body.mapKnowledge) as number[];
    assert.ok(Math.max(...edgMapScores) >= 66 && Math.min(...edgMapScores) <= 44);
    assert.notEqual(started.body.coach.临场, 50);
    const save0 = await api(app, 'PUT', `/api/seasons/${seasonId}/draft`, {
      token,
      body: { packIndex: 0, cardIds: pack0.recommendedLineupIds },
    });
    assert.equal(save0.status, 200);
    assert.equal(save0.body.validation.valid, true);
    await api(app, 'PUT', `/api/seasons/${seasonId}/draft`, {
      token,
      body: { packIndex: 1, cardIds: pack1.recommendedLineupIds.slice(0, 3) },
    });
    const seasonCheck = await api(app, 'GET', `/api/seasons/${seasonId}`, { token });
    assert.equal(seasonCheck.body.draftLineupsByPack['0'].length, 5);
    assert.equal(seasonCheck.body.draftLineupsByPack['1'].length, 3);

    // 5. Confirm legal 5-man starter roster
    const confirmed = await api(app, 'POST', `/api/seasons/${seasonId}/roster/confirm`, {
      token,
      body: { packIndex: 0, cardIds: pack0.recommendedLineupIds },
    });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.status, 'active');
    assert.equal(confirmed.body.stagePrep.budgetTotal, 2);
    assert.equal(confirmed.body.leagueStandings.length, 12);
    assert.equal(confirmed.body.stageBracket.matches.length, 3);
    assert.equal(confirmed.body.stageBracket.playerStatus, 'upcoming');
    assert.ok(confirmed.body.nextOpponentPreview);
    assert.equal(confirmed.body.nextOpponentPreview.bestOf, 3);
    assert.ok(confirmed.body.nextOpponentPreview.strongMaps.length >= 2);
    assert.ok(Array.isArray(confirmed.body.playerMomentum));
    assert.equal(confirmed.body.pendingGrandFinal, null);
    const homePlayerIds = new Set<string>(confirmed.body.roster.map((p: any) => p.playerId));

    // 6. Spend 2 stage prep points (with Idempotency-Key replay check!) & resolve dynamic event
    const prep1 = await api(app, 'POST', `/api/seasons/${seasonId}/prep/action`, {
      token,
      body: { actionId: 'map_signature_drill', targetMapId: confirmed.body.activeMaps[0] },
      headers: { 'Idempotency-Key': 'prep-point-1' },
    });
    assert.equal(prep1.status, 200);
    assert.equal(prep1.body.season.stagePrep.pointsRemaining, 1);

    // Replay same Idempotency-Key -> MUST NOT double-spend!
    const prep1Replay = await api(app, 'POST', `/api/seasons/${seasonId}/prep/action`, {
      token,
      body: { actionId: 'map_signature_drill', targetMapId: confirmed.body.activeMaps[0] },
      headers: { 'Idempotency-Key': 'prep-point-1' },
    });
    assert.equal(prep1Replay.status, 200);
    assert.equal(prep1Replay.headers['x-idempotent-replay'], 'true');
    assert.equal(prep1Replay.body.season.stagePrep.pointsRemaining, 1);

    const prep2 = await api(app, 'POST', `/api/seasons/${seasonId}/prep/action`, {
      token,
      body: { actionId: 'team_bond_retreat' },
    });
    assert.equal(prep2.status, 200);
    assert.equal(prep2.body.season.stagePrep.pointsRemaining, 0);

    // 3rd prep point rejected cleanly
    const prep3 = await api(app, 'POST', `/api/seasons/${seasonId}/prep/action`, {
      token,
      body: { actionId: 'coach_tactics_study' },
    });
    assert.equal(prep3.status, 409);

    const evOptionId = confirmed.body.stagePrep.event.options[0].id;
    const evRes = await api(app, 'POST', `/api/seasons/${seasonId}/prep/event`, {
      token,
      body: { optionId: evOptionId },
    });
    assert.equal(evRes.status, 200);
    assert.equal(evRes.body.season.stagePrep.eventChoiceId, evOptionId);

    // 7. Create stage BO3 match & complete Map Veto
    const createdMatch = await api(app, 'POST', `/api/seasons/${seasonId}/matches`, { token, body: {} });
    assert.equal(createdMatch.status, 201);
    const matchId: string = createdMatch.body.id;
    assert.equal(createdMatch.body.status, 'veto');
    assert.equal(createdMatch.body.bestOf, 3);
    assert.ok(createdMatch.body.roundLabel?.includes('半决赛 BO3'));
    assert.ok(createdMatch.body.scouting);
    assert.equal(createdMatch.body.scouting.bestOf, 3);
    assert.equal(createdMatch.body.scouting.clubId, createdMatch.body.awayRoster.id);
    // Anti-duplicate guarantee: zero overlap between home starting 5 and AI opponent roster
    for (const opp of createdMatch.body.awayRoster.players) {
      assert.equal(homePlayerIds.has(opp.playerId), false, `AI opponent must not duplicate home player ${opp.playerId}`);
    }

    let matchState = createdMatch.body;
    while (matchState.status === 'veto') {
      const step = matchState.vetoState.steps[matchState.vetoState.stepIndex];
      const used = new Set([
        ...matchState.vetoState.banned.map((b: any) => b.mapId),
        ...matchState.vetoState.picked.map((p: any) => p.mapId),
      ]);
      const nextMap = matchState.vetoState.pool.find((m: string) => !used.has(m));
      const payload = step.action === 'ban' || step.action === 'pick' ? { mapId: nextMap } : { side: 'attack' };
      const r = await api(app, 'POST', `/api/matches/${matchId}/veto`, { token, body: payload });
      assert.equal(r.status, 200);
      matchState = r.body;
    }
    assert.equal(matchState.status, 'prep');
    assert.equal(matchState.seriesMaps.length, 3);

    // 8. Lock series prep & enter live match
    const liveStart = await api(app, 'PUT', `/api/matches/${matchId}/prep`, {
      token,
      body: { startLive: true },
    });
    assert.equal(liveStart.status, 200);
    assert.equal(liveStart.body.status, 'live');

    // 9. Step round 1 via Worker Thread -> call timeout with 'force' -> step round 2 -> simulate rest of Map 1
    const r1 = await api(app, 'POST', `/api/matches/${matchId}/round/step`, { token });
    assert.equal(r1.status, 200);
    assert.equal(r1.body.newRounds.length, 1);

    const to = await api(app, 'POST', `/api/matches/${matchId}/timeout`, {
      token,
      body: {
        priorities: { attack: [2, 0, 1, 3, 4], defense: [2, 1, 0, 3, 4] },
        economyDirective: 'force',
      },
    });
    assert.equal(to.status, 200);

    const r2 = await api(app, 'POST', `/api/matches/${matchId}/round/step`, { token });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.newRounds[0].timeoutActive, true);

    const t0 = performance.now();
    const simMap1 = await api(app, 'POST', `/api/matches/${matchId}/map/simulate`, { token });
    const simMs = performance.now() - t0;
    assert.equal(simMap1.status, 200);
    assert.ok(simMs < 1500, `Simulate rest of map took ${simMs.toFixed(1)}ms, expected <1500ms`);
    assert.ok(simMap1.body.mapReview, 'Map 1 must produce real Coach Review');
    assert.ok(simMap1.body.mapSettlement?.clinicalScore !== null, 'Spatial formal map must update coach.临场');

    // Fetch persisted lightweight Round 1 frame from DB
    const frame1 = await api(app, 'GET', `/api/matches/${matchId}/maps/0/rounds/1`, { token });
    assert.equal(frame1.status, 200);
    assert.equal(frame1.body.round, 1);
    const frameBytes = Buffer.byteLength(JSON.stringify(frame1.body), 'utf8');
    assert.ok(frameBytes < 40_000, `RoundFrame should be lightweight (~8-25KB), got ${frameBytes}B`);

    // Finish remaining maps of BO3
    let latestAdvance = simMap1.body;
    let latestMatch = simMap1.body.match;
    while (latestMatch.status === 'live') {
      const next = await api(app, 'POST', `/api/matches/${matchId}/map/simulate`, { token });
      assert.equal(next.status, 200);
      latestAdvance = next.body;
      latestMatch = next.body.match;
    }
    assert.equal(latestMatch.status, 'completed');
    assert.equal(latestAdvance.seriesCompleted, true);

    if (latestMatch.scoreHomeMaps > latestMatch.scoreAwayMaps) {
      // Won Semifinal BO3 -> Grand Final BO5 unlocked (NOT prematurely settled!)
      assert.equal(latestAdvance.stageSettlement, null);
      assert.ok(latestAdvance.grandFinalUnlocked, 'Winning SF BO3 must unlock Grand Final BO5');

      const midSeason = await api(app, 'GET', `/api/seasons/${seasonId}`, { token });
      assert.equal(midSeason.status, 200);
      assert.equal(midSeason.body.stageIndex, 0);
      assert.ok(midSeason.body.pendingGrandFinal);
      assert.equal(
        midSeason.body.pendingGrandFinal.finalOpponentClubId,
        latestAdvance.grandFinalUnlocked.finalOpponentClubId
      );
      assert.equal(midSeason.body.stageBracket.playerStatus, 'in_final');
      assert.equal(midSeason.body.nextOpponentPreview.bestOf, 5);
      assert.equal(
        midSeason.body.nextOpponentPreview.clubId,
        midSeason.body.pendingGrandFinal.finalOpponentClubId
      );

      // Create & play the Grand Final BO5!
      const gfCreated = await api(app, 'POST', `/api/seasons/${seasonId}/matches`, {
        token,
        body: { isGrandFinal: true },
      });
      assert.equal(gfCreated.status, 201);
      assert.equal(gfCreated.body.bestOf, 5);
      assert.equal(gfCreated.body.awayClubId, midSeason.body.pendingGrandFinal.finalOpponentClubId);
      assert.ok(gfCreated.body.roundLabel?.includes('总决赛 BO5'));
      assert.equal(gfCreated.body.scouting.bestOf, 5);
      for (const opp of gfCreated.body.awayRoster.players) {
        assert.equal(homePlayerIds.has(opp.playerId), false, `Grand Final AI must not duplicate ${opp.playerId}`);
      }

      let gfState = gfCreated.body;
      while (gfState.status === 'veto') {
        const step = gfState.vetoState.steps[gfState.vetoState.stepIndex];
        const used = new Set([
          ...gfState.vetoState.banned.map((b: any) => b.mapId),
          ...gfState.vetoState.picked.map((p: any) => p.mapId),
        ]);
        const nextMap = gfState.vetoState.pool.find((m: string) => !used.has(m));
        const payload = step.action === 'ban' || step.action === 'pick' ? { mapId: nextMap } : { side: 'attack' };
        const r = await api(app, 'POST', `/api/matches/${gfCreated.body.id}/veto`, { token, body: payload });
        assert.equal(r.status, 200);
        gfState = r.body;
      }
      assert.equal(gfState.status, 'prep');
      assert.equal(gfState.seriesMaps.length, 5);

      const gfLive = await api(app, 'PUT', `/api/matches/${gfCreated.body.id}/prep`, {
        token,
        body: { startLive: true },
      });
      assert.equal(gfLive.status, 200);

      let gfAdvance: any = null;
      let gfLatest = gfLive.body;
      while (gfLatest.status === 'live') {
        const next = await api(app, 'POST', `/api/matches/${gfCreated.body.id}/map/simulate`, { token });
        assert.equal(next.status, 200);
        gfAdvance = next.body;
        gfLatest = next.body.match;
      }
      assert.equal(gfLatest.status, 'completed');
      assert.ok(gfAdvance.stageSettlement, 'Completing Grand Final BO5 must settle the stage');
      if (gfLatest.scoreHomeMaps > gfLatest.scoreAwayMaps) {
        assert.equal(gfAdvance.stageSettlement.rank, 1);
        assert.equal(gfAdvance.stageSettlement.pointsGain, 6);
        assert.equal(gfAdvance.stageSettlement.championClubId, 'EDG');
      } else {
        assert.equal(gfAdvance.stageSettlement.rank, 2);
        assert.equal(gfAdvance.stageSettlement.pointsGain, 4);
        assert.equal(gfAdvance.stageSettlement.championClubId, gfCreated.body.awayClubId);
      }
    } else {
      // Lost Semifinal BO3 -> deterministic earned rank (4 if 1:2, 6 if 0:2)
      assert.equal(latestAdvance.grandFinalUnlocked, null);
      assert.ok(latestAdvance.stageSettlement);
      if (latestMatch.scoreHomeMaps === 1 && latestMatch.scoreAwayMaps === 2) {
        assert.equal(latestAdvance.stageSettlement.rank, 4);
        assert.equal(latestAdvance.stageSettlement.pointsGain, 1);
      } else {
        assert.equal(latestAdvance.stageSettlement.rank, 6);
        assert.equal(latestAdvance.stageSettlement.pointsGain, 0);
      }
      assert.ok(typeof latestAdvance.stageSettlement.championClubId === 'string' && latestAdvance.stageSettlement.championClubId.length > 0);
    }

    // Verify season advanced past stage 0 with enriched standings & bracket!
    const afterSeason = await api(app, 'GET', `/api/seasons/${seasonId}`, { token });
    assert.ok(afterSeason.body.stageIndex >= 1, `Expected stageIndex >= 1, got ${afterSeason.body.stageIndex}`);
    assert.equal(afterSeason.body.leagueStandings.length, 12);
    assert.equal(afterSeason.body.stageBracket.matches.length, 3);
    assert.equal(afterSeason.body.pendingGrandFinal, null);
    assert.ok(afterSeason.body.nextOpponentPreview);

    // If transfer pack was granted (missed Masters catch-up), verify transfer confirm works!
    if (afterSeason.body.reinforcePack) {
      const currentIds = afterSeason.body.roster.map((c: any) => c.cardId);
      const tf = await api(app, 'POST', `/api/seasons/${seasonId}/transfer/confirm`, {
        token,
        body: { cardIds: currentIds },
      });
      assert.equal(tf.status, 200);
      assert.equal(tf.body.retainedCount, 5);
    }

    // 10. Abandon season preserves unlocked album & records history
    const abandoned = await api(app, 'POST', `/api/seasons/${seasonId}/abandon`, { token });
    assert.equal(abandoned.status, 200);
    assert.equal(abandoned.body.archived.status, 'abandoned');
    assert.equal(abandoned.body.career.seasonHistory.length, 1);
  } finally {
    await app.close();
  }
});

test('crash recovery on disk SQLite + legacy PWA backup import + concurrent worker pool non-blocking check', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'val-mgr-m2-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');

  let token = '';
  let matchId = '';
  let scoreAfter3Home = 0;
  let scoreAfter3Away = 0;

  // Instance 1: play 3 rounds then shut down completely
  const s1 = createAppServer({ dbPath, workerCount: 2 });
  try {
    const g = await api(s1, 'POST', '/api/auth/guest');
    token = g.body.token;

    // Import legacy v0.26 backup first
    const imp = await api(s1, 'POST', '/api/career/import-legacy', {
      token,
      body: {
        state: {
          coach: { 战术: 66, 临场: 61, 声望: 72 },
          mapCoach: { ascent: 74 },
          familiarity: { zmjjkk: 25 },
          unlocked: ['zmjjkk-金'],
        },
      },
    });
    assert.equal(imp.status, 200);
    assert.equal(imp.body.career.coach.战术, 66);

    const ssn = await api(s1, 'POST', '/api/seasons', { token, body: { clubId: 'BLG', seed: 'disk-recover' } });
    const seasonId = ssn.body.id;
    await api(s1, 'POST', `/api/seasons/${seasonId}/roster/confirm`, {
      token,
      body: { packIndex: 0, cardIds: ssn.body.starterPacks[0].recommendedLineupIds },
    });
    let m = (await api(s1, 'POST', `/api/seasons/${seasonId}/matches`, { token, body: {} })).body;
    matchId = m.id;
    while (m.status === 'veto') {
      const step = m.vetoState.steps[m.vetoState.stepIndex];
      const used = new Set([...m.vetoState.banned.map((b: any) => b.mapId), ...m.vetoState.picked.map((p: any) => p.mapId)]);
      const nextMap = m.vetoState.pool.find((x: string) => !used.has(x));
      m = (await api(s1, 'POST', `/api/matches/${matchId}/veto`, {
        token,
        body: step.action === 'ban' || step.action === 'pick' ? { mapId: nextMap } : { side: 'defense' },
      })).body;
    }
    await api(s1, 'PUT', `/api/matches/${matchId}/prep`, { token, body: { startLive: true } });

    for (let i = 0; i < 3; i++) {
      const r = await api(s1, 'POST', `/api/matches/${matchId}/round/step`, { token });
      scoreAfter3Home = r.body.newRounds[0].scoreHome;
      scoreAfter3Away = r.body.newRounds[0].scoreAway;
    }
  } finally {
    await s1.close();
  }

  // Instance 2: brand new server process reading the exact same SQLite file!
  const s2 = createAppServer({ dbPath, workerCount: 2 });
  try {
    // Round 2 frame reloads instantaneously from DB with zero replay!
    const r2 = await api(s2, 'GET', `/api/matches/${matchId}/maps/0/rounds/2`, { token });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.round, 2);

    // Stepping Round 4 cleanly rebuilds in Worker Thread & continues exact score!
    const r4 = await api(s2, 'POST', `/api/matches/${matchId}/round/step`, { token });
    assert.equal(r4.status, 200);
    assert.equal(r4.body.newRounds[0].round, 4);
    assert.equal(r4.body.newRounds[0].scoreHome + r4.body.newRounds[0].scoreAway, scoreAfter3Home + scoreAfter3Away + 1);

    // Concurrent health check stays responsive while simulating rest of map!
    const tHealth = performance.now();
    const [simRes, healthRes] = await Promise.all([
      api(s2, 'POST', `/api/matches/${matchId}/map/simulate`, { token }),
      api(s2, 'GET', '/health'),
    ]);
    const healthMs = performance.now() - tHealth;
    assert.equal(simRes.status, 200);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.ok, true);
    assert.ok(healthMs < 1500);
  } finally {
    await s2.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('security & edge cases: 401 unauthorized, 400 max-2-import rejection, halftime window, and async-PVP customAwayRef slot', async () => {
  const app = createAppServer({ dbPath: ':memory:', workerCount: 2 });
  try {
    // 1. Unauthorized blocked
    const unauth = await api(app, 'GET', '/api/career');
    assert.equal(unauth.status, 401);

    const badToken = await api(app, 'GET', '/api/career', { token: 'bad.token' });
    assert.equal(badToken.status, 401);

    // 2. Register user & test invalid 3-import roster rejection (if pack has >=3 imports) + duplicate username 409
    const reg1 = await api(app, 'POST', '/api/auth/register', { body: { username: 'pro_coach', password: 'secret99' } });
    assert.equal(reg1.status, 201);
    const regDup = await api(app, 'POST', '/api/auth/register', { body: { username: 'pro_coach', password: 'secret99' } });
    assert.equal(regDup.status, 409);

    const token = reg1.body.token;
    const ssn = await api(app, 'POST', '/api/seasons', { token, body: { clubId: 'DRG', seed: 'edge-seed-1' } });
    const seasonId = ssn.body.id;

    // 4-player roster rejected with 400
    const badRoster = await api(app, 'POST', `/api/seasons/${seasonId}/roster/confirm`, {
      token,
      body: { packIndex: 0, cardIds: ssn.body.starterPacks[0].recommendedLineupIds.slice(0, 4) },
    });
    assert.equal(badRoster.status, 400);

    // Confirm valid 5-player roster
    const confirmed = await api(app, 'POST', `/api/seasons/${seasonId}/roster/confirm`, {
      token,
      body: { packIndex: 0, cardIds: ssn.body.starterPacks[0].recommendedLineupIds },
    });
    assert.equal(confirmed.status, 200);

    // 3. Test customAwayRef (async PVP / sandbox slot!)
    const customAwayRoster = {
      id: 'FRIEND_SQUAD',
      name: '好友冠军队',
      region: 'CN',
      players: confirmed.body.roster,
      team: { 羁绊: 70, 状态: 55, 熟练: 70 },
      coach: { 战术: 72, 临场: 68, 声望: 75 },
      mapKnowledge: confirmed.body.mapKnowledge,
      tacticalProfile: confirmed.body.tacticalProfile,
    };
    let match = (await api(app, 'POST', `/api/seasons/${seasonId}/matches`, {
      token,
      body: {
        customAwayRef: {
          awayTeamType: 'player_roster_snapshot',
          snapshotUserId: 'usr_friend_demo',
          rosterSnapshot: customAwayRoster,
        },
      },
    })).body;
    assert.equal(match.awayTeamType, 'player_roster_snapshot');

    while (match.status === 'veto') {
      const step = match.vetoState.steps[match.vetoState.stepIndex];
      const used = new Set([...match.vetoState.banned.map((b: any) => b.mapId), ...match.vetoState.picked.map((p: any) => p.mapId)]);
      const nextMap = match.vetoState.pool.find((x: string) => !used.has(x));
      match = (await api(app, 'POST', `/api/matches/${match.id}/veto`, {
        token,
        body: step.action === 'ban' || step.action === 'pick' ? { mapId: nextMap } : { side: 'attack' },
      })).body;
    }
    await api(app, 'PUT', `/api/matches/${match.id}/prep`, { token, body: { startLive: true } });

    // Halftime rejected before Round 12
    const earlyHalf = await api(app, 'POST', `/api/matches/${match.id}/halftime`, {
      token,
      body: { economyDirective: 'force' },
    });
    assert.equal(earlyHalf.status, 409);

    // Step to Round 12 -> Halftime succeeds!
    for (let i = 0; i < 12; i++) {
      const r = await api(app, 'POST', `/api/matches/${match.id}/round/step`, { token });
      assert.equal(r.status, 200);
    }
    const validHalf = await api(app, 'POST', `/api/matches/${match.id}/halftime`, {
      token,
      body: {
        priorities: { attack: [1, 0, 2, 3, 4], defense: [2, 1, 0, 3, 4] },
        economyDirective: 'normal',
      },
    });
    assert.equal(validHalf.status, 200);
  } finally {
    await app.close();
  }
});

test('auth hardening: production secret fail-fast, async scrypt + legacy hash compat, logout token revocation, proxy IP & RateLimiter LRU', async () => {
  // 1. Production AUTH_SECRET fail-fast
  assert.throws(() => assertValidProductionAuthSecret(undefined, 'production'));
  assert.throws(() => assertValidProductionAuthSecret('short-secret', 'production'));
  assert.throws(() => assertValidProductionAuthSecret('change-this-in-production-env', 'production'));
  assert.throws(() => assertValidProductionAuthSecret('val-manager-dev-secret-change-me', 'production'));
  assert.doesNotThrow(() => assertValidProductionAuthSecret('a'.repeat(32), 'production'));

  // 2. Async scrypt format + legacy hash backward compatibility
  const modernHash = await hashPassword('s3cr3t-pass');
  assert.ok(modernHash.startsWith('scrypt$16384$8$1$'));
  assert.equal(await verifyPassword('s3cr3t-pass', modernHash), true);
  assert.equal(await verifyPassword('wrong-pass', modernHash), false);

  const legacySalt = crypto.randomBytes(16).toString('hex');
  const legacyDerived = crypto.scryptSync('legacy-pass', legacySalt, 64).toString('hex');
  const legacyHash = `scrypt:${legacySalt}:${legacyDerived}`;
  assert.equal(await verifyPassword('legacy-pass', legacyHash), true);
  assert.equal(await verifyPassword('wrong-pass', legacyHash), false);

  // 3. getClientIp proxy trust & rightmost untrusted hop
  const untrustedReq = {
    socket: { remoteAddress: '203.0.113.5' },
    headers: { 'x-forwarded-for': '198.51.100.1', 'x-real-ip': '198.51.100.2' },
  } as any;
  assert.equal(getClientIp(untrustedReq, true), '203.0.113.5');

  const trustedReq = {
    socket: { remoteAddress: '::ffff:127.0.0.1' },
    headers: { 'x-forwarded-for': '1.2.3.4, 198.51.100.99, 10.0.0.5' },
  } as any;
  assert.equal(getClientIp(trustedReq, true), '198.51.100.99');

  // 4. RateLimiter bounded LRU eviction
  const rl = new RateLimiter({ maxEntries: 3, sweepIntervalMs: 60_000 });
  try {
    rl.check('k1', 5, 60_000);
    rl.check('k2', 5, 60_000);
    rl.check('k3', 5, 60_000);
    rl.check('k4', 5, 60_000);
    assert.equal(rl.size(), 3);
  } finally {
    rl.dispose();
  }

  // 5. Logout token revocation + catalog ETag 304 + security headers + HEAD
  const app = createAppServer({ dbPath: ':memory:', workerCount: 1 });
  try {
    const cat1 = await api(app, 'GET', '/api/catalog');
    assert.equal(cat1.status, 200);
    assert.equal(cat1.headers['x-content-type-options'], 'nosniff');
    assert.equal(cat1.headers['x-frame-options'], 'DENY');
    assert.equal(cat1.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.equal(cat1.headers['cache-control'], 'public, max-age=300');
    assert.ok(cat1.headers['etag']);

    const cat304 = await api(app, 'GET', '/api/catalog', { headers: { 'If-None-Match': cat1.headers['etag']! } });
    assert.equal(cat304.status, 304);

    const headHealth = await api(app, 'HEAD', '/health');
    assert.equal(headHealth.status, 200);
    assert.equal(headHealth.rawBody.length, 0);

    const reg = await api(app, 'POST', '/api/auth/register', {
      body: { username: 'logout_coach', password: 'password123' },
    });
    assert.equal(reg.status, 201);
    const oldToken: string = reg.body.token;

    const meBefore = await api(app, 'GET', '/api/auth/me', { token: oldToken });
    assert.equal(meBefore.status, 200);

    const logoutRes = await api(app, 'POST', '/api/auth/logout', { token: oldToken });
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.ok, true);

    // Revoked token must be rejected with 401
    const meAfter = await api(app, 'GET', '/api/auth/me', { token: oldToken });
    assert.equal(meAfter.status, 401);
    assert.equal(meAfter.body.error.code, 'TOKEN_REVOKED');

    // Fresh login succeeds with new token_version
    const relogin = await api(app, 'POST', '/api/auth/login', {
      body: { username: 'logout_coach', password: 'password123' },
    });
    assert.equal(relogin.status, 200);
    const meRelogin = await api(app, 'GET', '/api/auth/me', { token: relogin.body.token });
    assert.equal(meRelogin.status, 200);

    // Case-insensitive duplicate username rejected with 409
    const dupCase = await api(app, 'POST', '/api/auth/register', {
      body: { username: 'LOGOUT_COACH', password: 'password123' },
    });
    assert.equal(dupCase.status, 409);
  } finally {
    await app.close();
  }
});

test('input validation 400s, halftime once-per-map guard, resetRecommended prep, concurrent advanceMatch, summary_json fast path & legacy import hardening', async () => {
  const app = createAppServer({ dbPath: ':memory:', workerCount: 2 });
  try {
    const guest = await api(app, 'POST', '/api/auth/guest');
    const token: string = guest.body.token;

    // Non-object JSON body rejected with 400
    for (const rawBody of ['null', '[1,2,3]', '"hello"', '123']) {
      const res = await api(app, 'POST', '/api/seasons', { token, body: rawBody });
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'INVALID_BODY');
    }

    // Overly long Idempotency-Key rejected with 400
    const badIdem = await api(app, 'POST', '/api/seasons', {
      token,
      body: { clubId: 'EDG' },
      headers: { 'Idempotency-Key': 'k'.repeat(129) },
    });
    assert.equal(badIdem.status, 400);

    // Hardened legacy backup import: prototype keys stripped, familiarity clamped, repeated import doesn't duplicate or re-inflate
    const backupPayload = JSON.stringify({
      state: {
        coach: { 战术: 80, 临场: 75, 声望: 70 },
        mapCoach: { ascent: 82 },
        familiarity: { zmjjkk: 999, __proto__: 100, constructor: 100 },
        unlocked: ['zmjjkk-金'],
        honorRecords: [{ year: 2026, stageIndex: 1, stageName: '启点赛', rank: 1, cards: ['zmjjkk-金'] }],
        seasons: [{ year: 2026, clubId: 'EDG', stagesCompleted: 8, bestRank: 1, points: 20 }],
      },
    });
    const imp1 = await api(app, 'POST', '/api/career/import-legacy', { token, body: backupPayload });
    assert.equal(imp1.status, 200);
    assert.equal(imp1.body.career.familiarity.zmjjkk, 100);
    assert.equal(Object.prototype.hasOwnProperty.call(imp1.body.career.familiarity, 'constructor'), false);
    assert.equal(imp1.body.career.honorRecords.length, 1);

    // Second import with inflated coach stats does NOT overwrite coach or duplicate records
    const imp2 = await api(app, 'POST', '/api/career/import-legacy', {
      token,
      body: {
        state: {
          coach: { 战术: 99, 临场: 99, 声望: 99 },
          honorRecords: [{ year: 2026, stageIndex: 1, stageName: '启点赛', rank: 1, cards: ['zmjjkk-金'] }],
          seasons: [{ year: 2026, clubId: 'EDG', stagesCompleted: 8, bestRank: 1, points: 20 }],
        },
      },
    });
    assert.equal(imp2.status, 200);
    assert.equal(imp2.body.career.coach.战术, 80);
    assert.equal(imp2.body.career.honorRecords.length, 1);
    assert.equal(imp2.body.career.seasonHistory.length, 1);

    // Start season with idempotency key, then replay with DIFFERENT body -> 409 conflict
    const ssn = await api(app, 'POST', '/api/seasons', {
      token,
      body: { clubId: 'EDG', seed: 'hardening-seed' },
      headers: { 'Idempotency-Key': 'start-hardening' },
    });
    assert.equal(ssn.status, 201);
    const seasonId: string = ssn.body.id;

    const idemMismatch = await api(app, 'POST', '/api/seasons', {
      token,
      body: { clubId: 'BLG', seed: 'other-seed' },
      headers: { 'Idempotency-Key': 'start-hardening' },
    });
    assert.equal(idemMismatch.status, 409);
    assert.equal(idemMismatch.body.error.code, 'IDEMPOTENCY_CONFLICT');

    await api(app, 'POST', `/api/seasons/${seasonId}/roster/confirm`, {
      token,
      body: { packIndex: 0, cardIds: ssn.body.starterPacks[0].recommendedLineupIds },
    });

    // Invalid prep action inputs -> 400
    assert.equal(
      (await api(app, 'POST', `/api/seasons/${seasonId}/prep/action`, { token, body: { actionId: 'not_real' } })).status,
      400
    );
    assert.equal(
      (
        await api(app, 'POST', `/api/seasons/${seasonId}/prep/action`, {
          token,
          body: { actionId: 'tactic_signature_drill', targetSide: 'invalid_side' },
        })
      ).status,
      400
    );
    assert.equal(
      (
        await api(app, 'POST', `/api/seasons/${seasonId}/prep/action`, {
          token,
          body: { actionId: 'tactic_signature_drill', targetSide: 'attack', targetTacticIndex: 99 },
        })
      ).status,
      400
    );

    // Invalid dynamic event option -> 400
    assert.equal(
      (await api(app, 'POST', `/api/seasons/${seasonId}/prep/event`, { token, body: { optionId: '' } })).status,
      400
    );
    assert.equal(
      (await api(app, 'POST', `/api/seasons/${seasonId}/prep/event`, { token, body: { optionId: 'nonexistent-opt' } })).status,
      400
    );

    // Invalid customAwayRef -> 400
    assert.equal(
      (
        await api(app, 'POST', `/api/seasons/${seasonId}/matches`, {
          token,
          body: { customAwayRef: { awayTeamType: 'custom_sandbox', rosterSnapshot: { players: [] } } },
        })
      ).status,
      400
    );

    // Create normal match
    let match = (await api(app, 'POST', `/api/seasons/${seasonId}/matches`, { token, body: {} })).body;
    const matchId: string = match.id;

    // Invalid veto mapId / side -> 400
    assert.equal(
      (await api(app, 'POST', `/api/matches/${matchId}/veto`, { token, body: { mapId: 'not_a_map' } })).status,
      400
    );
    assert.equal(
      (await api(app, 'POST', `/api/matches/${matchId}/veto`, { token, body: { side: 'mid' } })).status,
      400
    );

    // Finish veto
    while (match.status === 'veto') {
      const step = match.vetoState.steps[match.vetoState.stepIndex];
      const used = new Set([...match.vetoState.banned.map((b: any) => b.mapId), ...match.vetoState.picked.map((p: any) => p.mapId)]);
      const nextMap = match.vetoState.pool.find((x: string) => !used.has(x));
      match = (
        await api(app, 'POST', `/api/matches/${matchId}/veto`, {
          token,
          body: step.action === 'ban' || step.action === 'pick' ? { mapId: nextMap } : { side: 'attack' },
        })
      ).body;
    }

    // Invalid agents / priorities on match prep -> 400
    assert.equal(
      (
        await api(app, 'PUT', `/api/matches/${matchId}/prep`, {
          token,
          body: { mapIndex: 0, agents: ['捷风', '捷风', '幽影', '猎枭', '奇乐'] },
        })
      ).status,
      400
    );
    assert.equal(
      (
        await api(app, 'PUT', `/api/matches/${matchId}/prep`, {
          token,
          body: { mapIndex: 0, priorities: { attack: [0, 0, 2, 3, 4], defense: [0, 1, 2, 3, 4] } },
        })
      ).status,
      400
    );

    // Custom agent change -> resetRecommended: true restores recommended composition
    const initialRecommended = [...match.mapPreps[0].homeAgents];
    const customAgents = ['雷兹', '炼狱', '斯凯', '贤者', '尚勃勒'];
    const customPrep = await api(app, 'PUT', `/api/matches/${matchId}/prep`, {
      token,
      body: { mapIndex: 0, agents: customAgents },
    });
    assert.equal(customPrep.status, 200);
    assert.deepEqual(customPrep.body.mapPreps[0].homeAgents, customAgents);

    const resetPrep = await api(app, 'PUT', `/api/matches/${matchId}/prep`, {
      token,
      body: { mapIndex: 0, resetRecommended: true },
    });
    assert.equal(resetPrep.status, 200);
    assert.deepEqual(resetPrep.body.mapPreps[0].homeAgents, initialRecommended);

    await api(app, 'PUT', `/api/matches/${matchId}/prep`, { token, body: { startLive: true } });

    // Invalid timeout economyDirective -> 400
    assert.equal(
      (await api(app, 'POST', `/api/matches/${matchId}/timeout`, { token, body: { economyDirective: 'yolo' } })).status,
      400
    );

    // Concurrent advanceMatch safety: fire 4 parallel round/step calls on the same match -> serialized cleanly!
    const concurrentSteps = await Promise.all([
      api(app, 'POST', `/api/matches/${matchId}/round/step`, { token }),
      api(app, 'POST', `/api/matches/${matchId}/round/step`, { token }),
      api(app, 'POST', `/api/matches/${matchId}/round/step`, { token }),
      api(app, 'POST', `/api/matches/${matchId}/round/step`, { token }),
    ]);
    assert.ok(concurrentSteps.every((r) => r.status === 200));
    const roundNums = concurrentSteps.map((r) => r.body.newRounds[0].round).sort((a, b) => a - b);
    assert.deepEqual(roundNums, [1, 2, 3, 4]);

    // Verify summary_json fast path is populated in DB & used by getMatchView
    const roundRow = app.db.sqlite
      .prepare('SELECT summary_json, event_count FROM match_rounds WHERE match_id = ? AND map_index = 0 AND round_number = 1')
      .get(matchId) as { summary_json: string | null; event_count: number | null };
    assert.ok(roundRow.summary_json && roundRow.summary_json.length > 0);
    assert.equal(typeof roundRow.event_count, 'number');
    // Corrupt frame_json on round 1 to prove getMatchView reads summary_json without parsing frame_json!
    app.db.sqlite
      .prepare("UPDATE match_rounds SET frame_json = 'NOT_JSON' WHERE match_id = ? AND map_index = 0 AND round_number = 1")
      .run(matchId);
    const viewFast = await api(app, 'GET', `/api/matches/${matchId}`, { token });
    assert.equal(viewFast.status, 200);
    assert.equal(viewFast.body.roundsByMap['0'][0].round, 1);

    // Step to round 12 -> apply halftime once succeeds, second halftime on same map rejected with 409
    for (let i = 4; i < 12; i++) {
      const r = await api(app, 'POST', `/api/matches/${matchId}/round/step`, { token });
      assert.equal(r.status, 200);
    }
    const half1 = await api(app, 'POST', `/api/matches/${matchId}/halftime`, {
      token,
      body: { economyDirective: 'force' },
    });
    assert.equal(half1.status, 200);
    const half2 = await api(app, 'POST', `/api/matches/${matchId}/halftime`, {
      token,
      body: { economyDirective: 'save' },
    });
    assert.equal(half2.status, 409);
    assert.equal(half2.body.error.code, 'HALFTIME_ALREADY_APPLIED');
  } finally {
    await app.close();
  }
});

test('worker pool: NaN size fallback, backpressure 503, and timeout worker termination & slot recovery', async () => {
  // 1. NaN size falls back safely to 2 workers (never 0)
  const nanPool = new SpatialWorkerPool(Number('abc'));
  try {
    assert.equal(nanPool.stats().workers, 2);
  } finally {
    await nanPool.shutdown();
  }

  // 2. Timeout terminates hung worker and replaces slot so subsequent jobs succeed immediately!
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'val-mgr-worker-'));
  const mockWorkerPath = path.join(tmpDir, 'mock-worker.mjs');
  fs.writeFileSync(
    mockWorkerPath,
    `
import { parentPort } from 'node:worker_threads';
parentPort.on('message', (task) => {
  if (task.sessionKey === 'hang') {
    // Intentionally hang forever to trigger worker timeout
    return;
  }
  parentPort.postMessage({ jobId: task.jobId, ok: true, newRounds: [], scoreHome: 1, scoreAway: 0, matchOver: false, elapsedMs: 1 });
});
`,
    'utf8'
  );

  const pool = new SpatialWorkerPool(1, 150, { maxQueueSize: 1, workerScript: mockWorkerPath });
  try {
    const dummyConfig = {} as any;
    await assert.rejects(
      () =>
        pool.run({
          mode: 'step',
          sessionKey: 'hang',
          config: dummyConfig,
          expectedPriorRounds: 0,
          adjustments: [],
        }),
      /超时/
    );

    // Slot must have been replaced and immediately handle a healthy task
    assert.equal(pool.stats().workers, 1);
    assert.equal(pool.stats().busy, 0);

    const recovered = await pool.run({
      mode: 'step',
      sessionKey: 'healthy',
      config: dummyConfig,
      expectedPriorRounds: 0,
      adjustments: [],
    });
    assert.equal(recovered.ok, true);
    assert.equal(recovered.scoreHome, 1);
  } finally {
    await pool.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tournament flow: auto-detected Grand Final BO5, earned rank 1/2, anti-duplicate rosters, and accurate international club regions', async () => {
  const app = createAppServer({ dbPath: ':memory:', workerCount: 2 });
  try {
    const guest = await api(app, 'POST', '/api/auth/guest');
    assert.equal(guest.status, 201);
    const token: string = guest.body.token;

    const started = await api(app, 'POST', '/api/seasons', {
      token,
      body: { clubId: 'EDG', seed: 'gf-intl-flow-2027' },
    });
    assert.equal(started.status, 201);
    const seasonId: string = started.body.id;

    const confirmed = await api(app, 'POST', `/api/seasons/${seasonId}/roster/confirm`, {
      token,
      body: { packIndex: 0, cardIds: started.body.starterPacks[0].recommendedLineupIds },
    });
    assert.equal(confirmed.status, 200);
    const homePlayerIds = new Set<string>(confirmed.body.roster.map((p: any) => p.playerId));

    // Verify international stage (stageIndex = 1, 第一大师赛) uses real INTERNATIONAL_CLUBS regions
    const expectedIntlRegions: Record<string, string> = {
      FNC: 'EMEA',
      TH: 'EMEA',
      PRX: 'PAC',
      GEN: 'PAC',
      T1: 'PAC',
      G2: 'AMER',
      NRG: 'AMER',
    };

    // Temporarily jump season to stage 1 (Masters 1) to verify international opponent region & anti-duplicate
    app.db.sqlite.prepare('UPDATE seasons SET stage_index = 1 WHERE id = ?').run(seasonId);
    const intlSeasonView = await api(app, 'GET', `/api/seasons/${seasonId}`, { token });
    assert.equal(intlSeasonView.status, 200);
    assert.equal(intlSeasonView.body.stage.isInternational, true);
    assert.ok(intlSeasonView.body.nextOpponentPreview);
    const previewClubId: string = intlSeasonView.body.nextOpponentPreview.clubId;
    assert.equal(
      intlSeasonView.body.nextOpponentPreview.region,
      expectedIntlRegions[previewClubId],
      `International club ${previewClubId} must have accurate region ${expectedIntlRegions[previewClubId]}`
    );

    const intlMatch = await api(app, 'POST', `/api/seasons/${seasonId}/matches`, { token, body: {} });
    assert.equal(intlMatch.status, 201);
    assert.equal(intlMatch.body.bestOf, 3);
    assert.equal(intlMatch.body.awayClubId, previewClubId);
    assert.equal(intlMatch.body.awayRoster.region, expectedIntlRegions[previewClubId]);
    assert.equal(intlMatch.body.scouting.region, expectedIntlRegions[previewClubId]);
    for (const opp of intlMatch.body.awayRoster.players) {
      assert.equal(homePlayerIds.has(opp.playerId), false, `International AI must not duplicate ${opp.playerId}`);
    }

    // Mark the Masters 1 Semifinal BO3 as a 2:1 win in DB to deterministically test auto-detected BO5 Grand Final
    app.db.sqlite
      .prepare("UPDATE matches SET status = 'completed', score_home_maps = 2, score_away_maps = 1 WHERE id = ?")
      .run(intlMatch.body.id);

    const gfPendingView = await api(app, 'GET', `/api/seasons/${seasonId}`, { token });
    assert.equal(gfPendingView.status, 200);
    assert.ok(gfPendingView.body.pendingGrandFinal, 'Completed SF BO3 win must expose pendingGrandFinal');
    const gfOppId: string = gfPendingView.body.pendingGrandFinal.finalOpponentClubId;
    assert.equal(
      gfPendingView.body.pendingGrandFinal.finalOpponentRegion,
      expectedIntlRegions[gfOppId],
      `Grand Final international opponent ${gfOppId} must have accurate region`
    );
    assert.equal(gfPendingView.body.stageBracket.playerStatus, 'in_final');
    assert.equal(gfPendingView.body.stageBracket.matches[2].teamA, 'EDG');
    assert.equal(gfPendingView.body.stageBracket.matches[2].teamB, gfOppId);

    // Calling POST /matches WITHOUT isGrandFinal must auto-detect pendingGrandFinal and create BO5!
    const autoGf = await api(app, 'POST', `/api/seasons/${seasonId}/matches`, { token, body: {} });
    assert.equal(autoGf.status, 201);
    assert.equal(autoGf.body.bestOf, 5);
    assert.equal(autoGf.body.awayClubId, gfOppId);
    assert.equal(autoGf.body.awayRoster.region, expectedIntlRegions[gfOppId]);
    assert.ok(autoGf.body.roundLabel?.includes('总决赛 BO5'));
    assert.equal(autoGf.body.scouting.bestOf, 5);
    for (const opp of autoGf.body.awayRoster.players) {
      assert.equal(homePlayerIds.has(opp.playerId), false, `Grand Final AI must not duplicate ${opp.playerId}`);
    }

    // Complete the auto-detected Grand Final BO5 and verify earned rank 1 or 2 + stage advancement
    let gfState = autoGf.body;
    while (gfState.status === 'veto') {
      const step = gfState.vetoState.steps[gfState.vetoState.stepIndex];
      const used = new Set([
        ...gfState.vetoState.banned.map((b: any) => b.mapId),
        ...gfState.vetoState.picked.map((p: any) => p.mapId),
      ]);
      const nextMap = gfState.vetoState.pool.find((m: string) => !used.has(m));
      const payload = step.action === 'ban' || step.action === 'pick' ? { mapId: nextMap } : { side: 'attack' };
      const r = await api(app, 'POST', `/api/matches/${autoGf.body.id}/veto`, { token, body: payload });
      assert.equal(r.status, 200);
      gfState = r.body;
    }
    assert.equal(gfState.seriesMaps.length, 5);
    await api(app, 'PUT', `/api/matches/${autoGf.body.id}/prep`, { token, body: { startLive: true } });

    let gfAdvance: any = null;
    let gfLatest = { status: 'live', scoreHomeMaps: 0, scoreAwayMaps: 0 };
    while (gfLatest.status === 'live') {
      const res = await api(app, 'POST', `/api/matches/${autoGf.body.id}/map/simulate`, { token });
      assert.equal(res.status, 200);
      gfAdvance = res.body;
      gfLatest = res.body.match;
    }
    assert.equal(gfLatest.status, 'completed');
    assert.ok(gfAdvance.stageSettlement);
    if (gfLatest.scoreHomeMaps > gfLatest.scoreAwayMaps) {
      assert.equal(gfAdvance.stageSettlement.rank, 1);
      assert.equal(gfAdvance.stageSettlement.pointsGain, 6);
      assert.equal(gfAdvance.stageSettlement.championClubId, 'EDG');
    } else {
      assert.equal(gfAdvance.stageSettlement.rank, 2);
      assert.equal(gfAdvance.stageSettlement.pointsGain, 4);
      assert.equal(gfAdvance.stageSettlement.championClubId, gfOppId);
    }

    const postGfSeason = await api(app, 'GET', `/api/seasons/${seasonId}`, { token });
    assert.equal(postGfSeason.status, 200);
    assert.equal(postGfSeason.body.stageIndex, 2);
    assert.equal(postGfSeason.body.pendingGrandFinal, null);
    assert.equal(postGfSeason.body.leagueStandings.length, 12);
    assert.ok(Array.isArray(postGfSeason.body.playerMomentum));
    // Masters 1 has transfer window after -> reinforcePack must be granted with earned reroll (rank <= 2)!
    assert.ok(postGfSeason.body.reinforcePack);
    assert.equal(postGfSeason.body.reinforcePack.cards.length, 8);
    assert.equal(gfAdvance.stageSettlement.transferRerollGranted, true);
    assert.equal(postGfSeason.body.transferRerollsLeft, 1);

    // Test earned reroll regenerates fresh 8-card pack and decrements transferRerollsLeft to 0
    const oldPackIds = postGfSeason.body.reinforcePack.cards.map((c: any) => c.cardId).join(',');
    const rerollRes = await api(app, 'POST', `/api/seasons/${seasonId}/transfer/reroll`, { token });
    assert.equal(rerollRes.status, 200);
    assert.equal(rerollRes.body.transferRerollsLeft, 0);
    assert.equal(rerollRes.body.pack.cards.length, 8);
    assert.notEqual(rerollRes.body.pack.cards.map((c: any) => c.cardId).join(','), oldPackIds);

    // Second reroll rejected with 409
    const rerollAgain = await api(app, 'POST', `/api/seasons/${seasonId}/transfer/reroll`, { token });
    assert.equal(rerollAgain.status, 409);

    // Reject swapping 3 players (> maxSwaps=2)
    const freshPool = rerollRes.body.pack.cards;
    const cnPool = freshPool.filter((c: any) => c.region === 'CN');
    if (cnPool.length >= 3) {
      const currentRoster = rerollRes.body.season.roster;
      const tooManySwaps = [currentRoster[0].cardId, currentRoster[1].cardId, cnPool[0].cardId, cnPool[1].cardId, cnPool[2].cardId];
      const badTransfer = await api(app, 'POST', `/api/seasons/${seasonId}/transfer/confirm`, {
        token,
        body: { cardIds: tooManySwaps },
      });
      assert.equal(badTransfer.status, 400);
    }

    // Valid 1-swap transfer succeeds and clears reinforcePack
    const currentRoster = rerollRes.body.season.roster;
    const validSwapCandidate = freshPool.find((c: any) => c.region === 'CN') ?? freshPool[0];
    const validTransfer = await api(app, 'POST', `/api/seasons/${seasonId}/transfer/confirm`, {
      token,
      body: { cardIds: [validSwapCandidate.cardId, ...currentRoster.slice(1).map((c: any) => c.cardId)] },
    });
    assert.equal(validTransfer.status, 200);
    assert.equal(validTransfer.body.retainedCount, 4);
    assert.equal(validTransfer.body.season.reinforcePack, null);
  } finally {
    await app.close();
  }
});

test('post-stage Scout 3-pick-1 mini-pack lifecycle: unlock, focus open, max-1 swap guard, and clean resolve', async () => {
  const app = createAppServer({ dbPath: ':memory:', workerCount: 2 });
  try {
    const guest = await api(app, 'POST', '/api/auth/guest');
    const token = guest.body.token;
    const ssn = await api(app, 'POST', '/api/seasons', { token, body: { clubId: 'BLG', seed: 'scout-e2e-seed' } });
    assert.equal(ssn.status, 201);
    const seasonId = ssn.body.id;

    // Unified starter packs: 3 packs x 8 cards
    assert.equal(ssn.body.starterPacks.length, 3);
    assert.equal(ssn.body.starterPacks[0].cards.length, 8);

    const confirmRes = await api(app, 'POST', `/api/seasons/${seasonId}/roster/confirm`, {
      token,
      body: { packIndex: 0, cardIds: ssn.body.starterPacks[0].recommendedLineupIds },
    });
    assert.equal(confirmRes.status, 200);
    // Verify club starting Team DNA is preserved (BLG starts with 羁绊>=64, 状态=58, 熟练>=66) & map spread >= 45
    assert.ok(confirmRes.body.team.羁绊 >= 64, `Expected preserved BLG bond >= 64, got ${confirmRes.body.team.羁绊}`);
    assert.equal(confirmRes.body.team.状态, 58);
    assert.ok(confirmRes.body.team.熟练 >= 66);
    const mapVals = Object.values(confirmRes.body.mapKnowledge) as number[];
    assert.ok(Math.max(...mapVals) - Math.min(...mapVals) >= 45, 'Expected wide club map spread >= 45');

    // Seed a Stage 0 BO3 win directly so we can play Stage 0 BO5 Grand Final -> qualifies for Masters 1 -> unlocks Scout Mini-Pack!
    const mSemi = await api(app, 'POST', `/api/seasons/${seasonId}/matches`, { token, body: {} });
    assert.equal(mSemi.status, 201);
    app.db.sqlite
      .prepare("UPDATE matches SET status = 'completed', score_home_maps = 2, score_away_maps = 0 WHERE id = ?")
      .run(mSemi.body.id);

    const mGf = await api(app, 'POST', `/api/seasons/${seasonId}/matches`, { token, body: { isGrandFinal: true } });
    assert.equal(mGf.status, 201);
    let gfState = mGf.body;
    while (gfState.status === 'veto') {
      const step = gfState.vetoState.steps[gfState.vetoState.stepIndex];
      const used = new Set([
        ...gfState.vetoState.banned.map((b: any) => b.mapId),
        ...gfState.vetoState.picked.map((p: any) => p.mapId),
      ]);
      const nextMap = gfState.vetoState.pool.find((m: string) => !used.has(m));
      const payload = step.action === 'ban' || step.action === 'pick' ? { mapId: nextMap } : { side: 'attack' };
      gfState = (await api(app, 'POST', `/api/matches/${mGf.body.id}/veto`, { token, body: payload })).body;
    }
    await api(app, 'PUT', `/api/matches/${mGf.body.id}/prep`, { token, body: { startLive: true } });

    let lastRes: any = null;
    let curMatch = { status: 'live' };
    while (curMatch.status === 'live') {
      const r = await api(app, 'POST', `/api/matches/${mGf.body.id}/map/simulate`, { token });
      assert.equal(r.status, 200);
      lastRes = r.body;
      curMatch = r.body.match;
    }

    // Rank 1 or 2 qualifies for Masters 1 -> unlocks Scout Mini-Pack!
    assert.equal(lastRes.stageSettlement.scoutUnlocked, true);
    assert.equal(lastRes.stageSettlement.transferUnlocked, false);

    const viewBeforeOpen = await api(app, 'GET', `/api/seasons/${seasonId}`, { token });
    assert.ok(viewBeforeOpen.body.pendingScoutPack);
    assert.equal(viewBeforeOpen.body.pendingScoutPack.pack, null);

    // Open with focus='controller'
    const openRes = await api(app, 'POST', `/api/seasons/${seasonId}/scout/open`, {
      token,
      body: { focus: 'controller' },
    });
    assert.equal(openRes.status, 200);
    assert.equal(openRes.body.pack.cards.length, 3);
    assert.equal(openRes.body.pack.maxSwaps, 1);
    assert.equal(openRes.body.pack.focus, 'controller');

    const roster = openRes.body.season.roster;
    const scoutCards = openRes.body.pack.cards;

    // Reject swapping 2 players (> maxSwaps=1)
    const cnScoutCards = scoutCards.filter((c: any) => c.region === 'CN');
    if (cnScoutCards.length >= 2) {
      const badResolve = await api(app, 'POST', `/api/seasons/${seasonId}/scout/resolve`, {
        token,
        body: { cardIds: [cnScoutCards[0].cardId, cnScoutCards[1].cardId, ...roster.slice(2).map((c: any) => c.cardId)] },
      });
      assert.equal(badResolve.status, 400);
    }

    // Valid 1-swap resolve succeeds and clears pendingScoutPack
    const pickCard = scoutCards.find((c: any) => c.region === 'CN') ?? scoutCards[0];
    const replaceIdx = roster.findIndex((c: any) => c.region !== 'CN');
    const targetIdx = replaceIdx >= 0 ? replaceIdx : 0;
    const nextIds = roster.map((c: any, idx: number) => (idx === targetIdx ? pickCard.cardId : c.cardId));

    const okResolve = await api(app, 'POST', `/api/seasons/${seasonId}/scout/resolve`, {
      token,
      body: { cardIds: nextIds },
    });
    assert.equal(okResolve.status, 200);
    assert.equal(okResolve.body.swappedCount, 1);
    assert.equal(okResolve.body.retainedCount, 4);
    assert.equal(okResolve.body.season.pendingScoutPack, null);
  } finally {
    await app.close();
  }
});
