import type {
  AgentRole,
  AttackTactic,
  CardTier,
  DefenseTactic,
  MapId,
  PackKind,
  Region,
  Side,
} from './types.ts';

export const RULES_VERSION = '2027-v1';

export const MAX_IMPORTS = 2;
export const ROSTER_SIZE = 5;

export const GLOBAL_PACK_WEIGHTS = Object.freeze({
  CN: 0.76,
  IMPORT: 0.24,
});

/** CN baseline odds per unified pack tier (calibrated to keep 5-man power in the 74→86 sweet spot) */
export const PACK_TIER_ODDS: Record<PackKind, Record<CardTier, number>> = {
  starter: { 钻: 0.01, 金: 0.06, 银: 0.45, 铜: 0.48 },
  scout: { 钻: 0.02, 金: 0.10, 银: 0.76, 铜: 0.12 },
  enhanced: { 钻: 0.03, 金: 0.14, 银: 0.65, 铜: 0.18 },
  summit: { 钻: 0.06, 金: 0.18, 银: 0.76, 铜: 0.0 },
};

/**
 * Elite Import Pool odds ("洋爹外援池"):
 * Overseas slots NEVER roll Bronze (铜=0) and heavily favor Gold/Diamond + upper-tier Silver
 * so spending one of the 2 precious import slots always feels genuinely impactful.
 */
export const IMPORT_PACK_TIER_ODDS: Record<PackKind, Record<CardTier, number>> = {
  starter: { 钻: 0.08, 金: 0.44, 银: 0.48, 铜: 0.0 },
  scout: { 钻: 0.09, 金: 0.43, 银: 0.48, 铜: 0.0 },
  enhanced: { 钻: 0.12, 金: 0.48, 银: 0.40, 铜: 0.0 },
  summit: { 钻: 0.20, 金: 0.55, 银: 0.25, 铜: 0.0 },
};

/** Minimum 3D average for overseas Silver pulls to avoid weak filler imports */
export const IMPORT_SILVER_POWER_FLOOR = 71;

export const PACK_CARD_COUNTS: Record<PackKind, number> = {
  starter: 8,
  scout: 3,
  enhanced: 8,
  summit: 8,
};

export const PACK_MAX_SWAPS: Record<Exclude<PackKind, 'starter'>, number> = {
  scout: 1,
  enhanced: 2,
  summit: 2,
};

export const CN_CLUBS = [
  { id: 'BLG', name: 'BLG', kickoffSeed: 1, bye: true },
  { id: 'DRG', name: 'DRG', kickoffSeed: 2, bye: true },
  { id: 'XLG', name: 'XLG', kickoffSeed: 3, bye: true },
  { id: 'EDG', name: 'EDG', kickoffSeed: 4, bye: true },
  { id: 'TYL', name: 'TYL', kickoffSeed: 5, bye: false },
  { id: 'JDG', name: 'JDG', kickoffSeed: 6, bye: false },
  { id: 'NOVA', name: 'NOVA', kickoffSeed: 7, bye: false },
  { id: 'AG', name: 'AG', kickoffSeed: 8, bye: false },
  { id: 'TEC', name: 'TEC', kickoffSeed: 9, bye: false },
  { id: 'TE', name: 'TE', kickoffSeed: 10, bye: false },
  { id: 'WOL', name: 'WOL', kickoffSeed: 11, bye: false },
  { id: 'FPX', name: 'FPX', kickoffSeed: 12, bye: false },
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
    attackBaseline: 0.455,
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
    attackBaseline: 0.49,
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
    attackBaseline: 0.48,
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
    attackBaseline: 0.505,
    sideBiasLabel: '均衡',
    doubleControllerBonus: false,
    metaAgents: ['猎枭', '奇乐', '幽影', '捷风', '铁臂'],
    visualAsset: '地图风格/haven-combat-v6.svg',
  },
  lotus: {
    id: 'lotus',
    name: '莲华古城',
    enName: 'Lotus',
    sites: 3,
    attackBaseline: 0.485,
    sideBiasLabel: '均衡',
    doubleControllerBonus: true,
    metaAgents: ['雷兹', '黑梦', '幽影', '蝰蛇', '奇乐'],
    visualAsset: '地图风格/lotus-combat-v6.svg',
  },
  breeze: {
    id: 'breeze',
    name: '微风岛屿',
    enName: 'Breeze',
    sites: 2,
    attackBaseline: 0.51,
    sideBiasLabel: '均衡',
    doubleControllerBonus: true,
    metaAgents: ['捷风', '蝰蛇', '猎枭', '零', 'K/O'],
    visualAsset: '地图风格/breeze-combat-v6.svg',
  },
  summit: {
    id: 'summit',
    name: '天枢云巅',
    enName: 'Summit',
    sites: 2,
    attackBaseline: 0.525,
    sideBiasLabel: '偏攻',
    doubleControllerBonus: false,
    metaAgents: ['雷兹', '铁臂', '幽影', '奇乐', '黑梦'],
    visualAsset: '地图风格/summit-combat-v6.svg',
  },
  abyss: {
    id: 'abyss',
    name: '幽邃地窟',
    enName: 'Abyss',
    sites: 2,
    attackBaseline: 0.495,
    sideBiasLabel: '均衡',
    doubleControllerBonus: false,
    metaAgents: ['捷风', '猎枭', '幽影', '零', '铁臂'],
    visualAsset: '地图风格/abyss-combat-v6.svg',
  },
  fracture: {
    id: 'fracture',
    name: '裂变峡谷',
    enName: 'Fracture',
    sites: 2,
    attackBaseline: 0.51,
    sideBiasLabel: '均衡',
    doubleControllerBonus: false,
    metaAgents: ['雷兹', '铁臂', '炼狱', '奇乐', '霓虹'],
    visualAsset: '地图风格/fracture-combat-v6.svg',
  },
};

export const AGENT_ROLES: Record<AgentRole, readonly string[]> = {
  duelist: ['捷风', '雷兹', '霓虹', '壹决', '不死鸟', '夜露', '芮娜', '幻棱'],
  controller: ['幽影', '炼狱', '蝰蛇', '星礈', '哈泊', '暮蝶', '禁灭'],
  initiator: ['猎枭', '铁臂', '斯凯', 'K/O', '盖可', '黑梦', '钛狐', '迷核'],
  sentinel: ['零', '奇乐', '尚勃勒', '贤者', '钢锁', '薇丝'],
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
  /** Logistic scale calibrated for wider 24-96 club/map/tactic spreads while keeping balanced 55-58% single-pillar swings */
  roundScale: 24,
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
  /** Map + Composition pillar → impactful 35-pt map gaps (~±6-8% round swing) */
  mapKnowledgeWeight: 0.12,
  agentFitWeight: 0.22,
  missingControllerPenalty: -2.2,
  missingInitiatorPenalty: -1.6,
  /** Tactics pillar → ~±8-11% swing budget (higher during timeout burst) */
  tacticMatchupWeight: 1.45,
  tacticProficiencyWeight: 0.10,
  timeoutBurstBonus: 1.75,
  /** Spatial engine stat injection coefficients calibrated for balanced 9-map mirror geometry */
  spatial: Object.freeze({
    playerSlope: 0.22,
    bondSynCoef: 0.16,
    masterySynCoef: 0.15,
    formAimCoef: 0.14,
    coachTacticsSenCoef: 0.22,
    coachTacticsSynCoef: 0.15,
    mapSenCoef: 0.20,
    tacticMatchupSynCoef: 2.2,
    tacticMatchupSenCoef: 1.9,
    tacticProfSynCoef: 0.12,
    timeoutBurstBonus: 3.6,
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
