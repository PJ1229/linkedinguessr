-- One-button import spend ledger: one row per paid profile lookup (Apify harvestapi, ~$0.004 each). Powers the monthly spend cap and the daily soft cap.
CREATE TABLE IF NOT EXISTS scraper_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT,
  run_id TEXT,
  cost_usd REAL NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS scraper_usage_at ON scraper_usage (created_at);
