// Minimal D1 stand-in over node:sqlite for tests.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Stmt(this.db, this.sql, args); }
  async first(col) { const r = this.db.prepare(this.sql).get(...this.args); return r ? (col ? r[col] : { ...r }) : null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args).map(r => ({ ...r })) }; }
  async run() { const r = this.db.prepare(this.sql).run(...this.args); return { meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } }; }
}

export function makeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(["0001_init", "0002_names", "0003_accounts", "0004_public_figures", "0005_funnel", "0006_clubs", "0007_claim", "0008_scraper_usage", "0009_streak_freeze"].map(f => readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8")).join("\n"));
  return {
    raw: db,
    prepare: sql => new Stmt(db, sql),
    batch: async stmts => { const out = []; for (const s of stmts) out.push(await s.run()); return out; },
    exec: async sql => db.exec(sql)
  };
}
