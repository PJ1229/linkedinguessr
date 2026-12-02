#!/usr/bin/env node
// Daily drip-seed: add the next N (default 20) people who are not in the production database yet.
//   node scripts/seed-next.mjs [--refresh fx-001,fx-002] [--limit 20] [--clubs] [--data /workspace/linkedinguessr-data/connections.json] [--out /workspace/linkedinguessr-data/seed-next.js] [--dry]
// Order is stable and deterministic: University of Michigan first, then tech/engineering people, then higher "signal"
// (big tech / notable startups, research labs, founder roles, top internships, engineering/CS majors), then id.
// Idempotent: the generated JS looks at the ids already in D1 (any status, including removed) when it RUNS and only inserts ids it
// has never seen, so re-running adds the next 20, never refreshes or revives anybody, and a removed person is never re-added.
// Real data: the output file lives outside the repo; run it with the Cloudflare MCP execute tool, then delete it.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { seedSql } from "./seed-sql.mjs";
import { validateSeedRecord } from "../src/lib/profile.js";
import { signalScore, isTech } from "../src/lib/signal.js";
import { schoolsOf } from "../src/lib/schools.js";
import { clubsOf } from "../src/lib/clubs.js";

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const path = opt("--data", "/workspace/linkedinguessr-data/connections.json");
const out = opt("--out", "/workspace/linkedinguessr-data/seed-next.js");
const refresh = opt("--refresh", "").split(",").filter(Boolean);
const limit = Math.max(1, Math.min(100, Number(opt("--limit", 20))));
const DB_ID = process.env.LG_D1_ID || "12a333bf-0f4d-4a65-a28f-ceef4623e0b9";
const ACCOUNT = process.env.CF_ACCOUNT_ID || "be843dda3784308eefdbce97caf68a7a";
if (!existsSync(path)) { console.error(`No data at ${path}`); process.exit(2); }

const rank = r => ({ um: schoolsOf(r).some(s => s.key === "university of michigan") ? 1 : 0, tech: isTech(r) ? 1 : 0, sig: signalScore(r) });
// UMich-affiliated only (school or a UMich club). Pass --all to include everyone (PJ: keep UMich only for now).
const umOnly = !args.includes("--all");
const clubsOnly = args.includes("--clubs"); // only people on a club page (Shift, V1, TEK)
const isUm = r => schoolsOf(r).some(s => s.key === "university of michigan") || clubsOf(r).length > 0;
const good = [], bad = [], skippedNonUm = [];
for (const r of JSON.parse(readFileSync(path, "utf8"))) {
  if (umOnly && !isUm(r)) { skippedNonUm.push(r.id); continue; }
  if (clubsOnly && !clubsOf(r).length) continue;
  const v = validateSeedRecord(r);
  if (v.errors?.length) { bad.push(`${r.id}: ${JSON.stringify(v.errors).slice(0, 120)}`); continue; }
  good.push({ ...v.value, consentAt: r.consentAt || "2026-12-02", _rank: rank(r) });
}
good.sort((a, b) => b._rank.um - a._rank.um || b._rank.tech - a._rank.tech || b._rank.sig - a._rank.sig || (a.id < b.id ? -1 : 1));
const sqls = seedSql(good, "seed");
const ordered = good.map((r, i) => [r.id, sqls[i]]);
const q = `/accounts/${ACCOUNT}/d1/database/${DB_ID}/query`;
// --refresh id,id: re-apply corrected data to people already live (updates only active 'seed' rows; a removed person is never touched or revived).
const js = refresh.length ? `async () => {
  const run = sql => cloudflare.request({ method: 'POST', path: '${q}', body: { sql } });
  const all = ${JSON.stringify(ordered.filter(([id]) => refresh.includes(id)))};
  for (const [, sql] of all) await run(sql);
  return { refreshed: all.map(a => a[0]) };
}` : `async () => {
  const run = sql => cloudflare.request({ method: 'POST', path: '${q}', body: { sql } });
  const all = ${JSON.stringify(ordered)};
  const have = new Set((await run("SELECT id FROM profiles")).result[0].results.map(r => r.id));
  const todo = all.filter(([id]) => !have.has(id)).slice(0, ${limit});
  for (const [, sql] of todo) await run(sql);
  const c = await run("SELECT source, status, count(*) n FROM profiles GROUP BY source, status");
  return { added: todo.length, addedIds: todo.map(t => t[0]), stillUnseeded: all.filter(([id]) => !have.has(id)).length - todo.length, totals: c.result[0].results };
}`;
if (args.includes("--dry")) {
  console.log(`dry run: ${good.length} valid, ${bad.length} invalid. Next ${limit} in order (id, UMich, tech, signal):`);
  for (const r of good.slice(0, limit)) console.log(`  ${r.id}  um=${r._rank.um} tech=${r._rank.tech} sig=${r._rank.sig}`);
} else {
  writeFileSync(out, js, { mode: 0o600 });
  console.log(`wrote ${out} (${good.length} candidates in order; will insert the first ${limit} not already in D1). Run it with the Cloudflare MCP execute tool, then delete the file.`);
}
if (bad.length) console.log(`skipped ${bad.length} invalid records:\n  ` + bad.join("\n  "));
