import type {
  DecisionAttribution,
  MapId,
  MatchReviewSummary,
  PlayerBoxScore,
  RoundFrame,
  TacticalMatchupStat,
} from '@val-manager/shared';

interface MutableBoxRow {
  unitId: string;
  playerId: string;
  name: string;
  side: 'home' | 'away';
  agent: string;
  kills: number;
  deaths: number;
  assists: number;
  firstKills: number;
  firstDeaths: number;
  headshots: number;
  damage: number;
  combatScore: number;
  clutchesWon: number;
}

/**
 * Builds an insight-rich Coach Post-Map Review directly from actual spatial RoundFrames.
 * Includes full 10-player Box Score + MVP, half splits, conversions, tactic W-L matrix,
 * timeout before/after swings (handling overlapping timeouts cleanly), card highlights,
 * and consolidated Decision Attributions.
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
  const timeoutEntries: Array<{ roundIdx: number; roundCalled: number }> = [];
  const allAttributions: DecisionAttribution[] = [...preMatchAttributions];

  // 10-Player Box Score accumulator keyed by unitId (`A:0`..`B:4`)
  const boxByUnitId = new Map<string, MutableBoxRow>();
  const getOrInitRow = (unitId: string, fallbackName?: string, fallbackSide?: 'home' | 'away', fallbackAgent?: string, fallbackPlayerId?: string): MutableBoxRow => {
    let row = boxByUnitId.get(unitId);
    if (!row) {
      const side: 'home' | 'away' = fallbackSide ?? (unitId.startsWith('A:') ? 'home' : 'away');
      const name = fallbackName || unitId;
      const playerId = fallbackPlayerId || name.normalize('NFKC').trim().toLowerCase();
      row = {
        unitId,
        playerId,
        name,
        side,
        agent: fallbackAgent ?? '',
        kills: 0,
        deaths: 0,
        assists: 0,
        firstKills: 0,
        firstDeaths: 0,
        headshots: 0,
        damage: 0,
        combatScore: 0,
        clutchesWon: 0,
      };
      boxByUnitId.set(unitId, row);
    }
    return row;
  };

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

    // Detect timeout onset (supports back-to-back / overlapping timeouts via round_meta.timeoutJustCalled)
    const metaEv = r.events.find((e) => e.type === 'round_meta');
    const explicitJustCalled = metaEv?.timeoutJustCalled === true;
    const fallbackOnset = r.timeoutActive && (i === 0 || !rounds[i - 1]!.timeoutActive);
    if (explicitJustCalled || (!metaEv?.timeoutJustCalled && fallbackOnset)) {
      const metaCalledRound = typeof metaEv?.timeoutCalledOnRound === 'number' && metaEv.timeoutCalledOnRound >= 0
        ? metaEv.timeoutCalledOnRound
        : i;
      timeoutEntries.push({ roundIdx: i, roundCalled: metaCalledRound });
    }

    // Populate unit roster metadata from round_start
    const startEv = r.events.find((e) => e.type === 'round_start');
    const aliveHomeIds = new Set<string>();
    const aliveAwayIds = new Set<string>();
    if (startEv && Array.isArray(startEv.units)) {
      for (const raw of startEv.units as Array<Record<string, unknown>>) {
        const uid = String(raw.id ?? '');
        if (!uid) continue;
        const teamSlot: 'home' | 'away' =
          raw.teamSlot === 'home' || raw.teamSlot === 'away'
            ? raw.teamSlot
            : uid.startsWith('A:')
              ? 'home'
              : 'away';
        const row = getOrInitRow(
          uid,
          String(raw.name ?? uid),
          teamSlot,
          String(raw.agent ?? ''),
          raw.playerId ? String(raw.playerId) : undefined
        );
        if (raw.agent) row.agent = String(raw.agent);
        if (raw.playerId) row.playerId = String(raw.playerId);
        if (teamSlot === 'home') aliveHomeIds.add(uid);
        else aliveAwayIds.add(uid);
      }
    }

    // Track clutch candidates (last alive on a team while >= 1 opponent is alive)
    let homeClutchUnitId: string | null = null;
    let awayClutchUnitId: string | null = null;
    const roundKillsByUnit = new Map<string, number>();
    let roundHasExplicitDamage = false;
    let sawFirstKill = false;

    // Opening duel, plant, defuse, box score & card highlights from real round events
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
      } else if (ev.type === 'shot') {
        const dmg = typeof ev.damage === 'number' ? ev.damage : 0;
        if (dmg > 0 && typeof ev.fromId === 'string') {
          roundHasExplicitDamage = true;
          const row = getOrInitRow(ev.fromId);
          row.damage += dmg;
          row.combatScore += dmg;
        }
      } else if (ev.type === 'molly_damage') {
        const dmg = typeof ev.damage === 'number' ? ev.damage : 0;
        if (dmg > 0 && typeof ev.unitId === 'string') {
          roundHasExplicitDamage = true;
          const row = getOrInitRow(ev.unitId, typeof ev.unit === 'string' ? ev.unit : undefined);
          row.damage += dmg;
          row.combatScore += dmg;
        }
      } else if (ev.type === 'kill') {
        const isFirst = !sawFirstKill;
        if (isFirst) {
          sawFirstKill = true;
          openingDuelTotal++;
          if (ev.side === r.homeSide) openingDuelWins++;
        }

        const killerId = typeof ev.killerId === 'string' ? ev.killerId : '';
        const victimId = typeof ev.victimId === 'string' ? ev.victimId : '';
        const killerSideSlot: 'home' | 'away' = ev.side === r.homeSide ? 'home' : 'away';
        const victimSideSlot: 'home' | 'away' = killerSideSlot === 'home' ? 'away' : 'home';

        const remainingEnemiesBeforeKill =
          victimSideSlot === 'home' ? Math.max(1, aliveHomeIds.size) : Math.max(1, aliveAwayIds.size);

        if (killerId && killerId !== 'molly' && killerId !== 'unknown') {
          const kRow = getOrInitRow(
            killerId,
            typeof ev.killer === 'string' ? ev.killer : undefined,
            killerSideSlot,
            typeof ev.killerAgent === 'string' ? ev.killerAgent : undefined,
            typeof ev.killerPlayerId === 'string' ? ev.killerPlayerId : undefined
          );
          kRow.kills++;
          if (ev.headshot === true) kRow.headshots++;
          if (isFirst) kRow.firstKills++;

          // Valorant-style ACS kill score: 150/130/110/90/70 by enemy count + 50 multikill bonus
          const prevKills = roundKillsByUnit.get(killerId) ?? 0;
          roundKillsByUnit.set(killerId, prevKills + 1);
          const baseKillPts = 70 + Math.min(4, Math.max(0, remainingEnemiesBeforeKill - 1)) * 20;
          const multiBonus = prevKills >= 1 ? 50 : 0;
          kRow.combatScore += baseKillPts + multiBonus;
          if (!roundHasExplicitDamage) {
            kRow.damage += 140;
            kRow.combatScore += 140;
          }
        }

        if (victimId) {
          const vRow = getOrInitRow(
            victimId,
            typeof ev.victim === 'string' ? ev.victim : undefined,
            victimSideSlot,
            typeof ev.victimAgent === 'string' ? ev.victimAgent : undefined,
            typeof ev.victimPlayerId === 'string' ? ev.victimPlayerId : undefined
          );
          vRow.deaths++;
          if (isFirst) vRow.firstDeaths++;
          aliveHomeIds.delete(victimId);
          aliveAwayIds.delete(victimId);
        }

        if (Array.isArray(ev.assisters)) {
          for (const aid of ev.assisters) {
            if (typeof aid === 'string' && aid !== killerId) {
              const aRow = getOrInitRow(aid, undefined, killerSideSlot);
              aRow.assists++;
              aRow.combatScore += 25;
            }
          }
        }

        // Check 1vN clutch entry condition
        if (aliveHomeIds.size === 1 && aliveAwayIds.size >= 1 && !homeClutchUnitId) {
          homeClutchUnitId = [...aliveHomeIds][0]!;
        }
        if (aliveAwayIds.size === 1 && aliveHomeIds.size >= 1 && !awayClutchUnitId) {
          awayClutchUnitId = [...aliveAwayIds][0]!;
        }
      }
    }

    // Award clutchesWon if the 1vN clutch unit's team won the round
    if (r.homeWon && homeClutchUnitId) {
      const cRow = boxByUnitId.get(homeClutchUnitId);
      if (cRow) cRow.clutchesWon++;
    } else if (!r.homeWon && awayClutchUnitId) {
      const cRow = boxByUnitId.get(awayClutchUnitId);
      if (cRow) cRow.clutchesWon++;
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

  const totalRounds = Math.max(1, rounds.length);
  const playerStats: PlayerBoxScore[] = [...boxByUnitId.values()]
    .map((row) => ({
      playerId: row.playerId,
      name: row.name,
      side: row.side,
      agent: row.agent,
      kills: row.kills,
      deaths: row.deaths,
      assists: row.assists,
      firstKills: row.firstKills,
      firstDeaths: row.firstDeaths,
      headshots: row.headshots,
      hsPct: row.kills > 0 ? Math.round((row.headshots / row.kills) * 1000) / 10 : 0,
      damage: Math.round(row.damage),
      adr: Math.round(row.damage / totalRounds),
      acs: Math.round(row.combatScore / totalRounds),
      clutchesWon: row.clutchesWon,
    }))
    .sort((a, b) => b.acs - a.acs || b.kills - a.kills || b.adr - a.adr);

  const mvp = playerStats[0] ?? null;
  const mvpPlayerId = mvp?.playerId ?? null;
  const mvpSide = mvp ? mvp.side : null;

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

  const timeoutImpacts = timeoutEntries.map(({ roundIdx, roundCalled }) => {
    const beforeSlice = rounds.slice(Math.max(0, roundIdx - 3), roundIdx);
    const afterSlice = rounds.slice(roundIdx, Math.min(rounds.length, roundIdx + 3));
    const beforeWinRate = beforeSlice.length
      ? beforeSlice.filter((r) => r.homeWon).length / beforeSlice.length
      : 0;
    const afterWinRate = afterSlice.length
      ? afterSlice.filter((r) => r.homeWon).length / afterSlice.length
      : 0;
    const afterWins = afterSlice.filter((r) => r.homeWon).length;
    const callLabel = roundCalled <= 0 ? '开局前叫暂停后' : `第 ${roundCalled} 分后叫暂停`;
    const summary =
      afterWinRate > beforeWinRate
        ? `${callLabel}，随后 ${afterSlice.length} 分拿下 ${afterWins} 分，成功扭转局势`
        : `${callLabel}，随后 ${afterSlice.length} 分取得 ${afterWins} 胜 ${afterSlice.length - afterWins} 负`;
    return {
      roundCalled,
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
    playerStats,
    mvpPlayerId,
    mvpSide,
  };
}
