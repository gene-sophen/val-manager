-- =============================================================================
-- FUTURE MIGRATION REFERENCE ONLY (NOT USED BY CURRENT RUNTIME)
-- =============================================================================
-- The current production backend (`apps/server/src/db.ts`) runs on Node 26's
-- built-in `node:sqlite` (WAL mode). This file is maintained solely as a
-- PostgreSQL 16 schema reference for future multi-instance horizontal scaling.
-- =============================================================================

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE,
  password_hash TEXT,
  is_guest BOOLEAN NOT NULL DEFAULT TRUE,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users(lower(username)) WHERE username IS NOT NULL;

CREATE TABLE IF NOT EXISTS careers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  coach_json JSONB NOT NULL,
  map_coach_json JSONB NOT NULL,
  familiarity_json JSONB NOT NULL,
  unlocked_cards_json JSONB NOT NULL,
  honor_records_json JSONB NOT NULL,
  season_history_json JSONB NOT NULL,
  ledger_json JSONB NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  active_maps_json JSONB NOT NULL,
  roster_json JSONB NOT NULL,
  team_stats_json JSONB NOT NULL,
  map_lineup_json JSONB NOT NULL,
  tactical_profile_json JSONB NOT NULL,
  tactic_priorities_json JSONB NOT NULL,
  seasonal_buffs_json JSONB NOT NULL,
  starter_packs_json JSONB NOT NULL,
  draft_lineups_by_pack_json JSONB NOT NULL,
  reinforce_pack_json JSONB,
  championship_points INTEGER NOT NULL DEFAULT 0,
  stage_results_json JSONB NOT NULL,
  missed_masters_catchup BOOLEAN NOT NULL DEFAULT FALSE,
  igl_player_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_seasons_user ON seasons(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_seasons_one_active ON seasons(user_id) WHERE status IN ('drafting', 'active');

CREATE TABLE IF NOT EXISTS stage_preps (
  id TEXT PRIMARY KEY,
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  stage_index INTEGER NOT NULL,
  budget_total INTEGER NOT NULL,
  points_spent INTEGER NOT NULL DEFAULT 0,
  actions_json JSONB NOT NULL,
  event_json JSONB NOT NULL,
  event_choice_id TEXT,
  attributions_json JSONB NOT NULL,
  next_match_buffs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  preference_revealed BOOLEAN NOT NULL DEFAULT FALSE,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
  away_roster_json JSONB NOT NULL,
  veto_state_json JSONB NOT NULL,
  series_maps_json JSONB NOT NULL,
  current_map_index INTEGER NOT NULL DEFAULT 0,
  score_home_maps INTEGER NOT NULL DEFAULT 0,
  score_away_maps INTEGER NOT NULL DEFAULT 0,
  map_prep_json JSONB NOT NULL,
  live_map_state_json JSONB NOT NULL,
  reviews_json JSONB NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_matches_season ON matches(season_id, stage_index);
CREATE UNIQUE INDEX IF NOT EXISTS idx_matches_one_open ON matches(season_id, stage_index) WHERE status != 'completed';

CREATE TABLE IF NOT EXISTS match_rounds (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  map_index INTEGER NOT NULL,
  round_number INTEGER NOT NULL,
  frame_json JSONB NOT NULL,
  summary_json JSONB,
  event_count INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(match_id, map_index, round_number)
);
CREATE INDEX IF NOT EXISTS idx_match_rounds_lookup ON match_rounds(match_id, map_index, round_number);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id TEXT NOT NULL,
  idem_key TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json JSONB NOT NULL,
  request_hash TEXT,
  status TEXT NOT NULL DEFAULT 'done',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, idem_key, method, path)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at);
