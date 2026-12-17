import { MAP_IDS, type MapId, type TacticalPriorities } from '@val-manager/shared';
import { runSpatialMatch } from '@val-manager/engine';
import {
  buildAiTeamRoster,
  evaluateFivePillars,
  generateGlobalMixPack,
  recommendAgents,
} from '@val-manager/game-core';

const mapsPerBatch = Number(process.argv[2] ?? 8);
// Zero-matchup tactic rotation: covers all 5 attack & 5 defense tactics with exact 0.0 net matchup bias
const PRIORITIES_ROTATION: TacticalPriorities[] = [
  { attack: [0, 1, 2, 3, 4], defense: [4, 3, 0, 2, 1] }, // (0,4)=0
  { attack: [1, 2, 3, 4, 0], defense: [3, 0, 2, 1, 4] }, // (1,3)=0
  { attack: [2, 3, 4, 0, 1], defense: [0, 2, 1, 4, 3] }, // (2,0)=0
  { attack: [3, 4, 0, 1, 2], defense: [2, 1, 4, 3, 0] }, // (3,2)=0
  { attack: [4, 0, 1, 2, 3], defense: [1, 4, 3, 0, 2] }, // (4,1)=0
];

console.log(`=== VAL MANAGER Balance CLI (${mapsPerBatch} uniform mirror matches/map across 9 unified v6 maps) ===\n`);

const mirrorTeam = buildAiTeamRoster('cli-mirror', 'BLG', 'CN');
mirrorTeam.team = { 羁绊: 55, 状态: 50, 熟练: 55 };
mirrorTeam.coach = { 战术: 55, 临场: 55, 声望: 50 };
for (const m of MAP_IDS) mirrorTeam.mapKnowledge[m] = 55;
mirrorTeam.tacticalProfile.attack = [55, 55, 55, 55, 55];
mirrorTeam.tacticalProfile.defense = [55, 55, 55, 55, 55];

let totalRounds = 0;
let totalMs = 0;

for (const mapId of MAP_IDS) {
  let atkWins = 0;
  let defWins = 0;
  let homeWins = 0;
  const comp = recommendAgents(mirrorTeam.players, mapId);

  const t0 = performance.now();
  for (let i = 0; i < mapsPerBatch; i++) {
    const startSide = i % 2 === 0 ? 'attack' : 'defense';
    const P = PRIORITIES_ROTATION[i % PRIORITIES_ROTATION.length]!;
    const res = runSpatialMatch({
      seed: `bal-${mapId}-${i}`,
      mapId,
      home: mirrorTeam,
      away: mirrorTeam,
      homeInitialSide: startSide,
      homeAgents: comp.agents,
      awayAgents: comp.agents,
      homePriorities: P,
      awayPriorities: P,
      homeAgentFitDelta: comp.agentFitDelta,
      awayAgentFitDelta: comp.agentFitDelta,
      disableAwayAutoAdaptation: true,
    });
    for (const r of res.rounds) {
      if (r.winner === 'atk') atkWins++;
      else defWins++;
      if (r.homeWon) homeWins++;
    }
    totalRounds += res.rounds.length;
  }
  const ms = performance.now() - t0;
  totalMs += ms;
  const mapRounds = atkWins + defWins;
  const atkPct = ((atkWins / mapRounds) * 100).toFixed(1);
  const homePct = ((homeWins / mapRounds) * 100).toFixed(1);
  console.log(
    `  ${mapId.padEnd(10)} rounds=${String(mapRounds).padStart(3)} | ATK=${atkPct.padStart(5)}% DEF=${(100 - Number(atkPct)).toFixed(1).padStart(5)}% | Home=${homePct.padStart(5)}% | ${(ms / mapRounds).toFixed(2)} ms/round`
  );
}

console.log(`\nOverall speed: ${(totalMs / totalRounds).toFixed(2)} ms/round across ${totalRounds} rounds.`);

// Five-pillar sensitivity check
const home = buildAiTeamRoster('cli-seed', 'EDG', 'CN');
const away = buildAiTeamRoster('cli-seed', 'BLG', 'CN');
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
