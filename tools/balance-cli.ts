import { MAP_IDS, type MapId, type TacticalPriorities } from '@val-manager/shared';
import { runSpatialMatch } from '@val-manager/engine';
import {
  buildAiTeamRoster,
  evaluateFivePillars,
  generateGlobalMixPack,
  recommendAgents,
} from '@val-manager/game-core';

const mapsPerBatch = Number(process.argv[2] ?? 4);
const DEFAULT_P: TacticalPriorities = { attack: [0, 1, 2, 3, 4], defense: [1, 0, 2, 3, 4] };

console.log(`=== VAL MANAGER M1 Balance CLI (${mapsPerBatch} matches/map across 9 unified v6 maps) ===\n`);

const home = buildAiTeamRoster('cli-seed', 'EDG', 'CN');
const away = buildAiTeamRoster('cli-seed', 'BLG', 'CN');

let totalRounds = 0;
let totalMs = 0;

for (const mapId of MAP_IDS) {
  let atkWins = 0;
  let defWins = 0;
  const homeComp = recommendAgents(home.players, mapId);
  const awayComp = recommendAgents(away.players, mapId);

  const t0 = performance.now();
  for (let i = 0; i < mapsPerBatch; i++) {
    const startSide = i % 2 === 0 ? 'attack' : 'defense';
    const res = runSpatialMatch({
      seed: `bal-${mapId}-${i}`,
      mapId,
      home,
      away,
      homeInitialSide: startSide,
      homeAgents: homeComp.agents,
      awayAgents: awayComp.agents,
      homePriorities: home.tacticPriorities ?? DEFAULT_P,
      awayPriorities: away.tacticPriorities ?? DEFAULT_P,
      homeAgentFitDelta: homeComp.agentFitDelta,
      awayAgentFitDelta: awayComp.agentFitDelta,
    });
    for (const r of res.rounds) {
      if (r.winner === 'atk') atkWins++;
      else defWins++;
    }
    totalRounds += res.rounds.length;
  }
  const ms = performance.now() - t0;
  totalMs += ms;
  const mapRounds = atkWins + defWins;
  const atkPct = ((atkWins / mapRounds) * 100).toFixed(1);
  console.log(
    `  ${mapId.padEnd(10)} rounds=${String(mapRounds).padStart(3)} | ATK=${atkPct.padStart(5)}% DEF=${(100 - Number(atkPct)).toFixed(1).padStart(5)}% | ${(ms / mapRounds).toFixed(2)} ms/round`
  );
}

console.log(`\nOverall speed: ${(totalMs / totalRounds).toFixed(2)} ms/round across ${totalRounds} rounds.`);

// Five-pillar sensitivity check
const baseEval = evaluateFivePillars(home, away, { mapId: 'ascent', homeSide: 'attack' });
const coachedHome = {
  ...home,
  team: { 羁绊: 85, 状态: 65, 熟练: 85 },
  coach: { 战术: 82, 临场: 82, 声望: 70 },
  mapKnowledge: { ...home.mapKnowledge, ascent: 82 } as Record<MapId, number>,
};
const coachedEval = evaluateFivePillars(coachedHome, away, {
  mapId: 'ascent',
  homeSide: 'attack',
  homeTacticIndex: 0,
  awayTacticIndex: 0, // rush vs push = +3 hard counter
  timeoutBurstActive: true,
});

console.log('\n=== Five-Pillar Leverage Check ===');
console.log(`  Baseline expected round win rate:          ${(baseEval.expectedRoundWinRate * 100).toFixed(1)}%`);
console.log(`  Trained+Coached+Counter+Timeout win rate:  ${(coachedEval.expectedRoundWinRate * 100).toFixed(1)}%`);
console.log(`  Pillar deltas => Player:${coachedEval.playerScore} Team:${coachedEval.teamScore} Coach:${coachedEval.coachScore} Map/Comp:${coachedEval.mapCompScore} Tactics:${coachedEval.tacticsScore}`);

// 2027 75/25 Global Mix Pack Distribution Audit
let cnCards = 0;
let importCards = 0;
for (let i = 0; i < 200; i++) {
  const pack = generateGlobalMixPack(`audit-${i}`, 'starter', 0);
  cnCards += pack.cnCount;
  importCards += pack.importCount;
}
console.log('\n=== 2027 Global Mix Pack Audit (200 packs / 2,000 cards) ===');
console.log(`  CN share:     ${((cnCards / (cnCards + importCards)) * 100).toFixed(1)}% (target ~75%)`);
console.log(`  Import share: ${((importCards / (cnCards + importCards)) * 100).toFixed(1)}% (target ~25%)`);
