import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCardEffect } from './card-effects.ts';
import type { CardTier, PlayerCard, Region } from './types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../..');

interface RawNormalCard {
  name: string;
  team: string;
  region: Region;
  igl?: boolean;
  agents?: string[];
  tier: '铜' | '银' | '金';
  AIM: number;
  SYN: number;
  SEN: number;
  TOT?: number;
  rating?: number;
}

interface RawDiamondCard {
  cut: string;
  name: string;
  team: string;
  region: Region;
  agents?: string[];
  AIM: number;
  SYN: number;
  SEN: number;
  TOT?: number;
}

export interface GlobalCatalog {
  normalCards: PlayerCard[];
  diamondCards: PlayerCard[];
  allCards: PlayerCard[];
  byCardId: Map<string, PlayerCard>;
  byRegion: Record<Region, PlayerCard[]>;
}

let cachedCatalog: GlobalCatalog | null = null;

function slugifyPlayerId(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase();
}

function buildAssetMap(dir: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!fs.existsSync(dir)) return map;
  for (const file of fs.readdirSync(dir)) {
    const stem = file.replace(/\.[^.]+$/, '').toLowerCase();
    map.set(stem, file);
  }
  return map;
}

const DIAMOND_ART_ALIASES: Record<string, string> = {
  'yay:22雷克雅未克': 'yey.jpeg',
  'alfajer:25多伦多': 'alfajey.jpg',
  't3xture:24上海': 'texture.jpg',
  'f0rsaken:25多伦多': 'forsaken.jpg',
  'zmjjkk:23东京': '东京康.jpeg',
  'zmjjkk:24首尔': '康康首尔.jpg',
};

function resolveDiamondPortrait(
  playerId: string,
  cut: string,
  diamondArtMap: Map<string, string>,
  portraitMap: Map<string, string>
): string {
  for (const [key, file] of Object.entries(DIAMOND_ART_ALIASES)) {
    const [p, c] = key.split(':');
    if (playerId === p && cut.includes(c!)) return file;
  }
  return diamondArtMap.get(playerId) ?? portraitMap.get(playerId) ?? '';
}

export function loadGlobalCatalog(rootDir = REPO_ROOT): GlobalCatalog {
  if (cachedCatalog && rootDir === REPO_ROOT) return cachedCatalog;

  const normalRaw = JSON.parse(
    fs.readFileSync(path.join(rootDir, '数据源/cards_full.json'), 'utf8')
  ) as RawNormalCard[];
  const diamondRaw = JSON.parse(
    fs.readFileSync(path.join(rootDir, '数据源/diamond_cards.json'), 'utf8')
  ) as RawDiamondCard[];

  const portraitMap = buildAssetMap(path.join(rootDir, '素材库/选手半身像'));
  const logoMap = buildAssetMap(path.join(rootDir, '素材库/队伍logo'));
  const diamondArtMap = buildAssetMap(path.join(rootDir, '素材库/钻卡素材'));

  const iglByPlayer = new Set(
    normalRaw.filter((c) => c.igl).map((c) => slugifyPlayerId(c.name))
  );

  const normalCards: PlayerCard[] = normalRaw.map((c) => {
    const playerId = slugifyPlayerId(c.name);
    const tier: CardTier = c.tier;
    const eff = resolveCardEffect({ name: c.name, tier });
    const tot = c.TOT ?? c.AIM + c.SYN + c.SEN;
    const rating = c.rating ?? Math.round(tot / 3);
    return {
      cardId: `${playerId}:${c.team.toLowerCase()}:${tier}`,
      playerId,
      name: c.name,
      team: c.team,
      region: c.region,
      tier,
      AIM: c.AIM,
      SYN: c.SYN,
      SEN: c.SEN,
      TOT: tot,
      rating,
      agents: c.agents?.length ? c.agents.slice() : ['幽影'],
      igl: Boolean(c.igl),
      trait: eff?.traitName ?? null,
      moment: null,
      portraitFile: portraitMap.get(playerId) ?? '',
      logoFile: logoMap.get(c.team.toLowerCase()) ?? '',
    };
  });

  const diamondCards: PlayerCard[] = diamondRaw.map((d) => {
    const playerId = slugifyPlayerId(d.name);
    const eff = resolveCardEffect({ name: d.name, tier: '钻', cut: d.cut });
    const tot = d.TOT ?? d.AIM + d.SYN + d.SEN;
    const rating = Math.round(tot / 3);
    return {
      cardId: `${playerId}:diamond:${d.cut}`,
      playerId,
      name: d.name,
      team: d.team,
      region: d.region,
      tier: '钻',
      AIM: d.AIM,
      SYN: d.SYN,
      SEN: d.SEN,
      TOT: tot,
      rating,
      agents: d.agents?.length ? d.agents.slice() : ['捷风'],
      igl: iglByPlayer.has(playerId),
      cut: d.cut,
      trait: eff?.traitName ?? null,
      moment: eff?.momentRule?.moment ?? null,
      portraitFile: resolveDiamondPortrait(playerId, d.cut, diamondArtMap, portraitMap),
      logoFile: logoMap.get(d.team.toLowerCase()) ?? '',
    };
  });

  const allCards = [...normalCards, ...diamondCards];
  const byCardId = new Map<string, PlayerCard>(allCards.map((c) => [c.cardId, c]));
  const byRegion: Record<Region, PlayerCard[]> = {
    CN: [],
    AMER: [],
    EMEA: [],
    PAC: [],
  };
  for (const card of allCards) {
    byRegion[card.region].push(card);
  }

  const catalog: GlobalCatalog = {
    normalCards,
    diamondCards,
    allCards,
    byCardId,
    byRegion,
  };
  if (rootDir === REPO_ROOT) cachedCatalog = catalog;
  return catalog;
}

export interface AssetAuditReport {
  totalNormalCards: number;
  totalDiamondCards: number;
  diamondsWithEffects: number;
  missingPortraits: string[];
  missingLogos: string[];
  byRegionCounts: Record<Region, { normal: number; diamond: number }>;
}

export function auditCatalogAssets(rootDir = REPO_ROOT): AssetAuditReport {
  const catalog = loadGlobalCatalog(rootDir);
  const missingPortraits = catalog.allCards
    .filter((c) => !c.portraitFile)
    .map((c) => c.cardId);
  const missingLogos = [
    ...new Set(catalog.allCards.filter((c) => !c.logoFile).map((c) => c.team)),
  ];
  const byRegionCounts: Record<Region, { normal: number; diamond: number }> = {
    CN: { normal: 0, diamond: 0 },
    AMER: { normal: 0, diamond: 0 },
    EMEA: { normal: 0, diamond: 0 },
    PAC: { normal: 0, diamond: 0 },
  };
  for (const c of catalog.normalCards) byRegionCounts[c.region].normal++;
  for (const c of catalog.diamondCards) byRegionCounts[c.region].diamond++;

  return {
    totalNormalCards: catalog.normalCards.length,
    totalDiamondCards: catalog.diamondCards.length,
    diamondsWithEffects: catalog.diamondCards.filter((c) => Boolean(c.moment)).length,
    missingPortraits,
    missingLogos,
    byRegionCounts,
  };
}
