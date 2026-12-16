import { clamp, loadGlobalCatalog, MAP_IDS, type MapId } from '@val-manager/shared';
import { createInitialCareer, type CareerProfile } from './progression.ts';

export interface LegacyImportResult {
  career: CareerProfile;
  importedUnlockedCount: number;
  importedFamiliarityCount: number;
  importedHonorsCount: number;
  importedSeasonsCount: number;
  warnings: string[];
}

/**
 * Parses and migrates a v0.26 PWA exported JSON backup into the new cloud CareerProfile.
 * Safely preserves coach 3D, mapCoach, familiarity, album unlocks, honors, and season history.
 */
export function importLegacyV026Backup(rawInput: string | Record<string, unknown>): LegacyImportResult {
  const parsed = typeof rawInput === 'string' ? (JSON.parse(rawInput) as Record<string, unknown>) : rawInput;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('无效的旧版存档备份格式');
  }

  // Handle wrapped backup envelopes ({ state: {...} } or { career: {...} } or raw state)
  const src =
    (parsed.state as Record<string, unknown> | undefined) ??
    (parsed.career as Record<string, unknown> | undefined) ??
    parsed;

  const career = createInitialCareer();
  const warnings: string[] = [];
  const catalog = loadGlobalCatalog();

  // 1. Coach 3D
  const oldCoach = src.coach as Record<string, unknown> | undefined;
  if (oldCoach && typeof oldCoach === 'object') {
    if (Number.isFinite(Number(oldCoach.战术))) career.coach.战术 = clamp(Number(oldCoach.战术));
    if (Number.isFinite(Number(oldCoach.临场))) career.coach.临场 = clamp(Number(oldCoach.临场));
    if (Number.isFinite(Number(oldCoach.声望))) career.coach.声望 = clamp(Number(oldCoach.声望));
  }

  // 2. Map Coach knowledge (60% inherited layer)
  const oldMapCoach = (src.mapCoach ?? src.mapKnowledge) as Record<string, unknown> | undefined;
  if (oldMapCoach && typeof oldMapCoach === 'object') {
    for (const m of MAP_IDS) {
      const val = Number(oldMapCoach[m as MapId]);
      if (Number.isFinite(val)) career.mapCoach[m] = clamp(val);
    }
  }

  // 3. Player Familiarity
  const oldFam = src.familiarity as Record<string, unknown> | undefined;
  let importedFamiliarityCount = 0;
  if (oldFam && typeof oldFam === 'object') {
    for (const [key, val] of Object.entries(oldFam)) {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) {
        career.familiarity[key.normalize('NFKC').trim().toLowerCase()] = n;
        importedFamiliarityCount++;
      }
    }
  }

  // 4. Unlocked Album Cards (match legacy card keys to canonical cardIds where possible)
  const oldUnlocked = Array.isArray(src.unlocked) ? src.unlocked : [];
  const unlockedSet = new Set<string>();
  for (const item of oldUnlocked) {
    const text = String(item).normalize('NFKC').trim().toLowerCase();
    const direct = catalog.allCards.find(
      (c) =>
        c.cardId === text ||
        c.playerId === text ||
        text.startsWith(`${c.playerId}-`) ||
        text.startsWith(`${c.playerId}:`)
    );
    if (direct) unlockedSet.add(direct.cardId);
    else unlockedSet.add(text);
  }
  career.unlockedCardIds = [...unlockedSet];

  // 5. Honors
  const oldHonors = Array.isArray(src.honorRecords) ? src.honorRecords : [];
  for (const h of oldHonors) {
    if (!h || typeof h !== 'object') continue;
    const rec = h as Record<string, unknown>;
    career.honorRecords.push({
      year: Number(rec.year) || 2026,
      stageIndex: Number(rec.phase ?? rec.stageIndex) || 0,
      stageName: String(rec.stageName ?? rec.event ?? '历史赛事'),
      rank: Number(rec.rank) || 1,
      cardIds: Array.isArray(rec.cards) ? rec.cards.map(String) : [],
    });
  }

  // 6. Season History
  const oldSeasons = Array.isArray(src.seasons) ? src.seasons : [];
  for (const s of oldSeasons) {
    if (!s || typeof s !== 'object') continue;
    const rec = s as Record<string, unknown>;
    career.seasonHistory.push({
      year: Number(rec.year) || 2026,
      clubId: String(rec.club ?? rec.clubId ?? 'EDG'),
      status: 'completed',
      stagesCompleted: Number(rec.stagesCompleted ?? 8),
      bestRank: Number.isFinite(Number(rec.bestRank)) ? Number(rec.bestRank) : null,
      coachSnapshot: { ...career.coach },
      championshipPoints: Number(rec.points ?? 0),
    });
  }

  if (src.run && src.run !== 'none' && src.run !== 'finished') {
    warnings.push('检测到旧版未完赛的进行中赛年：已保留全部跨年档案（教练/图鉴/熟识/荣誉），新引擎下需开启新赛年。');
  }

  return {
    career,
    importedUnlockedCount: career.unlockedCardIds.length,
    importedFamiliarityCount,
    importedHonorsCount: career.honorRecords.length,
    importedSeasonsCount: career.seasonHistory.length,
    warnings,
  };
}
