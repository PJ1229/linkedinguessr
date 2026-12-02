-- Optional "Sign in with LinkedIn" (OpenID Connect: openid, profile, email only).
-- Guests never touch these tables. An account always owns one profile row (status 'hidden' until the
-- player adds career steps and gives explicit consent, then 'active').
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  sub TEXT NOT NULL,                 -- LinkedIn's member identifier for this app
  name TEXT NOT NULL,
  email TEXT,                        -- private; never shown or shared
  picture TEXT,                      -- the player's own avatar on their account page only
  profile_id TEXT,
  streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  last_daily TEXT,                   -- America/Detroit date of the last finished daily
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider, sub)
);
CREATE INDEX IF NOT EXISTS accounts_profile ON accounts (profile_id);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account_id);
