import type { DiamondMomentRule, GoldTraitRule, PlayerCard } from './types.ts';

export const CARD_EFFECTS_VERSION = 'card-effects-2027-v2';

export const GOLD_PLAYER_TRAITS: Record<string, string> = {
  // CN
  swagzor: '首杀机器',
  zmjjkk: '大场面先生',
  slowly: '首杀机器',
  whzy: '重炮手',
  splash: '快刀手',
  rarga: '快刀手',
  zhe: '重炮手',
  happywei: '定海神针',
  vo0kashu: '铁壁',
  chichoo: '铁壁',
  nobody: '定海神针',
  siufatbb: '定海神针',
  lysoar: '黏合剂',
  k1ra: '快刀手',
  spring: '补枪手',
  // AMER
  oxy: '首杀机器',
  zekken: '首杀机器',
  aspas: '大场面先生',
  lukxo: '重炮手',
  tkzin: '快刀手',
  keiko: '快刀手',
  asuna: '黏合剂',
  ethan: '黏合剂',
  brawk: '补枪手',
  trent: '补枪手',
  verno: '残局大师',
  valyn: '定海神针',
  kingg: '定海神针',
  less: '老六',
  bang: '残局大师',
  // EMEA
  s0pp: '首杀机器',
  wo0t: '首杀机器',
  derke: '快刀手',
  alfajer: '重炮手',
  marteen: '重炮手',
  kamo: '重炮手',
  riens: '重炮手',
  'lêwn': '重炮手',
  dos9: '黏合剂',
  trexx: '补枪手',
  sayonara: '残局大师',
  n4rrate: '老六',
  nats: '老六',
  ruxic: '读心者',
  chronicle: '大场面先生',
  // PAC
  t3xture: '首杀机器',
  buzz: '首杀机器',
  meiy: '快刀手',
  jinggg: '快刀手',
  francis: '快刀手',
  primmie: '重炮手',
  something: '大场面先生',
  patmen: '重炮手',
  meteor: '残局大师',
  rb: '定海神针',
  izu: '补枪手',
  f0rsaken: '黏合剂',
  stax: '定海神针',
  d4v41: '定海神针',
  monyet: '读心者',
};

export const GOLD_TRAIT_RULES: Record<string, GoldTraitRule> = {
  首杀机器: { name: '首杀机器', condition: 'opening', buff: { aim: 6 } },
  快刀手: { name: '快刀手', condition: 'rush', buff: { aim: 4, syn: 4 } },
  重炮手: { name: '重炮手', condition: 'multikill', buff: { aim: 6 } },
  大场面先生: { name: '大场面先生', condition: 'match-point', buff: { aim: 4, syn: 4, sen: 4 } },
  残局大师: { name: '残局大师', condition: 'clutch', buff: { sen: 6 } },
  孤胆英雄: { name: '孤胆英雄', condition: 'last-alive', buff: { aim: 5, sen: 5 } },
  黏合剂: { name: '黏合剂', condition: 'combo', buff: { syn: 6 } },
  补枪手: { name: '补枪手', condition: 'trade', buff: { syn: 6 } },
  定海神针: { name: '定海神针', condition: 'loss-streak', buff: { aim: 3, syn: 3, sen: 3 } },
  老六: { name: '老六', condition: 'ambush', buff: { sen: 6 } },
  铁壁: { name: '铁壁', condition: 'defense', buff: { syn: 4, sen: 4 } },
  读心者: { name: '读心者', condition: 'information', buff: { sen: 6 } },
  'Eco 刺客': { name: 'Eco 刺客', condition: 'eco', buff: { aim: 6 } },
};

/**
 * All 20 global Diamond Star Moments (5 CN + 5 AMER + 5 EMEA + 5 PAC).
 * Faithfully implements 钻卡设计草案.md without dark attributes.
 */
export const DIAMOND_MOMENT_RULES: readonly DiamondMomentRule[] = [
  // CN (5)
  {
    name: 'ZmjjKK',
    cut: '23东京',
    region: 'CN',
    trait: '首杀机器',
    moment: '冥驹审判',
    condition: 'clutch',
    kind: 'event-lock',
    senMultiplier: 1.3,
    description: '残局触发：本回合意识 ×1.3 且封锁对方所有星卡/特性触发',
  },
  {
    name: 'ZmjjKK',
    cut: '24首尔',
    region: 'CN',
    trait: '大场面先生',
    moment: '降维打击',
    condition: 'match-point',
    kind: 'second-chance',
    description: '赛点局触发：本回合合法射击命中两骰取优',
  },
  {
    name: 'CHICHOO',
    cut: '25曼谷',
    region: 'CN',
    trait: '残局大师',
    moment: '一人成军',
    condition: 'last-alive',
    kind: 'duel-chain',
    aimPerKill: 4,
    cap: 12,
    description: '1vN 触发：逐个击破可见目标，每次击杀枪法递增',
  },
  {
    name: 'Spring',
    cut: '25多伦多',
    region: 'CN',
    trait: '黏合剂',
    moment: '黑马之蹄',
    condition: 'trailing-three',
    kind: 'rally',
    buff: { aim: 4, syn: 4 },
    description: '落后 ≥3 分触发：追平前全队枪法/协同持续提升',
  },
  {
    name: 'whzy',
    cut: '23洛杉矶',
    region: 'CN',
    trait: '首杀机器',
    moment: '无情判官',
    condition: 'stronger-opponent',
    kind: 'giant-killer',
    buff: { aim: 7 },
    rounds: 3,
    description: '对阵更强对手触发：连续 3 回合个人枪法大幅强化',
  },
  // AMER (5)
  {
    name: 'yay',
    cut: '22雷克雅未克',
    region: 'AMER',
    trait: '重炮手',
    moment: 'El Diablo',
    condition: 'eco',
    kind: 'eco-rifle',
    buff: { aim: 7 },
    description: 'Eco/半起局触发：本回合枪械火力视为长枪并强化枪法',
  },
  {
    name: 'aspas',
    cut: '23洛杉矶',
    region: 'AMER',
    trait: '大场面先生',
    moment: '永恒利刃',
    condition: 'rush',
    kind: 'rush-double-entry',
    buff: { aim: 5 },
    description: '爆弹强攻触发：首杀对决额外获得一次命中取优判定',
  },
  {
    name: 'Demon1',
    cut: '23洛杉矶',
    region: 'AMER',
    trait: '重炮手',
    moment: '魔王降临',
    condition: 'multikill',
    kind: 'kill-ramp',
    aimPerKill: 2.5,
    cap: 10,
    description: '多杀后触发：本图剩余回合枪法随击杀持续叠层',
  },
  {
    name: 'brawk',
    cut: '25巴黎',
    region: 'AMER',
    trait: '定海神针',
    moment: '巴黎奇迹',
    condition: 'loss-streak-3',
    kind: 'loss-reset-counter',
    buff: { syn: 5, sen: 5 },
    description: '连败 ≥3 触发：清空全队负面心态且下回合获得满额战术克制',
  },
  {
    name: 'Sato',
    cut: '26伦敦',
    region: 'AMER',
    trait: '重炮手',
    moment: '伦敦焰火',
    condition: 'first-death-revenge',
    kind: 'death-revenge',
    buff: { aim: 8, sen: 4 },
    rounds: 1,
    description: '若先阵亡则浴火重生：下回合个人战力大幅爆发',
  },
  // EMEA (5)
  {
    name: 'nAts',
    cut: '21柏林',
    region: 'EMEA',
    trait: '老六',
    moment: '暗影独行',
    condition: 'ambush',
    kind: 'ambush-lock',
    buff: { aim: 5, sen: 8 },
    description: '防守绕后/埋伏触发：免疫对方读图与假情报干扰并强化先手',
  },
  {
    name: 'Derke',
    cut: '23圣保罗',
    region: 'EMEA',
    trait: '快刀手',
    moment: '圣保罗重炮',
    condition: 'rush',
    kind: 'rush-aim-double',
    buff: { aim: 7 },
    description: '爆弹强攻触发：首杀对决中己方枪法优势按双倍放大',
  },
  {
    name: 'Chronicle',
    cut: '23东京',
    region: 'EMEA',
    trait: '残局大师',
    moment: '四冠之心',
    condition: 'match-point',
    kind: 'clutch-immune',
    buff: { aim: 4, syn: 5, sen: 5 },
    description: '赛点局触发：免疫连败/克制负面效果并全属性强化',
  },
  {
    name: 'Leo',
    cut: '23东京',
    region: 'EMEA',
    trait: '黏合剂',
    moment: '完美先锋',
    condition: 'combo',
    kind: 'combo-guarantee',
    buff: { syn: 8, sen: 4 },
    description: '技能配合触发：道具协同必然生效并带动周边队友命中提升',
  },
  {
    name: 'Alfajer',
    cut: '25多伦多',
    region: 'EMEA',
    trait: '重炮手',
    moment: '土耳其火炮',
    condition: 'def-vs-rush',
    kind: 'anti-rush-flip',
    buff: { aim: 6, sen: 4 },
    description: '防守面对爆弹强攻触发：个人强化且反转对方 Rush 克制关系',
  },
  // PAC (5)
  {
    name: 't3xture',
    cut: '24上海',
    region: 'PAC',
    trait: '快刀手',
    moment: '模版决斗',
    condition: 'second-half-trailing',
    kind: 'deficit-scale',
    aimPerKill: 2,
    cap: 10,
    description: '下半场落后触发：每落后 1 分枪法递升一档（封顶 +10）',
  },
  {
    name: 'Meteor',
    cut: '25曼谷',
    region: 'PAC',
    trait: '残局大师',
    moment: '曼谷之舞',
    condition: 'last-alive',
    kind: 'clutch-halve-penalty',
    senMultiplier: 1.2,
    buff: { aim: 5 },
    description: '1vN 触发：残局以少打多压力减半且意识 ×1.2',
  },
  {
    name: 'Jinggg',
    cut: '25多伦多',
    region: 'PAC',
    trait: '快刀手',
    moment: '烟火秀',
    condition: 'rush-first-kill',
    kind: 'rush-shatter-syn',
    buff: { aim: 5 },
    description: '爆弹强攻拿下首杀触发：打散敌方阵型，本回合清空对手协同增益',
  },
  {
    name: 'f0rsakeN',
    cut: '25多伦多',
    region: 'PAC',
    trait: '黏合剂',
    moment: '万花筒',
    condition: 'always-once',
    kind: 'flex-shift',
    buff: { aim: 4, syn: 4, sen: 4 },
    description: '每图一次：攻方按决斗位、防方按哨卫位临时强化核心属性',
  },
  {
    name: 'Dambi',
    cut: '26圣地亚哥',
    region: 'PAC',
    trait: '快刀手',
    moment: '疾驰突进',
    condition: 'rush',
    kind: 'rush-force-win',
    buff: { aim: 4, syn: 3 },
    description: '爆弹强攻触发：全队枪法强化且本回合 Rush 战术克制直接占优',
  },
];

export interface ResolvedCardEffect {
  version: string;
  traitName: string | null;
  traitRule: GoldTraitRule | null;
  momentRule: DiamondMomentRule | null;
}

export function resolveCardEffect(card: Pick<PlayerCard, 'name' | 'tier' | 'cut'>): ResolvedCardEffect | null {
  if (card.tier !== '金' && card.tier !== '钻') return null;

  let momentRule: DiamondMomentRule | null = null;
  let traitName: string | null =
    GOLD_PLAYER_TRAITS[card.name.normalize('NFKC').toLowerCase()] ?? null;

  if (card.tier === '钻') {
    const cutText = String(card.cut ?? '');
    momentRule =
      DIAMOND_MOMENT_RULES.find(
        (d) => d.name.toLowerCase() === card.name.toLowerCase() && cutText.includes(d.cut)
      ) ??
      DIAMOND_MOMENT_RULES.find((d) => d.name.toLowerCase() === card.name.toLowerCase()) ??
      null;
    if (!momentRule) {
      throw new Error(`未找到钻卡明星时刻规则: ${card.name} (${cutText})`);
    }
    traitName = momentRule.trait;
  }

  return {
    version: CARD_EFFECTS_VERSION,
    traitName,
    traitRule: traitName ? (GOLD_TRAIT_RULES[traitName] ?? null) : null,
    momentRule,
  };
}

/** Expected per-round power contribution proxy for quick-sim & five-pillar evaluation */
export function estimateCardEffectValue(card: Pick<PlayerCard, 'name' | 'tier' | 'cut'>): number {
  const eff = resolveCardEffect(card);
  if (!eff) return 0;
  let value = 0;
  if (eff.traitRule) value += 0.55;
  if (eff.momentRule) value += 0.95;
  return value;
}
