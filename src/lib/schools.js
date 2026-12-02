// School matching for the Local Daily: find the institution(s) in a profile's clues, normalised so
// "University of Michigan", "University of Michigan - Ann Arbor" and "UMich" land on the same key.
const EDU = /\b(university|college|school of|institute of technology|institute|polytechnic|academy|universit[eéà]|high school)\b/i;
const ALIASES = [
  [/^(umich|u of m|um ann arbor|university of michigan.*|michigan ann arbor)$/, "university of michigan"],
  [/^(msu|michigan state.*)$/, "michigan state university"],
  [/^(mit|massachusetts institute of technology.*)$/, "massachusetts institute of technology"],
  [/^(ucla|university of california,? los angeles.*)$/, "university of california los angeles"]
];
export function schoolKey(s) {
  let t = String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\(.*?\)/g, " ").replace(/^(university of california),\s*/, "$1 ")
    .split(/\s+[-–—|·@]\s+|\s*\|\s*/).filter(Boolean).concat([""])[0].split(/,\s*/).reduce((best, seg) => (!/(university|college|institute|polytechnic)/.test(best) && /(university|college|institute|polytechnic)/.test(seg) ? seg : best))
    .replace(/&/g, "and").replace(/[^a-z0-9, ]+/g, " ").replace(/\bthe\b/g, " ").replace(/\s+/g, " ").trim();
  for (const [re, key] of ALIASES) if (re.test(t)) return key;
  return t;
}
const KNOWN = new Set(ALIASES.map(a => a[1]));
function eduText(c) {
  if (EDU.test(c.org || "") || KNOWN.has(schoolKey(c.org))) return c.org;
  return !c.org && (EDU.test(c.title || "") || KNOWN.has(schoolKey(c.title))) ? c.title : null;
}
// [{key, label}] for each distinct school the profile lists (most recent last in clues, so reverse for "current").
export function schoolsOf(p) {
  const seen = new Map();
  for (const c of [...(p.clues || [])].reverse()) {
    const t = eduText(c); if (!t) continue;
    const key = schoolKey(t);
    if (key.length >= 4 && !seen.has(key)) seen.set(key, { key, label: String(t).split(/\s+[-–—|]\s+/)[0].trim() });
  }
  return [...seen.values()];
}
