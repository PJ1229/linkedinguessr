-- LinkedInGuessr D1 schema
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('seed', 'signup', 'fixture')),
  display_name TEXT NOT NULL,
  full_name TEXT,
  linkedin_url TEXT,
  clues TEXT NOT NULL,              -- JSON array, earliest first
  bio TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',  -- JSON array
  field TEXT,
  current_role TEXT,
  seniority TEXT,
  pivot INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removal_requested', 'removed', 'hidden')),
  edit_token_hash TEXT UNIQUE,      -- sign-ups only; the raw token lives in the private edit link
  invite_code TEXT UNIQUE,          -- sign-ups only; public
  invited_by TEXT,                  -- profile id of the inviter (1st-degree edge)
  is_owner INTEGER NOT NULL DEFAULT 0, -- seeded connections are 1st-degree to the owner
  reports INTEGER NOT NULL DEFAULT 0,
  consent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS profiles_status ON profiles (status, source);
CREATE INDEX IF NOT EXISTS profiles_invited_by ON profiles (invited_by);

CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  player_id TEXT,
  state TEXT NOT NULL,
  finished INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS removal_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL,
  note TEXT,
  contact TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT,
  resolution TEXT
);

CREATE TABLE IF NOT EXISTS rate_limits (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
