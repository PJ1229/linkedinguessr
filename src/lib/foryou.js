// "For You": rank everyone in the pool by how much their career overlaps with the player's own imported profile.
//   same employer (+ overlapping dates)  >  same club  >  same school + same field  >  same field  >  same school only
// The shared attribute is returned as `why` (shown after the round) and as `shared` org keys so clue ranking can keep it off clue 1.
import { schoolKey } from "./schools.js";
import { clubsOf } from "./clubs.js";
import { fieldBucket } from "./signal.js";
import { schoolsOf } from "./schools.js";

const key = x => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const SCHOOLISH = /\b(universit\w*|college|institute|polytechnic|academy|high school|school of)\b/i;
const VAGUE = /^(self[- ]?employed|freelance|confidential|stealth|independent|various|n\/?a|volunteer)$/i;
const yearsOf = c => (String(c.when || "").match(/\b(19|20)\d\d\b/g) || []).map(Number);
function span(c) { const y = yearsOf(c); if (!y.length) return null; const hi = /present/i.test(c.when) ? 2026 : Math.max(...y); return [Math.min(...y), hi]; }
const overlaps = (a, b) => { const x = span(a), y = span(b); return !!x && !!y && x[0] <= y[1] + 1 && y[0] <= x[1] + 1; };

export function employersOf(p) {
  const out = new Map(); // org key -> {label, clue}
  for (const c of p.clues || []) {
    if (!c.org || VAGUE.test(c.org.trim()) || SCHOOLISH.test(c.org)) continue;
    if (!out.has(key(c.org))) out.set(key(c.org), { label: c.org, clue: c });
  }
  return out;
}

export function overlap(me, p) {
  const mine = employersOf(me), theirs = employersOf(p);
  let score = 0, why = null;
  const shared = [];
  for (const [k, a] of mine) {
    const b = theirs.get(k);
    if (!b) continue;
    shared.push(k);
    const s = 100 + (overlaps(a.clue, b.clue) ? 15 : 0);
    if (s > score) { score = s; why = `You both worked at ${a.label}${overlaps(a.clue, b.clue) ? " around the same time" : ""}`; }
  }
  const myClubs = new Set(clubsOf(me));
  const club = clubsOf(p).find(c => myClubs.has(c));
  if (club && score < 60) { score = 60; why = "You're in the same club"; }
  const mySchools = new Set(schoolsOf(me).map(s => s.key));
  const school = schoolsOf(p).find(s => mySchools.has(s.key));
  const sameField = !!me.field && fieldBucket(me) === fieldBucket(p);
  if (school && sameField) { if (score < 40) { score = 40; why = `Same school and field: ${school.label}`; } }
  else if (sameField && score < 20) { score = 20; why = "Same field as you"; }
  else if (school && score < 10) { score = 10; why = `Also went to ${school.label}`; }
  for (const s of schoolsOf(p)) if (mySchools.has(s.key)) shared.push(s.key);
  return { score, why, shared };
}

export function rankForYou(me, pool) {
  return pool.map(p => ({ p, ...overlap(me, p) })).sort((a, b) => b.score - a.score || (a.p.id < b.p.id ? -1 : 1));
}

// Orgs and schools the player has, as normalized keys: kept off clue 1 (a shared attribute is not a clue).
export function myOrgKeys(me) {
  return [...employersOf(me).keys(), ...schoolsOf(me).map(s => s.key), ...(me.clues || []).filter(c => c.org && SCHOOLISH.test(c.org)).map(c => key(c.org))];
}
