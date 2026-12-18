import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface DbUser {
  id: string;
  username: string | null;
  password_hash: string | null;
  is_guest: number;
  token_version: number;
  created_at: string;
  updated_at: string;
}

export interface DbCareer {
  user_id: string;
  coach_json: string;
  map_coach_json: string;
  familiarity_json: string;
  unlocked_cards_json: string;
  honor_records_json: string;
  season_history_json: string;
  ledger_json: string;
  revision: number;
  updated_at: string;
}

export interface DbSeason {
  id: string;
  user_id: string;
  year: number;
  club_id: string;
  seed: string;
  rules_version: string;
  status: 'drafting' | 'active' | 'completed' | 'abandoned';
  stage_index: number;
  active_maps_json: string;
  roster_json: string;
  team_stats_json: string;
  map_lineup_json: string;
  tactical_profile_json: string;
  tactic_priorities_json: string;
  seasonal_buffs_json: string;
  starter_packs_json: string;
  draft_lineups_by_pack_json: string;
  reinforce_pack_json: string | null;
  scout_pack_json: string | null;
  transfer_rerolls_left: number;
  transfer_reroll_count: number;
  championship_points: number;
  stage_results_json: string;
  missed_masters_catchup: number;
  igl_player_id: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface DbStagePrep {
  id: string;
  season_id: string;
  stage_index: number;
  budget_total: number;
  points_spent: number;
  actions_json: string;
  event_json: string;
  event_choice_id: string | null;
  attributions_json: string;
  next_match_buffs_json: string;
  preference_revealed: number;
  revision: number;
  updated_at: string;
}

export interface DbMatch {
  id: string;
  season_id: string;
  stage_index: number;
  best_of: number;
  status: 'veto' | 'prep' | 'live' | 'completed';
  away_team_type: 'ai_club' | 'player_roster_snapshot' | 'custom_sandbox';
  away_club_id: string | null;
  away_snapshot_user_id: string | null;
  away_roster_json: string;
  veto_state_json: string;
  series_maps_json: string;
  current_map_index: number;
  score_home_maps: number;
  score_away_maps: number;
  map_prep_json: string;
  live_map_state_json: string;
  reviews_json: string;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface DbIdempotencyRecord {
  user_id: string;
  idem_key: string;
  method: string;
  path: string;
  status_code: number;
  response_json: string;
  request_hash: string | null;
  status: string;
  created_at: string;
}

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE,
  password_hash TEXT,
  is_guest INTEGER NOT NULL DEFAULT 1,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS careers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  coach_json TEXT NOT NULL,
  map_coach_json TEXT NOT NULL,
  familiarity_json TEXT NOT NULL,
  unlocked_cards_json TEXT NOT NULL,
  honor_records_json TEXT NOT NULL,
  season_history_json TEXT NOT NULL,
  ledger_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seasons (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  club_id TEXT NOT NULL,
  seed TEXT NOT NULL,
  rules_version TEXT NOT NULL,
  status TEXT NOT NULL,
  stage_index INTEGER NOT NULL DEFAULT 0,
  active_maps_json TEXT NOT NULL,
  roster_json TEXT NOT NULL,
  team_stats_json TEXT NOT NULL,
  map_lineup_json TEXT NOT NULL,
  tactical_profile_json TEXT NOT NULL,
  tactic_priorities_json TEXT NOT NULL,
  seasonal_buffs_json TEXT NOT NULL,
  starter_packs_json TEXT NOT NULL,
  draft_lineups_by_pack_json TEXT NOT NULL,
  reinforce_pack_json TEXT,
  scout_pack_json TEXT,
  transfer_rerolls_left INTEGER NOT NULL DEFAULT 0,
  transfer_reroll_count INTEGER NOT NULL DEFAULT 0,
  championship_points INTEGER NOT NULL DEFAULT 0,
  stage_results_json TEXT NOT NULL,
  missed_masters_catchup INTEGER NOT NULL DEFAULT 0,
  igl_player_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_seasons_user ON seasons(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS stage_preps (
  id TEXT PRIMARY KEY,
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  stage_index INTEGER NOT NULL,
  budget_total INTEGER NOT NULL,
  points_spent INTEGER NOT NULL DEFAULT 0,
  actions_json TEXT NOT NULL,
  event_json TEXT NOT NULL,
  event_choice_id TEXT,
  attributions_json TEXT NOT NULL,
  next_match_buffs_json TEXT NOT NULL DEFAULT '{}',
  preference_revealed INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE(season_id, stage_index)
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  stage_index INTEGER NOT NULL,
  best_of INTEGER NOT NULL,
  status TEXT NOT NULL,
  away_team_type TEXT NOT NULL DEFAULT 'ai_club',
  away_club_id TEXT,
  away_snapshot_user_id TEXT,
  away_roster_json TEXT NOT NULL,
  veto_state_json TEXT NOT NULL,
  series_maps_json TEXT NOT NULL,
  current_map_index INTEGER NOT NULL DEFAULT 0,
  score_home_maps INTEGER NOT NULL DEFAULT 0,
  score_away_maps INTEGER NOT NULL DEFAULT 0,
  map_prep_json TEXT NOT NULL,
  live_map_state_json TEXT NOT NULL,
  reviews_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_matches_season ON matches(season_id, stage_index);

CREATE TABLE IF NOT EXISTS match_rounds (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  map_index INTEGER NOT NULL,
  round_number INTEGER NOT NULL,
  frame_json TEXT NOT NULL,
  summary_json TEXT,
  event_count INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(match_id, map_index, round_number)
);
CREATE INDEX IF NOT EXISTS idx_match_rounds_lookup ON match_rounds(match_id, map_index, round_number);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id TEXT NOT NULL,
  idem_key TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  request_hash TEXT,
  status TEXT NOT NULL DEFAULT 'done',
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, idem_key, method, path)
);
`;

const POST_MIGRATION_INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users(lower(username)) WHERE username IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_seasons_one_active ON seasons(user_id) WHERE status IN ('drafting', 'active');
CREATE UNIQUE INDEX IF NOT EXISTS idx_matches_one_open ON matches(season_id, stage_index) WHERE status != 'completed';
`;

export function isSqliteConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { errcode?: number; code?: string }).code;
  return (
    code === 'ERR_SQLITE_ERROR' &&
    (err.message.includes('UNIQUE constraint failed') || err.message.includes('SQLITE_CONSTRAINT'))
  ) || err.message.includes('UNIQUE constraint failed');
}

export class ServerDatabase {
  readonly sqlite: DatabaseSync;
  readonly dbPath: string;

  constructor(dbPath = ':memory:') {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.sqlite = new DatabaseSync(dbPath);
    this.sqlite.exec(SCHEMA_SQL);
    this.runMigrations();
    this.sqlite.exec(POST_MIGRATION_INDEXES_SQL);
  }

  private hasColumn(table: string, column: string): boolean {
    const rows = this.sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return rows.some((r) => r.name === column);
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    if (!this.hasColumn(table, column)) {
      this.sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  private runMigrations(): void {
    this.ensureColumn('users', 'token_version', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('matches', 'revision', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('stage_preps', 'revision', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('stage_preps', 'next_match_buffs_json', "TEXT NOT NULL DEFAULT '{}'");
    this.ensureColumn('stage_preps', 'preference_revealed', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('match_rounds', 'summary_json', 'TEXT');
    this.ensureColumn('match_rounds', 'event_count', 'INTEGER');
    this.ensureColumn('idempotency_keys', 'request_hash', 'TEXT');
    this.ensureColumn('idempotency_keys', 'status', "TEXT NOT NULL DEFAULT 'done'");
    this.ensureColumn('seasons', 'scout_pack_json', 'TEXT');
    this.ensureColumn('seasons', 'transfer_rerolls_left', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('seasons', 'transfer_reroll_count', 'INTEGER NOT NULL DEFAULT 0');
  }

  transaction<T>(fn: () => T): T {
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const res = fn();
      this.sqlite.exec('COMMIT');
      return res;
    } catch (err) {
      try {
        this.sqlite.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if SQLite already rolled back the transaction
      }
      throw err;
    }
  }

  ping(): boolean {
    const row = this.sqlite.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return row?.ok === 1;
  }

  close(): void {
    try {
      this.sqlite.exec('PRAGMA optimize;');
      if (this.dbPath !== ':memory:') {
        this.sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      }
    } catch {
      // Ignore cleanup errors on already-closed or read-only handles
    }
    this.sqlite.close();
  }
}
