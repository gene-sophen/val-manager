import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoundCommentary,
  buildTimelineMarkers,
  computeReplaySnapshot,
  extractRoundFlash,
} from '../src/spectator/replay-engine.ts';
import type { RoundFrameSummary } from '../src/types.ts';

const SAMPLE_FRAME: RoundFrameSummary = {
  round: 1,
  mapId: 'ascent',
  winner: 'atk',
  homeWon: true,
  scoreHome: 1,
  scoreAway: 0,
  homeSide: 'attack',
  homeTactic: 'rush',
  awayTactic: 'hold',
  homeTacticName: '爆弹强攻',
  awayTacticName: '分区控图',
  tacticMatchup: 1.5,
  homeEconomyPlan: 'pistol',
  awayEconomyPlan: 'pistol',
  homeAvgMoney: 800,
  awayAvgMoney: 800,
  ticks: 50,
  summary: '进攻方全歼防守方',
  keyRoundTag: '手枪局',
  thrifty: false,
  timeoutActive: false,
  attributions: [],
  events: [
    {
      t: 0,
      type: 'round_start',
      units: [
        { id: 'A:0', name: 'ZmjjKK', side: 'attack', agent: '捷风', hp: 125, maxHp: 125, gun: 0, armor: 'light', utils: 1, ult: 0, igl: false, carrier: true, x: 200, y: 200, facing: 0 },
        { id: 'B:0', name: 'whzy', side: 'defense', agent: '雷兹', hp: 125, maxHp: 125, gun: 0, armor: 'light', utils: 1, ult: 0, igl: true, carrier: false, x: 500, y: 500, facing: 3.14 },
      ],
    },
    { t: 5, type: 'move', unitId: 'A:0', unit: 'ZmjjKK', side: 'attack', x: 400, y: 400, duration: 4 },
    { t: 6, type: 'smoke', unitId: 'A:0', unit: 'ZmjjKK', side: 'attack', ability: '逐风烟', x: 450, y: 450, radius: 36, duration: 12 },
    { t: 10, type: 'shot', fromId: 'A:0', toId: 'B:0', side: 'attack', x1: 400, y1: 400, x2: 500, y2: 500, hit: true },
    { t: 10.5, type: 'kill', killerId: 'A:0', killer: 'ZmjjKK', killerAgent: '捷风', victimId: 'B:0', victim: 'whzy', victimAgent: '雷兹', side: 'attack', headshot: true, opening: true, x: 500, y: 500 },
    { t: 20, type: 'plant', unitId: 'A:0', unit: 'ZmjjKK', site: 'A', x: 480, y: 480 },
    { t: 50, type: 'round_end', winner: 'atk' },
  ],
};

test('replay interpolator smoothly interpolates unit coordinates, smokes, tracers, kill feed, and spike state', () => {
  const commentary = buildRoundCommentary(SAMPLE_FRAME);
  assert.ok(commentary.some((l) => l.text.includes('逐风烟')));
  assert.ok(commentary.some((l) => l.text.includes('爆头')));
  assert.ok(commentary.some((l) => l.text.includes('安放爆能器')));

  // Mid-move at t=7 (halfway between t=5 and t=9: (200,200) -> (400,400) => (300,300))
  const midSnap = computeReplaySnapshot(SAMPLE_FRAME, 7, commentary);
  const kk = midSnap.units.find((u) => u.id === 'A:0')!;
  assert.equal(Math.round(kk.x), 300);
  assert.equal(Math.round(kk.y), 300);
  assert.equal(midSnap.smokes.length, 1);
  assert.equal(kk.utilsLeft, 0);
  assert.equal(midSnap.spike.status, 'carried');

  // After kill + plant at t=22
  const endSnap = computeReplaySnapshot(SAMPLE_FRAME, 22, commentary);
  const whzy = endSnap.units.find((u) => u.id === 'B:0')!;
  assert.equal(whzy.alive, false);
  assert.equal(endSnap.killFeed.length, 1);
  assert.equal(endSnap.killFeed[0]!.headshot, true);
  assert.equal(endSnap.spike.status, 'planted');
  assert.ok(endSnap.spike.detonateProgress > 0);
});

test('timeline marker grouping keeps distinct events separated at 4.5% threshold', () => {
  const markers = buildTimelineMarkers(SAMPLE_FRAME, 4.5);
  assert.equal(markers.length, 3); // kill @ 10.5s, plant @ 20s, round_end @ 50s
});

test('extractRoundFlash distills tactic counter, opening headshot kill, and spike plant chips', () => {
  const flash = extractRoundFlash(SAMPLE_FRAME);
  assert.equal(flash.matchupTone, 'good');
  assert.ok(flash.matchupLabel.includes('克制'));
  assert.ok(flash.chips.some((c) => c.text.includes('首杀 ZmjjKK') && c.text.includes('爆头')));
  assert.ok(flash.chips.some((c) => c.text.includes('A点下包')));
});
