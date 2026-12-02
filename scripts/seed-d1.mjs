#!/usr/bin/env node
// Load the consented connections seed into the production D1 database.
// Usage: node scripts/seed-d1.mjs [path-to-connections.json] [--out file.js]
// Validates first (same rules as `npm run validate`), then writes a JS file for the Cloudflare MCP execute tool.
// The output contains real people's data: it is written OUTSIDE the repo and should be deleted after running.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { seedSql } from "./seed-sql.mjs";
import { validateSeedRecord } from "../src/lib/profile.js";

const args = process.argv.slice(2);
const path = args.find(a => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--out") || "/workspace/linkedinguessr-data/connections.json";
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "/workspace/linkedinguessr-data/seed-d1.js";
const DB_ID = process.env.LG_D1_ID || "12a333bf-0f4d-4a65-a28f-ceef4623e0b9";
const ACCOUNT = process.env.CF_ACCOUNT_ID || "be843dda3784308eefdbce97caf68a7a";
if (!existsSync(path)) { console.error(`No seed at ${path}`); process.exit(2); }
try { execFileSync("node", [new URL("./validate-seed.mjs", import.meta.url).pathname, path], { stdio: "inherit" }); }
catch { console.error("Seed failed validation; nothing written."); process.exit(1); }

const records = JSON.parse(readFileSync(path, "utf8")).map(r => {
  const v = validateSeedRecord(r).value;
  return { ...v, consentAt: r.consentAt || new Date().toISOString().slice(0, 10) };
});
const stmts = seedSql(records, "seed");
const chunks = [];
for (let i = 0; i < stmts.length; i += 25) chunks.push(stmts.slice(i, i + 25).join("\n"));
const js = `async () => { const chunks = ${JSON.stringify(chunks)}; let n = 0;
  for (const sql of chunks) { await cloudflare.request({ method: 'POST', path: '/accounts/${ACCOUNT}/d1/database/${DB_ID}/query', body: { sql } }); n++; }
  const c = await cloudflare.request({ method: 'POST', path: '/accounts/${ACCOUNT}/d1/database/${DB_ID}/query', body: { sql: "SELECT status, count(*) n FROM profiles WHERE source = 'seed' GROUP BY status" } });
  return { batches: n, seed: c.result[0].results }; }`;
writeFileSync(out, js);
console.log(`wrote ${out} (${records.length} profiles, ${chunks.length} batches). Run with the Cloudflare MCP execute tool, then delete the file.`);
