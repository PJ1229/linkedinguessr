// One-button import: look up a public LinkedIn profile by its URL through a paid enrichment API (Apify "harvestapi/linkedin-profile-scraper",
// $3.20-4 per 1,000 profiles). Off unless the SCRAPER_API_KEY secret exists. The result only fills the editable preview: nothing is stored or shown
// publicly until the player checks the steps and taps the consent box. Swap providers by changing lookupProfile + mapProfile.
const MONTH = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const URL_RE = /^https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([A-Za-z0-9\-_%]{3,100})\/?(?:[?#].*)?$/i;
const clip = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

// LinkedIn data rule (Dec 2 2026): off unless BOTH the key and SCRAPER_ENABLED=1 are set, and only after the owner's fresh explicit OK.
export const scraperEnabled = env => !!env.SCRAPER_API_KEY && String(env.SCRAPER_ENABLED) === "1";

export function parseProfileUrl(raw) {
  const m = String(raw || "").trim().match(URL_RE);
  return m ? { vanity: m[1], url: `https://www.linkedin.com/in/${m[1]}` } : null;
}

// {month:"Jan", year:2024, text:"Jan 2024"} | {text:"Present"} -> months since year 0 (null when unknown)
const point = d => (d && d.year ? d.year * 12 + (MONTH[String(d.month || "").slice(0, 3).toLowerCase()] ?? 0) : null);
const shortDate = d => (!d ? "" : d.text === "Present" || /present/i.test(d.text || "") ? "Present" : d.year ? `${d.month ? String(d.month).slice(0, 3) + " " : ""}${d.year}` : clip(d.text, 12));
function whenOf(a, b) {
  const s = shortDate(a), e = shortDate(b);
  if (!s) return "";
  if (!e || e === s) return s;
  const ms = s.match(/^([A-Z][a-z]{2}) (\d{4})$/), me = e.match(/^([A-Z][a-z]{2}) (\d{4})$/);
  return ms && me && ms[2] === me[2] ? `${ms[1]} – ${me[1]} ${ms[2]}` : `${s} – ${e}`;
}
function yearsBetween(a, b, now) {
  const s = point(a); if (s == null) return 0;
  const e = shortDate(b) === "Present" || !b || !b.year ? now.getUTCFullYear() * 12 + now.getUTCMonth() : point(b);
  return Math.max(0, Math.round(((e - s) / 12) * 2) / 2);
}
const tidyDesc = s => String(s || "").replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").split("\n").map(l => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n").slice(0, 1000);

// harvestapi item -> { name, rows } with the same row shape the PDF/paste importer produces (earliest first, at most 6).
export function mapProfile(item, now = new Date()) {
  const rows = [];
  for (const x of Array.isArray(item?.experience) ? item.experience : []) {
    const title = clip(x.position || x.title, 150); if (!title) continue;
    const when = whenOf(x.startDate, x.endDate);
    rows.push({ title, org: clip(x.companyName, 120), years: yearsBetween(x.startDate, x.endDate, now), ...(when ? { when } : {}), desc: tidyDesc(x.description), sort: point(x.startDate) ?? 0, kind: "job" });
  }
  for (const x of Array.isArray(item?.education) ? item.education : []) {
    const school = clip(x.schoolName, 120); if (!school) continue;
    const degree = clip([x.degree, x.fieldOfStudy].filter(Boolean).join(", "), 150);
    const when = whenOf(x.startDate, x.endDate);
    rows.push({ title: degree || school, org: degree ? school : "", years: yearsBetween(x.startDate, x.endDate, now), ...(when ? { when } : {}), desc: "", sort: point(x.startDate) ?? 0, kind: "edu" });
  }
  // 3-6 steps, earliest first: keep the two most recent schools (the school is what For You matches on), then fill with the most recent jobs.
  const edu = rows.filter(r => r.kind === "edu").sort((a, b) => b.sort - a.sort).slice(0, 2);
  // One role per organization first (a person's three roles at one employer shouldn't crowd out the rest), then fill any gaps.
  const byRecent = rows.filter(r => r.kind === "job").sort((a, b) => b.sort - a.sort), seen = new Set(), jobs = [];
  for (const r of byRecent) if (jobs.length < 6 - edu.length && !seen.has(r.org.toLowerCase())) { seen.add(r.org.toLowerCase()); jobs.push(r); }
  for (const r of byRecent) if (jobs.length < 6 - edu.length && !jobs.includes(r)) jobs.push(r);
  const out = [...edu, ...jobs].sort((a, b) => a.sort - b.sort).map(({ sort, kind, ...r }) => ({ ...r, ...(r.org ? {} : { org: undefined }), ...(r.desc ? {} : { desc: undefined }) }));
  const name = clip([item?.firstName, item?.lastName].filter(Boolean).join(" "), 120);
  return { name, rows: out };
}

export const COST_PER_PROFILE_USD = 0.004; // harvestapi "Profile details": $4 per 1,000 (confirmed against the run's usageTotalUsd)

// Calls the provider once: start the run, wait up to 60s, read the one result, then read the run again for the real cost.
// Throws Error with .code in {"disabled","notfound","failed"}. Returns { name, rows, runId, costUsd }.
export async function lookupProfile(env, url, fetchImpl = fetch) {
  if (!scraperEnabled(env)) throw Object.assign(new Error("disabled"), { code: "disabled" });
  const base = env.ENVIRONMENT === "dev" && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(env.SCRAPER_MOCK_BASE || "") ? env.SCRAPER_MOCK_BASE : "https://api.apify.com"; // mock only in local dev
  const headers = { "content-type": "application/json", authorization: `Bearer ${env.SCRAPER_API_KEY}` };
  const call = (path, init = {}) => fetchImpl(`${base}/v2/${path}`, { ...init, headers, signal: AbortSignal.timeout(70000) }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  const started = await call("acts/harvestapi~linkedin-profile-scraper/runs?waitForFinish=60", { method: "POST", body: JSON.stringify({ profileScraperMode: "Profile details no email ($4 per 1k)", queries: [url] }) });
  const run = started?.data;
  if (!run?.id) throw Object.assign(new Error("failed"), { code: "failed" });
  if (run.status !== "SUCCEEDED") { call(`actor-runs/${run.id}/abort`, { method: "POST" }); throw Object.assign(new Error("failed"), { code: "failed" }); }
  const items = await call(`datasets/${run.defaultDatasetId}/items?format=json&limit=1`);
  const item = Array.isArray(items) ? items[0] : null;
  if (!item || (!item.experience?.length && !item.education?.length)) throw Object.assign(new Error("notfound"), { code: "notfound", runId: run.id });
  const fin = await call(`actor-runs/${run.id}`);
  const costUsd = Number(fin?.data?.usageTotalUsd) > 0 ? Number(fin.data.usageTotalUsd) : COST_PER_PROFILE_USD;
  return { ...mapProfile(item), runId: run.id, costUsd };
}

// ---- spend caps (ledger table scraper_usage) ----
// The Apify billing cycle starts on SCRAPER_CYCLE_DAY (default 2, matching the account's cycle); the monthly cap defaults to $9.50 and the soft daily cap to 150 lookups.
export function cycleStart(now, day = 2) {
  const d = Math.min(28, Math.max(1, Number(day) || 1));
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  const start = now.getUTCDate() >= d ? new Date(Date.UTC(y, m, d)) : new Date(Date.UTC(y, m - 1, d));
  return start.toISOString().slice(0, 19).replace("T", " ");
}
export async function scraperBudget(env, now = new Date()) {
  const monthCap = Number(env.SCRAPER_MONTHLY_CAP_USD) || 9.5, dayCap = Number(env.SCRAPER_DAILY_CAP) || 150;
  const m = await env.DB.prepare("SELECT COALESCE(SUM(cost_usd), 0) s FROM scraper_usage WHERE created_at >= ?").bind(cycleStart(now, env.SCRAPER_CYCLE_DAY)).first();
  const d = await env.DB.prepare("SELECT COUNT(*) n FROM scraper_usage WHERE created_at >= datetime('now', '-1 day')").first();
  const spent = Number(m?.s) || 0;
  return { ok: spent + COST_PER_PROFILE_USD <= monthCap && (d?.n || 0) < dayCap, spent, monthCap, today: d?.n || 0, dayCap, reason: spent + COST_PER_PROFILE_USD > monthCap ? "month" : (d?.n || 0) >= dayCap ? "day" : null };
}
