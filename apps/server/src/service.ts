import crypto from 'node:crypto';
import {
  ALL_AGENTS,
  clamp,
  CN_CLUBS,
  loadGlobalCatalog,
  MAP_IDS,
  MAPS_META,
  PACK_MAX_SWAPS,
  RULES_VERSION,
  type AwayTeamRef,
  type AwayTeamType,
  type DecisionAttribution,
  type DynamicEventDef,
  type EconomyDirective,
  type GrandFinalOpportunity,
  type LeagueStandingEntry,
  type MapId,
  type MatchReviewSummary,
  type OpponentScoutingPreview,
  type PlayerBoxScore,
  type PlayerCard,
  type PlayerMomentumTag,
  type Region,
  type RoundFrame,
  type ScoutFocus,
  type SeasonalPlayerBuff,
  type Side,
  type StageBracketSummary,
  type StagePrepActionId,
  type StagePrepRequest,
  type StageSettlementSummary,
  type TacticalPriorities,
  type TacticalProfile,
  type TeamRosterInput,
  type TeamStats,
} from '@val-manager/shared';
import type { SpatialMatchConfig } from '@val-manager/engine';
import {
  applyDynamicEventOption,
  applyStagePrepAction,
  applyVetoDecision,
  archiveAbandonedSeason,
  buildAiTeamRoster,
  buildCnLeagueRosterList,
  buildCnLeagueStandings,
  buildMapReview,
  buildOpponentScouting,
  buildStageBracketSummary,
  computeEffectiveMapKnowledge,
  createMapVeto,
  drawActiveSevenMapPool,
  drawStageDynamicEvent,
  evaluateComposition,
  evaluateFivePillars,
  evaluateVeteranReunion,
  finalizeVetoMaps,
  generateGlobalMixPack,
  generateScoutMiniPack,
  generateStarterThreePacks,
  getClubDefaultPriorities,
  getClubStartingProfile,
  getCurrentActorTeam,
  getPrestigeScoutingPerks,
  getStagePrepBudget,
  importLegacyV026Backup,
  INTERNATIONAL_CLUBS,
  recommendAgents,
  rotateMapPool,
  SEASON_2027_STAGES,
  selectFeaturedMatch,
  settleMapProgression,
  settleStagePrestige,
  simulateOtherSemifinal,
  STAGE_PREP_CATALOG,
  summarizeTeamFivePillars,
  validateRoster,
  type CareerProfile,
  type GeneratedPack,
  type PendingScoutPack,
  type MapVetoState,
  type PlayerStageResultInput,
  type StageDefinition,
  type VetoMatchMap,
} from '@val-manager/game-core';
import { HttpError } from './auth.ts';
import { isSqliteConstraintError, type DbCareer, type DbMatch, type DbSeason, type DbStagePrep, type ServerDatabase } from './db.ts';
import type { MapAdjustmentEntry } from './match-worker.ts';
import type { SpatialWorkerPool } from './worker-pool.ts';

interface MapPrepEntry {
  mapId: MapId;
  homeInitialSide: Side;
  homeAgents: [string, string, string, string, string];
  awayAgents: [string, string, string, string, string];
  homePriorities: TacticalPriorities;
  awayPriorities: TacticalPriorities;
  homeAgentFitDelta: number;
  awayAgentFitDelta: number;
}

interface LiveMapState {
  completedRounds: number;
  scoreHome: number;
  scoreAway: number;
  matchOver: boolean;
  homeTimeoutsLeft: number;
  awayTimeoutsLeft: number;
  homeOtTimeoutUsed: boolean;
  timeoutBurstRoundsLeft: number;
  pendingEconomyDirective: EconomyDirective;
  adjustments: MapAdjustmentEntry[];
  halftimeAppliedMaps?: number[];
  sandbox?: boolean;
}

const DEFAULT_PRIORITIES: TacticalPriorities = {
  attack: [0, 1, 2, 3, 4],
  defense: [1, 0, 2, 3, 4],
};

const VALID_MAP_ID_SET = new Set<string>(MAP_IDS);
const VALID_AGENT_SET = new Set<string>(ALL_AGENTS);
const VALID_PREP_ACTION_SET = new Set<string>(STAGE_PREP_CATALOG.map((a) => a.id));
const VALID_REGIONS = new Set<string>(['CN', 'AMER', 'EMEA', 'PAC']);
const VALID_AWAY_TYPES = new Set<string>(['ai_club', 'player_roster_snapshot', 'custom_sandbox']);
const VALID_ECONOMY_DIRECTIVES = new Set<string>(['normal', 'force', 'save']);
const VALID_STATS = new Set<string>(['AIM', 'SYN', 'SEN']);
const VALID_SCOUT_FOCUS = new Set<string>(['any', 'duelist', 'controller', 'initiator', 'sentinel', 'import']);
const FORBIDDEN_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

const LEGACY_IMPORT_LEDGER_MARKER = 'legacy:v026_imported';
const MAX_LEGACY_FAMILIARITY_ENTRIES = 1000;
const MAX_LEGACY_UNLOCKED_CARDS = 2000;
const MAX_LEGACY_HONOR_RECORDS = 200;
const MAX_LEGACY_SEASON_HISTORY = 100;

function defaultMapScores(val = 50): Record<MapId, number> {
  return Object.fromEntries(MAP_IDS.map((m) => [m, val])) as Record<MapId, number>;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isValidMapId(v: unknown): v is MapId {
  return typeof v === 'string' && VALID_MAP_ID_SET.has(v);
}

function isValidSide(v: unknown): v is Side {
  return v === 'attack' || v === 'defense';
}

function isValidEconomyDirective(v: unknown): v is EconomyDirective {
  return typeof v === 'string' && VALID_ECONOMY_DIRECTIVES.has(v);
}

function assertValidPriorities(raw: unknown): TacticalPriorities {
  if (!isPlainObject(raw)) {
    throw new HttpError(400, 'INVALID_PRIORITIES', '战术优先级必须是包含 attack 与 defense 的对象');
  }
  const checkPerm = (arr: unknown, label: string): [number, number, number, number, number] => {
    if (!Array.isArray(arr) || arr.length !== 5) {
      throw new HttpError(400, 'INVALID_PRIORITIES', `${label} 优先级必须是长度为 5 的数组`);
    }
    const seen = new Set<number>();
    const out: number[] = [];
    for (const item of arr) {
      if (typeof item !== 'number' || !Number.isInteger(item) || item < 0 || item > 4 || seen.has(item)) {
        throw new HttpError(400, 'INVALID_PRIORITIES', `${label} 优先级必须是 0–4 的完整排列`);
      }
      seen.add(item);
      out.push(item);
    }
    return out as [number, number, number, number, number];
  };
  return {
    attack: checkPerm(raw.attack, 'attack'),
    defense: checkPerm(raw.defense, 'defense'),
  };
}

function assertValidAgents(raw: unknown): [string, string, string, string, string] {
  if (!Array.isArray(raw) || raw.length !== 5) {
    throw new HttpError(400, 'INVALID_AGENTS', '每张图必须选择 5 名互不重复的合法特工');
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !VALID_AGENT_SET.has(item) || seen.has(item)) {
      throw new HttpError(400, 'INVALID_AGENTS', '特工阵容包含非法或重复特工');
    }
    seen.add(item);
    out.push(item);
  }
  return out as [string, string, string, string, string];
}

function stripDangerousKeys(value: unknown, depth = 0): unknown {
  if (depth > 10 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item, depth + 1));
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    clean[k] = stripDangerousKeys(v, depth + 1);
  }
  return clean;
}

function sanitizeCustomAwayRef(raw: unknown): AwayTeamRef {
  if (!isPlainObject(raw)) {
    throw new HttpError(400, 'INVALID_CUSTOM_AWAY', 'customAwayRef 必须是对象');
  }
  const awayTeamType = raw.awayTeamType;
  if (typeof awayTeamType !== 'string' || !VALID_AWAY_TYPES.has(awayTeamType)) {
    throw new HttpError(400, 'INVALID_CUSTOM_AWAY', '无效的 awayTeamType');
  }
  if (!isPlainObject(raw.rosterSnapshot)) {
    throw new HttpError(400, 'INVALID_CUSTOM_AWAY', 'customAwayRef 缺少合法的 rosterSnapshot');
  }
  const snap = raw.rosterSnapshot;
  const id = typeof snap.id === 'string' && snap.id.trim().length > 0 && snap.id.length <= 64 ? snap.id.trim() : null;
  const name = typeof snap.name === 'string' && snap.name.trim().length > 0 && snap.name.length <= 64 ? snap.name.trim() : null;
  const region = typeof snap.region === 'string' && VALID_REGIONS.has(snap.region) ? (snap.region as Region) : null;
  if (!id || !name || !region) {
    throw new HttpError(400, 'INVALID_CUSTOM_AWAY', '客队快照缺少合法的 id / name / region');
  }

  if (!Array.isArray(snap.players) || snap.players.length !== 5) {
    throw new HttpError(400, 'INVALID_CUSTOM_AWAY', '客队快照必须包含正好 5 名选手');
  }
  const players: PlayerCard[] = snap.players.map((p, idx) => {
    if (!isPlainObject(p)) {
      throw new HttpError(400, 'INVALID_CUSTOM_AWAY', `客队第 ${idx + 1} 名选手数据非法`);
    }
    const cardId = typeof p.cardId === 'string' && p.cardId.trim() ? p.cardId.trim().slice(0, 64) : '';
    const playerId = typeof p.playerId === 'string' && p.playerId.trim() ? p.playerId.trim().slice(0, 64) : '';
    const pName = typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 64) : '';
    const pTeam = typeof p.team === 'string' ? p.team.trim().slice(0, 32) : id;
    const pRegion = typeof p.region === 'string' && VALID_REGIONS.has(p.region) ? (p.region as Region) : region;
    const tier = p.tier === '铜' || p.tier === '银' || p.tier === '金' || p.tier === '钻' ? p.tier : '银';
    const AIM = Number(p.AIM);
    const SYN = Number(p.SYN);
    const SEN = Number(p.SEN);
    const TOT = Number(p.TOT ?? Math.round((AIM + SYN + SEN) / 3));
    const rating = Number(p.rating ?? 1.0);
    if (
      !cardId || !playerId || !pName ||
      !Number.isFinite(AIM) || !Number.isFinite(SYN) || !Number.isFinite(SEN) || !Number.isFinite(TOT) || !Number.isFinite(rating)
    ) {
      throw new HttpError(400, 'INVALID_CUSTOM_AWAY', `客队第 ${idx + 1} 名选手属性非法`);
    }
    const agents = Array.isArray(p.agents)
      ? p.agents.filter((a): a is string => typeof a === 'string' && VALID_AGENT_SET.has(a)).slice(0, 8)
      : [];
    return {
      cardId,
      playerId,
      name: pName,
      team: pTeam,
      region: pRegion,
      tier,
      AIM: clamp(AIM, 1, 100),
      SYN: clamp(SYN, 1, 100),
      SEN: clamp(SEN, 1, 100),
      TOT: clamp(TOT, 1, 100),
      rating: clamp(rating, 0.2, 2.0),
      agents: agents.length ? agents : ['捷风'],
      igl: Boolean(p.igl),
      cut: typeof p.cut === 'string' ? p.cut.slice(0, 64) : undefined,
      trait: typeof p.trait === 'string' ? p.trait.slice(0, 64) : null,
      moment: typeof p.moment === 'string' ? p.moment.slice(0, 64) : null,
      proxy: Boolean(p.proxy),
      portraitFile: typeof p.portraitFile === 'string' ? p.portraitFile.slice(0, 128) : '',
      logoFile: typeof p.logoFile === 'string' ? p.logoFile.slice(0, 128) : '',
    };
  });

  if (!isPlainObject(snap.team) || !isPlainObject(snap.coach) || !isPlainObject(snap.mapKnowledge) || !isPlainObject(snap.tacticalProfile)) {
    throw new HttpError(400, 'INVALID_CUSTOM_AWAY', '客队快照缺少 team / coach / mapKnowledge / tacticalProfile');
  }

  const readBounded = (val: unknown, label: string): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) throw new HttpError(400, 'INVALID_CUSTOM_AWAY', `客队属性 ${label} 必须为有限数值`);
    return clamp(n, 0, 100);
  };

  const team: TeamStats = {
    羁绊: readBounded(snap.team.羁绊, 'team.羁绊'),
    状态: readBounded(snap.team.状态, 'team.状态'),
    熟练: readBounded(snap.team.熟练, 'team.熟练'),
  };
  const coach = {
    战术: readBounded(snap.coach.战术, 'coach.战术'),
    临场: readBounded(snap.coach.临场, 'coach.临场'),
    声望: readBounded(snap.coach.声望, 'coach.声望'),
  };
  const mapKnowledge = {} as Record<MapId, number>;
  for (const m of MAP_IDS) {
    const rawVal = snap.mapKnowledge[m];
    mapKnowledge[m] = rawVal === undefined ? 50 : readBounded(rawVal, `mapKnowledge.${m}`);
  }

  const readStyleVec = (arr: unknown, label: string): [number, number, number, number, number] => {
    if (!Array.isArray(arr) || arr.length !== 5) {
      throw new HttpError(400, 'INVALID_CUSTOM_AWAY', `客队战术画像 ${label} 必须是长度为 5 的数组`);
    }
    return arr.map((v, i) => readBounded(v, `${label}[${i}]`)) as [number, number, number, number, number];
  };
  const rawOrigin = snap.tacticalProfile.origin;
  const origin: TacticalProfile['origin'] =
    rawOrigin === 'fresh-roster' || rawOrigin === 'archetype-seeded' || rawOrigin === 'player-trained'
      ? rawOrigin
      : 'archetype-seeded';

  const tacticalProfile: TacticalProfile = {
    version: 'team-style-2',
    origin,
    attack: readStyleVec(snap.tacticalProfile.attack, 'attack'),
    defense: readStyleVec(snap.tacticalProfile.defense, 'defense'),
    settled: [],
  };

  let tacticPriorities: TacticalPriorities | undefined;
  if (snap.tacticPriorities !== undefined) {
    tacticPriorities = assertValidPriorities(snap.tacticPriorities);
  }

  const iglPlayerId =
    typeof snap.iglPlayerId === 'string' && players.some((p) => p.playerId === snap.iglPlayerId)
      ? snap.iglPlayerId
      : undefined;

  return {
    awayTeamType: awayTeamType as AwayTeamType,
    clubId: typeof raw.clubId === 'string' ? raw.clubId.trim().slice(0, 32) : undefined,
    snapshotUserId: typeof raw.snapshotUserId === 'string' ? raw.snapshotUserId.trim().slice(0, 64) : undefined,
    rosterSnapshot: {
      id,
      name,
      region,
      players,
      team,
      coach,
      mapKnowledge,
      tacticalProfile,
      tacticPriorities,
      iglPlayerId,
    },
  };
}

function assertChanges(changes: number | bigint, code: string, message: string): void {
  if (Number(changes) === 0) {
    throw new HttpError(409, code, message);
  }
}

export class CampaignService {
  private readonly db: ServerDatabase;
  private readonly workers: SpatialWorkerPool;
  private readonly matchLocks = new Map<string, Promise<void>>();

  constructor(db: ServerDatabase, workers: SpatialWorkerPool) {
    this.db = db;
    this.workers = workers;
  }

  private async withMatchLock<T>(matchId: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.matchLocks.get(matchId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => next);
    this.matchLocks.set(matchId, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.matchLocks.get(matchId) === tail) {
        this.matchLocks.delete(matchId);
      }
    }
  }

  getCatalog() {
    const catalog = loadGlobalCatalog();
    return {
      rulesVersion: RULES_VERSION,
      clubs: CN_CLUBS.map((c) => {
        const prof = getClubStartingProfile(c.id);
        return {
          ...c,
          styleTag: prof.styleTag,
          boardGoal: prof.boardGoal,
          rivals: prof.rivals,
          initialTeam: prof.team,
          initialCoach: prof.coach,
          strongMaps: prof.strongMaps,
        };
      }),
      maps: MAPS_META,
      agents: ALL_AGENTS,
      stages: SEASON_2027_STAGES,
      stagePrepCatalog: STAGE_PREP_CATALOG,
      counts: {
        normalCards: catalog.normalCards.length,
        diamondCards: catalog.diamondCards.length,
      },
      cards: catalog.allCards,
    };
  }

  private loadCareerRow(userId: string): { career: CareerProfile; revision: number } {
    const row = this.db.sqlite.prepare('SELECT * FROM careers WHERE user_id = ?').get(userId) as unknown as DbCareer | undefined;
    if (!row) throw new HttpError(404, 'CAREER_NOT_FOUND', '未找到教练生涯档案');
    return {
      revision: row.revision,
      career: {
        coach: JSON.parse(row.coach_json),
        mapCoach: JSON.parse(row.map_coach_json),
        familiarity: JSON.parse(row.familiarity_json),
        unlockedCardIds: JSON.parse(row.unlocked_cards_json),
        honorRecords: JSON.parse(row.honor_records_json),
        seasonHistory: JSON.parse(row.season_history_json),
        ledger: JSON.parse(row.ledger_json),
      },
    };
  }

  loadCareer(userId: string): CareerProfile {
    return this.loadCareerRow(userId).career;
  }

  private saveCareer(userId: string, career: CareerProfile, expectedRevision?: number): void {
    const now = new Date().toISOString();
    if (expectedRevision !== undefined) {
      const res = this.db.sqlite
        .prepare(
          `UPDATE careers
           SET coach_json = ?, map_coach_json = ?, familiarity_json = ?, unlocked_cards_json = ?,
               honor_records_json = ?, season_history_json = ?, ledger_json = ?,
               revision = revision + 1, updated_at = ?
           WHERE user_id = ? AND revision = ?`
        )
        .run(
          JSON.stringify(career.coach),
          JSON.stringify(career.mapCoach),
          JSON.stringify(career.familiarity),
          JSON.stringify([...new Set(career.unlockedCardIds)]),
          JSON.stringify(career.honorRecords),
          JSON.stringify(career.seasonHistory),
          JSON.stringify(career.ledger),
          now,
          userId,
          expectedRevision
        );
      assertChanges(res.changes, 'CAREER_CONFLICT', '生涯档案并发修改冲突，请重试');
      return;
    }

    this.db.sqlite
      .prepare(
        `UPDATE careers
         SET coach_json = ?, map_coach_json = ?, familiarity_json = ?, unlocked_cards_json = ?,
             honor_records_json = ?, season_history_json = ?, ledger_json = ?,
             revision = revision + 1, updated_at = ?
         WHERE user_id = ?`
      )
      .run(
        JSON.stringify(career.coach),
        JSON.stringify(career.mapCoach),
        JSON.stringify(career.familiarity),
        JSON.stringify([...new Set(career.unlockedCardIds)]),
        JSON.stringify(career.honorRecords),
        JSON.stringify(career.seasonHistory),
        JSON.stringify(career.ledger),
        now,
        userId
      );
  }

  getCareerOverview(userId: string) {
    const career = this.loadCareer(userId);
    const activeSeason = this.db.sqlite
      .prepare("SELECT id, year, club_id, status, stage_index, championship_points, updated_at FROM seasons WHERE user_id = ? AND status IN ('drafting', 'active') ORDER BY created_at DESC LIMIT 1")
      .get(userId);
    return {
      career,
      scoutingPerks: getPrestigeScoutingPerks(career.coach.声望),
      activeSeason: activeSeason ?? null,
    };
  }

  importLegacyBackup(userId: string, rawBackup: Record<string, unknown>) {
    const sanitized = stripDangerousKeys(rawBackup) as Record<string, unknown>;
    let migrated: ReturnType<typeof importLegacyV026Backup>;
    try {
      migrated = importLegacyV026Backup(sanitized);
    } catch (err) {
      throw new HttpError(400, 'INVALID_LEGACY_BACKUP', err instanceof Error ? err.message : '无效的旧版存档备份格式');
    }

    return this.db.transaction(() => {
      const { career: current, revision } = this.loadCareerRow(userId);
      const warnings = [...migrated.warnings];
      const alreadyImported = current.ledger.includes(LEGACY_IMPORT_LEDGER_MARKER);

      if (!alreadyImported) {
        current.coach = {
          战术: clamp(migrated.career.coach.战术, 0, 100),
          临场: clamp(migrated.career.coach.临场, 0, 100),
          声望: clamp(migrated.career.coach.声望, 0, 100),
        };
        for (const m of MAP_IDS) {
          current.mapCoach[m] = clamp(migrated.career.mapCoach[m] ?? current.mapCoach[m] ?? 50, 0, 100);
        }
        current.ledger.push(LEGACY_IMPORT_LEDGER_MARKER);
      } else {
        warnings.push('已导入过旧版存档：保留当前教练与地图属性，仅安全补充去重后的图鉴与历史记录。');
      }

      // Familiarity: clamp 0..100, skip dangerous keys, cap total entries
      let famCount = Object.keys(current.familiarity).length;
      for (const [k, v] of Object.entries(migrated.career.familiarity)) {
        if (FORBIDDEN_KEYS.has(k) || !k) continue;
        if (!(k in current.familiarity) && famCount >= MAX_LEGACY_FAMILIARITY_ENTRIES) break;
        const clampedVal = clamp(Number(v), 0, 100);
        if (!(k in current.familiarity)) famCount++;
        current.familiarity[k] = clamp(Math.max(current.familiarity[k] ?? 0, clampedVal), 0, 100);
      }

      // Unlocked cards: deduplicate and bound
      current.unlockedCardIds = [...new Set([...current.unlockedCardIds, ...migrated.career.unlockedCardIds])]
        .filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 128)
        .slice(0, MAX_LEGACY_UNLOCKED_CARDS);

      // Honor records: deduplicate and bound
      const honorKey = (h: CareerProfile['honorRecords'][number]) =>
        `${h.year}:${h.stageIndex}:${h.stageName}:${h.rank}`;
      const seenHonors = new Set(current.honorRecords.map(honorKey));
      for (const h of migrated.career.honorRecords) {
        if (current.honorRecords.length >= MAX_LEGACY_HONOR_RECORDS) break;
        const key = honorKey(h);
        if (seenHonors.has(key)) continue;
        seenHonors.add(key);
        current.honorRecords.push({
          ...h,
          stageName: String(h.stageName).slice(0, 64),
          cardIds: Array.isArray(h.cardIds) ? h.cardIds.slice(0, 10).map((c) => String(c).slice(0, 64)) : [],
        });
      }

      // Season history: deduplicate and bound
      const seasonKey = (s: CareerProfile['seasonHistory'][number]) =>
        `${s.year}:${s.clubId}:${s.status}:${s.stagesCompleted}:${s.championshipPoints}`;
      const seenSeasons = new Set(current.seasonHistory.map(seasonKey));
      for (const s of migrated.career.seasonHistory) {
        if (current.seasonHistory.length >= MAX_LEGACY_SEASON_HISTORY) break;
        const key = seasonKey(s);
        if (seenSeasons.has(key)) continue;
        seenSeasons.add(key);
        current.seasonHistory.push({
          ...s,
          clubId: String(s.clubId).slice(0, 32),
          coachSnapshot: {
            战术: clamp(s.coachSnapshot.战术, 0, 100),
            临场: clamp(s.coachSnapshot.临场, 0, 100),
            声望: clamp(s.coachSnapshot.声望, 0, 100),
          },
        });
      }

      this.saveCareer(userId, current, revision);

      return {
        career: current,
        summary: {
          importedUnlockedCount: migrated.importedUnlockedCount,
          importedFamiliarityCount: migrated.importedFamiliarityCount,
          importedHonorsCount: migrated.importedHonorsCount,
          importedSeasonsCount: migrated.importedSeasonsCount,
          warnings,
        },
      };
    });
  }

  private getOwnedSeason(userId: string, seasonId: string): DbSeason {
    const row = this.db.sqlite
      .prepare('SELECT * FROM seasons WHERE id = ? AND user_id = ?')
      .get(seasonId, userId) as unknown as DbSeason | undefined;
    if (!row) throw new HttpError(404, 'SEASON_NOT_FOUND', '未找到对应赛年');
    return row;
  }

  private buildHomeRosterInput(season: DbSeason, career: CareerProfile): TeamRosterInput {
    const roster = JSON.parse(season.roster_json) as PlayerCard[];
    const team = JSON.parse(season.team_stats_json) as TeamStats;
    const mapLineup = JSON.parse(season.map_lineup_json) as Record<MapId, number>;
    const tacticalProfile = JSON.parse(season.tactical_profile_json) as TacticalProfile;
    const tacticPriorities = JSON.parse(season.tactic_priorities_json) as TacticalPriorities;
    const seasonalBuffs = JSON.parse(season.seasonal_buffs_json) as Record<string, SeasonalPlayerBuff>;
    const mapKnowledge = computeEffectiveMapKnowledge(career.mapCoach, mapLineup);

    const prepRow = this.db.sqlite
      .prepare('SELECT next_match_buffs_json, preference_revealed FROM stage_preps WHERE season_id = ? AND stage_index = ?')
      .get(season.id, season.stage_index) as { next_match_buffs_json?: string; preference_revealed?: number } | undefined;

    let nextMatchBuffs: TeamRosterInput['nextMatchBuffs'];
    if (prepRow?.next_match_buffs_json) {
      try {
        const parsed = JSON.parse(prepRow.next_match_buffs_json) as Record<string, { aimBonus?: number; synBonus?: number; senBonus?: number }>;
        if (parsed && Object.keys(parsed).length > 0) {
          nextMatchBuffs = parsed;
        }
      } catch {
        // ignore malformed legacy value
      }
    }

    return {
      id: season.club_id,
      name: season.club_id,
      region: 'CN',
      players: roster,
      team,
      coach: { ...career.coach },
      mapKnowledge,
      tacticalProfile,
      tacticPriorities,
      seasonalBuffs,
      nextMatchBuffs,
      preferenceRevealedToOpponent: prepRow?.preference_revealed === 1,
      iglPlayerId: season.igl_player_id ?? undefined,
    };
  }

  private ensureStagePrep(season: DbSeason, roster: PlayerCard[]): DbStagePrep {
    const existing = this.db.sqlite
      .prepare('SELECT * FROM stage_preps WHERE season_id = ? AND stage_index = ?')
      .get(season.id, season.stage_index) as unknown as DbStagePrep | undefined;
    if (existing) return existing;

    const priorEvents = this.db.sqlite
      .prepare('SELECT event_json FROM stage_preps WHERE season_id = ?')
      .all(season.id) as Array<{ event_json: string }>;
    const seenIds = priorEvents.map((r) => (JSON.parse(r.event_json) as DynamicEventDef).id);

    const budget = getStagePrepBudget(season.missed_masters_catchup === 1);
    const event = drawStageDynamicEvent(season.seed, season.stage_index, roster, seenIds);
    const id = `prep_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    this.db.sqlite
      .prepare(
        `INSERT OR IGNORE INTO stage_preps (
           id, season_id, stage_index, budget_total, points_spent,
           actions_json, event_json, event_choice_id, attributions_json,
           next_match_buffs_json, preference_revealed, revision, updated_at
         ) VALUES (?, ?, ?, ?, 0, '[]', ?, NULL, '[]', '{}', 0, 1, ?)`
      )
      .run(id, season.id, season.stage_index, budget, JSON.stringify(event), now);

    return this.db.sqlite
      .prepare('SELECT * FROM stage_preps WHERE season_id = ? AND stage_index = ?')
      .get(season.id, season.stage_index) as unknown as DbStagePrep;
  }

  startSeason(userId: string, input: { clubId: string; seed?: string }) {
    const club = CN_CLUBS.find((c) => c.id === input.clubId);
    if (!club) throw new HttpError(400, 'INVALID_CLUB', `无效的 CN 俱乐部：${input.clubId}`);

    let id = '';
    try {
      id = this.db.transaction(() => {
        const { career, revision: careerRev } = this.loadCareerRow(userId);
        const existingActive = this.db.sqlite
          .prepare("SELECT id FROM seasons WHERE user_id = ? AND status IN ('drafting', 'active')")
          .get(userId);
        if (existingActive) {
          throw new HttpError(409, 'ACTIVE_SEASON_EXISTS', '当前已有进行中的赛年，请先完赛或放弃当前赛年');
        }

        const year = 2027 + career.seasonHistory.length;
        const seed = input.seed?.trim() || `${year}-${club.id}-${crypto.randomBytes(4).toString('hex')}`;
        const starterPacks = generateStarterThreePacks(seed);
        const activeMaps = drawActiveSevenMapPool(seed);
        const seasonId = `ssn_${crypto.randomUUID()}`;
        const now = new Date().toISOString();

        for (const p of starterPacks) {
          for (const c of p.cards) career.unlockedCardIds.push(c.cardId);
        }

        const clubProfile = getClubStartingProfile(club.id);
        const isFreshCareer =
          career.seasonHistory.length === 0 &&
          career.ledger.length === 0 &&
          career.coach.战术 === 50 &&
          career.coach.临场 === 50 &&
          career.coach.声望 === 50 &&
          MAP_IDS.every((m) => Math.round(career.mapCoach[m] ?? 50) === 50);

        const initialMapLineup = {} as Record<MapId, number>;
        if (isFreshCareer) {
          career.coach = { ...clubProfile.coach };
          for (const m of MAP_IDS) {
            const target = clubProfile.mapKnowledge[m];
            const coachSeed = clamp(Math.round(50 + 0.65 * (target - 50)), 22, 88);
            career.mapCoach[m] = coachSeed;
            initialMapLineup[m] = clamp(Math.round((target - 0.6 * coachSeed) / 0.4), 15, 96);
          }
        } else {
          // Preserve full 24-84 club map contrast in Season 2+ while honoring 35% of coach cross-year mastery
          for (const m of MAP_IDS) {
            const target = clubProfile.mapKnowledge[m];
            const coachCarry = Math.round(((career.mapCoach[m] ?? 50) - 50) * 0.35);
            const blendedTarget = clamp(target + coachCarry, 18, 92);
            const coachSeed = clamp(Math.round(50 + 0.65 * (blendedTarget - 50)), 22, 88);
            career.mapCoach[m] = coachSeed;
            initialMapLineup[m] = clamp(Math.round((blendedTarget - 0.6 * coachSeed) / 0.4), 15, 96);
          }
        }

        const initialTeamStats: TeamStats = {
          羁绊: clubProfile.team.羁绊,
          状态: clubProfile.team.状态,
          熟练: clamp(Math.round(clubProfile.team.熟练 + Math.max(0, (career.coach.战术 - clubProfile.coach.战术) * 0.2)), 25, 92),
        };

        const initialTacticalProfile: TacticalProfile = {
          version: 'team-style-2',
          origin: 'archetype-seeded',
          attack: [...clubProfile.attackProfile] as [number, number, number, number, number],
          defense: [...clubProfile.defenseProfile] as [number, number, number, number, number],
          settled: [],
        };
        const initialPriorities = getClubDefaultPriorities(clubProfile);
        const draftByPack: Record<number, string[]> = { 0: [], 1: [], 2: [] };

        this.saveCareer(userId, career, careerRev);
        this.db.sqlite
          .prepare(
            `INSERT INTO seasons (
               id, user_id, year, club_id, seed, rules_version, status, stage_index,
               active_maps_json, roster_json, team_stats_json, map_lineup_json,
               tactical_profile_json, tactic_priorities_json, seasonal_buffs_json,
               starter_packs_json, draft_lineups_by_pack_json, reinforce_pack_json,
               championship_points, stage_results_json, missed_masters_catchup, igl_player_id,
               revision, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, 'drafting', 0, ?, '[]', ?, ?, ?, ?, '{}', ?, ?, NULL, 0, '[]', 0, NULL, 1, ?, ?)`
          )
          .run(
            seasonId,
            userId,
            year,
            club.id,
            seed,
            RULES_VERSION,
            JSON.stringify(activeMaps),
            JSON.stringify(initialTeamStats),
            JSON.stringify(initialMapLineup),
            JSON.stringify(initialTacticalProfile),
            JSON.stringify(initialPriorities),
            JSON.stringify(starterPacks),
            JSON.stringify(draftByPack),
            now,
            now
          );

        return seasonId;
      });
    } catch (err) {
      if (isSqliteConstraintError(err)) {
        throw new HttpError(409, 'ACTIVE_SEASON_EXISTS', '当前已有进行中的赛年，请先完赛或放弃当前赛年');
      }
      throw err;
    }

    return this.getSeasonView(userId, id);
  }

  /** Persists per-pack draft selection so switching Pack 1/2/3 tabs NEVER wipes prior selections! */
  saveDraftSelection(userId: string, seasonId: string, input: { packIndex: number; cardIds: string[] }) {
    if (!Number.isInteger(input.packIndex) || ![0, 1, 2].includes(input.packIndex)) {
      throw new HttpError(400, 'INVALID_PACK', '无效卡包索引');
    }

    return this.db.transaction(() => {
      const season = this.getOwnedSeason(userId, seasonId);
      if (season.status !== 'drafting') throw new HttpError(409, 'NOT_DRAFTING', '当前不在初始建队阶段');

      const packs = JSON.parse(season.starter_packs_json) as GeneratedPack[];
      const pack = packs[input.packIndex]!;
      const validIds = new Set(pack.cards.map((c) => c.cardId));
      const cleaned = [...new Set(input.cardIds)].filter((id) => validIds.has(id)).slice(0, 5);

      const draftByPack = JSON.parse(season.draft_lineups_by_pack_json) as Record<string, string[]>;
      draftByPack[String(input.packIndex)] = cleaned;

      const now = new Date().toISOString();
      const res = this.db.sqlite
        .prepare('UPDATE seasons SET draft_lineups_by_pack_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
        .run(JSON.stringify(draftByPack), now, season.id, season.revision);
      assertChanges(res.changes, 'SEASON_CONFLICT', '赛年状态已变化，请重试');

      const selectedCards = cleaned.map((id) => pack.cards.find((c) => c.cardId === id)!);
      return {
        packIndex: input.packIndex,
        cardIds: cleaned,
        validation: validateRoster(selectedCards),
      };
    });
  }

  confirmStarterRoster(userId: string, seasonId: string, input: { packIndex: number; cardIds: string[]; iglPlayerId?: string }) {
    if (!Number.isInteger(input.packIndex) || ![0, 1, 2].includes(input.packIndex)) {
      throw new HttpError(400, 'INVALID_PACK', '无效卡包索引');
    }

    this.db.transaction(() => {
      const season = this.getOwnedSeason(userId, seasonId);
      if (season.status !== 'drafting') throw new HttpError(409, 'NOT_DRAFTING', '当前不在初始建队阶段');

      const packs = JSON.parse(season.starter_packs_json) as GeneratedPack[];
      const pack = packs[input.packIndex]!;
      const cards = input.cardIds.map((id) => pack.cards.find((c) => c.cardId === id)).filter(Boolean) as PlayerCard[];

      const validation = validateRoster(cards);
      if (!validation.valid) {
        throw new HttpError(400, 'INVALID_ROSTER', validation.errors.join('；'));
      }

      const career = this.loadCareer(userId);
      const clubProfile = getClubStartingProfile(season.club_id);
      const reunion = evaluateVeteranReunion(cards, career.familiarity);
      // Preserve club starting Team DNA (羁绊/状态/熟练) + same-team chemistry & veteran reunion bonuses!
      const teamStats: TeamStats = {
        羁绊: clamp(clubProfile.team.羁绊 + validation.sameTeamPairs * 5 + reunion.bondBonus),
        状态: clamp(clubProfile.team.状态),
        熟练: clamp(Math.round(clubProfile.team.熟练 + Math.max(0, (career.coach.战术 - clubProfile.coach.战术) * 0.25)), 25, 92),
      };
      const iglId =
        input.iglPlayerId && cards.some((c) => c.playerId === input.iglPlayerId)
          ? input.iglPlayerId
          : (cards.find((c) => c.igl)?.playerId ?? cards[0]!.playerId);

      const now = new Date().toISOString();
      const res = this.db.sqlite
        .prepare(
          `UPDATE seasons
           SET status = 'active', roster_json = ?, team_stats_json = ?, igl_player_id = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`
        )
        .run(JSON.stringify(cards), JSON.stringify(teamStats), iglId, now, season.id, season.revision);
      assertChanges(res.changes, 'SEASON_CONFLICT', '赛年建队状态冲突，请重试');

      const updated = this.getOwnedSeason(userId, seasonId);
      const prep = this.ensureStagePrep(updated, cards);
      if (reunion.attribution) {
        const attrs = JSON.parse(prep.attributions_json) as DecisionAttribution[];
        attrs.push(reunion.attribution);
        this.db.sqlite
          .prepare('UPDATE stage_preps SET attributions_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
          .run(JSON.stringify(attrs), now, prep.id, prep.revision);
      }
    });

    return this.getSeasonView(userId, seasonId);
  }

  applyPrepAction(userId: string, seasonId: string, req: StagePrepRequest) {
    if (!isPlainObject(req) || typeof req.actionId !== 'string' || !VALID_PREP_ACTION_SET.has(req.actionId)) {
      throw new HttpError(400, 'INVALID_PREP_ACTION', '无效的备战行动 ID');
    }
    if (req.targetMapId !== undefined && !isValidMapId(req.targetMapId)) {
      throw new HttpError(400, 'INVALID_MAP_ID', '无效的目标地图 ID');
    }
    if (req.targetSide !== undefined && !isValidSide(req.targetSide)) {
      throw new HttpError(400, 'INVALID_SIDE', '目标攻防方必须为 attack 或 defense');
    }
    if (
      req.targetTacticIndex !== undefined &&
      (typeof req.targetTacticIndex !== 'number' || !Number.isInteger(req.targetTacticIndex) || req.targetTacticIndex < 0 || req.targetTacticIndex > 4)
    ) {
      throw new HttpError(400, 'INVALID_TACTIC_INDEX', '目标战术索引必须为 0–4 的整数');
    }
    if (req.targetStat !== undefined && (typeof req.targetStat !== 'string' || !VALID_STATS.has(req.targetStat))) {
      throw new HttpError(400, 'INVALID_STAT', '目标属性必须为 AIM、SYN 或 SEN');
    }
    if (req.targetAgent !== undefined && (typeof req.targetAgent !== 'string' || !VALID_AGENT_SET.has(req.targetAgent))) {
      throw new HttpError(400, 'INVALID_AGENT', '目标特工无效');
    }
    if (req.targetPlayerId !== undefined && typeof req.targetPlayerId !== 'string') {
      throw new HttpError(400, 'INVALID_PLAYER_ID', '目标选手 ID 格式非法');
    }

    const cleanReq: StagePrepRequest = {
      actionId: req.actionId as StagePrepActionId,
      targetPlayerId: req.targetPlayerId,
      targetStat: req.targetStat,
      targetAgent: req.targetAgent,
      targetMapId: req.targetMapId,
      targetSide: req.targetSide,
      targetTacticIndex: req.targetTacticIndex,
    };

    const result = this.db.transaction(() => {
      const season = this.getOwnedSeason(userId, seasonId);
      if (season.status !== 'active') throw new HttpError(409, 'SEASON_NOT_ACTIVE', '当前赛年未处于进行状态');
      const { career, revision: careerRev } = this.loadCareerRow(userId);
      const home = this.buildHomeRosterInput(season, career);
      const prep = this.ensureStagePrep(season, home.players);

      if (prep.points_spent >= prep.budget_total) {
        throw new HttpError(409, 'NO_PREP_POINTS', '本阶段备战行动点已用完');
      }
      if (cleanReq.targetPlayerId && !home.players.some((p) => p.playerId === cleanReq.targetPlayerId)) {
        throw new HttpError(400, 'INVALID_PLAYER_ID', '目标选手不在当前阵容中');
      }

      const activeMaps = JSON.parse(season.active_maps_json) as MapId[];
      if (cleanReq.actionId === 'map_signature_drill' && cleanReq.targetMapId && !activeMaps.includes(cleanReq.targetMapId)) {
        throw new HttpError(400, 'MAP_NOT_IN_POOL', '目标地图不在当前赛季七图池中');
      }

      const mapLineup = JSON.parse(season.map_lineup_json) as Record<MapId, number>;
      const beforeMapKnowledge = { ...home.mapKnowledge };

      const execRes = applyStagePrepAction(home, cleanReq, activeMaps);

      career.coach = { ...home.coach };
      for (const m of activeMaps) {
        const diff = (home.mapKnowledge[m] ?? 50) - (beforeMapKnowledge[m] ?? 50);
        if (diff !== 0) {
          mapLineup[m] = clamp((mapLineup[m] ?? 50) + diff * 1.6);
          career.mapCoach[m] = clamp((career.mapCoach[m] ?? 50) + diff * 0.6);
        }
      }

      const actions = JSON.parse(prep.actions_json) as Array<Record<string, unknown>>;
      actions.push({ req: cleanReq, deltas: execRes.deltas, attribution: execRes.attribution });
      const attrs = JSON.parse(prep.attributions_json) as DecisionAttribution[];
      attrs.push(execRes.attribution);
      const now = new Date().toISOString();

      this.saveCareer(userId, career, careerRev);
      const sRes = this.db.sqlite
        .prepare(
          `UPDATE seasons
           SET team_stats_json = ?, map_lineup_json = ?, tactical_profile_json = ?,
               seasonal_buffs_json = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`
        )
        .run(
          JSON.stringify(home.team),
          JSON.stringify(mapLineup),
          JSON.stringify(home.tacticalProfile),
          JSON.stringify(home.seasonalBuffs ?? {}),
          now,
          season.id,
          season.revision
        );
      assertChanges(sRes.changes, 'SEASON_CONFLICT', '赛年状态并发冲突，请重试');

      const pRes = this.db.sqlite
        .prepare(
          `UPDATE stage_preps
           SET points_spent = points_spent + 1, actions_json = ?, attributions_json = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ? AND points_spent < budget_total`
        )
        .run(JSON.stringify(actions), JSON.stringify(attrs), now, prep.id, prep.revision);
      assertChanges(pRes.changes, 'PREP_CONFLICT', '备战行动点已被消耗，请刷新状态');

      return execRes;
    });

    return {
      result,
      season: this.getSeasonView(userId, seasonId),
    };
  }

  resolveDynamicEvent(userId: string, seasonId: string, optionId: string) {
    if (typeof optionId !== 'string' || !optionId.trim()) {
      throw new HttpError(400, 'INVALID_EVENT_OPTION', '必须提供有效的事件选项 ID');
    }
    const cleanOptionId = optionId.trim();

    const outcome = this.db.transaction(() => {
      const season = this.getOwnedSeason(userId, seasonId);
      if (season.status !== 'active') throw new HttpError(409, 'SEASON_NOT_ACTIVE', '当前赛年未处于进行状态');
      const { career, revision: careerRev } = this.loadCareerRow(userId);
      const home = this.buildHomeRosterInput(season, career);
      const prep = this.ensureStagePrep(season, home.players);

      if (prep.event_choice_id) {
        throw new HttpError(409, 'EVENT_ALREADY_RESOLVED', '本阶段动态事件已做过抉择');
      }

      const event = JSON.parse(prep.event_json) as DynamicEventDef;
      if (!event.options.some((o) => o.id === cleanOptionId)) {
        throw new HttpError(400, 'INVALID_EVENT_OPTION', `未知事件选项：${cleanOptionId}`);
      }

      const activeMaps = JSON.parse(season.active_maps_json) as MapId[];
      const mapLineup = JSON.parse(season.map_lineup_json) as Record<MapId, number>;
      const beforeMap = { ...home.mapKnowledge };

      let evOutcome: ReturnType<typeof applyDynamicEventOption>;
      try {
        evOutcome = applyDynamicEventOption(home, event, cleanOptionId, activeMaps);
      } catch (err) {
        throw new HttpError(400, 'INVALID_EVENT_OPTION', err instanceof Error ? err.message : '无效的事件选项');
      }

      career.coach = { ...home.coach };
      for (const m of activeMaps) {
        const diff = (home.mapKnowledge[m] ?? 50) - (beforeMap[m] ?? 50);
        if (diff !== 0) mapLineup[m] = clamp((mapLineup[m] ?? 50) + diff);
      }

      const nextMatchBuffs = home.nextMatchBuffs ?? {};
      const prefRevealed = evOutcome.revealOwnPreference || home.preferenceRevealedToOpponent ? 1 : 0;

      const attrs = JSON.parse(prep.attributions_json) as DecisionAttribution[];
      attrs.push(evOutcome.attribution);
      const now = new Date().toISOString();

      this.saveCareer(userId, career, careerRev);
      const sRes = this.db.sqlite
        .prepare(
          `UPDATE seasons
           SET team_stats_json = ?, map_lineup_json = ?, seasonal_buffs_json = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`
        )
        .run(
          JSON.stringify(home.team),
          JSON.stringify(mapLineup),
          JSON.stringify(home.seasonalBuffs ?? {}),
          now,
          season.id,
          season.revision
        );
      assertChanges(sRes.changes, 'SEASON_CONFLICT', '赛年状态并发冲突，请重试');

      const pRes = this.db.sqlite
        .prepare(
          `UPDATE stage_preps
           SET event_choice_id = ?, attributions_json = ?,
               next_match_buffs_json = ?, preference_revealed = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ? AND event_choice_id IS NULL`
        )
        .run(cleanOptionId, JSON.stringify(attrs), JSON.stringify(nextMatchBuffs), prefRevealed, now, prep.id, prep.revision);
      assertChanges(pRes.changes, 'EVENT_ALREADY_RESOLVED', '本阶段动态事件已做过抉择');

      return evOutcome;
    });

    return {
      outcome,
      season: this.getSeasonView(userId, seasonId),
    };
  }

  private isMatchSandbox(match: DbMatch): boolean {
    if (match.away_team_type === 'custom_sandbox') return true;
    try {
      const live = JSON.parse(match.live_map_state_json) as Partial<LiveMapState>;
      return Boolean(live.sandbox);
    } catch {
      return false;
    }
  }

  private getStageMatches(seasonId: string, stageIndex: number): DbMatch[] {
    return this.db.sqlite
      .prepare('SELECT * FROM matches WHERE season_id = ? AND stage_index = ? ORDER BY created_at ASC')
      .all(seasonId, stageIndex) as unknown as DbMatch[];
  }

  private resolveClubDisplayName(clubId: string): string {
    const upper = clubId.toUpperCase();
    const cn = CN_CLUBS.find((c) => c.id.toUpperCase() === upper);
    if (cn) return cn.name;
    const intl = INTERNATIONAL_CLUBS.find((c) => c.id.toUpperCase() === upper);
    if (intl) return intl.name;
    return clubId;
  }

  private selectStageSemifinalOpponent(
    season: DbSeason,
    home: TeamRosterInput,
    stage: StageDefinition,
    isGrandFinal = false
  ) {
    const excludePlayerIds = new Set(home.players.map((p) => p.playerId));
    const stageSeed = `${season.seed}:s${stage.index}`;

    const candidates = stage.isInternational
      ? INTERNATIONAL_CLUBS.map((club, idx) => ({
          matchId: `intl-${club.id}`,
          roundLabel: isGrandFinal ? `${stage.name} · 总决赛 BO5` : `${stage.name} · 半决赛 BO3`,
          opponent: {
            awayTeamType: 'ai_club' as const,
            clubId: club.id,
            rosterSnapshot: buildAiTeamRoster(stageSeed, club.id, club.region, excludePlayerIds),
          },
          isElimination: idx % 2 === 1,
          isQualificationDecider: idx < 3,
          isGrandFinal,
        }))
      : buildCnLeagueRosterList(stageSeed, season.club_id, excludePlayerIds)
          .slice(0, 5)
          .map((opp, idx) => ({
            matchId: `cn-${opp.id}`,
            roundLabel: isGrandFinal ? `${stage.name} · 总决赛 BO5` : `${stage.name} · 半决赛 BO3`,
            opponent: {
              awayTeamType: 'ai_club' as const,
              clubId: opp.id,
              rosterSnapshot: opp,
            },
            isElimination: idx === 1 || idx === 3,
            isQualificationDecider: idx === 0 || idx === 2,
            isGrandFinal,
          }));

    return selectFeaturedMatch(home, candidates);
  }

  private resolvePendingGrandFinal(
    season: DbSeason,
    excludePlayerIds: ReadonlySet<string>
  ): { opportunity: GrandFinalOpportunity; semiMatch: DbMatch } | null {
    if (season.status !== 'active') return null;
    const stage = SEASON_2027_STAGES[season.stage_index] ?? SEASON_2027_STAGES[0]!;
    const formalMatches = this.getStageMatches(season.id, season.stage_index).filter(
      (m) => !this.isMatchSandbox(m)
    );
    if (formalMatches.some((m) => m.best_of === 5)) {
      return null;
    }
    const semiMatch = formalMatches.find(
      (m) => m.best_of === 3 && m.status === 'completed' && m.score_home_maps > m.score_away_maps
    );
    if (!semiMatch) return null;

    const semiOppId =
      semiMatch.away_club_id ?? (JSON.parse(semiMatch.away_roster_json) as TeamRosterInput).id;
    const otherSemi = simulateOtherSemifinal(
      season.seed,
      stage.index,
      stage.isInternational,
      season.club_id,
      semiOppId,
      excludePlayerIds
    );

    return {
      semiMatch,
      opportunity: {
        stageIndex: stage.index,
        stageName: stage.name,
        semifinalOpponent: semiOppId,
        semifinalScoreHome: semiMatch.score_home_maps,
        semifinalScoreAway: semiMatch.score_away_maps,
        finalOpponentClubId: otherSemi.winnerClubId,
        finalOpponentName: this.resolveClubDisplayName(otherSemi.winnerClubId),
        finalOpponentRegion: otherSemi.winnerRegion,
      },
    };
  }

  private computePlayerMomentum(
    season: DbSeason,
    career: CareerProfile,
    roster: PlayerCard[]
  ): PlayerMomentumTag[] {
    if (roster.length === 0) return [];

    const latestCompleted = this.db.sqlite
      .prepare(
        "SELECT reviews_json FROM matches WHERE season_id = ? AND status = 'completed' ORDER BY updated_at DESC LIMIT 1"
      )
      .get(season.id) as { reviews_json: string } | undefined;

    const reviews = latestCompleted ? (JSON.parse(latestCompleted.reviews_json) as MatchReviewSummary[]) : [];
    const lastReviewWithStats = [...reviews].reverse().find((r) => Array.isArray(r.playerStats) && r.playerStats.length > 0) ?? null;

    const homeBoxByPlayer = new Map<string, PlayerBoxScore>();
    if (lastReviewWithStats?.playerStats) {
      for (const stat of lastReviewWithStats.playerStats) {
        if (stat.side === 'home') {
          homeBoxByPlayer.set(stat.playerId, stat);
        }
      }
    }
    const mvpPlayerId =
      lastReviewWithStats?.mvpSide === 'home' ? (lastReviewWithStats.mvpPlayerId ?? null) : null;

    const seasonalBuffs = JSON.parse(season.seasonal_buffs_json) as Record<string, SeasonalPlayerBuff>;
    const tags: PlayerMomentumTag[] = [];

    for (const player of roster) {
      const box = homeBoxByPlayer.get(player.playerId);
      const isMvp = mvpPlayerId !== null && mvpPlayerId === player.playerId;
      if (isMvp || (box && box.kills >= 18)) {
        tags.push({
          playerId: player.playerId,
          label: '手感火热',
          tone: 'hot',
          detail: isMvp && box
            ? `上场荣膺单图 MVP（${box.kills}/${box.deaths}/${box.assists}），枪感拉满`
            : `上场轰下 ${box?.kills ?? 18} 杀，火力处于峰值`,
        });
        continue;
      }

      const fam = career.familiarity[player.playerId] ?? 0;
      if (fam >= 25) {
        tags.push({
          playerId: player.playerId,
          label: '老部下默契',
          tone: 'reunion',
          detail: `教练熟悉度 ${Math.round(fam)}，残局与战术执行响应极佳`,
        });
        continue;
      }

      const buff = seasonalBuffs[player.playerId];
      if (
        buff &&
        (buff.trainedCount > 0 ||
          buff.aimBonus > 0 ||
          buff.synBonus > 0 ||
          buff.senBonus > 0 ||
          (Array.isArray(buff.extraAgents) && buff.extraAgents.length > 0))
      ) {
        tags.push({
          playerId: player.playerId,
          label: '特训提速',
          tone: 'calm',
          detail: '本赛季已完成专项特训，个人与体系适配度持续提升',
        });
        continue;
      }

      if (fam < 8 && (player.region !== 'CN' || season.stage_index > 0)) {
        tags.push({
          playerId: player.playerId,
          label: '新援磨合',
          tone: 'new',
          detail: '初入体系尚在磨合期，上场积累熟悉度可解锁默契加成',
        });
      }
    }

    return tags;
  }

  createStageMatch(
    userId: string,
    seasonId: string,
    options: { isGrandFinal?: boolean; customAwayRef?: AwayTeamRef } = {}
  ) {
    const validatedCustomAway = options.customAwayRef !== undefined ? sanitizeCustomAwayRef(options.customAwayRef) : undefined;

    let matchId = '';
    try {
      matchId = this.db.transaction(() => {
        const season = this.getOwnedSeason(userId, seasonId);
        if (season.status !== 'active') throw new HttpError(409, 'SEASON_NOT_ACTIVE', '当前赛年未处于进行状态');

        const existingOpen = this.db.sqlite
          .prepare("SELECT id FROM matches WHERE season_id = ? AND stage_index = ? AND status != 'completed'")
          .get(season.id, season.stage_index) as { id: string } | undefined;
        if (existingOpen) {
          return existingOpen.id;
        }

        const career = this.loadCareer(userId);
        const home = this.buildHomeRosterInput(season, career);
        const stage = SEASON_2027_STAGES[season.stage_index] ?? SEASON_2027_STAGES[0]!;
        const activeMaps = JSON.parse(season.active_maps_json) as MapId[];
        const excludePlayerIds = new Set(home.players.map((p) => p.playerId));
        const pendingGf = validatedCustomAway ? null : this.resolvePendingGrandFinal(season, excludePlayerIds);
        const isGrandFinal = Boolean(options.isGrandFinal || pendingGf);

        let awayRef: AwayTeamRef;
        if (validatedCustomAway) {
          awayRef = validatedCustomAway;
        } else if (pendingGf) {
          const gfOpp = pendingGf.opportunity;
          awayRef = {
            awayTeamType: 'ai_club',
            clubId: gfOpp.finalOpponentClubId,
            rosterSnapshot: buildAiTeamRoster(
              `${season.seed}:s${stage.index}`,
              gfOpp.finalOpponentClubId,
              gfOpp.finalOpponentRegion,
              excludePlayerIds
            ),
          };
        } else {
          awayRef = this.selectStageSemifinalOpponent(season, home, stage, isGrandFinal).opponent;
        }

        const bestOf: 3 | 5 = isGrandFinal ? 5 : 3;
        const vetoState = createMapVeto(activeMaps, bestOf, 'A');
        const id = `mat_${crypto.randomUUID()}`;
        const now = new Date().toISOString();

        const initLive: LiveMapState = {
          completedRounds: 0,
          scoreHome: 0,
          scoreAway: 0,
          matchOver: false,
          homeTimeoutsLeft: 2,
          awayTimeoutsLeft: 2,
          homeOtTimeoutUsed: false,
          timeoutBurstRoundsLeft: 0,
          pendingEconomyDirective: 'normal',
          adjustments: [],
          halftimeAppliedMaps: [],
          sandbox: awayRef.awayTeamType === 'custom_sandbox',
        };

        this.db.sqlite
          .prepare(
            `INSERT INTO matches (
               id, season_id, stage_index, best_of, status,
               away_team_type, away_club_id, away_snapshot_user_id, away_roster_json,
               veto_state_json, series_maps_json, current_map_index,
               score_home_maps, score_away_maps, map_prep_json, live_map_state_json, reviews_json,
               revision, created_at, updated_at
             ) VALUES (?, ?, ?, ?, 'veto', ?, ?, ?, ?, ?, '[]', 0, 0, 0, '[]', ?, '[]', 1, ?, ?)`
          )
          .run(
            id,
            season.id,
            season.stage_index,
            bestOf,
            awayRef.awayTeamType,
            awayRef.clubId ?? null,
            awayRef.snapshotUserId ?? null,
            JSON.stringify(awayRef.rosterSnapshot),
            JSON.stringify(vetoState),
            JSON.stringify(initLive),
            now,
            now
          );

        return id;
      });
    } catch (err) {
      if (isSqliteConstraintError(err)) {
        const existingOpen = this.db.sqlite
          .prepare("SELECT id FROM matches WHERE season_id = ? AND status != 'completed' ORDER BY created_at DESC LIMIT 1")
          .get(seasonId) as { id: string } | undefined;
        if (existingOpen) return this.getMatchView(userId, existingOpen.id);
        throw new HttpError(409, 'MATCH_ALREADY_OPEN', '当前阶段已有进行中的比赛');
      }
      throw err;
    }

    return this.getMatchView(userId, matchId);
  }

  private getOwnedMatch(userId: string, matchId: string): { match: DbMatch; season: DbSeason } {
    const match = this.db.sqlite.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as unknown as DbMatch | undefined;
    if (!match) throw new HttpError(404, 'MATCH_NOT_FOUND', '未找到比赛记录');
    const season = this.getOwnedSeason(userId, match.season_id);
    return { match, season };
  }

  submitVetoStep(userId: string, matchId: string, input: { mapId?: MapId; side?: Side }) {
    if (!isPlainObject(input)) {
      throw new HttpError(400, 'INVALID_VETO_INPUT', 'BP 参数格式非法');
    }
    if (input.mapId !== undefined && !isValidMapId(input.mapId)) {
      throw new HttpError(400, 'INVALID_MAP_ID', `无效地图 ID：${String(input.mapId)}`);
    }
    if (input.side !== undefined && !isValidSide(input.side)) {
      throw new HttpError(400, 'INVALID_SIDE', '选边必须为 attack 或 defense');
    }

    const cleanInput: { mapId?: MapId; side?: Side } = {
      mapId: input.mapId,
      side: input.side,
    };

    this.db.transaction(() => {
      const { match, season } = this.getOwnedMatch(userId, matchId);
      if (match.status !== 'veto') throw new HttpError(409, 'NOT_IN_VETO', '当前比赛不在地图 BP 阶段');

      const career = this.loadCareer(userId);
      const home = this.buildHomeRosterInput(season, career);
      const away = JSON.parse(match.away_roster_json) as TeamRosterInput;
      const veto = JSON.parse(match.veto_state_json) as MapVetoState;

      try {
        if (getCurrentActorTeam(veto) === 'home') {
          applyVetoDecision(veto, cleanInput, home, away);
        }
        while (!veto.done && getCurrentActorTeam(veto) === 'away') {
          applyVetoDecision(veto, {}, home, away);
        }
      } catch (err) {
        throw new HttpError(400, 'INVALID_VETO_DECISION', err instanceof Error ? err.message : '非法地图 BP 操作');
      }

      let status: DbMatch['status'] = 'veto';
      let seriesMaps: VetoMatchMap[] = [];
      let mapPreps: MapPrepEntry[] = [];

      if (veto.done) {
        status = 'prep';
        seriesMaps = finalizeVetoMaps(veto);
        const homeBaseP = home.tacticPriorities ?? DEFAULT_PRIORITIES;
        const awayBaseP = away.tacticPriorities ?? DEFAULT_PRIORITIES;
        mapPreps = seriesMaps.map((sm) => {
          const homeComp = recommendAgents(home.players, sm.mapId, home.seasonalBuffs);
          const awayComp = recommendAgents(away.players, sm.mapId, away.seasonalBuffs);
          return {
            mapId: sm.mapId,
            homeInitialSide: sm.homeInitialSide,
            homeAgents: homeComp.agents,
            awayAgents: awayComp.agents,
            homePriorities: { attack: [...homeBaseP.attack], defense: [...homeBaseP.defense] },
            awayPriorities: { attack: [...awayBaseP.attack], defense: [...awayBaseP.defense] },
            homeAgentFitDelta: homeComp.agentFitDelta,
            awayAgentFitDelta: awayComp.agentFitDelta,
          };
        });
      }

      const now = new Date().toISOString();
      const res = this.db.sqlite
        .prepare(
          `UPDATE matches
           SET status = ?, veto_state_json = ?, series_maps_json = ?, map_prep_json = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`
        )
        .run(status, JSON.stringify(veto), JSON.stringify(seriesMaps), JSON.stringify(mapPreps), now, match.id, match.revision);
      assertChanges(res.changes, 'MATCH_STATE_CHANGED', '地图 BP 状态冲突，请重试');
    });

    return this.getMatchView(userId, matchId);
  }

  updateMatchPrep(
    userId: string,
    matchId: string,
    input: {
      mapIndex?: number;
      agents?: [string, string, string, string, string];
      priorities?: TacticalPriorities;
      iglPlayerId?: string;
      resetRecommended?: boolean;
      startLive?: boolean;
    }
  ) {
    if (!isPlainObject(input)) {
      throw new HttpError(400, 'INVALID_PREP_INPUT', '赛前备战参数非法');
    }

    const validatedAgents = input.agents !== undefined ? assertValidAgents(input.agents) : undefined;
    const validatedPriorities = input.priorities !== undefined ? assertValidPriorities(input.priorities) : undefined;
    if (input.mapIndex !== undefined && (typeof input.mapIndex !== 'number' || !Number.isInteger(input.mapIndex) || input.mapIndex < 0)) {
      throw new HttpError(400, 'INVALID_MAP_INDEX', '无效地图序号');
    }
    if (input.iglPlayerId !== undefined && typeof input.iglPlayerId !== 'string') {
      throw new HttpError(400, 'INVALID_IGL', 'IGL 选手 ID 格式非法');
    }

    this.db.transaction(() => {
      const { match, season } = this.getOwnedMatch(userId, matchId);
      if (match.status !== 'prep') throw new HttpError(409, 'NOT_IN_PREP', '当前比赛不在赛前备战阶段');

      const career = this.loadCareer(userId);
      const home = this.buildHomeRosterInput(season, career);
      const preps = JSON.parse(match.map_prep_json) as MapPrepEntry[];

      if (input.iglPlayerId !== undefined && !home.players.some((p) => p.playerId === input.iglPlayerId)) {
        throw new HttpError(400, 'INVALID_IGL', '指定的指挥位选手不在当前阵容中');
      }

      if (input.mapIndex !== undefined) {
        const entry = preps[input.mapIndex];
        if (!entry) throw new HttpError(400, 'INVALID_MAP_INDEX', '无效地图序号');
        if (input.resetRecommended) {
          const comp = recommendAgents(home.players, entry.mapId, home.seasonalBuffs);
          entry.homeAgents = comp.agents;
          entry.homeAgentFitDelta = comp.agentFitDelta;
        } else if (validatedAgents) {
          const comp = evaluateComposition(home.players, validatedAgents, entry.mapId, home.seasonalBuffs);
          entry.homeAgents = comp.agents;
          entry.homeAgentFitDelta = comp.agentFitDelta;
        }
        if (validatedPriorities) {
          entry.homePriorities = {
            attack: [...validatedPriorities.attack],
            defense: [...validatedPriorities.defense],
          };
        }
      } else if (input.resetRecommended) {
        for (const entry of preps) {
          const comp = recommendAgents(home.players, entry.mapId, home.seasonalBuffs);
          entry.homeAgents = comp.agents;
          entry.homeAgentFitDelta = comp.agentFitDelta;
        }
      }

      const now = new Date().toISOString();
      const nextStatus: DbMatch['status'] = input.startLive ? 'live' : 'prep';
      if (input.iglPlayerId) {
        const sRes = this.db.sqlite
          .prepare('UPDATE seasons SET igl_player_id = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
          .run(input.iglPlayerId, now, season.id, season.revision);
        assertChanges(sRes.changes, 'SEASON_CONFLICT', '赛年状态并发冲突，请重试');
      }
      const mRes = this.db.sqlite
        .prepare('UPDATE matches SET status = ?, map_prep_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
        .run(nextStatus, JSON.stringify(preps), now, match.id, match.revision);
      assertChanges(mRes.changes, 'MATCH_STATE_CHANGED', '比赛备战状态冲突，请重试');
    });

    return this.getMatchView(userId, matchId);
  }

  private buildSpatialConfig(match: DbMatch, season: DbSeason, career: CareerProfile, prep: MapPrepEntry): SpatialMatchConfig {
    const home = this.buildHomeRosterInput(season, career);
    const away = JSON.parse(match.away_roster_json) as TeamRosterInput;
    return {
      seed: `${season.seed}:${match.id}:m${match.current_map_index}`,
      mapId: prep.mapId,
      home,
      away,
      homeInitialSide: prep.homeInitialSide,
      homeAgents: prep.homeAgents,
      awayAgents: prep.awayAgents,
      homePriorities: prep.homePriorities,
      awayPriorities: prep.awayPriorities,
      homeAgentFitDelta: prep.homeAgentFitDelta,
      awayAgentFitDelta: prep.awayAgentFitDelta,
    };
  }

  async callMatchTimeout(
    userId: string,
    matchId: string,
    input: { priorities?: TacticalPriorities; economyDirective?: EconomyDirective; iglPlayerId?: string }
  ) {
    if (!isPlainObject(input)) {
      throw new HttpError(400, 'INVALID_TIMEOUT_INPUT', '战术暂停参数非法');
    }
    const validatedPriorities = input.priorities !== undefined ? assertValidPriorities(input.priorities) : undefined;
    if (input.economyDirective !== undefined && !isValidEconomyDirective(input.economyDirective)) {
      throw new HttpError(400, 'INVALID_ECONOMY_DIRECTIVE', '经济指令必须为 normal、force 或 save');
    }
    if (input.iglPlayerId !== undefined && typeof input.iglPlayerId !== 'string') {
      throw new HttpError(400, 'INVALID_IGL', 'IGL 选手 ID 格式非法');
    }

    return this.withMatchLock(matchId, () => {
      this.db.transaction(() => {
        const { match, season } = this.getOwnedMatch(userId, matchId);
        if (match.status !== 'live') throw new HttpError(409, 'NOT_LIVE', '当前比赛未在进行中');

        if (input.iglPlayerId !== undefined) {
          const roster = JSON.parse(season.roster_json) as PlayerCard[];
          if (!roster.some((p) => p.playerId === input.iglPlayerId)) {
            throw new HttpError(400, 'INVALID_IGL', '指定的指挥位选手不在当前阵容中');
          }
        }

        const live = JSON.parse(match.live_map_state_json) as LiveMapState;
        if (live.matchOver) throw new HttpError(409, 'MAP_OVER', '本图已结束');
        const inOt = live.completedRounds >= 24;
        if (inOt ? live.homeOtTimeoutUsed : live.homeTimeoutsLeft <= 0) {
          throw new HttpError(409, 'NO_TIMEOUTS_LEFT', '本阶段可用战术暂停次数已用尽');
        }

        if (inOt) live.homeOtTimeoutUsed = true;
        else live.homeTimeoutsLeft--;
        live.timeoutBurstRoundsLeft = 3;
        if (input.economyDirective) live.pendingEconomyDirective = input.economyDirective;

        live.adjustments.push({
          afterRound: live.completedRounds,
          kind: 'timeout',
          adjustment: {
            priorities: validatedPriorities,
            economyDirective: input.economyDirective,
            iglPlayerId: input.iglPlayerId,
          },
        });

        const preps = JSON.parse(match.map_prep_json) as MapPrepEntry[];
        if (validatedPriorities && preps[match.current_map_index]) {
          preps[match.current_map_index]!.homePriorities = {
            attack: [...validatedPriorities.attack],
            defense: [...validatedPriorities.defense],
          };
        }

        const now = new Date().toISOString();
        const res = this.db.sqlite
          .prepare('UPDATE matches SET map_prep_json = ?, live_map_state_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
          .run(JSON.stringify(preps), JSON.stringify(live), now, match.id, match.revision);
        assertChanges(res.changes, 'MATCH_STATE_CHANGED', '比赛状态已变化，请重试');
      });

      return {
        ok: true,
        match: this.getMatchView(userId, matchId),
      };
    });
  }

  async applyHalftime(
    userId: string,
    matchId: string,
    input: { priorities?: TacticalPriorities; economyDirective?: EconomyDirective; iglPlayerId?: string }
  ) {
    if (!isPlainObject(input)) {
      throw new HttpError(400, 'INVALID_HALFTIME_INPUT', '中场调整参数非法');
    }
    const validatedPriorities = input.priorities !== undefined ? assertValidPriorities(input.priorities) : undefined;
    if (input.economyDirective !== undefined && !isValidEconomyDirective(input.economyDirective)) {
      throw new HttpError(400, 'INVALID_ECONOMY_DIRECTIVE', '经济指令必须为 normal、force 或 save');
    }
    if (input.iglPlayerId !== undefined && typeof input.iglPlayerId !== 'string') {
      throw new HttpError(400, 'INVALID_IGL', 'IGL 选手 ID 格式非法');
    }

    return this.withMatchLock(matchId, () => {
      this.db.transaction(() => {
        const { match, season } = this.getOwnedMatch(userId, matchId);
        if (match.status !== 'live') throw new HttpError(409, 'NOT_LIVE', '当前比赛未在进行中');

        if (input.iglPlayerId !== undefined) {
          const roster = JSON.parse(season.roster_json) as PlayerCard[];
          if (!roster.some((p) => p.playerId === input.iglPlayerId)) {
            throw new HttpError(400, 'INVALID_IGL', '指定的指挥位选手不在当前阵容中');
          }
        }

        const live = JSON.parse(match.live_map_state_json) as LiveMapState;
        if (live.completedRounds !== 12) {
          throw new HttpError(409, 'NOT_HALFTIME', '仅在第 12 回合结束的中场窗口可免费调整');
        }

        const appliedMaps = Array.isArray(live.halftimeAppliedMaps) ? live.halftimeAppliedMaps : [];
        if (appliedMaps.includes(match.current_map_index)) {
          throw new HttpError(409, 'HALFTIME_ALREADY_APPLIED', '本图已完成中场调整，每张图仅限一次');
        }
        appliedMaps.push(match.current_map_index);
        live.halftimeAppliedMaps = appliedMaps;

        if (input.economyDirective) live.pendingEconomyDirective = input.economyDirective;

        live.adjustments.push({
          afterRound: 12,
          kind: 'halftime',
          adjustment: {
            priorities: validatedPriorities,
            economyDirective: input.economyDirective,
            iglPlayerId: input.iglPlayerId,
          },
        });
        const preps = JSON.parse(match.map_prep_json) as MapPrepEntry[];
        if (validatedPriorities && preps[match.current_map_index]) {
          preps[match.current_map_index]!.homePriorities = {
            attack: [...validatedPriorities.attack],
            defense: [...validatedPriorities.defense],
          };
        }
        const now = new Date().toISOString();
        const res = this.db.sqlite
          .prepare('UPDATE matches SET map_prep_json = ?, live_map_state_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
          .run(JSON.stringify(preps), JSON.stringify(live), now, match.id, match.revision);
        assertChanges(res.changes, 'MATCH_STATE_CHANGED', '比赛状态已变化，请重试');
      });

      return { ok: true, match: this.getMatchView(userId, matchId) };
    });
  }

  async advanceMatch(userId: string, matchId: string, mode: 'step' | 'simulate_rest') {
    return this.withMatchLock(matchId, async () => {
      const { match, season } = this.getOwnedMatch(userId, matchId);
      if (match.status !== 'live') throw new HttpError(409, 'NOT_LIVE', '当前比赛未进入直播阶段');

      const career = this.loadCareer(userId);
      const preps = JSON.parse(match.map_prep_json) as MapPrepEntry[];
      const live = JSON.parse(match.live_map_state_json) as LiveMapState;
      const currentPrep = preps[match.current_map_index];
      if (!currentPrep) throw new HttpError(400, 'MISSING_MAP_PREP', '缺少当前地图备战信息');

      const expectedPriorRounds = live.completedRounds;
      const expectedMapIndex = match.current_map_index;
      const expectedMatchRevision = match.revision;

      const config = this.buildSpatialConfig(match, season, career, currentPrep);
      const workerRes = await this.workers.run({
        mode,
        sessionKey: `${match.id}:m${match.current_map_index}`,
        config,
        expectedPriorRounds,
        adjustments: live.adjustments,
      });

      const newRounds = workerRes.newRounds ?? [];
      const now = new Date().toISOString();

      let mapSettlement: ReturnType<typeof settleMapProgression> = null;
      let mapReview: MatchReviewSummary | null = null;
      let stageSettlement: StageSettlementSummary | null = null;
      let grandFinalUnlocked: GrandFinalOpportunity | null = null;
      let seriesCompleted = false;

      this.db.transaction(() => {
        // Re-read authoritative state inside transaction to guarantee zero TOCTOU race!
        const { match: freshMatch, season: freshSeason } = this.getOwnedMatch(userId, matchId);
        const { career: freshCareer, revision: freshCareerRev } = this.loadCareerRow(userId);
        const freshLive = JSON.parse(freshMatch.live_map_state_json) as LiveMapState;
        const freshPreps = JSON.parse(freshMatch.map_prep_json) as MapPrepEntry[];
        const freshCurrentPrep = freshPreps[freshMatch.current_map_index];

        if (
          freshMatch.status !== 'live' ||
          freshMatch.current_map_index !== expectedMapIndex ||
          freshMatch.revision !== expectedMatchRevision ||
          freshLive.completedRounds !== expectedPriorRounds ||
          !freshCurrentPrep
        ) {
          throw new HttpError(409, 'MATCH_STATE_CHANGED', '比赛状态已被其他请求推进，请刷新后重试');
        }

        // Persist every newly computed RoundFrame AND lightweight summary_json for O(1) match view loads
        const insertRound = this.db.sqlite.prepare(
          `INSERT OR REPLACE INTO match_rounds (id, match_id, map_index, round_number, frame_json, summary_json, event_count, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const frame of newRounds) {
          const { events, ...light } = frame;
          const summaryJson = JSON.stringify({ ...light, eventCount: events.length });
          insertRound.run(
            `${freshMatch.id}:${freshMatch.current_map_index}:${frame.round}`,
            freshMatch.id,
            freshMatch.current_map_index,
            frame.round,
            JSON.stringify(frame),
            summaryJson,
            events.length,
            now
          );
        }

        freshLive.completedRounds += newRounds.length;
        freshLive.scoreHome = workerRes.scoreHome ?? freshLive.scoreHome;
        freshLive.scoreAway = workerRes.scoreAway ?? freshLive.scoreAway;
        freshLive.matchOver = Boolean(workerRes.matchOver);
        freshLive.homeTimeoutsLeft = workerRes.homeTimeoutsLeft ?? freshLive.homeTimeoutsLeft;
        freshLive.awayTimeoutsLeft = workerRes.awayTimeoutsLeft ?? freshLive.awayTimeoutsLeft;
        freshLive.homeOtTimeoutUsed = Boolean(workerRes.homeOtTimeoutUsed);
        freshLive.timeoutBurstRoundsLeft = workerRes.timeoutBurstRoundsLeft ?? 0;
        freshLive.pendingEconomyDirective = 'normal';

        let scoreHomeMaps = freshMatch.score_home_maps;
        let scoreAwayMaps = freshMatch.score_away_maps;
        let nextMapIdx = freshMatch.current_map_index;
        let nextStatus: DbMatch['status'] = freshMatch.status;
        const reviews = JSON.parse(freshMatch.reviews_json) as MatchReviewSummary[];
        const isSandbox = freshMatch.away_team_type === 'custom_sandbox' || Boolean(freshLive.sandbox);

        if (freshLive.matchOver) {
          const roundRows = this.db.sqlite
            .prepare('SELECT frame_json FROM match_rounds WHERE match_id = ? AND map_index = ? ORDER BY round_number ASC')
            .all(freshMatch.id, freshMatch.current_map_index) as Array<{ frame_json: string }>;
          const allMapRounds = roundRows.map((r) => JSON.parse(r.frame_json) as RoundFrame);

          const home = this.buildHomeRosterInput(freshSeason, freshCareer);
          const away = JSON.parse(freshMatch.away_roster_json) as TeamRosterInput;
          const mapLineup = JSON.parse(freshSeason.map_lineup_json) as Record<MapId, number>;

          if (!isSandbox) {
            const planned = evaluateFivePillars(home, away, {
              mapId: freshCurrentPrep.mapId,
              homeSide: freshCurrentPrep.homeInitialSide,
              homeAgents: freshCurrentPrep.homeAgents,
              awayAgents: freshCurrentPrep.awayAgents,
            }).expectedRoundWinRate;
            const standard = evaluateFivePillars(
              { ...home, mapKnowledge: defaultMapScores(50) },
              away,
              { mapId: freshCurrentPrep.mapId, homeSide: freshCurrentPrep.homeInitialSide }
            ).expectedRoundWinRate;

            mapSettlement = settleMapProgression(freshCareer, {
              ledgerId: `${freshSeason.id}:${freshMatch.id}:m${freshMatch.current_map_index}`,
              mapId: freshCurrentPrep.mapId,
              rounds: allMapRounds,
              players: home.players,
              mapLineup,
              team: home.team,
              plannedExpected: planned,
              standardExpected: standard,
            });
          }

          const veto = JSON.parse(freshMatch.veto_state_json) as MapVetoState;
          const prepRow = this.db.sqlite
            .prepare('SELECT attributions_json FROM stage_preps WHERE season_id = ? AND stage_index = ?')
            .get(freshSeason.id, freshSeason.stage_index) as { attributions_json: string } | undefined;
          const preAttrs: DecisionAttribution[] = [
            ...(prepRow ? (JSON.parse(prepRow.attributions_json) as DecisionAttribution[]) : []),
            ...veto.attributions,
          ];
          mapReview = buildMapReview(freshCurrentPrep.mapId, allMapRounds, preAttrs);
          reviews.push(mapReview);

          if (freshLive.scoreHome > freshLive.scoreAway) scoreHomeMaps++;
          else scoreAwayMaps++;

          if (!isSandbox) {
            this.saveCareer(userId, freshCareer, freshCareerRev);
            const sRes = this.db.sqlite
              .prepare('UPDATE seasons SET team_stats_json = ?, map_lineup_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
              .run(JSON.stringify(home.team), JSON.stringify(mapLineup), now, freshSeason.id, freshSeason.revision);
            assertChanges(sRes.changes, 'SEASON_CONFLICT', '赛年状态并发冲突，请重试');
          }

          const mapsNeeded = (freshMatch.best_of + 1) / 2;
          if (scoreHomeMaps >= mapsNeeded || scoreAwayMaps >= mapsNeeded) {
            nextStatus = 'completed';
            seriesCompleted = true;

            // Clear one-match buffs after the match completes!
            this.db.sqlite
              .prepare(
                `UPDATE stage_preps
                 SET next_match_buffs_json = '{}', preference_revealed = 0, revision = revision + 1, updated_at = ?
                 WHERE season_id = ? AND stage_index = ?`
              )
              .run(now, freshSeason.id, freshSeason.stage_index);

            if (!isSandbox) {
              const excludePlayerIds = new Set(home.players.map((p) => p.playerId));
              const awayClubId = freshMatch.away_club_id ?? away.id;
              const stage = SEASON_2027_STAGES[freshSeason.stage_index] ?? SEASON_2027_STAGES[0]!;

              if (freshMatch.best_of === 3 && scoreHomeMaps > scoreAwayMaps) {
                const otherSemi = simulateOtherSemifinal(
                  freshSeason.seed,
                  stage.index,
                  stage.isInternational,
                  freshSeason.club_id,
                  awayClubId,
                  excludePlayerIds
                );
                grandFinalUnlocked = {
                  stageIndex: stage.index,
                  stageName: stage.name,
                  semifinalOpponent: awayClubId,
                  semifinalScoreHome: scoreHomeMaps,
                  semifinalScoreAway: scoreAwayMaps,
                  finalOpponentClubId: otherSemi.winnerClubId,
                  finalOpponentName: this.resolveClubDisplayName(otherSemi.winnerClubId),
                  finalOpponentRegion: otherSemi.winnerRegion,
                };
              } else {
                const updatedSeason = this.getOwnedSeason(userId, freshSeason.id);
                const { career: updatedCareer, revision: updatedCareerRev } = this.loadCareerRow(userId);
                stageSettlement = this.settleStageAfterMatch(
                  userId,
                  updatedSeason,
                  updatedCareer,
                  updatedCareerRev,
                  {
                    bestOf: freshMatch.best_of,
                    seriesScoreHome: scoreHomeMaps,
                    seriesScoreAway: scoreAwayMaps,
                    awayClubId,
                    excludePlayerIds,
                    now,
                  }
                );
              }
            }
          } else {
            nextMapIdx++;
            freshLive.completedRounds = 0;
            freshLive.scoreHome = 0;
            freshLive.scoreAway = 0;
            freshLive.matchOver = false;
            freshLive.homeTimeoutsLeft = 2;
            freshLive.awayTimeoutsLeft = 2;
            freshLive.homeOtTimeoutUsed = false;
            freshLive.timeoutBurstRoundsLeft = 0;
            freshLive.adjustments = [];
          }
        }

        const mRes = this.db.sqlite
          .prepare(
            `UPDATE matches
             SET status = ?, current_map_index = ?, score_home_maps = ?, score_away_maps = ?,
                 live_map_state_json = ?, reviews_json = ?, revision = revision + 1, updated_at = ?
             WHERE id = ? AND revision = ?`
          )
          .run(
            nextStatus,
            nextMapIdx,
            scoreHomeMaps,
            scoreAwayMaps,
            JSON.stringify(freshLive),
            JSON.stringify(reviews),
            now,
            freshMatch.id,
            freshMatch.revision
          );
        assertChanges(mRes.changes, 'MATCH_STATE_CHANGED', '比赛状态并发冲突，请刷新重试');
      });

      return {
        newRounds,
        workerElapsedMs: workerRes.elapsedMs ?? 0,
        mapSettlement,
        mapReview,
        stageSettlement,
        grandFinalUnlocked,
        seriesCompleted,
        match: this.getMatchView(userId, matchId),
      };
    });
  }

  private settleStageAfterMatch(
    userId: string,
    season: DbSeason,
    career: CareerProfile,
    careerRevision: number,
    input: {
      bestOf: number;
      seriesScoreHome: number;
      seriesScoreAway: number;
      awayClubId: string;
      excludePlayerIds: ReadonlySet<string>;
      now: string;
    }
  ): StageSettlementSummary {
    const { bestOf, seriesScoreHome, seriesScoreAway, awayClubId, excludePlayerIds, now } = input;
    const seriesWon = seriesScoreHome > seriesScoreAway;
    const stage = SEASON_2027_STAGES[season.stage_index]!;
    const roster = JSON.parse(season.roster_json) as PlayerCard[];
    const stageResults = JSON.parse(season.stage_results_json) as Array<Record<string, unknown>>;

    let rank: number;
    let pointsGain: number;
    if (bestOf === 5) {
      if (seriesWon) {
        rank = 1;
        pointsGain = 6;
      } else {
        rank = 2;
        pointsGain = 4;
      }
    } else {
      if (seriesScoreHome === 1 && seriesScoreAway === 2) {
        rank = 4;
        pointsGain = 1;
      } else {
        rank = 6;
        pointsGain = 0;
      }
    }

    const formalMatches = this.getStageMatches(season.id, stage.index).filter(
      (m) => !this.isMatchSandbox(m)
    );
    let bracket: StageBracketSummary;
    let runnerUpClubId: string | null = null;
    if (bestOf === 5) {
      const semiMatch = formalMatches.find((m) => m.best_of === 3 && m.status === 'completed');
      const semiOppId = semiMatch
        ? (semiMatch.away_club_id ?? (JSON.parse(semiMatch.away_roster_json) as TeamRosterInput).id)
        : awayClubId;
      bracket = buildStageBracketSummary({
        seed: season.seed,
        stageIndex: stage.index,
        playerClubId: season.club_id,
        semiOpponentClubId: semiOppId,
        semiScoreHome: semiMatch?.score_home_maps ?? 2,
        semiScoreAway: semiMatch?.score_away_maps ?? 0,
        finalOpponentClubId: awayClubId,
        finalScoreHome: seriesScoreHome,
        finalScoreAway: seriesScoreAway,
        playerStatus: 'completed',
        excludePlayerIds,
      });
      runnerUpClubId = seriesWon ? awayClubId : season.club_id;
    } else {
      bracket = buildStageBracketSummary({
        seed: season.seed,
        stageIndex: stage.index,
        playerClubId: season.club_id,
        semiOpponentClubId: awayClubId,
        semiScoreHome: seriesScoreHome,
        semiScoreAway: seriesScoreAway,
        playerStatus: 'completed',
        excludePlayerIds,
      });
      const finalNode = bracket.matches.find((m) => m.round === 'final');
      if (finalNode?.winner) {
        runnerUpClubId = finalNode.winner === finalNode.teamA ? finalNode.teamB : finalNode.teamA;
      }
    }
    const championClubId = bracket.champion;
    const nextPoints = season.championship_points + pointsGain;

    const prestigeDelta =
      settleStagePrestige(career, {
        ledgerId: `${season.id}:stage:${stage.index}`,
        year: season.year,
        stageIndex: stage.index,
        stageName: stage.name,
        rank,
        totalTeams: 12,
        participatingCardIds: roster.map((c) => c.cardId),
      }) ?? 0;
    const honorUnlocked = rank <= 3;

    let nextStageIdx = season.stage_index + 1;
    let nextStatus: DbSeason['status'] = season.status;
    let missedMastersCatchup = 0;
    let missedMastersSkipped: { stageName: string; catchupGranted: boolean } | null = null;
    let transferUnlocked = false;
    let transferRerollGranted = false;
    let scoutUnlocked = false;
    let activeMaps = JSON.parse(season.active_maps_json) as MapId[];
    let reinforcePackJson: string | null = season.reinforce_pack_json;
    let scoutPackJson: string | null = season.scout_pack_json ?? null;
    let transferRerollsLeft = season.transfer_rerolls_left ?? 0;
    let transferRerollCount = season.transfer_reroll_count ?? 0;
    const rosterExcludeIds = new Set(roster.map((c) => c.playerId));

    const nextStage = SEASON_2027_STAGES[nextStageIdx];
    if (nextStage?.isMasters && rank > 3) {
      missedMastersCatchup = 1;
      missedMastersSkipped = { stageName: nextStage.name, catchupGranted: true };
      if (nextStage.hasTransferAfter && nextStage.transferPackKind) {
        const pack = generateGlobalMixPack(
          `${season.seed}:transfer:${nextStage.index}`,
          nextStage.transferPackKind,
          nextStage.index,
          { excludePlayerIds: rosterExcludeIds, stageIndex: nextStage.index }
        );
        for (const c of pack.cards) career.unlockedCardIds.push(c.cardId);
        reinforcePackJson = JSON.stringify(pack);
        transferUnlocked = true;
        transferRerollsLeft = 0;
        transferRerollCount = 0;
      }
      nextStageIdx++;
    } else if (stage.hasTransferAfter && stage.transferPackKind) {
      const pack = generateGlobalMixPack(
        `${season.seed}:transfer:${stage.index}`,
        stage.transferPackKind,
        stage.index,
        { excludePlayerIds: rosterExcludeIds, stageIndex: stage.index }
      );
      for (const c of pack.cards) career.unlockedCardIds.push(c.cardId);
      reinforcePackJson = JSON.stringify(pack);
      transferUnlocked = true;
      transferRerollCount = 0;
      if (rank <= 2) {
        transferRerollsLeft = 1;
        transferRerollGranted = true;
      } else {
        transferRerollsLeft = 0;
      }
    }

    const seasonCompleted = nextStageIdx >= SEASON_2027_STAGES.length;
    // Unlock post-stage Scout 3-pick-1 mini-pack on qualifying regular/kickoff checkpoints
    // (never double-dip when a Masters Transfer Window already unlocked on the same settlement)
    if (!seasonCompleted && !transferUnlocked && stage.hasScoutAfter) {
      const pendingScout: PendingScoutPack = {
        stageIndex: stage.index,
        stageName: stage.name,
        focus: null,
        pack: null,
      };
      scoutPackJson = JSON.stringify(pendingScout);
      scoutUnlocked = true;
    }

    let mapRotation: { added: MapId[]; removed: MapId[] } | null = null;
    const landedStage = SEASON_2027_STAGES[nextStageIdx];
    if (landedStage && landedStage.mapRotationCount > 0) {
      const rot = rotateMapPool(`${season.seed}:s${landedStage.index}`, activeMaps, landedStage.mapRotationCount);
      activeMaps = rot.nextPool;
      if (rot.added.length > 0 || rot.removed.length > 0) {
        mapRotation = { added: rot.added, removed: rot.removed };
      }
    }

    stageResults.push({
      stageIndex: stage.index,
      stageName: stage.name,
      wonFeatured: seriesWon,
      seriesScoreHome,
      seriesScoreAway,
      rank,
      pointsGain,
      prestigeDelta,
      honorUnlocked,
      championClubId,
      runnerUpClubId,
      transferUnlocked,
      scoutUnlocked,
      mapRotation,
    });

    if (missedMastersSkipped && nextStage) {
      stageResults.push({
        stageIndex: nextStage.index,
        stageName: nextStage.name,
        qualified: false,
        catchupGranted: true,
      });
    }

    if (seasonCompleted) {
      nextStatus = 'completed';
      const ranks = stageResults.map((r) => Number(r.rank)).filter((n) => Number.isFinite(n) && n > 0);
      career.seasonHistory.push({
        year: season.year,
        clubId: season.club_id,
        status: 'completed',
        stagesCompleted: SEASON_2027_STAGES.length,
        bestRank: ranks.length ? Math.min(...ranks) : null,
        coachSnapshot: { ...career.coach },
        championshipPoints: nextPoints,
      });
    }

    this.saveCareer(userId, career, careerRevision);
    const sRes = this.db.sqlite
      .prepare(
        `UPDATE seasons
         SET status = ?, stage_index = ?, active_maps_json = ?, reinforce_pack_json = ?,
             scout_pack_json = ?, transfer_rerolls_left = ?, transfer_reroll_count = ?,
             championship_points = ?, stage_results_json = ?, missed_masters_catchup = ?,
             revision = revision + 1, updated_at = ?
         WHERE id = ? AND revision = ?`
      )
      .run(
        nextStatus,
        Math.min(nextStageIdx, SEASON_2027_STAGES.length - 1),
        JSON.stringify(activeMaps),
        reinforcePackJson,
        scoutPackJson,
        transferRerollsLeft,
        transferRerollCount,
        nextPoints,
        JSON.stringify(stageResults),
        missedMastersCatchup,
        now,
        season.id,
        season.revision
      );
    assertChanges(sRes.changes, 'SEASON_CONFLICT', '赛年结算并发冲突，请重试');

    if (nextStatus === 'active') {
      const refreshed = this.getOwnedSeason(userId, season.id);
      this.ensureStagePrep(refreshed, roster);
    }

    return {
      stageIndex: stage.index,
      stageName: stage.name,
      seriesWon,
      seriesScoreHome,
      seriesScoreAway,
      rank,
      pointsGain,
      totalChampionshipPoints: nextPoints,
      prestigeDelta,
      honorUnlocked,
      championClubId,
      nextStageName: landedStage ? landedStage.name : null,
      missedMastersSkipped,
      transferUnlocked,
      transferRerollGranted,
      scoutUnlocked,
      mapRotation,
      seasonCompleted,
    };
  }

  openScoutPack(userId: string, seasonId: string, focusRaw: string) {
    const focus: ScoutFocus = VALID_SCOUT_FOCUS.has(focusRaw) ? (focusRaw as ScoutFocus) : 'any';
    const txRes = this.db.transaction(() => {
      const season = this.getOwnedSeason(userId, seasonId);
      if (!season.scout_pack_json) {
        throw new HttpError(409, 'NO_SCOUT_PACK', '当前没有待开启的球探试训包');
      }
      const pending = JSON.parse(season.scout_pack_json) as PendingScoutPack;
      if (pending.pack) {
        return { pack: pending.pack, alreadyOpened: true };
      }

      const { career, revision: careerRev } = this.loadCareerRow(userId);
      const roster = JSON.parse(season.roster_json) as PlayerCard[];
      const excludeIds = new Set(roster.map((c) => c.playerId));
      const pack = generateScoutMiniPack(season.seed, pending.stageIndex, focus, excludeIds);

      for (const c of pack.cards) career.unlockedCardIds.push(c.cardId);
      const nextPending: PendingScoutPack = { ...pending, focus, pack };
      const now = new Date().toISOString();

      this.saveCareer(userId, career, careerRev);
      const res = this.db.sqlite
        .prepare('UPDATE seasons SET scout_pack_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
        .run(JSON.stringify(nextPending), now, season.id, season.revision);
      assertChanges(res.changes, 'SEASON_CONFLICT', '球探包状态冲突，请重试');

      return { pack, alreadyOpened: false };
    });

    return {
      pack: txRes.pack,
      season: this.getSeasonView(userId, seasonId),
    };
  }

  resolveScoutPack(userId: string, seasonId: string, input: { cardIds?: string[]; skip?: boolean; iglPlayerId?: string }) {
    const txRes = this.db.transaction(() => {
      const season = this.getOwnedSeason(userId, seasonId);
      if (!season.scout_pack_json) {
        throw new HttpError(409, 'NO_SCOUT_PACK', '当前没有待处理的球探试训包');
      }

      const currentRoster = JSON.parse(season.roster_json) as PlayerCard[];
      const pending = JSON.parse(season.scout_pack_json) as PendingScoutPack;
      const now = new Date().toISOString();

      if (input.skip || !input.cardIds?.length) {
        const res = this.db.sqlite
          .prepare('UPDATE seasons SET scout_pack_json = NULL, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
          .run(now, season.id, season.revision);
        assertChanges(res.changes, 'SEASON_CONFLICT', '球探包提交并发冲突，请重试');
        return { retainedCount: 5, swappedCount: 0, validation: validateRoster(currentRoster) };
      }

      if (!pending.pack) {
        throw new HttpError(409, 'SCOUT_NOT_OPENED', '请先撕开球探试训包后再签约');
      }

      const poolById = new Map<string, PlayerCard>([...currentRoster, ...pending.pack.cards].map((c) => [c.cardId, c]));
      const nextRoster = input.cardIds.map((id) => poolById.get(id)).filter(Boolean) as PlayerCard[];
      const validation = validateRoster(nextRoster);
      if (!validation.valid) {
        throw new HttpError(400, 'INVALID_SCOUT_ROSTER', validation.errors.join('；'));
      }

      const currentIds = new Set(currentRoster.map((c) => c.cardId));
      const retainedCount = nextRoster.filter((c) => currentIds.has(c.cardId)).length;
      const swappedCount = 5 - retainedCount;
      const maxSwaps = pending.pack.maxSwaps ?? PACK_MAX_SWAPS.scout;
      if (swappedCount > maxSwaps) {
        throw new HttpError(400, 'SCOUT_SWAP_LIMIT', `球探试训包最多签换 ${maxSwaps} 名选手（当前更换了 ${swappedCount} 人）`);
      }

      const keepRatio = retainedCount / 5;
      const teamStats = JSON.parse(season.team_stats_json) as TeamStats;
      const mapLineup = JSON.parse(season.map_lineup_json) as Record<MapId, number>;
      const tacticProfile = JSON.parse(season.tactical_profile_json) as TacticalProfile;

      if (swappedCount > 0) {
        teamStats.羁绊 = clamp(25 + (teamStats.羁绊 - 25) * keepRatio + validation.sameTeamPairs * 2);
        teamStats.熟练 = clamp(45 + (teamStats.熟练 - 45) * keepRatio);
        for (const m of MAP_IDS) {
          mapLineup[m] = clamp(50 + ((mapLineup[m] ?? 50) - 50) * keepRatio);
        }
        tacticProfile.attack = tacticProfile.attack.map((v) => clamp(50 + (v - 50) * keepRatio)) as [number, number, number, number, number];
        tacticProfile.defense = tacticProfile.defense.map((v) => clamp(50 + (v - 50) * keepRatio)) as [number, number, number, number, number];
      }

      const iglId =
        input.iglPlayerId && nextRoster.some((c) => c.playerId === input.iglPlayerId)
          ? input.iglPlayerId
          : (nextRoster.find((c) => c.playerId === season.igl_player_id)?.playerId ?? nextRoster[0]!.playerId);

      const res = this.db.sqlite
        .prepare(
          `UPDATE seasons
           SET roster_json = ?, team_stats_json = ?, map_lineup_json = ?, tactical_profile_json = ?,
               scout_pack_json = NULL, igl_player_id = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`
        )
        .run(
          JSON.stringify(nextRoster),
          JSON.stringify(teamStats),
          JSON.stringify(mapLineup),
          JSON.stringify(tacticProfile),
          iglId,
          now,
          season.id,
          season.revision
        );
      assertChanges(res.changes, 'SEASON_CONFLICT', '球探签约并发冲突，请重试');

      return { retainedCount, swappedCount, validation };
    });

    return {
      retainedCount: txRes.retainedCount,
      swappedCount: txRes.swappedCount,
      validation: txRes.validation,
      season: this.getSeasonView(userId, seasonId),
    };
  }

  rerollTransferPack(userId: string, seasonId: string) {
    const txRes = this.db.transaction(() => {
      const season = this.getOwnedSeason(userId, seasonId);
      if (!season.reinforce_pack_json) {
        throw new HttpError(409, 'NO_TRANSFER_WINDOW', '当前没有待处理的转会补强包');
      }
      if ((season.transfer_rerolls_left ?? 0) <= 0) {
        throw new HttpError(409, 'NO_REROLLS_LEFT', '本转会窗刷新机会已用完');
      }

      const { career, revision: careerRev } = this.loadCareerRow(userId);
      const currentRoster = JSON.parse(season.roster_json) as PlayerCard[];
      const oldPack = JSON.parse(season.reinforce_pack_json) as GeneratedPack;
      const nextRerollCount = (season.transfer_reroll_count ?? 0) + 1;
      const nextRerollsLeft = Math.max(0, (season.transfer_rerolls_left ?? 0) - 1);
      const kind = oldPack.kind === 'summit' ? 'summit' : 'enhanced';

      const freshPack = generateGlobalMixPack(
        `${season.seed}:transfer:${oldPack.packIndex}`,
        kind,
        oldPack.packIndex,
        {
          excludePlayerIds: new Set(currentRoster.map((c) => c.playerId)),
          stageIndex: oldPack.packIndex,
          rerollCount: nextRerollCount,
        }
      );

      for (const c of freshPack.cards) career.unlockedCardIds.push(c.cardId);
      const now = new Date().toISOString();

      this.saveCareer(userId, career, careerRev);
      const res = this.db.sqlite
        .prepare(
          `UPDATE seasons
           SET reinforce_pack_json = ?, transfer_rerolls_left = ?, transfer_reroll_count = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`
        )
        .run(
          JSON.stringify(freshPack),
          nextRerollsLeft,
          nextRerollCount,
          now,
          season.id,
          season.revision
        );
      assertChanges(res.changes, 'SEASON_CONFLICT', '转会池刷新并发冲突，请重试');

      return { pack: freshPack, transferRerollsLeft: nextRerollsLeft };
    });

    return {
      pack: txRes.pack,
      transferRerollsLeft: txRes.transferRerollsLeft,
      season: this.getSeasonView(userId, seasonId),
    };
  }

  confirmTransfer(userId: string, seasonId: string, input: { cardIds: string[]; iglPlayerId?: string }) {
    const txRes = this.db.transaction(() => {
      const season = this.getOwnedSeason(userId, seasonId);
      if (!season.reinforce_pack_json) {
        throw new HttpError(409, 'NO_TRANSFER_WINDOW', '当前没有待处理的转会补强包');
      }

      const currentRoster = JSON.parse(season.roster_json) as PlayerCard[];
      const pack = JSON.parse(season.reinforce_pack_json) as GeneratedPack;
      const poolById = new Map<string, PlayerCard>([...currentRoster, ...pack.cards].map((c) => [c.cardId, c]));

      const nextRoster = input.cardIds.map((id) => poolById.get(id)).filter(Boolean) as PlayerCard[];
      const validation = validateRoster(nextRoster);
      if (!validation.valid) {
        throw new HttpError(400, 'INVALID_TRANSFER_ROSTER', validation.errors.join('；'));
      }

      const currentIds = new Set(currentRoster.map((c) => c.cardId));
      const retainedCount = nextRoster.filter((c) => currentIds.has(c.cardId)).length;
      const swappedCount = 5 - retainedCount;
      const maxSwaps = pack.maxSwaps ?? PACK_MAX_SWAPS.enhanced;
      if (swappedCount > maxSwaps) {
        throw new HttpError(400, 'TRANSFER_SWAP_LIMIT', `单次转会窗最多更换 ${maxSwaps} 名选手（当前更换了 ${swappedCount} 人）`);
      }

      const keepRatio = retainedCount / 5;

      const teamStats = JSON.parse(season.team_stats_json) as TeamStats;
      const mapLineup = JSON.parse(season.map_lineup_json) as Record<MapId, number>;
      const tacticProfile = JSON.parse(season.tactical_profile_json) as TacticalProfile;

      if (swappedCount > 0) {
        teamStats.羁绊 = clamp(25 + (teamStats.羁绊 - 25) * keepRatio + validation.sameTeamPairs * 2);
        teamStats.熟练 = clamp(45 + (teamStats.熟练 - 45) * keepRatio);
        for (const m of MAP_IDS) {
          mapLineup[m] = clamp(50 + ((mapLineup[m] ?? 50) - 50) * keepRatio);
        }
        tacticProfile.attack = tacticProfile.attack.map((v) => clamp(50 + (v - 50) * keepRatio)) as [number, number, number, number, number];
        tacticProfile.defense = tacticProfile.defense.map((v) => clamp(50 + (v - 50) * keepRatio)) as [number, number, number, number, number];
      }

      const iglId =
        input.iglPlayerId && nextRoster.some((c) => c.playerId === input.iglPlayerId)
          ? input.iglPlayerId
          : (nextRoster.find((c) => c.playerId === season.igl_player_id)?.playerId ?? nextRoster[0]!.playerId);

      const now = new Date().toISOString();
      const res = this.db.sqlite
        .prepare(
          `UPDATE seasons
           SET roster_json = ?, team_stats_json = ?, map_lineup_json = ?, tactical_profile_json = ?,
               reinforce_pack_json = NULL, transfer_rerolls_left = 0, transfer_reroll_count = 0,
               igl_player_id = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`
        )
        .run(
          JSON.stringify(nextRoster),
          JSON.stringify(teamStats),
          JSON.stringify(mapLineup),
          JSON.stringify(tacticProfile),
          iglId,
          now,
          season.id,
          season.revision
        );
      assertChanges(res.changes, 'SEASON_CONFLICT', '转会提交并发冲突，请重试');

      return { retainedCount, swappedCount, validation };
    });

    return {
      retainedCount: txRes.retainedCount,
      swappedCount: txRes.swappedCount,
      validation: txRes.validation,
      season: this.getSeasonView(userId, seasonId),
    };
  }

  abandonSeason(userId: string, seasonId: string) {
    return this.db.transaction(() => {
      const season = this.getOwnedSeason(userId, seasonId);
      if (season.status === 'completed' || season.status === 'abandoned') {
        throw new HttpError(409, 'SEASON_ALREADY_ENDED', '该赛年已结束');
      }
      const { career, revision: careerRev } = this.loadCareerRow(userId);
      const stageResults = JSON.parse(season.stage_results_json) as Array<Record<string, unknown>>;
      const ranks = stageResults.map((r) => Number(r.rank)).filter((n) => Number.isFinite(n) && n > 0);
      const archived = archiveAbandonedSeason(career, {
        year: season.year,
        clubId: season.club_id,
        stagesCompleted: season.stage_index,
        bestRank: ranks.length ? Math.min(...ranks) : null,
        championshipPoints: season.championship_points,
      });
      const now = new Date().toISOString();

      this.saveCareer(userId, career, careerRev);
      const sRes = this.db.sqlite
        .prepare("UPDATE seasons SET status = 'abandoned', revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?")
        .run(now, season.id, season.revision);
      assertChanges(sRes.changes, 'SEASON_CONFLICT', '赛年状态并发冲突，请重试');

      return { archived, career };
    });
  }

  getMatchRoundFrame(userId: string, matchId: string, mapIndex: number, roundNumber: number): RoundFrame {
    this.getOwnedMatch(userId, matchId);
    const row = this.db.sqlite
      .prepare('SELECT frame_json FROM match_rounds WHERE match_id = ? AND map_index = ? AND round_number = ?')
      .get(matchId, mapIndex, roundNumber) as { frame_json: string } | undefined;
    if (!row) throw new HttpError(404, 'ROUND_NOT_FOUND', '未找到该回合回放数据');
    return JSON.parse(row.frame_json) as RoundFrame;
  }

  getSeasonView(userId: string, seasonId: string) {
    const season = this.getOwnedSeason(userId, seasonId);
    const career = this.loadCareer(userId);
    const roster = JSON.parse(season.roster_json) as PlayerCard[];
    const activeMaps = JSON.parse(season.active_maps_json) as MapId[];
    const prep = season.status === 'active' ? this.ensureStagePrep(season, roster) : null;
    const currentMatch = this.db.sqlite
      .prepare('SELECT id, status, best_of, score_home_maps, score_away_maps, away_club_id FROM matches WHERE season_id = ? AND stage_index = ? ORDER BY created_at DESC LIMIT 1')
      .get(season.id, season.stage_index);

    const homeInput = roster.length === 5 ? this.buildHomeRosterInput(season, career) : null;
    const excludePlayerIds = new Set(roster.map((p) => p.playerId));
    const stageResults = JSON.parse(season.stage_results_json) as Array<PlayerStageResultInput & Record<string, unknown>>;
    const completedStageCount = season.status === 'completed' ? SEASON_2027_STAGES.length : season.stage_index;
    const leagueStandings: LeagueStandingEntry[] = buildCnLeagueStandings(
      season.seed,
      season.club_id,
      stageResults,
      completedStageCount
    );

    const pendingGfInfo =
      season.status === 'active' && homeInput
        ? this.resolvePendingGrandFinal(season, excludePlayerIds)
        : null;
    const pendingGrandFinal: GrandFinalOpportunity | null = pendingGfInfo?.opportunity ?? null;

    let nextOpponentPreview: OpponentScoutingPreview | null = null;
    let stageBracket: StageBracketSummary | null = null;

    if (homeInput) {
      const perks = getPrestigeScoutingPerks(career.coach.声望);
      const currentStage = SEASON_2027_STAGES[season.stage_index] ?? SEASON_2027_STAGES[0]!;
      const stageMatches = this.getStageMatches(season.id, season.stage_index).filter(
        (m) => !this.isMatchSandbox(m)
      );
      const openFormalMatch = stageMatches.find((m) => m.status !== 'completed');

      if (season.status === 'active') {
        let previewRoster: TeamRosterInput;
        let previewBestOf: 3 | 5;
        let previewRoundLabel: string;

        if (openFormalMatch) {
          previewRoster = JSON.parse(openFormalMatch.away_roster_json) as TeamRosterInput;
          previewBestOf = openFormalMatch.best_of === 5 ? 5 : 3;
          previewRoundLabel =
            previewBestOf === 5
              ? `${currentStage.name} · 总决赛 BO5`
              : `${currentStage.name} · 半决赛 BO3`;
        } else if (pendingGrandFinal) {
          previewRoster = buildAiTeamRoster(
            `${season.seed}:s${currentStage.index}`,
            pendingGrandFinal.finalOpponentClubId,
            pendingGrandFinal.finalOpponentRegion,
            excludePlayerIds
          );
          previewBestOf = 5;
          previewRoundLabel = `${currentStage.name} · 总决赛 BO5`;
        } else {
          previewRoster = this.selectStageSemifinalOpponent(season, homeInput, currentStage).opponent.rosterSnapshot;
          previewBestOf = 3;
          previewRoundLabel = `${currentStage.name} · 半决赛 BO3`;
        }

        nextOpponentPreview = buildOpponentScouting(previewRoster, activeMaps, {
          roundLabel: previewRoundLabel,
          bestOf: previewBestOf,
          revealedMapCount: perks.revealedOpponentMaps,
          revealStarCondition: perks.revealOpponentStarCondition,
        });
      }

      const bracketStageIndex = Math.min(season.stage_index, SEASON_2027_STAGES.length - 1);
      const bracketStage = SEASON_2027_STAGES[bracketStageIndex] ?? SEASON_2027_STAGES[0]!;
      const bracketMatches =
        bracketStageIndex === season.stage_index
          ? stageMatches
          : this.getStageMatches(season.id, bracketStageIndex).filter((m) => !this.isMatchSandbox(m));
      const semiMatch = bracketMatches.find((m) => m.best_of === 3);
      const finalMatch = bracketMatches.find((m) => m.best_of === 5);

      const semiOpponentClubId = semiMatch
        ? (semiMatch.away_club_id ?? (JSON.parse(semiMatch.away_roster_json) as TeamRosterInput).id)
        : (() => {
            const featured = this.selectStageSemifinalOpponent(season, homeInput, bracketStage).opponent;
            return featured.clubId ?? featured.rosterSnapshot.id;
          })();

      let playerStatus: 'upcoming' | 'in_final' | 'completed' = 'upcoming';
      let semiScoreHome: number | null = null;
      let semiScoreAway: number | null = null;
      let finalOpponentClubId: string | null = null;
      let finalScoreHome: number | null = null;
      let finalScoreAway: number | null = null;

      if (finalMatch && finalMatch.status === 'completed') {
        playerStatus = 'completed';
        semiScoreHome = semiMatch?.score_home_maps ?? 2;
        semiScoreAway = semiMatch?.score_away_maps ?? 0;
        finalOpponentClubId =
          finalMatch.away_club_id ?? (JSON.parse(finalMatch.away_roster_json) as TeamRosterInput).id;
        finalScoreHome = finalMatch.score_home_maps;
        finalScoreAway = finalMatch.score_away_maps;
      } else if (
        semiMatch &&
        semiMatch.status === 'completed' &&
        semiMatch.score_home_maps < semiMatch.score_away_maps
      ) {
        playerStatus = 'completed';
        semiScoreHome = semiMatch.score_home_maps;
        semiScoreAway = semiMatch.score_away_maps;
      } else if (pendingGrandFinal || finalMatch) {
        playerStatus = 'in_final';
        semiScoreHome = semiMatch?.score_home_maps ?? 2;
        semiScoreAway = semiMatch?.score_away_maps ?? 0;
        finalOpponentClubId = finalMatch
          ? (finalMatch.away_club_id ?? (JSON.parse(finalMatch.away_roster_json) as TeamRosterInput).id)
          : (pendingGrandFinal?.finalOpponentClubId ?? null);
      }

      stageBracket = buildStageBracketSummary({
        seed: season.seed,
        stageIndex: bracketStageIndex,
        playerClubId: season.club_id,
        semiOpponentClubId,
        semiScoreHome,
        semiScoreAway,
        finalOpponentClubId,
        finalScoreHome,
        finalScoreAway,
        playerStatus,
        excludePlayerIds,
      });
    }

    const playerMomentum = this.computePlayerMomentum(season, career, roster);

    return {
      id: season.id,
      year: season.year,
      clubId: season.club_id,
      seed: season.seed,
      rulesVersion: season.rules_version,
      status: season.status,
      stageIndex: season.stage_index,
      stage: SEASON_2027_STAGES[season.stage_index] ?? SEASON_2027_STAGES[0],
      activeMaps,
      roster,
      rosterValidation: roster.length ? validateRoster(roster) : null,
      team: JSON.parse(season.team_stats_json),
      coach: career.coach,
      mapKnowledge:
        homeInput?.mapKnowledge ??
        computeEffectiveMapKnowledge(career.mapCoach, JSON.parse(season.map_lineup_json) as Record<MapId, number>),
      tacticalProfile: JSON.parse(season.tactical_profile_json),
      tacticPriorities: JSON.parse(season.tactic_priorities_json),
      seasonalBuffs: JSON.parse(season.seasonal_buffs_json),
      fivePillars: homeInput ? summarizeTeamFivePillars(homeInput, undefined, undefined, activeMaps) : null,
      starterPacks: season.status === 'drafting' ? JSON.parse(season.starter_packs_json) : undefined,
      draftLineupsByPack: season.status === 'drafting' ? JSON.parse(season.draft_lineups_by_pack_json) : undefined,
      reinforcePack: season.reinforce_pack_json ? JSON.parse(season.reinforce_pack_json) : null,
      pendingScoutPack: season.scout_pack_json ? (JSON.parse(season.scout_pack_json) as PendingScoutPack) : null,
      transferRerollsLeft: season.transfer_rerolls_left ?? 0,
      championshipPoints: season.championship_points,
      stageResults,
      missedMastersCatchup: season.missed_masters_catchup === 1,
      iglPlayerId: season.igl_player_id,
      stagePrep: prep
        ? {
            budgetTotal: prep.budget_total,
            pointsSpent: prep.points_spent,
            pointsRemaining: prep.budget_total - prep.points_spent,
            actions: JSON.parse(prep.actions_json),
            event: JSON.parse(prep.event_json),
            eventChoiceId: prep.event_choice_id,
            attributions: JSON.parse(prep.attributions_json),
          }
        : null,
      currentMatch: currentMatch ?? null,
      pendingGrandFinal,
      nextOpponentPreview,
      stageBracket,
      leagueStandings,
      playerMomentum,
    };
  }

  getMatchView(userId: string, matchId: string) {
    const { match, season } = this.getOwnedMatch(userId, matchId);
    const career = this.loadCareer(userId);
    const roundSummaries = this.db.sqlite
      .prepare(
        `SELECT map_index, round_number, summary_json, event_count,
                CASE WHEN summary_json IS NULL THEN frame_json ELSE NULL END AS legacy_frame_json
         FROM match_rounds
         WHERE match_id = ?
         ORDER BY map_index ASC, round_number ASC`
      )
      .all(match.id) as Array<{
      map_index: number;
      round_number: number;
      summary_json: string | null;
      event_count: number | null;
      legacy_frame_json: string | null;
    }>;

    const roundsByMap: Record<number, Array<Omit<RoundFrame, 'events'> & { eventCount: number }>> = {};
    for (const row of roundSummaries) {
      if (row.summary_json) {
        (roundsByMap[row.map_index] ??= []).push(
          JSON.parse(row.summary_json) as Omit<RoundFrame, 'events'> & { eventCount: number }
        );
      } else if (row.legacy_frame_json) {
        const f = JSON.parse(row.legacy_frame_json) as RoundFrame;
        const { events, ...light } = f;
        (roundsByMap[row.map_index] ??= []).push({ ...light, eventCount: row.event_count ?? events.length });
      }
    }

    const liveMapState = JSON.parse(match.live_map_state_json) as LiveMapState;
    const awayRoster = JSON.parse(match.away_roster_json) as TeamRosterInput;
    const activeMaps = JSON.parse(season.active_maps_json) as MapId[];
    const stage = SEASON_2027_STAGES[match.stage_index] ?? SEASON_2027_STAGES[0]!;
    const bestOf: 3 | 5 = match.best_of === 5 ? 5 : 3;
    const roundLabel = bestOf === 5 ? `${stage.name} · 总决赛 BO5` : `${stage.name} · 半决赛 BO3`;
    const perks = getPrestigeScoutingPerks(career.coach.声望);
    const scouting: OpponentScoutingPreview = buildOpponentScouting(awayRoster, activeMaps, {
      roundLabel,
      bestOf,
      revealedMapCount: perks.revealedOpponentMaps,
      revealStarCondition: perks.revealOpponentStarCondition,
    });

    return {
      id: match.id,
      seasonId: match.season_id,
      stageIndex: match.stage_index,
      bestOf: match.best_of,
      roundLabel,
      status: match.status,
      awayTeamType: match.away_team_type,
      isSandbox: match.away_team_type === 'custom_sandbox' || Boolean(liveMapState.sandbox),
      awayClubId: match.away_club_id,
      awayRoster,
      scouting,
      vetoState: JSON.parse(match.veto_state_json),
      seriesMaps: JSON.parse(match.series_maps_json),
      currentMapIndex: match.current_map_index,
      scoreHomeMaps: match.score_home_maps,
      scoreAwayMaps: match.score_away_maps,
      mapPreps: JSON.parse(match.map_prep_json),
      liveMapState,
      roundsByMap,
      reviews: JSON.parse(match.reviews_json),
    };
  }
}
