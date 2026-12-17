import type { RoundFrameSummary, Side } from '../types';

export interface ReplayUnitState {
  id: string;
  name: string;
  teamSlot: 'home' | 'away';
  side: Side;
  agent: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  gun: number;
  armor: string;
  utilsLeft: number;
  ult: number;
  igl: boolean;
  hasSpike: boolean;
  kills: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  facingRad: number;
  blinded: boolean;
  starMomentName: string | null;
  deathX?: number;
  deathY?: number;
}

export interface ReplaySmoke {
  x: number;
  y: number;
  radius: number;
  remainingRatio: number;
  side: Side;
}

export interface ReplayMolly {
  x: number;
  y: number;
  radius: number;
  side: Side;
}

export interface ReplayFlash {
  x: number;
  y: number;
  alpha: number;
}

export interface ReplayTracer {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  side: Side;
  hit: boolean;
  alpha: number;
}

export interface KillFeedItem {
  t: number;
  killer: string;
  killerAgent?: string;
  victim: string;
  victimAgent?: string;
  assisters?: string[];
  side: Side;
  headshot: boolean;
  opening: boolean;
}

export interface ReplaySpikeState {
  status: 'carried' | 'dropped' | 'planted' | 'defused';
  carrierId: string | null;
  x: number;
  y: number;
  site?: string;
  detonateProgress: number;
  defuseProgress: number;
  halfDefused: boolean;
}

export interface ReplaySnapshot {
  t: number;
  units: ReplayUnitState[];
  smokes: ReplaySmoke[];
  mollies: ReplayMolly[];
  flashes: ReplayFlash[];
  tracers: ReplayTracer[];
  killFeed: KillFeedItem[];
  spike: ReplaySpikeState;
  focusPoint: { x: number; y: number } | null;
  caption: string;
}

export interface TimelineMarker {
  t: number;
  leftPercent: number;
  type: string;
  label: string;
  count: number;
}

export interface CommentaryLine {
  t: number;
  type: string;
  text: string;
  highlight?: 'blue' | 'red' | 'amber' | 'cyan';
}

export const KILL_FEED_TTL_SEC = 5.5;
const FLASH_BLIND_DURATION_SEC = 2.0;

const MARKER_LABELS: Record<string, string> = {
  kill: '击杀',
  plant: '安放爆能器',
  defuse_checkpoint: '拆包过半',
  defuse: '成功拆包',
  star_moment: '明星时刻',
  round_end: '回合结束',
};

interface ParsedStartUnit {
  id: string;
  name: string;
  teamSlot: 'home' | 'away';
  side: Side;
  agent: string;
  hp: number;
  maxHp: number;
  gun: number;
  armor: string;
  utilsLeft: number;
  ult: number;
  igl: boolean;
  hasSpike: boolean;
  x: number;
  y: number;
  facingRad: number;
}

const roundStartCache = new WeakMap<RoundFrameSummary, readonly ParsedStartUnit[]>();

function getIndexedStartUnits(frame: RoundFrameSummary): readonly ParsedStartUnit[] {
  const cached = roundStartCache.get(frame);
  if (cached) return cached;

  const events = frame.events ?? [];
  const startEv = events.find((e) => e.type === 'round_start');
  const rawUnits = (startEv?.units as Array<Record<string, unknown>> | undefined) ?? [];

  const parsed: ParsedStartUnit[] = rawUnits.map((u) => {
    const id = String(u.id);
    return {
      id,
      name: String(u.name),
      teamSlot: id.startsWith('A:') ? 'home' : 'away',
      side: u.side as Side,
      agent: String(u.agent),
      hp: Number(u.hp ?? 100),
      maxHp: Number(u.maxHp ?? 100),
      gun: Number(u.gun ?? 0),
      armor: String(u.armor ?? 'none'),
      utilsLeft: Number(u.utils ?? 0),
      ult: Number(u.ult ?? 0),
      igl: Boolean(u.igl),
      hasSpike: Boolean(u.carrier),
      x: Number(u.x ?? 480),
      y: Number(u.y ?? 480),
      facingRad: Number(u.facing ?? 0),
    };
  });

  roundStartCache.set(frame, parsed);
  return parsed;
}

/**
 * Fixed timeline marker grouping (< 4.5% spacing so distinct kills/plants/defuses never collapse).
 */
export function buildTimelineMarkers(frame: RoundFrameSummary, minGapPercent = 4.5): TimelineMarker[] {
  const events = frame.events ?? [];
  const total = Math.max(0.5, frame.ticks);
  const groups: Array<{ leftPercent: number; items: Array<{ t: number; type: string }> }> = [];

  for (const ev of events) {
    if (!MARKER_LABELS[ev.type]) continue;
    const leftPercent = Math.min(100, Math.max(0, (ev.t / total) * 100));
    const last = groups[groups.length - 1];
    if (last && leftPercent - last.leftPercent < minGapPercent) {
      last.items.push({ t: ev.t, type: ev.type });
    } else {
      groups.push({ leftPercent, items: [{ t: ev.t, type: ev.type }] });
    }
  }

  return groups.map((g) => {
    const lead = g.items[g.items.length - 1]!;
    return {
      t: lead.t,
      leftPercent: g.leftPercent,
      type: lead.type,
      label: g.items.length > 1 ? `${g.items.length} 个关键事件` : MARKER_LABELS[lead.type]!,
      count: g.items.length,
    };
  });
}

/**
 * Full-event Chinese commentary generator covering kills, headshots, utility,
 * fakes, diamond moments, traits, pop-offs, whiffs, spike drops, and Thrifty upsets.
 */
export function buildRoundCommentary(frame: RoundFrameSummary): CommentaryLine[] {
  const events = frame.events ?? [];
  const lines: CommentaryLine[] = [
    {
      t: 0,
      type: 'round_meta',
      text: `第 ${frame.round} 分开局：我方【${frame.homeTacticName}】迎战对手【${frame.awayTacticName}】`,
      highlight: 'blue',
    },
  ];

  for (const ev of events) {
    switch (ev.type) {
      case 'smoke':
        lines.push({ t: ev.t, type: ev.type, text: `${ev.unit} 释放【${ev.ability || '烟雾'}】封锁枪线` });
        break;
      case 'flash':
        lines.push({
          t: ev.t,
          type: ev.type,
          text: Number(ev.hits) > 0 ? `${ev.unit} 闪光弹精准致盲敌方 ${ev.hits} 人！` : `${ev.unit} 投出闪光弹探点`,
        });
        break;
      case 'molly':
        lines.push({ t: ev.t, type: ev.type, text: `${ev.unit} 投掷区域技能封锁走位` });
        break;
      case 'fake_read':
        lines.push({
          t: ev.t,
          type: ev.type,
          text: `${ev.igl ? `指挥 ${ev.igl} ` : '防守方'}识破 ${ev.site} 点佯攻，稳守阵型！`,
          highlight: 'blue',
        });
        break;
      case 'fake_pulled':
        lines.push({
          t: ev.t,
          type: ev.type,
          text: `${ev.site} 点佯攻奏效，成功拉扯对手防线转点！`,
          highlight: 'amber',
        });
        break;
      case 'star_moment':
        lines.push({
          t: ev.t,
          type: ev.type,
          text: `★ 明星时刻点燃！${ev.unit} 触发【${ev.name}】`,
          highlight: 'cyan',
        });
        break;
      case 'card_trait':
        lines.push({ t: ev.t, type: ev.type, text: `◆ ${ev.unit} 激活特性【${ev.name}】`, highlight: 'amber' });
        break;
      case 'pop_off':
        lines.push({ t: ev.t, type: ev.type, text: `${ev.unit} 关键对枪手感火热爆种！`, highlight: 'amber' });
        break;
      case 'whiff':
        lines.push({ t: ev.t, type: ev.type, text: `${ev.unit} 关键枪线出现失误` });
        break;
      case 'kill': {
        const assisters = Array.isArray(ev.assisters) && ev.assisters.length > 0 ? `（助攻：${ev.assisters.join('/')}）` : '';
        lines.push({
          t: ev.t,
          type: ev.type,
          text: `${ev.opening ? '[首杀] ' : ''}${ev.killer} 击杀 ${ev.victim}${ev.headshot ? '（爆头！）' : ''}${assisters}`,
          highlight: ev.side === frame.homeSide ? 'blue' : 'red',
        });
        break;
      }
      case 'spike_drop':
        lines.push({ t: ev.t, type: ev.type, text: `爆能器在 ${ev.unit} 阵亡处掉落！`, highlight: 'amber' });
        break;
      case 'spike_pickup':
        lines.push({ t: ev.t, type: ev.type, text: `${ev.unit} 捡起爆能器继续推进` });
        break;
      case 'plant':
        lines.push({ t: ev.t, type: ev.type, text: `${ev.unit} 在 ${ev.site} 点成功安放爆能器！`, highlight: 'amber' });
        break;
      case 'defuse_checkpoint':
        lines.push({ t: ev.t, type: ev.type, text: `${ev.unit} 已拆除爆能器过半！`, highlight: 'blue' });
        break;
      case 'defuse':
        lines.push({ t: ev.t, type: ev.type, text: `${ev.unit} 完成拆包锁定胜局！`, highlight: 'blue' });
        break;
      case 'round_end':
        lines.push({
          t: ev.t,
          type: ev.type,
          text: `${frame.thrifty ? '[THRIFTY 经济翻盘] ' : ''}${frame.summary}（${frame.scoreHome}:${frame.scoreAway}）`,
          highlight: frame.homeWon ? 'blue' : 'red',
        });
        break;
      default:
        break;
    }
  }

  return lines;
}

/**
 * Computes continuous interpolated 60fps frame snapshot at arbitrary playback time `t`.
 */
export function computeReplaySnapshot(
  frame: RoundFrameSummary,
  t: number,
  commentary: readonly CommentaryLine[]
): ReplaySnapshot {
  const events = frame.events ?? [];
  const startUnits = getIndexedStartUnits(frame);

  const unitMap = new Map<string, ReplayUnitState>();
  const activeMoves = new Map<
    string,
    { startT: number; endT: number; fromX: number; fromY: number; toX: number; toY: number }
  >();

  let spike: ReplaySpikeState = {
    status: 'carried',
    carrierId: null,
    x: 480,
    y: 480,
    detonateProgress: 0,
    defuseProgress: 0,
    halfDefused: false,
  };

  for (const su of startUnits) {
    const unit: ReplayUnitState = {
      id: su.id,
      name: su.name,
      teamSlot: su.teamSlot,
      side: su.side,
      agent: su.agent,
      hp: su.hp,
      maxHp: su.maxHp,
      alive: true,
      gun: su.gun,
      armor: su.armor,
      utilsLeft: su.utilsLeft,
      ult: su.ult,
      igl: su.igl,
      hasSpike: su.hasSpike,
      kills: 0,
      x: su.x,
      y: su.y,
      prevX: su.x,
      prevY: su.y,
      facingRad: su.facingRad,
      blinded: false,
      starMomentName: null,
    };
    unitMap.set(su.id, unit);
    if (unit.hasSpike) {
      spike.carrierId = su.id;
      spike.x = unit.x;
      spike.y = unit.y;
    }
  }

  const getUnitPosAt = (u: ReplayUnitState, atT: number): { x: number; y: number } => {
    const mv = activeMoves.get(u.id);
    if (mv && u.alive) {
      const prog = Math.min(1, Math.max(0, (atT - mv.startT) / (mv.endT - mv.startT)));
      return {
        x: mv.fromX + (mv.toX - mv.fromX) * prog,
        y: mv.fromY + (mv.toY - mv.fromY) * prog,
      };
    }
    return { x: u.x, y: u.y };
  };

  const smokes: ReplaySmoke[] = [];
  const mollies: ReplayMolly[] = [];
  const flashes: ReplayFlash[] = [];
  const tracers: ReplayTracer[] = [];
  const killFeed: KillFeedItem[] = [];
  let focusPoint: { x: number; y: number } | null = null;
  let plantTime: number | null = null;

  for (const ev of events) {
    if (ev.t > t) break;

    if (ev.type === 'move') {
      const u = unitMap.get(String(ev.unitId));
      if (!u) continue;
      const prior = activeMoves.get(u.id);
      if (prior) {
        u.x = prior.toX;
        u.y = prior.toY;
      }
      const dur = Math.max(0.2, Number(ev.duration ?? 1));
      const toX = Number(ev.x);
      const toY = Number(ev.y);
      u.prevX = u.x;
      u.prevY = u.y;
      u.facingRad = Math.atan2(toY - u.y, toX - u.x);
      activeMoves.set(u.id, { startT: ev.t, endT: ev.t + dur, fromX: u.x, fromY: u.y, toX, toY });
    } else if (ev.type === 'smoke') {
      const u = unitMap.get(String(ev.unitId));
      if (u && u.utilsLeft > 0) u.utilsLeft--;
      const dur = Number(ev.duration ?? 13);
      if (t <= ev.t + dur) {
        smokes.push({
          x: Number(ev.x),
          y: Number(ev.y),
          radius: Number(ev.radius ?? 36),
          remainingRatio: Math.max(0, 1 - (t - ev.t) / dur),
          side: ev.side as Side,
        });
      }
    } else if (ev.type === 'molly') {
      const u = unitMap.get(String(ev.unitId));
      if (u && u.utilsLeft > 0) u.utilsLeft--;
      const dur = 4.5;
      if (t <= ev.t + dur) {
        mollies.push({
          x: Number(ev.x),
          y: Number(ev.y),
          radius: Number(ev.radius ?? 28),
          side: ev.side as Side,
        });
      }
    } else if (ev.type === 'flash') {
      const u = unitMap.get(String(ev.unitId));
      if (u && u.utilsLeft > 0) u.utilsLeft--;
      const age = t - ev.t;
      const fx = Number(ev.x);
      const fy = Number(ev.y);
      if (age <= 1.2) {
        flashes.push({ x: fx, y: fy, alpha: Math.max(0, 1 - age / 1.2) });
      }
      if (age <= FLASH_BLIND_DURATION_SEC) {
        if (Array.isArray(ev.blindedIds)) {
          for (const bid of ev.blindedIds) {
            const target = unitMap.get(String(bid));
            if (target && target.alive) target.blinded = true;
          }
        } else {
          const hits = Number(ev.hits ?? 0);
          if (hits > 0) {
            const flashSide = ev.side as Side;
            const candidates: Array<{ unit: ReplayUnitState; dist: number }> = [];
            for (const cand of unitMap.values()) {
              if (!cand.alive || cand.side === flashSide) continue;
              const pos = getUnitPosAt(cand, ev.t);
              const dist = Math.hypot(pos.x - fx, pos.y - fy);
              if (dist <= 220) {
                candidates.push({ unit: cand, dist });
              }
            }
            candidates.sort((a, b) => a.dist - b.dist);
            for (let i = 0; i < Math.min(hits, candidates.length); i++) {
              candidates[i]!.unit.blinded = true;
            }
          }
        }
      }
    } else if (ev.type === 'star_moment') {
      const u = unitMap.get(String(ev.unitId));
      if (u) u.starMomentName = String(ev.name ?? '明星时刻');
    } else if (ev.type === 'shot') {
      const age = t - ev.t;
      const shooter = unitMap.get(String(ev.fromId));
      const victim = unitMap.get(String(ev.toId));
      const x1 = Number(ev.x1);
      const y1 = Number(ev.y1);
      const x2 = Number(ev.x2);
      const y2 = Number(ev.y2);
      if (shooter) shooter.facingRad = Math.atan2(y2 - y1, x2 - x1);
      if (ev.hit && victim && victim.alive) {
        const dmg = typeof ev.damage === 'number' && ev.damage > 0 ? ev.damage : 34;
        victim.hp = Math.max(1, victim.hp - dmg);
      }
      if (age <= 0.45) {
        tracers.push({
          x1,
          y1,
          x2,
          y2,
          side: ev.side as Side,
          hit: Boolean(ev.hit),
          alpha: Math.max(0, 1 - age / 0.45),
        });
      }
      if (age <= 2.5) {
        focusPoint = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
      }
    } else if (ev.type === 'kill') {
      const killer = unitMap.get(String(ev.killerId));
      const victim = unitMap.get(String(ev.victimId));
      if (killer) {
        killer.kills++;
        killer.ult = Math.min(7, killer.ult + 1);
      }
      if (victim) {
        victim.alive = false;
        victim.hp = 0;
        victim.blinded = false;
        victim.hasSpike = false;
        victim.deathX = Number(ev.x ?? victim.x);
        victim.deathY = Number(ev.y ?? victim.y);
      }
      focusPoint = { x: Number(ev.x ?? 480), y: Number(ev.y ?? 480) };
      if (t - ev.t <= KILL_FEED_TTL_SEC) {
        killFeed.push({
          t: ev.t,
          killer: String(ev.killer),
          killerAgent: ev.killerAgent ? String(ev.killerAgent) : undefined,
          victim: String(ev.victim),
          victimAgent: ev.victimAgent ? String(ev.victimAgent) : undefined,
          assisters: Array.isArray(ev.assisters) ? ev.assisters.map(String) : undefined,
          side: ev.side as Side,
          headshot: Boolean(ev.headshot),
          opening: Boolean(ev.opening),
        });
      }
    } else if (ev.type === 'spike_drop') {
      spike.status = 'dropped';
      spike.carrierId = null;
      spike.x = Number(ev.x);
      spike.y = Number(ev.y);
    } else if (ev.type === 'spike_pickup') {
      const u = unitMap.get(String(ev.unitId));
      if (u) u.hasSpike = true;
      spike.status = 'carried';
      spike.carrierId = String(ev.unitId);
    } else if (ev.type === 'plant') {
      for (const u of unitMap.values()) u.hasSpike = false;
      spike.status = 'planted';
      spike.carrierId = null;
      spike.site = String(ev.site ?? '');
      spike.x = Number(ev.x);
      spike.y = Number(ev.y);
      plantTime = ev.t;
      focusPoint = { x: spike.x, y: spike.y };
    } else if (ev.type === 'defuse_checkpoint') {
      spike.halfDefused = true;
      spike.defuseProgress = 0.5;
      focusPoint = { x: spike.x, y: spike.y };
    } else if (ev.type === 'defuse') {
      spike.status = 'defused';
      spike.defuseProgress = 1;
      focusPoint = { x: spike.x, y: spike.y };
    }
  }

  for (const u of unitMap.values()) {
    const mv = activeMoves.get(u.id);
    if (mv && u.alive) {
      const prog = Math.min(1, Math.max(0, (t - mv.startT) / (mv.endT - mv.startT)));
      u.x = mv.fromX + (mv.toX - mv.fromX) * prog;
      u.y = mv.fromY + (mv.toY - mv.fromY) * prog;
    } else if (!u.alive && u.deathX != null && u.deathY != null) {
      u.x = u.deathX;
      u.y = u.deathY;
    }
    if (spike.status === 'carried' && spike.carrierId === u.id) {
      spike.x = u.x;
      spike.y = u.y;
    }
  }

  if (spike.status === 'planted' && plantTime !== null) {
    spike.detonateProgress = Math.min(1, Math.max(0, (t - plantTime) / 45));
  }

  let caption = commentary[0]?.text ?? frame.summary;
  for (const line of commentary) {
    if (line.t <= t) caption = line.text;
    else break;
  }

  return {
    t,
    units: [...unitMap.values()],
    smokes,
    mollies,
    flashes,
    tracers,
    killFeed: killFeed.slice(-4),
    spike,
    focusPoint,
    caption,
  };
}

export interface RoundFlashHighlight {
  headline: string;
  matchupLabel: string;
  matchupTone: 'good' | 'bad' | 'neutral';
  chips: Array<{ text: string; tone: 'good' | 'bad' | 'gold' | 'cyan' | 'neutral' }>;
}

/**
 * Distills any round (including fast summary advance) into scannable live broadcast chips:
 * tactic counter, opening kill, multi-kill, headshots, spike plant/defuse, star moments, and thrifty wins.
 */
export function extractRoundFlash(frame: RoundFrameSummary): RoundFlashHighlight {
  const events = frame.events ?? [];
  const chips: Array<{ text: string; tone: 'good' | 'bad' | 'gold' | 'cyan' | 'neutral' }> = [];

  const matchupTone: 'good' | 'bad' | 'neutral' =
    frame.tacticMatchup > 0 ? 'good' : frame.tacticMatchup < 0 ? 'bad' : 'neutral';
  const matchupLabel =
    frame.tacticMatchup > 0
      ? `${frame.homeTacticName} 克制 ${frame.awayTacticName}`
      : frame.tacticMatchup < 0
        ? `${frame.homeTacticName} 被克 ${frame.awayTacticName}`
        : `${frame.homeTacticName} vs ${frame.awayTacticName}`;

  if (frame.timeoutActive) chips.push({ text: '暂停爆发', tone: 'good' });
  if (frame.thrifty) chips.push({ text: '经济翻盘', tone: 'gold' });
  if (frame.keyRoundTag) chips.push({ text: frame.keyRoundTag, tone: 'gold' });

  let firstKill: { killer: string; headshot: boolean; isHome: boolean } | null = null;
  let headshots = 0;
  let plantSite: string | null = null;
  let defused = false;
  let starMoment: string | null = null;
  const killCounts = new Map<string, number>();

  for (const ev of events) {
    if (ev.type === 'kill') {
      const killer = String(ev.killer ?? '');
      const isHome = ev.side === frame.homeSide;
      if (!firstKill && killer) {
        firstKill = { killer, headshot: Boolean(ev.headshot), isHome };
      }
      if (ev.headshot) headshots++;
      if (killer && killer !== '区域技能') {
        killCounts.set(killer, (killCounts.get(killer) ?? 0) + 1);
      }
    } else if (ev.type === 'plant') {
      plantSite = String(ev.site ?? 'A');
    } else if (ev.type === 'defuse') {
      defused = true;
    } else if (ev.type === 'star_moment' && !starMoment) {
      starMoment = `${ev.unit ?? ''}${ev.name ? `·${ev.name}` : '明星时刻'}`;
    }
  }

  if (firstKill) {
    chips.push({
      text: `首杀 ${firstKill.killer}${firstKill.headshot ? '(爆头)' : ''}`,
      tone: firstKill.isHome ? 'good' : 'bad',
    });
  }

  let topKiller: [string, number] | null = null;
  for (const entry of killCounts.entries()) {
    if (entry[1] >= 3 && (!topKiller || entry[1] > topKiller[1])) topKiller = entry;
  }
  if (topKiller) {
    chips.push({ text: `${topKiller[0]} ${topKiller[1]}杀`, tone: 'cyan' });
  } else if (headshots >= 2) {
    chips.push({ text: `爆头 ×${headshots}`, tone: 'neutral' });
  }

  if (defused) chips.push({ text: '成功拆包', tone: 'good' });
  else if (plantSite) chips.push({ text: `${plantSite}点下包`, tone: 'gold' });

  if (starMoment) chips.push({ text: `★ ${starMoment}`, tone: 'cyan' });

  return {
    headline: `第 ${frame.round} 分 · ${frame.homeWon ? '我方胜' : '对手胜'} · ${frame.summary}`,
    matchupLabel,
    matchupTone,
    chips: chips.slice(0, 5),
  };
}
