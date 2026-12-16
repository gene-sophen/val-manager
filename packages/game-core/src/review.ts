import type {
  DecisionAttribution,
  MapId,
  MatchReviewSummary,
  RoundFrame,
  TacticalMatchupStat,
} from '@val-manager/shared';

/**
 * Builds an insight-rich Coach Post-Map Review directly from actual spatial RoundFrames.
 * Replaces legacy dead review.js with real half splits, conversions, tactic W-L matrix,
 * timeout before/after swings, card highlights, and consolidated Decision Attributions.
 */
export function buildMapReview(
  mapId: MapId,
  rounds: readonly RoundFrame[],
  preMatchAttributions: readonly DecisionAttribution[] = []
): MatchReviewSummary {
  const last = rounds[rounds.length - 1];
  const scoreHome = last?.scoreHome ?? 0;
  const scoreAway = last?.scoreAway ?? 0;
  const won = scoreHome > scoreAway;

  let attackWon = 0;
  let attackLost = 0;
  let defenseWon = 0;
  let defenseLost = 0;

  let pistolWon = 0;
  let pistolTotal = 0;
  let openingDuelWins = 0;
  let openingDuelTotal = 0;
  let plantWon = 0;
  let plantTotal = 0;
  let defuseWon = 0;
  let defuseTotal = 0;
  let thriftyWins = 0;

  const tacticMap = new Map<
    string,
    {
      side: 'attack' | 'defense';
      ownTactic: RoundFrame['homeTactic'];
      ownTacticName: string;
      wins: number;
      losses: number;
      vsCounts: Map<string, { w: number; l: number }>;
    }
  >();

  const cardCounts = new Map<string, { playerName: string; kind: 'trait' | 'moment'; name: string; count: number }>();
  const timeoutStartRounds: number[] = [];
  const allAttributions: DecisionAttribution[] = [...preMatchAttributions];

  for (let i = 0; i < rounds.length; i++) {
    const r = rounds[i]!;
    if (r.homeSide === 'attack') {
      if (r.homeWon) attackWon++;
      else attackLost++;
    } else {
      if (r.homeWon) defenseWon++;
      else defenseLost++;
    }

    if (r.round === 1 || r.round === 13) {
      pistolTotal++;
      if (r.homeWon) pistolWon++;
    }

    if (r.thrifty && r.homeWon) thriftyWins++;

    // Detect timeout burst onset
    if (r.timeoutActive && (i === 0 || !rounds[i - 1]!.timeoutActive)) {
      timeoutStartRounds.push(i);
    }

    // Opening duel, plant, defuse & card highlights from real round events
    const firstKill = r.events.find((e) => e.type === 'kill');
    if (firstKill) {
      openingDuelTotal++;
      const homeGotFirstKill = firstKill.side === r.homeSide;
      if (homeGotFirstKill) openingDuelWins++;
    }
    const planted = r.events.some((e) => e.type === 'plant');
    if (planted && r.homeSide === 'attack') {
      plantTotal++;
      if (r.homeWon) plantWon++;
    }
    if (planted && r.homeSide === 'defense') {
      defuseTotal++;
      if (r.homeWon) defuseWon++;
    }

    for (const ev of r.events) {
      if (ev.type === 'card_trait' || ev.type === 'star_moment') {
        const playerName = String(ev.unit ?? '');
        const name = String(ev.name ?? '');
        const kind = ev.type === 'star_moment' ? 'moment' : 'trait';
        const key = `${playerName}:${kind}:${name}`;
        const existing = cardCounts.get(key);
        if (existing) existing.count++;
        else cardCounts.set(key, { playerName, kind, name, count: 1 });
      }
    }

    // Per-tactic W-L breakdown
    const tKey = `${r.homeSide}:${r.homeTactic}`;
    let tEntry = tacticMap.get(tKey);
    if (!tEntry) {
      tEntry = {
        side: r.homeSide,
        ownTactic: r.homeTactic,
        ownTacticName: r.homeTacticName,
        wins: 0,
        losses: 0,
        vsCounts: new Map(),
      };
      tacticMap.set(tKey, tEntry);
    }
    if (r.homeWon) tEntry.wins++;
    else tEntry.losses++;
    const vs = tEntry.vsCounts.get(r.awayTacticName) ?? { w: 0, l: 0 };
    if (r.homeWon) vs.w++;
    else vs.l++;
    tEntry.vsCounts.set(r.awayTacticName, vs);

    for (const a of r.attributions) {
      allAttributions.push(a);
    }
  }

  const tacticStats: TacticalMatchupStat[] = [...tacticMap.values()]
    .map((e) => {
      let bestAgainst: string | undefined;
      let worstAgainst: string | undefined;
      let bestScore = -Infinity;
      let worstScore = Infinity;
      for (const [oppName, rec] of e.vsCounts.entries()) {
        const net = rec.w - rec.l;
        if (net > bestScore && rec.w > 0) {
          bestScore = net;
          bestAgainst = `${oppName} (${rec.w}胜${rec.l}负)`;
        }
        if (net < worstScore && rec.l > 0) {
          worstScore = net;
          worstAgainst = `${oppName} (${rec.w}胜${rec.l}负)`;
        }
      }
      return {
        side: e.side,
        ownTactic: e.ownTactic,
        ownTacticName: e.ownTacticName,
        wins: e.wins,
        losses: e.losses,
        bestAgainst,
        worstAgainst,
      };
    })
    .sort((a, b) => b.wins + b.losses - (a.wins + a.losses));

  const timeoutImpacts = timeoutStartRounds.map((idx) => {
    const beforeSlice = rounds.slice(Math.max(0, idx - 3), idx);
    const afterSlice = rounds.slice(idx, Math.min(rounds.length, idx + 3));
    const beforeWinRate = beforeSlice.length
      ? beforeSlice.filter((r) => r.homeWon).length / beforeSlice.length
      : 0;
    const afterWinRate = afterSlice.length
      ? afterSlice.filter((r) => r.homeWon).length / afterSlice.length
      : 0;
    const afterWins = afterSlice.filter((r) => r.homeWon).length;
    const summary =
      afterWinRate > beforeWinRate
        ? `第 ${idx} 分叫暂停后，随后 ${afterSlice.length} 分拿下 ${afterWins} 分，成功扭转局势`
        : `第 ${idx} 分叫暂停后，随后 ${afterSlice.length} 分取得 ${afterWins} 胜 ${afterSlice.length - afterWins} 负`;
    return {
      roundCalled: idx,
      beforeWinRate: Math.round(beforeWinRate * 100) / 100,
      afterWinRate: Math.round(afterWinRate * 100) / 100,
      roundsSampled: afterSlice.length,
      summary,
    };
  });

  return {
    mapId,
    scoreHome,
    scoreAway,
    won,
    halves: { attackWon, attackLost, defenseWon, defenseLost },
    conversions: {
      pistolWon,
      pistolTotal,
      openingDuelWins,
      openingDuelTotal,
      plantWon,
      plantTotal,
      defuseWon,
      defuseTotal,
      thriftyWins,
    },
    tacticStats,
    timeoutImpacts,
    cardHighlights: [...cardCounts.values()].sort((a, b) => (a.kind === 'moment' ? -1 : 1) || b.count - a.count),
    attributions: allAttributions,
  };
}
