import type { CardTier, PlayerCard } from '../types';

export interface WaveRevealStep {
  cardId: string;
  tier: CardTier;
  delayMs: number;
  highlightPause: boolean;
}

/**
 * Computes a snappy single-screen wave reveal schedule for a 10-card pack:
 * - Bronze/Silver flip rapidly (~55ms cadence)
 * - Gold triggers a noticeable anticipation pause (+140ms) and golden shimmer
 * - Diamond triggers a dramatic pause (+220ms) and prismatic sheen burst
 */
export function computeWaveRevealSchedule(cards: Array<Pick<PlayerCard, 'cardId' | 'tier'>>): WaveRevealStep[] {
  const steps: WaveRevealStep[] = [];
  let cursorMs = 30;

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i]!;
    let highlightPause = false;

    if (c.tier === '钻') {
      if (i > 0) cursorMs += 170;
      highlightPause = true;
    } else if (c.tier === '金') {
      if (i > 0) cursorMs += 105;
      highlightPause = true;
    }

    steps.push({
      cardId: c.cardId,
      tier: c.tier,
      delayMs: cursorMs,
      highlightPause,
    });

    if (c.tier === '钻') {
      cursorMs += 160;
    } else if (c.tier === '金') {
      cursorMs += 105;
    } else {
      cursorMs += 55;
    }
  }

  return steps;
}
