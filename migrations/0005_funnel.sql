-- Sign-up funnel timestamps (no personal data): signed in = the account row; the rest are set once, first time they happen.
ALTER TABLE accounts ADD COLUMN import_started_at TEXT;
ALTER TABLE accounts ADD COLUMN imported_at TEXT;
ALTER TABLE accounts ADD COLUMN import_method TEXT;
ALTER TABLE accounts ADD COLUMN published_at TEXT;
