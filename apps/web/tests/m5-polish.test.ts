import assert from 'node:assert/strict';
import test from 'node:test';
import { sfx } from '../src/audio/sfx.ts';
import { computeWaveRevealSchedule } from '../src/utils/pack-reveal.ts';

test('10-card wave reveal schedule gives fast bronze/silver cadence and dramatic pauses for gold/diamond', () => {
  const samplePack = [
    { cardId: 'c1', tier: '铜' as const },
    { cardId: 'c2', tier: '银' as const },
    { cardId: 'c3', tier: '铜' as const },
    { cardId: 'c4', tier: '金' as const },
    { cardId: 'c5', tier: '铜' as const },
    { cardId: 'c6', tier: '钻' as const },
    { cardId: 'c7', tier: '银' as const },
    { cardId: 'c8', tier: '铜' as const },
    { cardId: 'c9', tier: '银' as const },
    { cardId: 'c10', tier: '铜' as const },
  ];

  const schedule = computeWaveRevealSchedule(samplePack);
  assert.equal(schedule.length, 10);

  // Strictly increasing timestamps
  for (let i = 1; i < schedule.length; i++) {
    assert.ok(schedule[i]!.delayMs > schedule[i - 1]!.delayMs);
  }

  // Bronze/Silver gap is fast (55ms)
  assert.equal(schedule[1]!.delayMs - schedule[0]!.delayMs, 55);
  assert.equal(schedule[1]!.highlightPause, false);

  // Gold card has highlight pause (> 120ms anticipation gap)
  assert.equal(schedule[3]!.highlightPause, true);
  assert.ok(schedule[3]!.delayMs - schedule[2]!.delayMs >= 150);

  // Diamond card has larger dramatic pause (> 200ms anticipation gap)
  assert.equal(schedule[5]!.highlightPause, true);
  assert.ok(schedule[5]!.delayMs - schedule[4]!.delayMs >= 220);

  // Entire 10-card reveal completes crisply under 1.6s
  assert.ok(schedule[9]!.delayMs < 1600, `expected <1600ms, got ${schedule[9]!.delayMs}`);
});

test('sfx mute toggle notifies subscribers and safely no-ops in headless environment', () => {
  const seen: boolean[] = [];
  const unsub = sfx.subscribe((m) => seen.push(m));

  const initial = sfx.isMuted();
  sfx.setMuted(true);
  assert.equal(sfx.isMuted(), true);
  sfx.toggleMute();
  assert.equal(sfx.isMuted(), false);

  // Calling all cues in headless Node must never throw
  sfx.playUiTap();
  sfx.playCardFlip('铜');
  sfx.playCardFlip('金');
  sfx.playCardFlip('钻');
  sfx.playShot();
  sfx.playKill(true);
  sfx.playSpikePlant();
  sfx.playSpikeDefuse();
  sfx.playStarMoment();
  sfx.playTimeoutWhistle();
  sfx.playRoundEnd(true);

  sfx.setMuted(initial);
  unsub();
  assert.ok(seen.includes(true) && seen.includes(false));
});
