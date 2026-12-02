-- Public figures for the Global Daily: career facts from public sources only (Wikipedia). Kept apart from `profiles`
-- (no consent model needed: public record, source link per person, never mixed into the connections deck).
CREATE TABLE IF NOT EXISTS public_figures (
  id TEXT PRIMARY KEY,               -- pf-###
  full_name TEXT NOT NULL,
  field TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  bio TEXT NOT NULL DEFAULT '',
  clues TEXT NOT NULL,               -- JSON array, earliest first
  source_url TEXT NOT NULL,          -- the page every clue was checked against
  source_label TEXT NOT NULL DEFAULT 'Wikipedia',
  verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed'))
);
