import type {
  AgentRole,
  AttackTactic,
  CardTier,
  DefenseTactic,
  MapId,
  Region,
  Side,
} from './types.ts';

export const RULES_VERSION = '2027-v1';

export const MAX_IMPORTS = 2;
export const ROSTER_SIZE = 5;

export const GLOBAL_PACK_WEIGHTS = Object.freeze({
  CN: 0.75,
  IMPORT: 0.25,
});

export const PACK_TIER_ODDS: Record<'starter' | 'enhanced' | 'summit', Record<CardTier, number>> = {
  starter: { 钻: 0.05, 金: 0.15, 银: 0.30, 铜: 0.50 },
  enhanced: { 钻: 0.075, 金: 0.225, 银: 0.45, 铜: 0.25 },
  summit: { 钻: 0.10, 金: 0.30, 银: 0.60, 铜: 0.0 },
};

export const CN_CLUBS = [
  { id: 'BLG', name: 'BLG', kickoffSeed: 1, bye: true },
  { id: 'DRG', name: 'DRG', kickoffSeed: 2, bye: true },
  { id: 'XLG', name: 'XLG', kickoffSeed: 3, bye: true },
  { id: 'EDG', name: 'EDG', kickoffSeed: 4, bye: true },
  { id: 'AG', name: 'AG', kickoffSeed: 5, bye: false },
  { id: 'NOVA', name: 'NOVA', kickoffSeed: 6, bye: false },
  { id: 'JDG', name: 'JDG', kickoffSeed: 7, bye: false },
  { id: 'TEC', name: 'TEC', kickoffSeed: 8, bye: false },
  { id: 'TE', name: 'TE', kickoffSeed: 9, bye: false },
  { id: 'WOL', name: 'WOL', kickoffSeed: 10, bye: false },
  { id: 'FPX', name: 'FPX', kickoffSeed: 11, bye: false },
  { id: 'TYL', name: 'TYL', kickoffSeed: 12, bye: false },
] as const;

export const MAP_IDS: readonly MapId[] = [
  'ascent',
  'sunset',
  'split',
  'haven',
  'lotus',
  'breeze',
  'summit',
  'abyss',
  'fracture',
] as const;

export interface MapMeta {
  id: MapId;
  name: string;
  enName: string;
  sites: number;
  /** Empirically calibrated attack win rate baseline from spatial engine + VCT geometry */
  attackBaseline: number;
  sideBiasLabel: '偏攻' | '均衡' | '偏防';
  doubleControllerBonus: boolean;
  metaAgents: string[];
  visualAsset: string;
}

export const MAPS_META: Record<MapId, MapMeta> = {
  ascent: {
    id: 'ascent',
    name: '亚海悬城',
    enName: 'Ascent',
    sites: 2,
    attackBaseline: 0.48,
    sideBiasLabel: '偏防',
    doubleControllerBonus: false,
    metaAgents: ['猎枭', 'K/O', '幽影', '奇乐', '捷风'],
    visualAsset: '地图风格/ascent-doors-v5.svg',
  },
  sunset: {
    id: 'sunset',
    name: '日落之城',
    enName: 'Sunset',
    sites: 2,
    attackBaseline: 0.515,
    sideBiasLabel: '均衡',
    doubleControllerBonus: false,
    metaAgents: ['零', '铁臂', '雷兹', '幽影', '盖可'],
    visualAsset: '地图风格/sunset-combat-v6.svg',
  },
  split: {
    id: 'split',
    name: '霓虹町',
    enName: 'Split',
    sites: 2,
    attackBaseline: 0.475,
    sideBiasLabel: '偏防',
    doubleControllerBonus: true,
    metaAgents: ['雷兹', '幽影', '蝰蛇', '铁臂', '零'],
    visualAsset: '地图风格/split-combat-v6.svg',
  },
  haven: {
    id: 'haven',
    name: '隐世修所',
    enName: 'Haven',
    sites: 3,
    attackBaseline: 0.525,
    sideBiasLabel: '偏攻',
    doubleControllerBonus: false,
    metaAgents: ['猎枭', '奇乐', '幽影', '捷风', '铁臂'],
    visualAsset: '地图风格/haven-combat-v6.svg',
  },
  lotus: {
    id: 'lotus',
    name: '莲华古城',
    enName: 'Lotus',
    sites: 3,
    attackBaseline: 0.535,
    sideBiasLabel: '偏攻',
    doubleControllerBonus: true,
    metaAgents: ['雷兹', '黑梦', '幽影', '蝰蛇', '奇乐'],
    visualAsset: '地图风格/lotus-combat-v6.svg',
  },
  breeze: {
    id: 'breeze',
    name: '微风岛屿',
    enName: 'Breeze',
    sites: 2,
    attackBaseline: 0.505,
    sideBiasLabel: '均衡',
    doubleControllerBonus: true,
    metaAgents: ['捷风', '蝰蛇', '猎枭', '零', 'K/O'],
    visualAsset: '地图风格/breeze-combat-v6.svg',
  },
  summit: {
    id: 'summit',
    name: '盐海矿镇',
    enName: 'Corrode',
    sites: 2,
    attackBaseline: 0.50,
    sideBiasLabel: '均衡',
    doubleControllerBonus: false,
    metaAgents: ['雷兹', '铁臂', '幽影', '奇乐', '黑梦'],
    visualAsset: '地图风格/summit-combat-v6.svg',
  },
  abyss: {
    id: 'abyss',
    name: '幽邃地窟',
    enName: 'Abyss',
    sites: 2,
    attackBaseline: 0.52,
    sideBiasLabel: '偏攻',
    doubleControllerBonus: false,
    metaAgents: ['捷风', '猎枭', '幽影', '零', '铁臂'],
    visualAsset: '地图风格/abyss-combat-v6.svg',
  },
  fracture: {
    id: 'fracture',
    name: '裂变峡谷',
    enName: 'Fracture',
    sites: 2,
    attackBaseline: 0.53,
    sideBiasLabel: '偏攻',
    doubleControllerBonus: false,
    metaAgents: ['雷兹', '铁臂', '炼狱', '奇乐', '霓虹'],
    visualAsset: '地图风格/fracture-combat-v6.svg',
  },
};

export const AGENT_ROLES: Record<AgentRole, readonly string[]> = {
  duelist: ['捷风', '雷兹', '霓虹', '壹决', '不死鸟', '夜露', '芮娜'],
  controller: ['幽影', '炼狱', '蝰蛇', '星礈', '哈泊', '暮蝶'],
  initiator: ['猎枭', '铁臂', '斯凯', 'K/O', '盖可', '黑梦', '钛狐', '禁灭'],
  sentinel: ['零', '奇乐', '尚勃勒', '贤者', '钢锁', '薇丝', '幻棱', '迷核'],
};

export const ALL_AGENTS: readonly string[] = [
  ...AGENT_ROLES.duelist,
  ...AGENT_ROLES.controller,
  ...AGENT_ROLES.initiator,
  ...AGENT_ROLES.sentinel,
];

export function getAgentRole(agent: string): AgentRole {
  for (const role of Object.keys(AGENT_ROLES) as AgentRole[]) {
    if (AGENT_ROLES[role].includes(agent)) return role;
  }
  return 'initiator';
}

export const ATTACK_TACTICS: readonly AttackTactic[] = ['rush', 'mid', 'fake', 'lurk', 'contact'];
export const DEFENSE_TACTICS: readonly DefenseTactic[] = ['push', 'hold', 'trap', 'flank', 'retake'];

export const TACTIC_NAMES: Record<Side, readonly string[]> = {
  attack: ['爆弹强攻', '默认控图', '佯攻转点', '分路渗透', '接触反打'],
  defense: ['前压争夺', '分区控图', '诱敌设伏', '侧翼绕后', '稳守反清'],
};

/** Rows = attack (0..4), Columns = defense (0..4). Zero-sum row & column budgets. */
export const TACTIC_MATRIX: readonly (readonly number[])[] = [
  [3, 1.5, -3, -1.5, 0],
  [-3, -1.5, 3, 0, 1.5],
  [0, 3, 1.5, -3, -1.5],
  [-1.5, -3, 0, 1.5, 3],
  [1.5, 0, -1.5, 3, -3],
];

/** Tightened regular priority distribution (top 2 = 76%) */
export const REGULAR_PRIORITY_WEIGHTS: readonly [number, number, number, number, number] = [
  0.52, 0.24, 0.13, 0.07, 0.04,
];

/** Timeout burst priority distribution for 2-3 rounds after coach adjustment */
export const TIMEOUT_BURST_WEIGHTS: readonly [number, number, number, number, number] = [
  0.76, 0.12, 0.06, 0.04, 0.02,
];

export const TIMEOUT_BURST_ROUNDS = 3;

export const FIVE_PILLAR_CONFIG = Object.freeze({
  /** Logistic scale calibrated so ~±12 advantage ≈ ±12% single-round win probability */
  roundScale: 22,
  /** Anchor for compressing raw player mean without touching authored card values */
  playerAnchor: 70,
  /** Player raw mean slope (compresses 33-pt tier gulf into ~±9% round swing budget) */
  playerCompression: 0.28,
  /** Team pillar weights: Bond + Mastery + Form → ~±8% swing budget */
  bondWeight: 0.10,
  masteryWeight: 0.09,
  formWeight: 0.075,
  /** Coach pillar weights: Tactics + Clutch scale → ~±8% swing budget */
  coachTacticsWeight: 0.15,
  coachClutchMatchupSlope: 0.012,
  /** Map + Composition pillar → ~±6.5% swing budget */
  mapKnowledgeWeight: 0.10,
  agentFitWeight: 0.22,
  missingControllerPenalty: -2.2,
  missingInitiatorPenalty: -1.6,
  /** Tactics pillar → ~±8-11% swing budget (higher during timeout burst) */
  tacticMatchupWeight: 1.45,
  tacticProficiencyWeight: 0.085,
  timeoutBurstBonus: 1.6,
  /** Spatial engine stat injection coefficients aligned to the exact same 5-pillar budget */
  spatial: Object.freeze({
    playerSlope: 0.58,
    bondSynCoef: 0.14,
    masterySynCoef: 0.13,
    formAimCoef: 0.14,
    coachTacticsSenCoef: 0.18,
    coachTacticsSynCoef: 0.08,
    mapSenCoef: 0.13,
    tacticMatchupSynCoef: 2.1,
    tacticMatchupSenCoef: 1.6,
    tacticProfSynCoef: 0.11,
    timeoutBurstBonus: 3.5,
  }),
});

export function getTacticMatchup(side: Side, ownIndex: number, oppIndex: number): number {
  if (ownIndex < 0 || ownIndex > 4 || oppIndex < 0 || oppIndex > 4) return 0;
  return side === 'attack'
    ? TACTIC_MATRIX[ownIndex]![oppIndex]!
    : -TACTIC_MATRIX[oppIndex]![ownIndex]!;
}

export function isImportRegion(region: Region): boolean {
  return region !== 'CN';
}
