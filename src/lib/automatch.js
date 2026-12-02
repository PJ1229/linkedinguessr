// Auto-link on sign-in: does the LinkedIn account name (normalized + fuzzy) point at exactly one public profile?
// Only the name is compared: profiles carry no photo. The caller shows "Is this you?" and links only after the player taps yes.
import { norm, matchDetail } from "./names.js";

const SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv", "mba", "phd", "md", "cpa", "pmp", "pe", "esq", "dds", "rn", "cfa", "msc", "ms", "mph", "dr"]);

// "Dr. Peter J. Kim, MBA" -> ["peter", "j", "kim"]
export function cleanAccountName(raw) {
  const t = norm(raw).split(" ").filter(w => w && !SUFFIX.has(w));
  return t;
}

// candidates: rowToProfile-shaped objects (fullName/displayName). Returns { match, exact, others } where match is the single confident candidate or null.
export function findLinkMatch(accountName, candidates) {
  const t = cleanAccountName(accountName);
  if (t.length < 2) return { match: null, reason: "name" };
  // Compare first+last as well as the full string, so a middle name or initial on either side never blocks a match.
  const variants = [...new Set([t.join(" "), `${t[0]} ${t[t.length - 1]}`])];
  const hits = [];
  for (const c of candidates) {
    const full = norm(c.fullName);
    if (full.split(" ").filter(Boolean).length < 2) continue; // an initial-only name is never confident
    let best = null;
    for (const v of variants) { const d = matchDetail(v, c); if (d.status === "yes" && (!best || (d.exact && !best.exact))) best = d; }
    if (!best) continue;
    const ft = full.split(" ").filter(Boolean);
    const exact = variants.some(v => v === full || v === `${ft[0]} ${ft[ft.length - 1]}`);
    hits.push({ c, exact });
  }
  const exacts = hits.filter(h => h.exact);
  const pool = exacts.length ? exacts : hits;
  if (pool.length !== 1) return { match: null, reason: pool.length ? "ambiguous" : "none" };
  return { match: pool[0].c, exact: pool[0].exact };
}

// Is the scraped profile name the same person as the LinkedIn sign-in name? Guards against pasting someone else's link.
export function sameName(accountName, scrapedName) {
  const a = cleanAccountName(accountName), b = cleanAccountName(scrapedName);
  if (a.length < 2 || b.length < 2) return false;
  const cand = { displayName: b[0], fullName: `${b[0]} ${b[b.length - 1]}` };
  return matchDetail(`${a[0]} ${a[a.length - 1]}`, cand).status === "yes";
}
