#!/usr/bin/env node
// Validate the connections seed (or the dev fixtures with --fixtures).
// Usage: node scripts/validate-seed.mjs [path] [--fixtures] [--json]
// Default path: /workspace/linkedinguessr-data/connections.json (outside the repo; real data never goes in git).
import { readFileSync, existsSync } from "node:fs";
import { validateSeedRecord } from "../src/lib/profile.js";
import { findCompanyNames } from "../src/lib/companies.js";

const args = process.argv.slice(2);
const fixtures = args.includes("--fixtures");
const path = args.find(a => !a.startsWith("--")) || process.env.LG_SEED || "/workspace/linkedinguessr-data/connections.json";
if (!existsSync(path)) { console.error(`No seed file at ${path}. The game shows its empty state until one is loaded.`); process.exit(2); }

let data;
try { data = JSON.parse(readFileSync(path, "utf8")); } catch (e) { console.error(`Not valid JSON: ${e.message}`); process.exit(1); }
if (!Array.isArray(data)) { console.error("Seed must be one JSON array"); process.exit(1); }

const errors = [], warnings = [], ids = new Set(), urls = new Set();
const mix = { field: {}, seniority: {}, pivots: 0, clueCounts: {} };
const bump = (o, k) => (o[k || "(none)"] = (o[k || "(none)"] || 0) + 1);

data.forEach((rec, i) => {
  const where = `#${i} ${rec?.id ?? "(no id)"}`;
  const r = fixtures && rec.devFixture ? validateSeedRecord({ ...rec, devFixture: false }) : validateSeedRecord(rec);
  if (!fixtures && rec.devFixture) r.errors.push("dev fixture in the real seed");
  if (fixtures && !rec.devFixture) r.errors.push("fixture missing devFixture: true");
  if (!fixtures && !rec.linkedinUrl) r.warnings.push("no linkedinUrl (reveal will show the name only)");
  if (ids.has(rec.id)) r.errors.push("duplicate id"); ids.add(rec.id);
  if (rec.linkedinUrl) { if (urls.has(rec.linkedinUrl)) r.errors.push("duplicate linkedinUrl"); urls.add(rec.linkedinUrl); }
  for (const c of rec.clues || []) { const hits = findCompanyNames(c.orgType); if (hits.length) r.errors.push(`orgType names a company: ${hits.join(", ")}`); }
  r.errors.forEach(e => errors.push(`${where}: ${e}`));
  r.warnings.forEach(w => warnings.push(`${where}: ${w}`));
  const v = r.value || rec;
  bump(mix.field, v.field); bump(mix.seniority, v.seniority); bump(mix.clueCounts, String(rec.clues?.length));
  if (rec.pivot) mix.pivots++;
});

const n = data.length;
const pct = k => `${k} (${n ? Math.round((k / n) * 1000) / 10 : 0}%)`;
const table = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${k.padEnd(24)} ${pct(v)}`).join("\n");
const report = `Seed: ${path}
Profiles: ${n}${fixtures ? " (dev fixtures)" : ""}
Field mix:
${table(mix.field)}
Seniority mix:
${table(mix.seniority)}
Pivots: ${pct(mix.pivots)}
Clue counts:
${table(mix.clueCounts)}
Company-name check: ${errors.some(e => /company/.test(e)) ? "FAILED" : "passed (no known company names in orgType or titles)"}
Warnings: ${warnings.length}${warnings.length ? "\n  " + warnings.slice(0, 40).join("\n  ") + (warnings.length > 40 ? `\n  …and ${warnings.length - 40} more` : "") : ""}
Errors: ${errors.length}${errors.length ? "\n  " + errors.join("\n  ") : ""}`;
console.log(args.includes("--json") ? JSON.stringify({ n, mix, errors, warnings }, null, 2) : report);
process.exit(errors.length ? 1 : 0);
