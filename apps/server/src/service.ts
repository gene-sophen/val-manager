import crypto from 'node:crypto';
import {
  ALL_AGENTS,
  clamp,
  CN_CLUBS,
  createRng,
  loadGlobalCatalog,
  MAP_IDS,
  MAPS_META,
  RULES_VERSION,
  type AwayTeamRef,
  type DecisionAttribution,
  type DynamicEventDef,
  type EconomyDirective,
  type MapId,
  type MatchReviewSummary,
  type PlayerCard,
  type RoundFrame,
  type SeasonalPlayerBuff,
  type Side,
  type StagePrepRequest,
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
  buildMapReview,
  computeEffectiveMapKnowledge,
  createMapVeto,
  drawActiveSevenMapPool,
  drawStageDynamicEvent,
  evaluateComposition,
  evaluateFivePillars,
  evaluateVeteranReunion,
  finalizeVetoMaps,
  generateGlobalMixPack,
  generateStarterThreePacks,
  getClubDefaultPriorities,
  getClubStartingProfile,
  getCurrentActorTeam,
  getPrestigeScoutingPerks,
  getStagePrepBudget,
  importLegacyV026Backup,
  recommendAgents,
  rotateMapPool,
  SEASON_2027_STAGES,
  selectFeaturedMatch,
  settleMapProgression,
  settleStagePrestige,
  STAGE_PREP_CATALOG,
  summarizeTeamFivePillars,
  validateRoster,
  type CareerProfile,
  type GeneratedPack,
  type MapVetoState,
  type VetoMatchMap,
} from '@val-manager/game-core';
import { HttpError } from './auth.ts';
import type { DbCareer, DbMatch, DbSeason, DbStagePrep, ServerDatabase } from './db.ts';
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
}

const DEFAULT_PRIORITIES: TacticalPriorities = {
  attack: [0, 1, 2, 3, 4],
  defense: [1, 0, 2, 3, 4],
};

function defaultMapScores(val = 50): Record<MapId, number> {
  return Object.fromEntries(MAP_IDS.map((m) => [m, val])) as Record<MapId, number>;
}

export class CampaignService {
  private readonly db: ServerDatabase;
  private readonly workers: SpatialWorkerPool;

  constructor(db: ServerDatabase, workers: SpatialWorkerPool) {
    this.db = db;
    this.workers = workers;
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

  loadCareer(userId: string): CareerProfile {
    const row = this.db.sqlite.prepare('SELECT * FROM careers WHERE user_id = ?').get(userId) as unknown as DbCareer | undefined;
    if (!row) throw new HttpError(404, 'CAREER_NOT_FOUND', '未找到教练生涯档案');
    return {
      coach: JSON.parse(row.coach_json),
      mapCoach: JSON.parse(row.map_coach_json),
      familiarity: JSON.parse(row.familiarity_json),
      unlockedCardIds: JSON.parse(row.unlocked_cards_json),
      honorRecords: JSON.parse(row.honor_records_json),
      seasonHistory: JSON.parse(row.season_history_json),
      ledger: JSON.parse(row.ledger_json),
    };
  }

  private saveCareer(userId: string, career: CareerProfile): void {
    const now = new Date().toISOString();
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
    const current = this.loadCareer(userId);
    const migrated = importLegacyV026Backup(rawBackup);

    // Merge cleanly without wiping newer unlocks
    current.coach = migrated.career.coach;
    current.mapCoach = migrated.career.mapCoach;
    for (const [k, v] of Object.entries(migrated.career.familiarity)) {
      current.familiarity[k] = Math.max(current.familiarity[k] ?? 0, v);
    }
    current.unlockedCardIds = [...new Set([...current.unlockedCardIds, ...migrated.career.unlockedCardIds])];
    current.honorRecords = [...current.honorRecords, ...migrated.career.honorRecords];
    current.seasonHistory = [...current.seasonHistory, ...migrated.career.seasonHistory];
    this.saveCareer(userId, current);

    return {
      career: current,
      summary: {
        importedUnlockedCount: migrated.importedUnlockedCount,
        importedFamiliarityCount: migrated.importedFamiliarityCount,
        importedHonorsCount: migrated.importedHonorsCount,
        importedSeasonsCount: migrated.importedSeasonsCount,
        warnings: migrated.warnings,
      },
    };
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
        `INSERT INTO stage_preps (id, season_id, stage_index, budget_total, points_spent, actions_json, event_json, event_choice_id, attributions_json, updated_at)
         VALUES (?, ?, ?, ?, 0, '[]', ?, NULL, '[]', ?)`
      )
      .run(id, season.id, season.stage_index, budget, JSON.stringify(event), now);

    return this.db.sqlite.prepare('SELECT * FROM stage_preps WHERE id = ?').get(id) as unknown as DbStagePrep;
  }

  startSeason(userId: string, input: { clubId: string; seed?: string }) {
    const club = CN_CLUBS.find((c) => c.id === input.clubId);
    if (!club) throw new HttpError(400, 'INVALID_CLUB', `无效的 CN 俱乐部：${input.clubId}`);

    const career = this.loadCareer(userId);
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
    const id = `ssn_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    // Unlock all 30 revealed starter cards in career album immediately!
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
        const coachSeed = clamp(Math.round(50 + 0.5 * (target - 50)), 25, 85);
        career.mapCoach[m] = coachSeed;
        initialMapLineup[m] = clamp(Math.round((target - 0.6 * coachSeed) / 0.4), 20, 95);
      }
    } else {
      for (const m of MAP_IDS) {
        initialMapLineup[m] = clubProfile.mapKnowledge[m];
      }
    }

    const initialTeamStats: TeamStats = {
      羁绊: clubProfile.team.羁绊,
      状态: clubProfile.team.状态,
      熟练: clamp(Math.round(clubProfile.team.熟练 + Math.max(0, (career.coach.战术 - clubProfile.coach.战术) * 0.2)), 25, 92),
    };

    const initialTacticalProfile: TacticalProfile = {
      version: 'team-style-2',
      origin: 'club-seeded',
      attack: [...clubProfile.attackProfile] as [number, number, number, number, number],
      defense: [...clubProfile.defenseProfile] as [number, number, number, number, number],
      settled: [],
    };
    const initialPriorities = getClubDefaultPriorities(clubProfile);

    // Keep starter draft slots empty until the player actually opens a pack and picks (zero spoilers!)
    const draftByPack: Record<number, string[]> = {
      0: [],
      1: [],
      2: [],
    };

    this.db.transaction(() => {
      this.saveCareer(userId, career);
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
          id,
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
    });

    return this.getSeasonView(userId, id);
  }

  /** Persists per-pack draft selection so switching Pack 1/2/3 tabs NEVER wipes prior selections! */
  saveDraftSelection(userId: string, seasonId: string, input: { packIndex: number; cardIds: string[] }) {
    const season = this.getOwnedSeason(userId, seasonId);
    if (season.status !== 'drafting') throw new HttpError(409, 'NOT_DRAFTING', '当前不在初始建队阶段');
    if (![0, 1, 2].includes(input.packIndex)) throw new HttpError(400, 'INVALID_PACK', '无效卡包索引');

    const packs = JSON.parse(season.starter_packs_json) as GeneratedPack[];
    const pack = packs[input.packIndex]!;
    const validIds = new Set(pack.cards.map((c) => c.cardId));
    const cleaned = [...new Set(input.cardIds)].filter((id) => validIds.has(id)).slice(0, 5);

    const draftByPack = JSON.parse(season.draft_lineups_by_pack_json) as Record<string, string[]>;
    draftByPack[String(input.packIndex)] = cleaned;

    const now = new Date().toISOString();
    this.db.sqlite
      .prepare('UPDATE seasons SET draft_lineups_by_pack_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(draftByPack), now, season.id);

    const selectedCards = cleaned.map((id) => pack.cards.find((c) => c.cardId === id)!);
    return {
      packIndex: input.packIndex,
      cardIds: cleaned,
      validation: validateRoster(selectedCards),
    };
  }

  confirmStarterRoster(userId: string, seasonId: string, input: { packIndex: number; cardIds: string[]; iglPlayerId?: string }) {
    const season = this.getOwnedSeason(userId, seasonId);
    if (season.status !== 'drafting') throw new HttpError(409, 'NOT_DRAFTING', '当前不在初始建队阶段');
    if (![0, 1, 2].includes(input.packIndex)) throw new HttpError(400, 'INVALID_PACK', '无效卡包索引');

    const packs = JSON.parse(season.starter_packs_json) as GeneratedPack[];
    const pack = packs[input.packIndex]!;
    const cards = input.cardIds.map((id) => pack.cards.find((c) => c.cardId === id)).filter(Boolean) as PlayerCard[];

    const validation = validateRoster(cards);
    if (!validation.valid) {
      throw new HttpError(400, 'INVALID_ROSTER', validation.errors.join('；'));
    }

    const career = this.loadCareer(userId);
    const reunion = evaluateVeteranReunion(cards, career.familiarity);
    const baseBond = clamp(25 + validation.sameTeamPairs * 4 + reunion.bondBonus);
    const teamStats: TeamStats = {
      羁绊: baseBond,
      状态: 50,
      熟练: clamp(42 + 0.22 * career.coach.战术),
    };
    const iglId =
      input.iglPlayerId && cards.some((c) => c.playerId === input.iglPlayerId)
        ? input.iglPlayerId
        : (cards.find((c) => c.igl)?.playerId ?? cards[0]!.playerId);

    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.sqlite
        .prepare(
          `UPDATE seasons
           SET status = 'active', roster_json = ?, team_stats_json = ?, igl_player_id = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(JSON.stringify(cards), JSON.stringify(teamStats), iglId, now, season.id);

      const updated = this.getOwnedSeason(userId, seasonId);
      const prep = this.ensureStagePrep(updated, cards);
      if (reunion.attribution) {
        const attrs = JSON.parse(prep.attributions_json) as DecisionAttribution[];
        attrs.push(reunion.attribution);
        this.db.sqlite
          .prepare('UPDATE stage_preps SET attributions_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(attrs), now, prep.id);
      }
    });

    return this.getSeasonView(userId, seasonId);
  }

  applyPrepAction(userId: string, seasonId: string, req: StagePrepRequest) {
    const season = this.getOwnedSeason(userId, seasonId);
    if (season.status !== 'active') throw new HttpError(409, 'SEASON_NOT_ACTIVE', '当前赛年未处于进行状态');
    const career = this.loadCareer(userId);
    const home = this.buildHomeRosterInput(season, career);
    const prep = this.ensureStagePrep(season, home.players);

    if (prep.points_spent >= prep.budget_total) {
      throw new HttpError(409, 'NO_PREP_POINTS', '本阶段备战行动点已用完');
    }

    const activeMaps = JSON.parse(season.active_maps_json) as MapId[];
    const mapLineup = JSON.parse(season.map_lineup_json) as Record<MapId, number>;
    const beforeMapKnowledge = { ...home.mapKnowledge };

    const result = applyStagePrepAction(home, req, activeMaps);

    // Sync deltas back to career (permanent coach) & season (seasonal team/lineup/buffs/tactics)
    career.coach = { ...home.coach };
    for (const m of activeMaps) {
      const diff = (home.mapKnowledge[m] ?? 50) - (beforeMapKnowledge[m] ?? 50);
      if (diff !== 0) {
        // 0.6 * 0.6 + 0.4 * 1.6 = 1.00 exact conservation of displayed mapKnowledge!
        mapLineup[m] = clamp((mapLineup[m] ?? 50) + diff * 1.6);
        career.mapCoach[m] = clamp((career.mapCoach[m] ?? 50) + diff * 0.6);
      }
    }

    const actions = JSON.parse(prep.actions_json) as Array<Record<string, unknown>>;
    actions.push({ req, deltas: result.deltas, attribution: result.attribution });
    const attrs = JSON.parse(prep.attributions_json) as DecisionAttribution[];
    attrs.push(result.attribution);
    const now = new Date().toISOString();

    this.db.transaction(() => {
      this.saveCareer(userId, career);
      this.db.sqlite
        .prepare(
          `UPDATE seasons
           SET team_stats_json = ?, map_lineup_json = ?, tactical_profile_json = ?,
               seasonal_buffs_json = ?, revision = revision + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(
          JSON.stringify(home.team),
          JSON.stringify(mapLineup),
          JSON.stringify(home.tacticalProfile),
          JSON.stringify(home.seasonalBuffs ?? {}),
          now,
          season.id
        );
      this.db.sqlite
        .prepare(
          `UPDATE stage_preps
           SET points_spent = points_spent + 1, actions_json = ?, attributions_json = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(JSON.stringify(actions), JSON.stringify(attrs), now, prep.id);
    });

    return {
      result,
      season: this.getSeasonView(userId, seasonId),
    };
  }

  resolveDynamicEvent(userId: string, seasonId: string, optionId: string) {
    const season = this.getOwnedSeason(userId, seasonId);
    if (season.status !== 'active') throw new HttpError(409, 'SEASON_NOT_ACTIVE', '当前赛年未处于进行状态');
    const career = this.loadCareer(userId);
    const home = this.buildHomeRosterInput(season, career);
    const prep = this.ensureStagePrep(season, home.players);

    if (prep.event_choice_id) {
      throw new HttpError(409, 'EVENT_ALREADY_RESOLVED', '本阶段动态事件已做过抉择');
    }

    const event = JSON.parse(prep.event_json) as DynamicEventDef;
    const activeMaps = JSON.parse(season.active_maps_json) as MapId[];
    const mapLineup = JSON.parse(season.map_lineup_json) as Record<MapId, number>;
    const beforeMap = { ...home.mapKnowledge };

    const outcome = applyDynamicEventOption(home, event, optionId, activeMaps);

    career.coach = { ...home.coach };
    for (const m of activeMaps) {
      const diff = (home.mapKnowledge[m] ?? 50) - (beforeMap[m] ?? 50);
      if (diff !== 0) mapLineup[m] = clamp((mapLineup[m] ?? 50) + diff);
    }

    const attrs = JSON.parse(prep.attributions_json) as DecisionAttribution[];
    attrs.push(outcome.attribution);
    const now = new Date().toISOString();

    this.db.transaction(() => {
      this.saveCareer(userId, career);
      this.db.sqlite
        .prepare(
          `UPDATE seasons
           SET team_stats_json = ?, map_lineup_json = ?, seasonal_buffs_json = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(
          JSON.stringify(home.team),
          JSON.stringify(mapLineup),
          JSON.stringify(home.seasonalBuffs ?? {}),
          now,
          season.id
        );
      this.db.sqlite
        .prepare('UPDATE stage_preps SET event_choice_id = ?, attributions_json = ?, updated_at = ? WHERE id = ?')
        .run(optionId, JSON.stringify(attrs), now, prep.id);
    });

    return {
      outcome,
      season: this.getSeasonView(userId, seasonId),
    };
  }

  createStageMatch(
    userId: string,
    seasonId: string,
    options: { isGrandFinal?: boolean; customAwayRef?: AwayTeamRef } = {}
  ) {
    const season = this.getOwnedSeason(userId, seasonId);
    if (season.status !== 'active') throw new HttpError(409, 'SEASON_NOT_ACTIVE', '当前赛年未处于进行状态');

    const existingOpen = this.db.sqlite
      .prepare("SELECT id FROM matches WHERE season_id = ? AND stage_index = ? AND status != 'completed'")
      .get(season.id, season.stage_index) as { id: string } | undefined;
    if (existingOpen) {
      return this.getMatchView(userId, existingOpen.id);
    }

    const career = this.loadCareer(userId);
    const home = this.buildHomeRosterInput(season, career);
    const stage = SEASON_2027_STAGES[season.stage_index] ?? SEASON_2027_STAGES[0]!;
    const activeMaps = JSON.parse(season.active_maps_json) as MapId[];

    let awayRef: AwayTeamRef;
    if (options.customAwayRef) {
      awayRef = options.customAwayRef;
    } else {
      const league = buildCnLeagueRosterList(`${season.seed}:s${season.stage_index}`, season.club_id);
      const candidates = stage.isInternational
        ? ['FNC', 'PRX', 'G2', 'GEN', 'TH', 'NRG'].map((club, idx) => ({
            matchId: `intl-${club}`,
            roundLabel: options.isGrandFinal ? '总决赛' : `${stage.name} 晋级关键战`,
            opponent: {
              awayTeamType: 'ai_club' as const,
              clubId: club,
              rosterSnapshot: buildAiTeamRoster(
                `${season.seed}:s${season.stage_index}`,
                club,
                idx < 2 ? 'EMEA' : idx < 4 ? 'PAC' : 'AMER'
              ),
            },
            isElimination: idx % 2 === 1,
            isQualificationDecider: idx < 3,
            isGrandFinal: Boolean(options.isGrandFinal),
          }))
        : league.slice(0, 5).map((opp, idx) => ({
            matchId: `cn-${opp.id}`,
            roundLabel: options.isGrandFinal ? '总决赛' : `${stage.name} 焦点战`,
            opponent: {
              awayTeamType: 'ai_club' as const,
              clubId: opp.id,
              rosterSnapshot: opp,
            },
            isElimination: idx === 1 || idx === 3,
            isQualificationDecider: idx === 0 || idx === 2,
            isGrandFinal: Boolean(options.isGrandFinal),
          }));

      awayRef = selectFeaturedMatch(home, candidates).opponent;
    }

    const bestOf: 3 | 5 = options.isGrandFinal ? 5 : 3;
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
    };

    this.db.sqlite
      .prepare(
        `INSERT INTO matches (
           id, season_id, stage_index, best_of, status,
           away_team_type, away_club_id, away_snapshot_user_id, away_roster_json,
           veto_state_json, series_maps_json, current_map_index,
           score_home_maps, score_away_maps, map_prep_json, live_map_state_json, reviews_json,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'veto', ?, ?, ?, ?, ?, '[]', 0, 0, 0, '[]', ?, '[]', ?, ?)`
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

    return this.getMatchView(userId, id);
  }

  private getOwnedMatch(userId: string, matchId: string): { match: DbMatch; season: DbSeason } {
    const match = this.db.sqlite.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as unknown as DbMatch | undefined;
    if (!match) throw new HttpError(404, 'MATCH_NOT_FOUND', '未找到比赛记录');
    const season = this.getOwnedSeason(userId, match.season_id);
    return { match, season };
  }

  submitVetoStep(userId: string, matchId: string, input: { mapId?: MapId; side?: Side }) {
    const { match, season } = this.getOwnedMatch(userId, matchId);
    if (match.status !== 'veto') throw new HttpError(409, 'NOT_IN_VETO', '当前比赛不在地图 BP 阶段');

    const career = this.loadCareer(userId);
    const home = this.buildHomeRosterInput(season, career);
    const away = JSON.parse(match.away_roster_json) as TeamRosterInput;
    const veto = JSON.parse(match.veto_state_json) as MapVetoState;

    // Apply player's turn
    if (getCurrentActorTeam(veto) === 'home') {
      applyVetoDecision(veto, input, home, away);
    }
    // Auto-advance consecutive AI turns until next home turn or done
    while (!veto.done && getCurrentActorTeam(veto) === 'away') {
      applyVetoDecision(veto, {}, home, away);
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
    this.db.sqlite
      .prepare(
        `UPDATE matches
         SET status = ?, veto_state_json = ?, series_maps_json = ?, map_prep_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(status, JSON.stringify(veto), JSON.stringify(seriesMaps), JSON.stringify(mapPreps), now, match.id);

    return this.getMatchView(userId, match.id);
  }

  updateMatchPrep(
    userId: string,
    matchId: string,
    input: {
      mapIndex?: number;
      agents?: [string, string, string, string, string];
      priorities?: TacticalPriorities;
      iglPlayerId?: string;
      startLive?: boolean;
    }
  ) {
    const { match, season } = this.getOwnedMatch(userId, matchId);
    if (match.status !== 'prep') throw new HttpError(409, 'NOT_IN_PREP', '当前比赛不在赛前备战阶段');

    const career = this.loadCareer(userId);
    const home = this.buildHomeRosterInput(season, career);
    const preps = JSON.parse(match.map_prep_json) as MapPrepEntry[];

    if (input.mapIndex != null) {
      const entry = preps[input.mapIndex];
      if (!entry) throw new HttpError(400, 'INVALID_MAP_INDEX', '无效地图序号');
      if (input.agents) {
        if (input.agents.length !== 5 || new Set(input.agents).size !== 5) {
          throw new HttpError(400, 'INVALID_AGENTS', '每张图必须选择 5 名互不重复的特工');
        }
        const comp = evaluateComposition(home.players, input.agents, entry.mapId, home.seasonalBuffs);
        entry.homeAgents = comp.agents;
        entry.homeAgentFitDelta = comp.agentFitDelta;
      }
      if (input.priorities) {
        entry.homePriorities = {
          attack: [...input.priorities.attack],
          defense: [...input.priorities.defense],
        };
      }
    }

    const now = new Date().toISOString();
    const nextStatus: DbMatch['status'] = input.startLive ? 'live' : 'prep';
    this.db.transaction(() => {
      if (input.iglPlayerId && home.players.some((p) => p.playerId === input.iglPlayerId)) {
        this.db.sqlite
          .prepare('UPDATE seasons SET igl_player_id = ?, updated_at = ? WHERE id = ?')
          .run(input.iglPlayerId, now, season.id);
      }
      this.db.sqlite
        .prepare('UPDATE matches SET status = ?, map_prep_json = ?, updated_at = ? WHERE id = ?')
        .run(nextStatus, JSON.stringify(preps), now, match.id);
    });

    return this.getMatchView(userId, match.id);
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
      homeSignatureMap: (home.mapKnowledge[prep.mapId] ?? 50) >= 75,
    };
  }

  callMatchTimeout(
    userId: string,
    matchId: string,
    input: { priorities?: TacticalPriorities; economyDirective?: EconomyDirective; iglPlayerId?: string }
  ) {
    const { match } = this.getOwnedMatch(userId, matchId);
    if (match.status !== 'live') throw new HttpError(409, 'NOT_LIVE', '当前比赛未在进行中');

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
        priorities: input.priorities,
        economyDirective: input.economyDirective,
        iglPlayerId: input.iglPlayerId,
      },
    });

    const preps = JSON.parse(match.map_prep_json) as MapPrepEntry[];
    if (input.priorities && preps[match.current_map_index]) {
      preps[match.current_map_index]!.homePriorities = {
        attack: [...input.priorities.attack],
        defense: [...input.priorities.defense],
      };
    }

    const now = new Date().toISOString();
    this.db.sqlite
      .prepare('UPDATE matches SET map_prep_json = ?, live_map_state_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(preps), JSON.stringify(live), now, match.id);

    return {
      ok: true,
      match: this.getMatchView(userId, match.id),
    };
  }

  applyHalftime(
    userId: string,
    matchId: string,
    input: { priorities?: TacticalPriorities; economyDirective?: EconomyDirective; iglPlayerId?: string }
  ) {
    const { match } = this.getOwnedMatch(userId, matchId);
    if (match.status !== 'live') throw new HttpError(409, 'NOT_LIVE', '当前比赛未在进行中');

    const live = JSON.parse(match.live_map_state_json) as LiveMapState;
    if (live.completedRounds !== 12) {
      throw new HttpError(409, 'NOT_HALFTIME', '仅在第 12 回合结束的中场窗口可免费调整');
    }
    live.adjustments.push({
      afterRound: 12,
      kind: 'halftime',
      adjustment: input,
    });
    const preps = JSON.parse(match.map_prep_json) as MapPrepEntry[];
    if (input.priorities && preps[match.current_map_index]) {
      preps[match.current_map_index]!.homePriorities = {
        attack: [...input.priorities.attack],
        defense: [...input.priorities.defense],
      };
    }
    const now = new Date().toISOString();
    this.db.sqlite
      .prepare('UPDATE matches SET map_prep_json = ?, live_map_state_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(preps), JSON.stringify(live), now, match.id);

    return { ok: true, match: this.getMatchView(userId, match.id) };
  }

  async advanceMatch(userId: string, matchId: string, mode: 'step' | 'simulate_rest') {
    const { match, season } = this.getOwnedMatch(userId, matchId);
    if (match.status !== 'live') throw new HttpError(409, 'NOT_LIVE', '当前比赛未进入直播阶段');

    const career = this.loadCareer(userId);
    const preps = JSON.parse(match.map_prep_json) as MapPrepEntry[];
    const live = JSON.parse(match.live_map_state_json) as LiveMapState;
    const currentPrep = preps[match.current_map_index];
    if (!currentPrep) throw new HttpError(400, 'MISSING_MAP_PREP', '缺少当前地图备战信息');

    const config = this.buildSpatialConfig(match, season, career, currentPrep);
    const workerRes = await this.workers.run({
      mode,
      sessionKey: `${match.id}:m${match.current_map_index}`,
      config,
      expectedPriorRounds: live.completedRounds,
      adjustments: live.adjustments,
    });

    const newRounds = workerRes.newRounds ?? [];
    const now = new Date().toISOString();

    let mapSettlement: ReturnType<typeof settleMapProgression> = null;
    let mapReview: MatchReviewSummary | null = null;
    let seriesCompleted = false;

    this.db.transaction(() => {
      // Persist every newly computed ~10KB RoundFrame into match_rounds for instant refresh/rewatch!
      const insertRound = this.db.sqlite.prepare(
        `INSERT OR REPLACE INTO match_rounds (id, match_id, map_index, round_number, frame_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const frame of newRounds) {
        insertRound.run(
          `${match.id}:${match.current_map_index}:${frame.round}`,
          match.id,
          match.current_map_index,
          frame.round,
          JSON.stringify(frame),
          now
        );
      }

      live.completedRounds += newRounds.length;
      live.scoreHome = workerRes.scoreHome ?? live.scoreHome;
      live.scoreAway = workerRes.scoreAway ?? live.scoreAway;
      live.matchOver = Boolean(workerRes.matchOver);
      live.homeTimeoutsLeft = workerRes.homeTimeoutsLeft ?? live.homeTimeoutsLeft;
      live.awayTimeoutsLeft = workerRes.awayTimeoutsLeft ?? live.awayTimeoutsLeft;
      live.homeOtTimeoutUsed = Boolean(workerRes.homeOtTimeoutUsed);
      live.timeoutBurstRoundsLeft = workerRes.timeoutBurstRoundsLeft ?? 0;
      live.pendingEconomyDirective = 'normal';

      let scoreHomeMaps = match.score_home_maps;
      let scoreAwayMaps = match.score_away_maps;
      let nextMapIdx = match.current_map_index;
      let nextStatus: DbMatch['status'] = match.status;
      const reviews = JSON.parse(match.reviews_json) as MatchReviewSummary[];

      if (live.matchOver) {
        // Load all rounds for this map to settle progression & build real Coach Review!
        const roundRows = this.db.sqlite
          .prepare('SELECT frame_json FROM match_rounds WHERE match_id = ? AND map_index = ? ORDER BY round_number ASC')
          .all(match.id, match.current_map_index) as Array<{ frame_json: string }>;
        const allMapRounds = roundRows.map((r) => JSON.parse(r.frame_json) as RoundFrame);

        const home = this.buildHomeRosterInput(season, career);
        const away = JSON.parse(match.away_roster_json) as TeamRosterInput;
        const mapLineup = JSON.parse(season.map_lineup_json) as Record<MapId, number>;
        const planned = evaluateFivePillars(home, away, {
          mapId: currentPrep.mapId,
          homeSide: currentPrep.homeInitialSide,
          homeAgents: currentPrep.homeAgents,
          awayAgents: currentPrep.awayAgents,
        }).expectedRoundWinRate;
        const standard = evaluateFivePillars(
          { ...home, mapKnowledge: defaultMapScores(50) },
          away,
          { mapId: currentPrep.mapId, homeSide: currentPrep.homeInitialSide }
        ).expectedRoundWinRate;

        mapSettlement = settleMapProgression(career, {
          ledgerId: `${season.id}:${match.id}:m${match.current_map_index}`,
          mapId: currentPrep.mapId,
          rounds: allMapRounds,
          players: home.players,
          mapLineup,
          team: home.team,
          plannedExpected: planned,
          standardExpected: standard,
        });

        const veto = JSON.parse(match.veto_state_json) as MapVetoState;
        const prepRow = this.db.sqlite
          .prepare('SELECT attributions_json FROM stage_preps WHERE season_id = ? AND stage_index = ?')
          .get(season.id, season.stage_index) as { attributions_json: string } | undefined;
        const preAttrs: DecisionAttribution[] = [
          ...(prepRow ? (JSON.parse(prepRow.attributions_json) as DecisionAttribution[]) : []),
          ...veto.attributions,
        ];
        mapReview = buildMapReview(currentPrep.mapId, allMapRounds, preAttrs);
        reviews.push(mapReview);

        if (live.scoreHome > live.scoreAway) scoreHomeMaps++;
        else scoreAwayMaps++;

        this.saveCareer(userId, career);
        this.db.sqlite
          .prepare('UPDATE seasons SET team_stats_json = ?, map_lineup_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(home.team), JSON.stringify(mapLineup), now, season.id);

        const mapsNeeded = (match.best_of + 1) / 2;
        if (scoreHomeMaps >= mapsNeeded || scoreAwayMaps >= mapsNeeded) {
          nextStatus = 'completed';
          seriesCompleted = true;
          this.settleStageAfterMatch(userId, season, career, scoreHomeMaps > scoreAwayMaps, now);
        } else {
          // Advance to next map in BO3/BO5
          nextMapIdx++;
          live.completedRounds = 0;
          live.scoreHome = 0;
          live.scoreAway = 0;
          live.matchOver = false;
          live.homeTimeoutsLeft = 2;
          live.awayTimeoutsLeft = 2;
          live.homeOtTimeoutUsed = false;
          live.timeoutBurstRoundsLeft = 0;
          live.adjustments = [];
        }
      }

      this.db.sqlite
        .prepare(
          `UPDATE matches
           SET status = ?, current_map_index = ?, score_home_maps = ?, score_away_maps = ?,
               live_map_state_json = ?, reviews_json = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextStatus,
          nextMapIdx,
          scoreHomeMaps,
          scoreAwayMaps,
          JSON.stringify(live),
          JSON.stringify(reviews),
          now,
          match.id
        );
    });

    return {
      newRounds,
      workerElapsedMs: workerRes.elapsedMs ?? 0,
      mapSettlement,
      mapReview,
      seriesCompleted,
      match: this.getMatchView(userId, match.id),
    };
  }

  private settleStageAfterMatch(
    userId: string,
    season: DbSeason,
    career: CareerProfile,
    seriesWon: boolean,
    now: string
  ): void {
    const stage = SEASON_2027_STAGES[season.stage_index]!;
    const roster = JSON.parse(season.roster_json) as PlayerCard[];
    const stageResults = JSON.parse(season.stage_results_json) as Array<Record<string, unknown>>;
    const rng = createRng(`${season.seed}:settle-stage:${stage.index}`);

    const rank = seriesWon ? rng.int(1, 3) : rng.int(5, 10);
    const pointsGain = rank === 1 ? 6 : rank === 2 ? 4 : rank === 3 ? 3 : seriesWon ? 2 : 0;
    const nextPoints = season.championship_points + pointsGain;

    settleStagePrestige(career, {
      ledgerId: `${season.id}:stage:${stage.index}`,
      year: season.year,
      stageIndex: stage.index,
      stageName: stage.name,
      rank,
      totalTeams: 12,
      participatingCardIds: roster.map((c) => c.cardId),
    });

    stageResults.push({
      stageIndex: stage.index,
      stageName: stage.name,
      wonFeatured: seriesWon,
      rank,
      pointsGain,
    });

    // Determine next stage, map rotation, transfer pack, or missed-Masters +1 catch-up!
    let nextStageIdx = season.stage_index + 1;
    let nextStatus: DbSeason['status'] = season.status;
    let missedMastersCatchup = 0;
    let activeMaps = JSON.parse(season.active_maps_json) as MapId[];
    let reinforcePackJson: string | null = season.reinforce_pack_json;

    // If next stage is Masters and player didn't finish top 3, skip Masters + grant +1 off-season catch-up + still grant Masters reinforcement pack!
    const nextStage = SEASON_2027_STAGES[nextStageIdx];
    if (nextStage?.isMasters && rank > 3) {
      stageResults.push({
        stageIndex: nextStage.index,
        stageName: nextStage.name,
        qualified: false,
        catchupGranted: true,
      });
      missedMastersCatchup = 1;
      if (nextStage.hasTransferAfter && nextStage.transferPackKind) {
        const pack = generateGlobalMixPack(`${season.seed}:transfer:${nextStage.index}`, nextStage.transferPackKind, nextStage.index);
        for (const c of pack.cards) career.unlockedCardIds.push(c.cardId);
        reinforcePackJson = JSON.stringify(pack);
      }
      nextStageIdx++;
    } else if (stage.hasTransferAfter && stage.transferPackKind) {
      const pack = generateGlobalMixPack(`${season.seed}:transfer:${stage.index}`, stage.transferPackKind, stage.index);
      for (const c of pack.cards) career.unlockedCardIds.push(c.cardId);
      reinforcePackJson = JSON.stringify(pack);
    }

    const landedStage = SEASON_2027_STAGES[nextStageIdx];
    if (landedStage && landedStage.mapRotationCount > 0) {
      activeMaps = rotateMapPool(`${season.seed}:s${landedStage.index}`, activeMaps, landedStage.mapRotationCount).nextPool;
    }

    if (nextStageIdx >= SEASON_2027_STAGES.length) {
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

    this.saveCareer(userId, career);
    this.db.sqlite
      .prepare(
        `UPDATE seasons
         SET status = ?, stage_index = ?, active_maps_json = ?, reinforce_pack_json = ?,
             championship_points = ?, stage_results_json = ?, missed_masters_catchup = ?,
             revision = revision + 1, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextStatus,
        Math.min(nextStageIdx, SEASON_2027_STAGES.length - 1),
        JSON.stringify(activeMaps),
        reinforcePackJson,
        nextPoints,
        JSON.stringify(stageResults),
        missedMastersCatchup,
        now,
        season.id
      );

    if (nextStatus === 'active') {
      const refreshed = this.getOwnedSeason(userId, season.id);
      this.ensureStagePrep(refreshed, roster);
    }
  }

  confirmTransfer(userId: string, seasonId: string, input: { cardIds: string[]; iglPlayerId?: string }) {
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
    const keepRatio = retainedCount / 5;

    const teamStats = JSON.parse(season.team_stats_json) as TeamStats;
    const mapLineup = JSON.parse(season.map_lineup_json) as Record<MapId, number>;
    const tacticProfile = JSON.parse(season.tactical_profile_json) as TacticalProfile;

    teamStats.羁绊 = clamp(25 + (teamStats.羁绊 - 25) * keepRatio + validation.sameTeamPairs * 2);
    teamStats.熟练 = clamp(45 + (teamStats.熟练 - 45) * keepRatio);
    for (const m of MAP_IDS) {
      mapLineup[m] = clamp(50 + ((mapLineup[m] ?? 50) - 50) * keepRatio);
    }
    tacticProfile.attack = tacticProfile.attack.map((v) => clamp(50 + (v - 50) * keepRatio)) as [number, number, number, number, number];
    tacticProfile.defense = tacticProfile.defense.map((v) => clamp(50 + (v - 50) * keepRatio)) as [number, number, number, number, number];

    const iglId =
      input.iglPlayerId && nextRoster.some((c) => c.playerId === input.iglPlayerId)
        ? input.iglPlayerId
        : (nextRoster.find((c) => c.playerId === season.igl_player_id)?.playerId ?? nextRoster[0]!.playerId);

    const now = new Date().toISOString();
    this.db.sqlite
      .prepare(
        `UPDATE seasons
         SET roster_json = ?, team_stats_json = ?, map_lineup_json = ?, tactical_profile_json = ?,
             reinforce_pack_json = NULL, igl_player_id = ?, revision = revision + 1, updated_at = ?
         WHERE id = ?`
      )
      .run(
        JSON.stringify(nextRoster),
        JSON.stringify(teamStats),
        JSON.stringify(mapLineup),
        JSON.stringify(tacticProfile),
        iglId,
        now,
        season.id
      );

    return {
      retainedCount,
      validation,
      season: this.getSeasonView(userId, seasonId),
    };
  }

  abandonSeason(userId: string, seasonId: string) {
    const season = this.getOwnedSeason(userId, seasonId);
    if (season.status === 'completed' || season.status === 'abandoned') {
      throw new HttpError(409, 'SEASON_ALREADY_ENDED', '该赛年已结束');
    }
    const career = this.loadCareer(userId);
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

    this.db.transaction(() => {
      this.saveCareer(userId, career);
      this.db.sqlite
        .prepare("UPDATE seasons SET status = 'abandoned', revision = revision + 1, updated_at = ? WHERE id = ?")
        .run(now, season.id);
    });

    return { archived, career };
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
      fivePillars: homeInput ? summarizeTeamFivePillars(homeInput) : null,
      starterPacks: season.status === 'drafting' ? JSON.parse(season.starter_packs_json) : undefined,
      draftLineupsByPack: season.status === 'drafting' ? JSON.parse(season.draft_lineups_by_pack_json) : undefined,
      reinforcePack: season.reinforce_pack_json ? JSON.parse(season.reinforce_pack_json) : null,
      championshipPoints: season.championship_points,
      stageResults: JSON.parse(season.stage_results_json),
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
    };
  }

  getMatchView(userId: string, matchId: string) {
    const { match } = this.getOwnedMatch(userId, matchId);
    const roundSummaries = this.db.sqlite
      .prepare('SELECT map_index, round_number, frame_json FROM match_rounds WHERE match_id = ? ORDER BY map_index ASC, round_number ASC')
      .all(match.id) as Array<{ map_index: number; round_number: number; frame_json: string }>;

    const roundsByMap: Record<number, Array<Omit<RoundFrame, 'events'> & { eventCount: number }>> = {};
    for (const row of roundSummaries) {
      const f = JSON.parse(row.frame_json) as RoundFrame;
      const { events, ...light } = f;
      (roundsByMap[row.map_index] ??= []).push({ ...light, eventCount: events.length });
    }

    return {
      id: match.id,
      seasonId: match.season_id,
      stageIndex: match.stage_index,
      bestOf: match.best_of,
      status: match.status,
      awayTeamType: match.away_team_type,
      awayClubId: match.away_club_id,
      awayRoster: JSON.parse(match.away_roster_json),
      vetoState: JSON.parse(match.veto_state_json),
      seriesMaps: JSON.parse(match.series_maps_json),
      currentMapIndex: match.current_map_index,
      scoreHomeMaps: match.score_home_maps,
      scoreAwayMaps: match.score_away_maps,
      mapPreps: JSON.parse(match.map_prep_json),
      liveMapState: JSON.parse(match.live_map_state_json),
      roundsByMap,
      reviews: JSON.parse(match.reviews_json),
    };
  }
}
