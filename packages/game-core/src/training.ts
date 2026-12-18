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
    title: '核心专项集训',
    gainSummary: '核心主维 +10、副维 +4，并带动其余 4 名队友同主维 +2（本赛年生效）',
    tradeoffSummary: '高强度单训略耗体能（团队状态 -2）',
  },
  {
    id: 'player_agent_expand',
    pillar: 'player',
    title: '特工拓池精研',
    gainSummary: '指定选手解锁 1 位新特工，并获协同 +4、意识 +3（本赛年生效）',
    tradeoffSummary: '专注新定位打法，不提升主枪法属性',
  },
  {
    id: 'team_bond_retreat',
    pillar: 'team',
    title: '凝聚团建破冰',
    gainSummary: '队伍羁绊 +12、团队状态 +10（≥82 递减为 +8/+8，换血后快速回暖）',
    tradeoffSummary: '减少战术演练，队伍熟练小降 -3',
  },
  {
    id: 'team_intense_scrim',
    pillar: 'team',
    title: '魔鬼高压合练',
    gainSummary: '队伍熟练 +13、队伍羁绊 +5（≥82 递减为 +9/+3）',
    tradeoffSummary: '高强度合练带来明显疲劳（团队状态 -8）',
  },
  {
    id: 'map_signature_drill',
    pillar: 'map',
    title: '专精打磨绝活图',
    gainSummary: '指定地图战力 +16（一步冲刺 75+ 绝活图 / 90+ 统治图）',
    tradeoffSummary: '仅最久未练的 2 张图略微手生（-2）',
  },
  {
    id: 'map_weakness_patch',
    pillar: 'map',
    title: '双弱图体系补课',
    gainSummary: '当前最弱的 2 张地图各 +11，快速脱离 BP 雷区',
    tradeoffSummary: '分散精力，无法速成单张高分绝活图',
  },
  {
    id: 'tactic_signature_drill',
    pillar: 'tactics',
    title: '招牌战术专精',
    gainSummary: '指定攻/防战术熟练 +15（打造 85+ 杀手锏体系）',
    tradeoffSummary: '队伍风格明显偏科：同侧另一常用战术熟练 -4',
  },
  {
    id: 'coach_tactics_study',
    pillar: 'coach',
    title: '教练战术研发',
    gainSummary: '教练·战术永久 +7（跨年继承，≥82 递减为 +5），并顺带全队熟练 +3',
    tradeoffSummary: '偏向体系研究，单次爆发弱于直接集训',
  },
  {
    id: 'coach_clutch_drill',
    pillar: 'coach',
    title: '教练临场演练',
    gainSummary: '教练·临场永久 +7（跨年继承，≥82 递减为 +5），并顺带团队状态 +4',
    tradeoffSummary: '偏向临场暂停与反制，单次爆发弱于直接集训',
  },
];

/**
 * Zero-extra-combat-time 2-choice Dynamic Events (18 varied events, 14 all-CN + 4 import-specific).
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
        tradeoffSummary: '羁绊 +11、状态 +6，但队伍熟练 -4',
        effects: { bond: 11, form: 6, mastery: -4 },
      },
      {
        id: 'force-drills',
        label: '高压加练统一战术口令',
        tradeoffSummary: '队伍熟练 +10，但状态 -8、羁绊 -3',
        effects: { mastery: 10, form: -8, bond: -3 },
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
        tradeoffSummary: '七图战力全图 +6、教练战术 +4，但下场对手多掌握我方 1 条偏好',
        effects: { mapKnowledgeDelta: 6, coachTactics: 4, revealOwnPreferenceToOpponent: true },
      },
      {
        id: 'keep-secrets',
        label: '保留杀手锏，仅做常规交流',
        tradeoffSummary: '七图战力全图 +2.5、团队状态 +5，不泄露情报',
        effects: { mapKnowledgeDelta: 2.5, form: 5 },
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
        tradeoffSummary: '核心下场 AIM +9（仅下场）、状态 +6，但团队羁绊 -5',
        effects: { playerAimNextMatch: 9, form: 6, bond: -5 },
      },
      {
        id: 'discipline-first',
        label: '坚持团队纪律与默认协同',
        tradeoffSummary: '队伍熟练 +7、羁绊 +5，核心略感束缚（状态 -4）',
        effects: { mastery: 7, bond: 5, form: -4 },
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
        tradeoffSummary: '教练声望 +7、团队状态 +5，但队伍熟练 -4',
        effects: { prestige: 7, form: 5, mastery: -4 },
      },
      {
        id: 'decline-focus',
        label: '婉拒采访，闭关打磨细节',
        tradeoffSummary: '队伍熟练 +6、教练临场 +3，声望不变',
        effects: { mastery: 6, coachClutch: 3 },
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
        tradeoffSummary: '教练战术 +5、教练临场 +5，但全队睡眠不足（状态 -8）',
        effects: { coachTactics: 5, coachClutch: 5, form: -8 },
      },
      {
        id: 'rest-fresh',
        label: '保证充足睡眠，轻装上阵',
        tradeoffSummary: '团队状态 +11，保持稳健手感',
        effects: { form: 11 },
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
        tradeoffSummary: '羁绊 +10、状态 +8，熟练不变',
        effects: { bond: 10, form: 8 },
      },
      {
        id: 'secret-strat',
        label: '加练一套秘密防守联动',
        tradeoffSummary: '熟练 +9、七图战力全图 +3.5，但状态 -6',
        effects: { mastery: 9, mapKnowledgeDelta: 3.5, form: -6 },
      },
    ],
  },
  {
    id: 'patch-utility-meta',
    title: '版本道具机制小幅更新',
    prompt: '赛前热修调整了部分烟雾与闪光持续时间，是否立刻重构全队道具同步时间轴？',
    tag: 'tactics',
    options: [
      {
        id: 'rebuild-timings',
        label: '连夜重绘道具同步时间轴',
        tradeoffSummary: '队伍熟练 +9、教练战术 +3，但全队略显疲惫（状态 -6）',
        effects: { mastery: 9, coachTactics: 3, form: -6 },
      },
      {
        id: 'keep-comfort',
        label: '沿用熟悉体系微调手感',
        tradeoffSummary: '团队状态 +7、羁绊 +5，版本红利略弱',
        effects: { form: 7, bond: 5 },
      },
    ],
  },
  {
    id: 'academy-sparring',
    title: '青训二队高强度模拟赛',
    prompt: '青训队模仿了我们下个对手的招牌打法，教练打算怎么利用这场内部演练？',
    tag: 'scrim',
    options: [
      {
        id: 'counter-drill',
        label: '专攻反制演练，反复复盘首杀站位',
        tradeoffSummary: '七图战力全图 +4、教练临场 +4，状态 -5',
        effects: { mapKnowledgeDelta: 4, coachClutch: 4, form: -5 },
      },
      {
        id: 'confidence-sweep',
        label: '主打快节奏提振手感与队内氛围',
        tradeoffSummary: '团队状态 +9、羁绊 +6，熟练 -3',
        effects: { form: 9, bond: 6, mastery: -3 },
      },
    ],
  },
  {
    id: 'igl-calling-debate',
    title: '中期转点指挥权分歧',
    prompt: '队内指挥与副指挥在中后期提速时机上意见不一，复盘室气氛微妙。',
    tag: 'tactics',
    options: [
      {
        id: 'single-voice',
        label: '明确主指挥绝对权威，统一执行',
        tradeoffSummary: '队伍熟练 +9、教练战术 +3，但队内氛围略紧（羁绊 -4）',
        effects: { mastery: 9, coachTactics: 3, bond: -4 },
      },
      {
        id: 'co-calling',
        label: '建立双核报点协作机制',
        tradeoffSummary: '羁绊 +9、教练临场 +3，熟练小幅磨合（-3）',
        effects: { bond: 9, coachClutch: 3, mastery: -3 },
      },
    ],
  },
  {
    id: 'sponsor-fan-day',
    title: '主场粉丝见面与商业活动',
    prompt: '俱乐部在赛前收到赞助商联合粉丝活动邀请，人气与训练时间难以兼得。',
    tag: 'media',
    options: [
      {
        id: 'attend-fans',
        label: '全员亮相回馈粉丝支持',
        tradeoffSummary: '教练声望 +8、羁绊 +5，状态消耗 -5',
        effects: { prestige: 8, bond: 5, form: -5 },
      },
      {
        id: 'send-video',
        label: '录制祝福视频，全队照常训练',
        tradeoffSummary: '队伍熟练 +6、七图战力全图 +2.5，声望 -1',
        effects: { mastery: 6, mapKnowledgeDelta: 2.5, prestige: -1 },
      },
    ],
  },
  {
    id: 'physio-recovery-camp',
    title: '赛中体能与腕部理疗评估',
    prompt: '连轴转赛程让队员手腕与肩颈负荷上升，队医建议腾出半日做深度康复。',
    tag: 'fatigue',
    options: [
      {
        id: 'full-recovery',
        label: '采纳队医建议，彻底理疗放松',
        tradeoffSummary: '团队状态 +12、羁绊 +4，但略微影响手感连贯（熟练 -3）',
        effects: { form: 12, bond: 4, mastery: -3 },
      },
      {
        id: 'light-stretch',
        label: '仅做简短拉伸，继续打满训练赛',
        tradeoffSummary: '队伍熟练 +7、七图战力全图 +2.5，状态 -6',
        effects: { mastery: 7, mapKnowledgeDelta: 2.5, form: -6 },
      },
    ],
  },
  {
    id: 'pistol-round-lab',
    title: '手枪局与强起局专项实验',
    prompt: '数据分析师发现手枪局胜率能直接撬动整张图的经济雪球，是否立项特训？',
    tag: 'tactics',
    options: [
      {
        id: 'pistol-lab',
        label: '设计两套针对性手枪局爆弹套路',
        tradeoffSummary: '教练战术 +5、队伍熟练 +6，但常规图磨合略减（状态 -4）',
        effects: { coachTactics: 5, mastery: 6, form: -4 },
      },
      {
        id: 'aim-dm-warmup',
        label: '改成高强度死斗对枪热身',
        tradeoffSummary: '核心下场 AIM +7（仅下场）、团队状态 +6，羁绊 -3',
        effects: { playerAimNextMatch: 7, form: 6, bond: -3 },
      },
    ],
  },
  {
    id: 'ranked-tilt-rumor',
    title: '主力选手排位连败心态波动',
    prompt: '有主力选手昨晚天梯连败情绪低落，训练赛里也开始变得保守犹豫。',
    tag: 'star',
    options: [
      {
        id: 'coach-talk',
        label: '教练一对一心理疏导并集体减压',
        tradeoffSummary: '团队状态 +10、羁绊 +6，消耗半场战术复盘（熟练 -3）',
        effects: { form: 10, bond: 6, mastery: -3 },
      },
      {
        id: 'structured-roles',
        label: '用更清晰的站位分工帮他找回确定性',
        tradeoffSummary: '队伍熟练 +7、教练临场 +3，状态 -3',
        effects: { mastery: 7, coachClutch: 3, form: -3 },
      },
    ],
  },
  {
    id: 'scrim-leak-scare',
    title: '训练赛录像疑似外泄风波',
    prompt: '圈内传出我们近期默认控图习惯被对手摸透，是否临时准备反套路？',
    tag: 'scrim',
    options: [
      {
        id: 'anti-strat-trap',
        label: '将计就计，设计针对性诱敌反打',
        tradeoffSummary: '教练临场 +6、教练战术 +3，但全队精神紧绷（状态 -6）',
        effects: { coachClutch: 6, coachTactics: 3, form: -6 },
      },
      {
        id: 'trust-fundamentals',
        label: '不为谣言所动，稳抓自身基本功',
        tradeoffSummary: '队伍熟练 +6、羁绊 +6',
        effects: { mastery: 6, bond: 6 },
      },
    ],
  },
  {
    id: 'arena-stage-rehearsal',
    title: '主舞台灯光与隔音棚彩排',
    prompt: '线下大场馆麦克风隔音与现场欢呼节奏与基地不同，是否提前加练临场口令？',
    tag: 'media',
    options: [
      {
        id: 'stage-comms',
        label: '全员提前适应舞台噪声与暂停流程',
        tradeoffSummary: '教练临场 +5、羁绊 +6，声望 +3，状态 -4',
        effects: { coachClutch: 5, bond: 6, prestige: 3, form: -4 },
      },
      {
        id: 'stay-base',
        label: '留在基地多打两张地图实战训练',
        tradeoffSummary: '七图战力全图 +4、队伍熟练 +5，声望 -1',
        effects: { mapKnowledgeDelta: 4, mastery: 5, prestige: -1 },
      },
    ],
  },
  {
    id: 'rookie-bold-callout',
    title: '年轻队员提议激进前压体系',
    prompt: '队内年轻选手提出一套大胆的防守前压夺图方案，风险高但收益诱人。',
    tag: 'star',
    options: [
      {
        id: 'embrace-aggression',
        label: '鼓励创新，纳入下场战术备选',
        tradeoffSummary: '核心下场 AIM +8（仅下场）、教练临场 +3，熟练磨合 -4',
        effects: { playerAimNextMatch: 8, coachClutch: 3, mastery: -4 },
      },
      {
        id: 'refine-safely',
        label: '保留思路，先拆解成稳妥反清细节',
        tradeoffSummary: '教练战术 +5、队伍熟练 +6，年轻队员略失锋芒（状态 -3）',
        effects: { coachTactics: 5, mastery: 6, form: -3 },
      },
    ],
  },
  {
    id: 'import-jetlag-care',
    title: '海外外援作息与跨区适应',
    prompt: '高密度赛程叠加饮食差异，外援近期夜间作息略微紊乱，需要教练协调安排。',
    tag: 'import',
    requiresImport: true,
    options: [
      {
        id: 'adjust-schedule',
        label: '调整上午训练时段并配齐后勤关怀',
        tradeoffSummary: '团队状态 +10、羁绊 +7，教练声望 +3，熟练 -3',
        effects: { form: 10, bond: 7, prestige: 3, mastery: -3 },
      },
      {
        id: 'keep-strict-clock',
        label: '维持统一军事化作息与高强度复盘',
        tradeoffSummary: '队伍熟练 +9、教练战术 +3，状态 -7',
        effects: { mastery: 9, coachTactics: 3, form: -7 },
      },
    ],
  },
  {
    id: 'import-playbook-fusion',
    title: '跨赛区战术理念碰撞',
    prompt: '海外外援带来了他老东家的独特默认控图思路，与队内原有节奏存在差异。',
    tag: 'import',
    requiresImport: true,
    options: [
      {
        id: 'fuse-styles',
        label: '吸收跨赛区打法，升级全图理解',
        tradeoffSummary: '七图战力全图 +5、教练战术 +4，磨合期羁绊 -4',
        effects: { mapKnowledgeDelta: 5, coachTactics: 4, bond: -4 },
      },
      {
        id: 'stick-cn-core',
        label: '以本土快节奏为核心，外援补强细节',
        tradeoffSummary: '羁绊 +7、团队状态 +6，战术创新略缓',
        effects: { bond: 7, form: 6 },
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
      const secondaryStat: 'AIM' | 'SYN' | 'SEN' = stat === 'AIM' ? 'SEN' : stat === 'SYN' ? 'SEN' : 'SYN';
      const ensureBuff = (pid: string): SeasonalPlayerBuff =>
        team.seasonalBuffs![pid] ?? {
          playerId: pid,
          aimBonus: 0,
          synBonus: 0,
          senBonus: 0,
          extraAgents: [],
          trainedCount: 0,
        };

      const targetBuff = ensureBuff(target.playerId);
      if (stat === 'AIM') {
        targetBuff.aimBonus = Math.min(24, targetBuff.aimBonus + 10);
        targetBuff.senBonus = Math.min(24, targetBuff.senBonus + 4);
      } else if (stat === 'SYN') {
        targetBuff.synBonus = Math.min(24, targetBuff.synBonus + 10);
        targetBuff.senBonus = Math.min(24, targetBuff.senBonus + 4);
      } else {
        targetBuff.senBonus = Math.min(24, targetBuff.senBonus + 10);
        targetBuff.synBonus = Math.min(24, targetBuff.synBonus + 4);
      }
      targetBuff.trainedCount++;
      team.seasonalBuffs[target.playerId] = targetBuff;

      // Team-wide scrim lift: all 4 teammates gain +2 on the focused primary stat
      for (const mate of team.players) {
        if (mate.playerId === target.playerId) continue;
        const mBuff = ensureBuff(mate.playerId);
        if (stat === 'AIM') mBuff.aimBonus = Math.min(24, mBuff.aimBonus + 2);
        else if (stat === 'SYN') mBuff.synBonus = Math.min(24, mBuff.synBonus + 2);
        else mBuff.senBonus = Math.min(24, mBuff.senBonus + 2);
        team.seasonalBuffs[mate.playerId] = mBuff;
      }

      team.team.状态 = clamp(team.team.状态 - 2);
      deltas[`${target.name}.${stat}`] = '+10 (本赛年)';
      deltas[`${target.name}.${secondaryStat}`] = '+4 (本赛年)';
      deltas[`全队其余4人.${stat}`] = '+2';
      deltas['团队状态'] = -2;
      return {
        deltas,
        attribution: {
          id: `prep:stat:${target.playerId}:${stat}`,
          category: 'training',
          title: `核心集训奏效 · ${target.name} ${stat} +10 / 全队 +2`,
          detail: `本赛年 ${target.name} ${stat} +10、${secondaryStat} +4，带动其余 4 名队友 ${stat} +2（团队状态 -2）`,
          impact: 'positive',
          deltaHint: `${stat} +10 / 全队 +2`,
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
      if (target.agents.includes(agent) || buff.extraAgents.includes(agent)) {
        throw new Error(`选手 ${target.name} 已掌握特工【${agent}】，请选择其他未掌握特工`);
      }
      buff.extraAgents.push(agent);
      buff.synBonus = Math.min(24, buff.synBonus + 4);
      buff.senBonus = Math.min(24, buff.senBonus + 3);
      buff.trainedCount++;
      team.seasonalBuffs[target.playerId] = buff;
      deltas[`${target.name}.新特工`] = agent;
      deltas[`${target.name}.SYN`] = '+4';
      deltas[`${target.name}.SEN`] = '+3';
      return {
        deltas,
        attribution: {
          id: `prep:agent:${target.playerId}:${agent}`,
          category: 'training',
          title: `特工拓池 · ${target.name} 解锁【${agent}】`,
          detail: `本赛年 ${target.name} 解锁【${agent}】并收获协同 +4、意识 +3`,
          impact: 'positive',
          deltaHint: `解锁 ${agent} · SYN+4 / SEN+3`,
        },
      };
    }

    case 'team_bond_retreat': {
      const bondGain = team.team.羁绊 >= 82 ? 8 : 12;
      const formGain = team.team.状态 >= 82 ? 8 : 10;
      team.team.羁绊 = clamp(team.team.羁绊 + bondGain);
      team.team.状态 = clamp(team.team.状态 + formGain);
      team.team.熟练 = clamp(team.team.熟练 - 3);
      deltas['羁绊'] = bondGain;
      deltas['状态'] = formGain;
      deltas['熟练'] = -3;
      return {
        deltas,
        attribution: {
          id: 'prep:bond-retreat',
          category: 'training',
          title: '团建破冰大获成功',
          detail: `队内默契与士气大幅飙升（羁绊 +${bondGain}、状态 +${formGain} / 熟练 -3）`,
          impact: 'positive',
          deltaHint: `羁绊 +${bondGain} / 状态 +${formGain} / 熟练 -3`,
        },
      };
    }

    case 'team_intense_scrim': {
      const masteryGain = team.team.熟练 >= 82 ? 9 : 13;
      const bondGain = team.team.羁绊 >= 82 ? 3 : 5;
      team.team.熟练 = clamp(team.team.熟练 + masteryGain);
      team.team.羁绊 = clamp(team.team.羁绊 + bondGain);
      team.team.状态 = clamp(team.team.状态 - 8);
      deltas['熟练'] = masteryGain;
      deltas['羁绊'] = bondGain;
      deltas['状态'] = -8;
      return {
        deltas,
        attribution: {
          id: 'prep:intense-scrim',
          category: 'training',
          title: '魔鬼合练强度拉满',
          detail: `全队战术配合与默认执行飞跃（熟练 +${masteryGain}、羁绊 +${bondGain} / 状态 -8）`,
          impact: 'positive',
          deltaHint: `熟练 +${masteryGain} / 羁绊 +${bondGain} / 状态 -8`,
        },
      };
    }

    case 'map_signature_drill': {
      const mapId: MapId = req.targetMapId ?? activeMaps[0] ?? 'ascent';
      const before = team.mapKnowledge[mapId] ?? 50;
      team.mapKnowledge[mapId] = clamp(before + 16);
      // Only cool the 2 weakest non-target active maps by -2 instead of taxing the entire 7-map pool
      const coolingMaps = activeMaps
        .filter((m) => m !== mapId)
        .sort((a, b) => (team.mapKnowledge[a] ?? 50) - (team.mapKnowledge[b] ?? 50))
        .slice(0, 2);
      for (const m of coolingMaps) {
        team.mapKnowledge[m] = clamp((team.mapKnowledge[m] ?? 50) - 2);
      }
      const becameSignature = before < 75 && team.mapKnowledge[mapId] >= 75;
      deltas[mapId] = '+16';
      deltas['2张冷门图'] = -2;
      return {
        deltas,
        attribution: {
          id: `prep:map-sig:${mapId}`,
          category: 'training',
          title: becameSignature
            ? `${MAPS_META[mapId].name} 晋升「绝活图」！`
            : `专精打磨 ${MAPS_META[mapId].name}`,
          detail: `${MAPS_META[mapId].name} 地图战力飙升至 ${Math.round(team.mapKnowledge[mapId])}（仅 2 张冷门图略手生 -2）`,
          impact: 'positive',
          deltaHint: `${MAPS_META[mapId].name} +16`,
        },
      };
    }

    case 'map_weakness_patch': {
      const weakest = activeMaps
        .slice()
        .sort((a, b) => (team.mapKnowledge[a] ?? 50) - (team.mapKnowledge[b] ?? 50))
        .slice(0, 2);
      for (const m of weakest) {
        team.mapKnowledge[m] = clamp((team.mapKnowledge[m] ?? 50) + 11);
        deltas[m] = '+11';
      }
      const names = weakest.map((m) => MAPS_META[m].name).join(' / ');
      return {
        deltas,
        attribution: {
          id: `prep:map-patch:${weakest.join(',')}`,
          category: 'training',
          title: `弱图体系补课 · ${names}`,
          detail: `两张短板雷区图各大幅提升 +11，显著降低 BP 被针对风险`,
          impact: 'positive',
          deltaHint: `${names} +11`,
        },
      };
    }

    case 'tactic_signature_drill': {
      const side = req.targetSide ?? 'attack';
      const idx = clamp(req.targetTacticIndex ?? 0, 0, 4);
      const arr = team.tacticalProfile[side];
      const before = arr[idx]!;
      arr[idx] = clamp(before + 15);
      const others = [0, 1, 2, 3, 4].filter((i) => i !== idx);
      const activeRivals = others.filter((i) => arr[i]! > 20).sort((a, b) => arr[b]! - arr[a]!);
      const fallbackRivals = others.filter((i) => arr[i]! > 0).sort((a, b) => arr[b]! - arr[a]!);
      const rivalIdx = activeRivals[0] ?? fallbackRivals[0] ?? others[0]!;
      arr[rivalIdx] = clamp(arr[rivalIdx]! - 4);
      team.tacticalProfile.origin = 'player-trained';
      const tName = TACTIC_NAMES[side][idx]!;
      const wName = TACTIC_NAMES[side][rivalIdx]!;
      deltas[tName] = '+15';
      deltas[wName] = -4;
      return {
        deltas,
        attribution: {
          id: `prep:tactic:${side}:${idx}`,
          category: 'training',
          title: arr[idx]! >= 80 && before < 80 ? `【${tName}】晋升杀手锏体系！` : `打磨【${tName}】战术熟练`,
          detail: `【${tName}】跃升至 ${Math.round(arr[idx]!)}（偏科代价：【${wName}】-4）`,
          impact: 'positive',
          deltaHint: `${tName} +15 / ${wName} -4`,
        },
      };
    }

    case 'coach_tactics_study': {
      const gain = team.coach.战术 >= 82 ? 5 : 7;
      team.coach.战术 = clamp(team.coach.战术 + gain);
      team.team.熟练 = clamp(team.team.熟练 + 3);
      deltas['教练战术'] = `+${gain} (永久)`;
      deltas['队伍熟练'] = '+3';
      return {
        deltas,
        attribution: {
          id: 'prep:coach-tactics',
          category: 'training',
          title: '教练战术体系进阶',
          detail: `教练·战术永久提升至 ${Math.round(team.coach.战术)}（跨年继承），顺带提升全队熟练 +3`,
          impact: 'positive',
          deltaHint: `教练战术 +${gain} · 熟练 +3`,
        },
      };
    }

    case 'coach_clutch_drill': {
      const gain = team.coach.临场 >= 82 ? 5 : 7;
      team.coach.临场 = clamp(team.coach.临场 + gain);
      team.team.状态 = clamp(team.team.状态 + 4);
      deltas['教练临场'] = `+${gain} (永久)`;
      deltas['团队状态'] = '+4';
      return {
        deltas,
        attribution: {
          id: 'prep:coach-clutch',
          category: 'training',
          title: '教练临场应变进阶',
          detail: `教练·临场永久提升至 ${Math.round(team.coach.临场)}（跨年继承），顺带提振团队状态 +4`,
          impact: 'positive',
          deltaHint: `教练临场 +${gain} · 状态 +4`,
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
    // Scope single-match AIM boost strictly into nextMatchBuffs (not permanent seasonalBuffs!)
    const star = team.players.slice().sort((a, b) => b.AIM - a.AIM)[0]!;
    team.nextMatchBuffs ??= {};
    const prev = team.nextMatchBuffs[star.playerId] ?? {};
    team.nextMatchBuffs[star.playerId] = {
      ...prev,
      aimBonus: Math.min(12, (prev.aimBonus ?? 0) + fx.playerAimNextMatch),
    };
  }
  if (fx.revealOwnPreferenceToOpponent) {
    team.preferenceRevealedToOpponent = true;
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
