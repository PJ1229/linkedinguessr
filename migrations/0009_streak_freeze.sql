-- Streak freeze + week dots. Additive only: three new columns with defaults, nothing dropped or rewritten.
ALTER TABLE accounts ADD COLUMN freezes INTEGER NOT NULL DEFAULT 0;      -- banked freezes (max 1)
ALTER TABLE accounts ADD COLUMN played_days TEXT NOT NULL DEFAULT '';    -- comma list of the last 14 days a daily was finished
ALTER TABLE accounts ADD COLUMN frozen_days TEXT NOT NULL DEFAULT '';    -- comma list of days a freeze covered
