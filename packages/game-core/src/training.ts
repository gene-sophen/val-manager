import {
  ALL_AGENTS,
  clamp,
  createRng,
  isImportRegion,
  MAP_IDS,
  MAPS_META,
  TACTIC_NAMES,
  type DecisionAttribution,
  type DynamicEventDef,
  type MapId,
  type PlayerCard,
  type SeasonalPlayerBuff,
  type StagePrepActionId,
  type StagePrepRequest,
  type TeamRosterInput,
} from '@val-manager/shared';

export interface StagePrepCatalogItem {
  id: StagePrepActionId;
  pillar: 'player' | 'team' | 'map' | 'tactics' | 'coach';
  title: string;
  gainSummary: string;
  tradeoffSummary: string;
}

export const STAGE_PREP_CATALOG: readonly StagePrepCatalogItem[] = [
  {
    id: 'player_stat_focus',
    pillar: 'player',
    title: '个人定向特训',
    gainSummary: '指定选手本赛年指定三维 +5（仅本赛年生效）',
    tradeoffSummary: '高强度单练略耗团队体能（团队状态 -3），当次不拓展特工池',
  },
  {
    id: 'player_agent_expand',
    pillar: 'player',
    title: '拓展特工池',
    gainSummary: '指定选手本赛年新学会 1 位特工，补齐职责缺口',
    tradeoffSummary: '占用 1 点备战行动且不提升个人三维',
  },
  {
    id: 'team_bond_retreat',
    pillar: 'team',
    title: '凝聚团建破冰',
    gainSummary: '队伍羁绊 +10、团队状态 +8（引援/连败后极佳止血）',
    tradeoffSummary: '减少战术演练，队伍熟练小降 -2',
  },
  {
    id: 'team_intense_scrim',
    pillar: 'team',
    title: '魔鬼高压合练',
    gainSummary: '队伍熟练 +10、队伍羁绊 +5',
    tradeoffSummary: '高强度合练带来疲劳（团队状态 -8）',
  },
  {
    id: 'map_signature_drill',
    pillar: 'map',
    title: '专精打磨绝活图',
    gainSummary: '指定地图战力 +11（快速养成 75+ 绝活图）',
    tradeoffSummary: '其余未演练地图略微手生（-1.5）',
  },
  {
    id: 'map_weakness_patch',
    pillar: 'map',
    title: '双弱图均衡补课',
    gainSummary: '当前最弱的 2 张地图各 +5，防止 BP 被针对',
    tradeoffSummary: '分散精力，无法速成单张高分绝活图',
  },
  {
    id: 'tactic_signature_drill',
    pillar: 'tactics',
    title: '招牌战术专精',
    gainSummary: '指定攻/防战术熟练 +10（养成 80+ 招牌体系）',
    tradeoffSummary: '队伍风格明显偏科：同侧最疏于演练的战术熟练 -3',
  },
  {
    id: 'coach_tactics_study',
    pillar: 'coach',
    title: '教练战术研发',
    gainSummary: '教练·战术永久 +4（跨年继承）并强化赛前准备',
    tradeoffSummary: '消耗 1 点本可投入当下队员的集训额度',
  },
  {
    id: 'coach_clutch_drill',
    pillar: 'coach',
    title: '教练临场演练',
    gainSummary: '教练·临场永久 +4（跨年继承），放大暂停与克制收益',
    tradeoffSummary: '消耗 1 点本可投入当下队员的集训额度',
  },
];

/**
 * Zero-extra-combat-time 2-choice Dynamic Events (3-second decision, real trade-offs).
 */
export const DYNAMIC_EVENTS: readonly DynamicEventDef[] = [
  {
    id: 'import-comms-friction',
    title: '外援报点沟通磨合',
    prompt: '队内海外外援与本土队友在残局快速报点时偶有术语延迟，教练如何拍板？',
    tag: 'import',
    requiresImport: true,
    options: [
      {
        id: 'bond-first',
        label: '暂停战术课，先做双语破冰团建',
        tradeoffSummary: '羁绊 +10、状态 +4，但队伍熟练 -4',
        effects: { bond: 10, form: 4, mastery: -4 },
      },
      {
        id: 'force-drills',
        label: '高压加练统一战术口令',
        tradeoffSummary: '队伍熟练 +8，但状态 -8、羁绊 -2',
        effects: { mastery: 8, form: -8, bond: -2 },
      },
    ],
  },
  {
    id: 'overseas-scrim-invite',
    title: '海外强队闭门复盘邀约',
    prompt: '一支国际强队主动约我们做高强度战术拆解与地图复盘，是否敞开底牌？',
    tag: 'scrim',
    options: [
      {
        id: 'open-playbook',
        label: '敞开底牌深度切磋',
        tradeoffSummary: '全图战力均值 +4、教练战术 +3，但下场对手多掌握我方 1 条偏好',
        effects: { mapKnowledgeDelta: 4, coachTactics: 3, revealOwnPreferenceToOpponent: true },
      },
      {
        id: 'keep-secrets',
        label: '保留杀手锏，仅做常规交流',
        tradeoffSummary: '全图战力均值 +1.5、团队状态 +3，不泄露情报',
        effects: { mapKnowledgeDelta: 1.5, form: 3 },
      },
    ],
  },
  {
    id: 'star-duelist-ego',
    title: '核心选手赛前请战单挑',
    prompt: '队内枪法核心手感火热，希望下一场围绕自己多打个人强起与首杀突破。',
    tag: 'star',
    options: [
      {
        id: 'greenlight-star',
        label: '批准放权，让他主导首接触',
        tradeoffSummary: '核心下场 AIM +6、状态 +4，但团队羁绊 -4',
        effects: { playerAimNextMatch: 6, form: 4, bond: -4 },
      },
      {
        id: 'discipline-first',
        label: '坚持团队纪律与默认协同',
        tradeoffSummary: '队伍熟练 +5、羁绊 +3，核心略感束缚（状态 -3）',
        effects: { mastery: 5, bond: 3, form: -3 },
      },
    ],
  },
  {
    id: 'media-spotlight',
    title: '赛前纪录片与媒体聚焦',
    prompt: '官方邀请战队拍摄阶段赛前专题片，能提升俱乐部声望但会挤占半天备战时间。',
    tag: 'media',
    options: [
      {
        id: 'accept-media',
        label: '接受拍摄，打响俱乐部声望',
        tradeoffSummary: '教练声望 +5、团队状态 +3，但队伍熟练 -3',
        effects: { prestige: 5, form: 3, mastery: -3 },
      },
      {
        id: 'decline-focus',
        label: '婉拒采访，闭关打磨细节',
        tradeoffSummary: '队伍熟练 +4、教练临场 +2，声望不变',
        effects: { mastery: 4, coachClutch: 2 },
      },
    ],
  },
  {
    id: 'late-night-vod',
    title: '赛前深夜加看对手录像',
    prompt: '分析师发来对手近期所有关键局录像，是否全队熬夜加课针对性拆招？',
    tag: 'tactics',
    options: [
      {
        id: 'grind-vod',
        label: '全队熬夜吃透对手习惯',
        tradeoffSummary: '教练战术 +3、教练临场 +3，但全队睡眠不足（状态 -7）',
        effects: { coachTactics: 3, coachClutch: 3, form: -7 },
      },
      {
        id: 'rest-fresh',
        label: '保证充足睡眠，轻装上阵',
        tradeoffSummary: '团队状态 +8，保持稳健手感',
        effects: { form: 8 },
      },
    ],
  },
  {
    id: 'import-cultural-dinner',
    title: '外援融入与队内聚餐',
    prompt: '休整日安排集体活动，是借机让外援深入融入，还是趁对手休息偷练新套路？',
    tag: 'import',
    requiresImport: true,
    options: [
      {
        id: 'team-dinner',
        label: '组织全队聚餐拉近距离',
        tradeoffSummary: '羁绊 +8、状态 +6，熟练不变',
        effects: { bond: 8, form: 6 },
      },
      {
        id: 'secret-strat',
        label: '加练一套秘密防守联动',
        tradeoffSummary: '熟练 +6、全图战力 +2，但状态 -5',
        effects: { mastery: 6, mapKnowledgeDelta: 2, form: -5 },
      },
    ],
  },
];

/**
 * Computes stage prep action budget:
 * - Regular stage: 2 high-impact prep points
 * - Missed Masters catch-up: +1 off-season closed-camp bonus (= 3 points)
 */
export function getStagePrepBudget(missedMastersCatchup: boolean): number {
  return missedMastersCatchup ? 3 : 2;
}

export function drawStageDynamicEvent(
  seed: string | number,
  stageIndex: number,
  players: readonly PlayerCard[],
  seenEventIds: readonly string[] = []
): DynamicEventDef {
  const rng = createRng(`${seed}:event:stage:${stageIndex}`);
  const hasImport = players.some((p) => isImportRegion(p.region));
  let pool = DYNAMIC_EVENTS.filter((e) => (!e.requiresImport || hasImport) && !seenEventIds.includes(e.id));
  if (!pool.length) pool = DYNAMIC_EVENTS.filter((e) => !e.requiresImport || hasImport);
  return rng.pick(pool);
}

export interface PrepExecutionResult {
  attribution: DecisionAttribution;
  deltas: Record<string, number | string>;
}

/**
 * Applies one Stage Prep Action (with built-in strategic trade-offs) directly to team state.
 */
export function applyStagePrepAction(
  team: TeamRosterInput,
  req: StagePrepRequest,
  activeMaps: readonly MapId[] = MAP_IDS
): PrepExecutionResult {
  team.seasonalBuffs ??= {};
  const deltas: Record<string, number | string> = {};

  switch (req.actionId) {
    case 'player_stat_focus': {
      const target = team.players.find((p) => p.playerId === req.targetPlayerId) ?? team.players[0]!;
      const stat = req.targetStat ?? 'AIM';
      const buff: SeasonalPlayerBuff = team.seasonalBuffs[target.playerId] ?? {
        playerId: target.playerId,
        aimBonus: 0,
        synBonus: 0,
        senBonus: 0,
        extraAgents: [],
        trainedCount: 0,
      };
      if (stat === 'AIM') buff.aimBonus = Math.min(12, buff.aimBonus + 5);
      else if (stat === 'SYN') buff.synBonus = Math.min(12, buff.synBonus + 5);
      else buff.senBonus = Math.min(12, buff.senBonus + 5);
      buff.trainedCount++;
      team.seasonalBuffs[target.playerId] = buff;
      team.team.状态 = clamp(team.team.状态 - 3);
      deltas[`${target.name}.${stat}`] = '+5 (本赛年)';
      deltas['团队状态'] = -3;
      return {
        deltas,
        attribution: {
          id: `prep:stat:${target.playerId}:${stat}`,
          category: 'training',
          title: `特训奏效 · ${target.name} ${stat} +5`,
          detail: `本赛年 ${target.name} 个人 ${stat} 强化生效（体能略耗，团队状态 -3）`,
          impact: 'positive',
          deltaHint: `${stat} +5 / 状态 -3`,
        },
      };
    }

    case 'player_agent_expand': {
      const target = team.players.find((p) => p.playerId === req.targetPlayerId) ?? team.players[0]!;
      const agent = req.targetAgent && ALL_AGENTS.includes(req.targetAgent) ? req.targetAgent : '幽影';
      const buff: SeasonalPlayerBuff = team.seasonalBuffs[target.playerId] ?? {
        playerId: target.playerId,
        aimBonus: 0,
        synBonus: 0,
        senBonus: 0,
        extraAgents: [],
        trainedCount: 0,
      };
      if (!target.agents.includes(agent) && !buff.extraAgents.includes(agent)) {
        buff.extraAgents.push(agent);
      }
      buff.trainedCount++;
      team.seasonalBuffs[target.playerId] = buff;
      deltas[`${target.name}.新特工`] = agent;
      return {
        deltas,
        attribution: {
          id: `prep:agent:${target.playerId}:${agent}`,
          category: 'training',
          title: `特工拓池 · ${target.name} 解锁【${agent}】`,
          detail: `本赛年 ${target.name} 可无惩罚使用【${agent}】，有效补强阵容职责`,
          impact: 'positive',
          deltaHint: `解锁 ${agent}`,
        },
      };
    }

    case 'team_bond_retreat': {
      team.team.羁绊 = clamp(team.team.羁绊 + 10);
      team.team.状态 = clamp(team.team.状态 + 8);
      team.team.熟练 = clamp(team.team.熟练 - 2);
      deltas['羁绊'] = 10;
      deltas['状态'] = 8;
      deltas['熟练'] = -2;
      return {
        deltas,
        attribution: {
          id: 'prep:bond-retreat',
          category: 'training',
          title: '团建破冰完成',
          detail: '团队化学反应与士气显著回升（羁绊 +10、状态 +8 / 熟练 -2）',
          impact: 'positive',
          deltaHint: '羁绊 +10 / 状态 +8 / 熟练 -2',
        },
      };
    }

    case 'team_intense_scrim': {
      team.team.熟练 = clamp(team.team.熟练 + 10);
      team.team.羁绊 = clamp(team.team.羁绊 + 5);
      team.team.状态 = clamp(team.team.状态 - 8);
      deltas['熟练'] = 10;
      deltas['羁绊'] = 5;
      deltas['状态'] = -8;
      return {
        deltas,
        attribution: {
          id: 'prep:intense-scrim',
          category: 'training',
          title: '魔鬼合练完成',
          detail: '全队战术协同执行大幅提升，但高强度训练带来疲劳（熟练 +10、羁绊 +5 / 状态 -8）',
          impact: 'positive',
          deltaHint: '熟练 +10 / 羁绊 +5 / 状态 -8',
        },
      };
    }

    case 'map_signature_drill': {
      const mapId: MapId = req.targetMapId ?? activeMaps[0] ?? 'ascent';
      const before = team.mapKnowledge[mapId] ?? 50;
      team.mapKnowledge[mapId] = clamp(before + 11);
      for (const m of activeMaps) {
        if (m !== mapId) team.mapKnowledge[m] = clamp((team.mapKnowledge[m] ?? 50) - 1.5);
      }
      const becameSignature = before < 75 && team.mapKnowledge[mapId] >= 75;
      deltas[mapId] = '+11';
      deltas['其余地图'] = -1.5;
      return {
        deltas,
        attribution: {
          id: `prep:map-sig:${mapId}`,
          category: 'training',
          title: becameSignature
            ? `${MAPS_META[mapId].name} 晋升「绝活图」！`
            : `专精打磨 ${MAPS_META[mapId].name}`,
          detail: `${MAPS_META[mapId].name} 地图战力升至 ${Math.round(team.mapKnowledge[mapId])}（其余地图略手生 -1.5）`,
          impact: 'positive',
          deltaHint: `${MAPS_META[mapId].name} +11`,
        },
      };
    }

    case 'map_weakness_patch': {
      const weakest = activeMaps
        .slice()
        .sort((a, b) => (team.mapKnowledge[a] ?? 50) - (team.mapKnowledge[b] ?? 50))
        .slice(0, 2);
      for (const m of weakest) {
        team.mapKnowledge[m] = clamp((team.mapKnowledge[m] ?? 50) + 5);
        deltas[m] = '+5';
      }
      const names = weakest.map((m) => MAPS_META[m].name).join(' / ');
      return {
        deltas,
        attribution: {
          id: `prep:map-patch:${weakest.join(',')}`,
          category: 'training',
          title: `弱图补课完成 · ${names}`,
          detail: `两张短板地图各提升 +5，降低 BP 被针对风险`,
          impact: 'positive',
          deltaHint: `${names} +5`,
        },
      };
    }

    case 'tactic_signature_drill': {
      const side = req.targetSide ?? 'attack';
      const idx = clamp(req.targetTacticIndex ?? 0, 0, 4);
      const arr = team.tacticalProfile[side];
      const before = arr[idx]!;
      arr[idx] = clamp(before + 10);
      // Style specialization trade-off: lowest other tactic on the same side drops -3
      let weakestIdx = (idx + 1) % 5;
      for (let i = 0; i < 5; i++) {
        if (i !== idx && arr[i]! < arr[weakestIdx]!) weakestIdx = i;
      }
      arr[weakestIdx] = clamp(arr[weakestIdx]! - 3);
      team.tacticalProfile.origin = 'player-trained';
      const tName = TACTIC_NAMES[side][idx]!;
      const wName = TACTIC_NAMES[side][weakestIdx]!;
      deltas[tName] = '+10';
      deltas[wName] = -3;
      return {
        deltas,
        attribution: {
          id: `prep:tactic:${side}:${idx}`,
          category: 'training',
          title: arr[idx]! >= 80 && before < 80 ? `【${tName}】晋升招牌体系！` : `打磨【${tName}】战术熟练`,
          detail: `【${tName}】升至 ${Math.round(arr[idx]!)}（偏科代价：【${wName}】-3）`,
          impact: 'positive',
          deltaHint: `${tName} +10 / ${wName} -3`,
        },
      };
    }

    case 'coach_tactics_study': {
      team.coach.战术 = clamp(team.coach.战术 + 4);
      deltas['教练战术'] = '+4 (永久)';
      return {
        deltas,
        attribution: {
          id: 'prep:coach-tactics',
          category: 'training',
          title: '教练战术体系进阶',
          detail: `教练·战术永久提升至 ${Math.round(team.coach.战术)}（跨年继承）`,
          impact: 'positive',
          deltaHint: '教练战术 +4',
        },
      };
    }

    case 'coach_clutch_drill': {
      team.coach.临场 = clamp(team.coach.临场 + 4);
      deltas['教练临场'] = '+4 (永久)';
      return {
        deltas,
        attribution: {
          id: 'prep:coach-clutch',
          category: 'training',
          title: '教练临场应变进阶',
          detail: `教练·临场永久提升至 ${Math.round(team.coach.临场)}（跨年继承，放大暂停与克制收益）`,
          impact: 'positive',
          deltaHint: '教练临场 +4',
        },
      };
    }
  }
}

export function applyDynamicEventOption(
  team: TeamRosterInput,
  event: DynamicEventDef,
  optionId: string,
  activeMaps: readonly MapId[] = MAP_IDS
): { attribution: DecisionAttribution; revealOwnPreference: boolean } {
  const opt = event.options.find((o) => o.id === optionId);
  if (!opt) throw new Error(`未知事件选项：${optionId}`);
  const fx = opt.effects;

  if (fx.bond) team.team.羁绊 = clamp(team.team.羁绊 + fx.bond);
  if (fx.mastery) team.team.熟练 = clamp(team.team.熟练 + fx.mastery);
  if (fx.form) team.team.状态 = clamp(team.team.状态 + fx.form);
  if (fx.coachTactics) team.coach.战术 = clamp(team.coach.战术 + fx.coachTactics);
  if (fx.coachClutch) team.coach.临场 = clamp(team.coach.临场 + fx.coachClutch);
  if (fx.prestige) team.coach.声望 = clamp(team.coach.声望 + fx.prestige);
  if (fx.mapKnowledgeDelta) {
    for (const m of activeMaps) {
      team.mapKnowledge[m] = clamp((team.mapKnowledge[m] ?? 50) + fx.mapKnowledgeDelta);
    }
  }
  if (fx.playerAimNextMatch) {
    // Boost top AIM player for this stage
    const star = team.players.slice().sort((a, b) => b.AIM - a.AIM)[0]!;
    team.seasonalBuffs ??= {};
    const buff = team.seasonalBuffs[star.playerId] ?? {
      playerId: star.playerId,
      aimBonus: 0,
      synBonus: 0,
      senBonus: 0,
      extraAgents: [],
      trainedCount: 0,
    };
    buff.aimBonus = Math.min(12, buff.aimBonus + fx.playerAimNextMatch);
    team.seasonalBuffs[star.playerId] = buff;
  }

  return {
    revealOwnPreference: Boolean(fx.revealOwnPreferenceToOpponent),
    attribution: {
      id: `event:${event.id}:${opt.id}`,
      category: 'training',
      title: `${event.title} · ${opt.label}`,
      detail: opt.tradeoffSummary,
      impact: 'neutral',
    },
  };
}

/**
 * Veteran Reunion Bonus: re-drafting players with cross-year familiarity >= 15
 * grants immediate opening Bond bonus + clear attribution.
 */
export function evaluateVeteranReunion(
  players: readonly PlayerCard[],
  familiarity: Record<string, number>
): { bondBonus: number; veterans: string[]; attribution: DecisionAttribution | null } {
  const veterans = players.filter((p) => (familiarity[p.playerId] ?? 0) >= 15);
  if (!veterans.length) return { bondBonus: 0, veterans: [], attribution: null };
  const bondBonus = Math.min(18, veterans.length * 5);
  const names = veterans.map((v) => v.name);
  return {
    bondBonus,
    veterans: names,
    attribution: {
      id: `reunion:${names.join(',')}`,
      category: 'reunion',
      title: `老部下重逢 · 羁绊 +${bondBonus}`,
      detail: `${names.join('、')} 曾与你并肩征战，开局即具备高度默契`,
      impact: 'positive',
      deltaHint: `开局羁绊 +${bondBonus}`,
    },
  };
}
