#!/usr/bin/env node
// Collect public LinkedIn profiles through Apify (harvestapi/linkedin-profile-scraper, ~$4 per 1,000, no LinkedIn login or browser involved).
// This is the ONLY collection path: never the owner's browser session, never a second account.
//
//   APIFY_API_TOKEN=... node scripts/apify-collect.mjs [--refresh] [--dry] [--max-usd 2.5] [--data /workspace/linkedinguessr-data] <slug|url> ...
//   node scripts/apify-collect.mjs --from-list slugs.txt
//
// Writes, per profile (outside git, in the data dir):
//   raw/apify/<slug>.json      the raw Apify item (cache; never re-bought unless --refresh)
//   raw/profiles/<slug>.json   structured profile with FULL experience + education (same shape build6.py writes; clubs preserved/merged from raw/clubs/*.json)
//   raw/inbox/<slug>.json      capture-format record (head/about/exp/edu lines) with "apify": true, so the old tooling still sees it
// Budget: total Apify spend is shared with signup lookups (cap $10/month). Collection may use at most half of min(account limit, $10), so >= half is reserved for signups.
// Spend is read from Apify itself (/users/me/limits) and every run's real cost (usageTotalUsd) is logged to apify-spend.json.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";

const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const DATA = opt("--data", "/workspace/linkedinguessr-data");
const REFRESH = flag("--refresh"), DRY = flag("--dry");
const TOKEN = process.env.APIFY_API_TOKEN;
const PER = 0.004, BATCH = 10, DAILY_MAX = 10;
const skipVals = new Set(["--data", "--max-usd", "--from-list"].map(n => (args.includes(n) ? args[args.indexOf(n) + 1] : null)).filter(Boolean));
const slugOf = s => { const m = String(s).match(/linkedin\.com\/in\/([^/?#\s]+)/i); return (m ? m[1] : String(s)).replace(/\/$/, "").trim(); };
let inputs = args.filter(a => !a.startsWith("--") && !skipVals.has(a));
if (opt("--from-list", "")) inputs.push(...readFileSync(opt("--from-list"), "utf8").split(/\s+/).filter(Boolean));
inputs = [...new Set(inputs.map(slugOf).filter(s => /^[A-Za-z0-9\-_%]{3,100}$/.test(s)))];
if (!inputs.length) { console.error("give slugs or LinkedIn URLs"); process.exit(2); }
if (!TOKEN && !DRY) { console.error("APIFY_API_TOKEN is not set"); process.exit(2); }

const api = async (path, init = {}) => {
  const r = await fetch(`https://api.apify.com/v2/${path}`, { ...init, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`apify ${path.split("?")[0]} -> ${r.status}`);
  return r.json();
};

// ---- mapping: Apify item -> our structured profile + capture lines ----
const clean = s => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim();
const dateTxt = d => (!d ? "" : /present/i.test(d.text || "") ? "Present" : d.month && d.year ? `${String(d.month).slice(0, 3)} ${d.year}` : d.year ? String(d.year) : clean(d.text));
export function mapItem(it, clubs = []) {
  const experience = (it.experience || []).map(x => ({ title: clean(x.position), company: clean(x.companyName), start: dateTxt(x.startDate), end: dateTxt(x.endDate) || "Present", duration: clean(x.duration), _desc: String(x.description || ""), _type: clean(x.employmentType), _loc: clean(x.location) })).filter(x => x.title);
  const education = (it.education || []).map(x => ({ school: clean(x.schoolName), degree: clean([x.degree, x.fieldOfStudy].filter(Boolean).join(", ")), start: dateTxt(x.startDate), end: dateTxt(x.endDate) })).filter(x => x.school);
  const lines = ["Experience"];
  for (const e of experience) {
    lines.push(e.title, `${e.company}${e._type ? ` · ${e._type}` : ""}`, `${e.start}${e.end ? ` - ${e.end}` : ""}${e.duration ? ` · ${e.duration}` : ""}`);
    if (e._loc) lines.push(e._loc);
    for (const p of e._desc.split("\n").map(clean).filter(Boolean)) lines.push(p);
  }
  const eduLines = education.flatMap(e => [e.school, e.degree, `${e.start} - ${e.end}`].filter(Boolean));
  const name = clean([it.firstName, it.lastName].filter(Boolean).join(" "));
  const location = clean(it.location?.linkedinText || it.location?.parsed?.text || "");
  const profile = { name, url: `https://www.linkedin.com/in/${it.publicIdentifier}/`, headline: clean(it.headline), location, about: String(it.about || "").slice(0, 2000),
    experience: experience.map(({ _desc, _type, _loc, ...r }) => r), education, ...(clubs.length ? { clubs } : {}), experience_source: "apify", raw_experience_lines: lines, raw_education_lines: eduLines };
  const capture = { slug: it.publicIdentifier, apify: true, head: [name, "", clean(it.headline), location], about: profile.about, exp: lines, edu: eduLines };
  return { profile, capture };
}
if (process.argv[1] && process.argv[1].endsWith("apify-collect.mjs") && !process.env.APIFY_COLLECT_IMPORT) await main();

async function main() {
  // LinkedIn data rule (Dec 2 2026): DISABLED unless PJ gave a fresh explicit OK today. Set LINKEDIN_PULL_OK to today's date (YYYY-MM-DD) only after that OK.
  // Even then: at most DAILY_MAX profiles a day, counted from the ledger. Dry runs never touch the network.
  const today = new Date().toLocaleDateString("en-CA");
  if (!DRY) {
    if (process.env.LINKEDIN_PULL_OK !== today) { console.error("apify-collect is DISABLED (LinkedIn data rule, Dec 2 2026): no pulls without PJ's fresh explicit OK. See README."); process.exit(3); }
    const ledgerPath = `${DATA}/apify-spend.json`;
    const doneToday = (existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf8")).runs : []).filter(r => String(r.at).slice(0, 10) === today).reduce((n, r) => n + (r.profiles || 0), 0);
    if (doneToday + inputs.length > DAILY_MAX) { console.error(`daily limit: ${doneToday} profiles already pulled today, ${inputs.length} requested, max ${DAILY_MAX}/day`); process.exit(3); }
  }
  for (const d of ["raw/apify", "raw/profiles", "raw/inbox"]) mkdirSync(`${DATA}/${d}`, { recursive: true });
  const clubOf = {};
  for (const k of ["shift", "v1", "tek"]) { const f = `${DATA}/raw/clubs/${k}.json`; if (existsSync(f)) for (const m of JSON.parse(readFileSync(f, "utf8")).members || []) (clubOf[m.slug] ||= new Set()).add(k); }
  const have = new Set(readdirSync(`${DATA}/raw/apify`).map(f => f.replace(/\.json$/, "")));
  const todo = inputs.filter(s => REFRESH || !have.has(s));
  const ledgerFile = `${DATA}/apify-spend.json`;
  const ledger = existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, "utf8")) : { runs: [] };
  console.log(`${inputs.length} requested, ${inputs.length - todo.length} already cached, ${todo.length} to fetch (~$${(todo.length * PER).toFixed(3)})`);
  if (DRY || !todo.length) return;

  // budget: collection <= half of min(account limit, $10); account-wide usage (signups included) is read from Apify
  const lim = (await api("users/me/limits")).data;
  const cap = Math.min(Number(lim.limits.maxMonthlyUsageUsd) || 5, 10);
  const used = Number(lim.current.monthlyUsageUsd) || 0;
  const cycle = lim.monthlyUsageCycle?.startAt || "";
  const spentColl = ledger.runs.filter(r => r.at >= cycle).reduce((s, r) => s + r.usd, 0);
  const collCap = Number(opt("--max-usd", cap / 2));
  console.log(`account usage $${used.toFixed(3)} of $${cap} limit; collection this cycle $${spentColl.toFixed(3)} of $${collCap.toFixed(2)} allowed`);
  let allowed = Math.max(0, Math.min(Math.floor((collCap - spentColl) / PER), Math.floor((cap - 0.25 - used) / PER)));
  if (allowed < todo.length) console.log(`budget allows only ${allowed} of ${todo.length}; the rest are skipped`);
  const queue = todo.slice(0, allowed);
  let ok = 0, miss = [], cost = 0;
  for (let i = 0; i < queue.length; i += BATCH) {
    const batch = queue.slice(i, i + BATCH);
    const run = (await api("acts/harvestapi~linkedin-profile-scraper/runs?waitForFinish=120", { method: "POST", body: JSON.stringify({ profileScraperMode: "Profile details no email ($4 per 1k)", queries: batch.map(s => `https://www.linkedin.com/in/${s}`) }) })).data;
    if (run.status !== "SUCCEEDED") { console.log("run", run.id, run.status, "-> stopping"); break; }
    const items = await api(`datasets/${run.defaultDatasetId}/items?format=json`);
    await new Promise(r => setTimeout(r, 1500));
    const usd = Number((await api(`actor-runs/${run.id}`)).data.usageTotalUsd) || items.length * PER;
    cost += usd; ledger.runs.push({ at: new Date().toISOString().slice(0, 19).replace("T", " "), run: run.id, profiles: items.length, usd });
    const bySlug = new Map(items.filter(x => x.publicIdentifier || x.originalQuery).map(x => [slugOf(x.originalQuery?.query || x.linkedinUrl || x.publicIdentifier).toLowerCase(), x]));
    for (const s of batch) {
      const it = bySlug.get(s.toLowerCase());
      if (!it || !it.experience) { miss.push(s); continue; }
      it.publicIdentifier = it.publicIdentifier || s;
      writeFileSync(`${DATA}/raw/apify/${s}.json`, JSON.stringify(it));
      const pf = `${DATA}/raw/profiles/${s}.json`;
      const prev = existsSync(pf) ? JSON.parse(readFileSync(pf, "utf8")) : null;
      const { profile, capture } = mapItem({ ...it, publicIdentifier: s }, [...new Set([...(prev?.clubs || []), ...(clubOf[s] || [])])].sort());
      writeFileSync(pf, JSON.stringify(profile, null, 1));
      writeFileSync(`${DATA}/raw/inbox/${s}.json`, JSON.stringify(capture));
      ok++;
      console.log(`  ${s}: ${profile.experience.length} roles (${(it.experience || []).filter(x => x.startDate).length} dated), ${profile.education.length} schools${prev ? `, was ${prev.experience.length} roles` : ""}`);
    }
    writeFileSync(ledgerFile, JSON.stringify(ledger, null, 1));
  }
  console.log(`done: ${ok} written, ${miss.length} not found/private${miss.length ? " (" + miss.join(", ") + ")" : ""}; cost $${cost.toFixed(4)} (Apify-reported)`);
}
