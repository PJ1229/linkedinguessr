-- Daily challenge decks, friend challenges, aggregate "stumped" stats, daily results.
CREATE TABLE IF NOT EXISTS daily_decks (
  day TEXT PRIMARY KEY,           -- America/Detroit date, YYYY-MM-DD
  ids TEXT NOT NULL,              -- JSON array of profile ids, in play order
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS daily_results (
  day TEXT NOT NULL,
  game_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  PRIMARY KEY (day, game_id)
);
CREATE TABLE IF NOT EXISTS challenges (
  code TEXT PRIMARY KEY,          -- random; never contains a name
  ids TEXT NOT NULL,              -- JSON array of profile ids
  creator_score INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS profile_stats (
  profile_id TEXT PRIMARY KEY,
  plays INTEGER NOT NULL DEFAULT 0,
  solved INTEGER NOT NULL DEFAULT 0,
  stumped INTEGER NOT NULL DEFAULT 0,
  clues_total INTEGER NOT NULL DEFAULT 0   -- clues used across solved rounds
);
