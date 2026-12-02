import { maskNames, matchDetail, scrubPersonal } from "./names.js";
import { schoolKey } from "./schools.js";
import { popularity } from "./signal.js";
import { potentialPoints, roundScore, nicheMultiplier, nicheLabel, ROUNDS_PER_GAME } from "./scoring.js";

export function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Deterministic RNG for the daily deck.
export function seeded(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = (h ^= h >>> 16) >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- clue order: most identifying first ----------------------------------------------------------------------
// How rare is each org / title across everyone in the game? Rare = identifying ("Fusion Sports Robotics" beats "University of Michigan").
const key = x => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function buildClueStats(profiles) {
  const org = new Map(), title = new Map();
  for (const p of profiles) {
    const o = new Set(), t = new Set();
    for (const c of p.clues || []) { if (c.org) o.add(key(c.org)); t.add(key(c.title)); }
    for (const k of o) org.set(k, (org.get(k) || 0) + 1);
    for (const k of t) title.set(k, (title.get(k) || 0) + 1);
  }
  return { N: profiles.length || 1, org, title };
}
const GENERIC_TITLE = /^(intern|student|member|volunteer|assistant|employee|tutor|teaching assistant|undergraduate|cashier|server|barista|camp counselor|crew member|team member|research assistant|general studies)\b/i;
const LOWSKILL = /\b(server|waiter|waitress|busser|host(ess)?|cashier|barista|crew|lifeguard|dishwasher|food service|bagger|stocker|retail associate|sales associate|dining|camp counselor|babysitter|dog walker|tutor)\b/i;
const VAGUE_ORG = /^(self[- ]?employed|freelance|confidential|stealth|independent|various|n\/?a)$/i;
const FOUNDER = /\b(founder|co-?founder|ceo|chief executive|president|owner|director|head of|vp|vice president|principal|lead)\b/i;
const isSchoolClue = c => /\b(b\.?s\.?|b\.?a\.?|bachelor|master|m\.?s\.?|ph\.?d|doctor|degree|diploma|high school|academy|school)\b/i.test(c.title) || /\b(universit|college|institute|school|academy)\b/i.test(c.org || "") && !/\b(intern|research|assistant|engineer|manager|founder|president|director|lead|tutor|coordinator|analyst)\b/i.test(c.title);

// Difficulty ramp. Every clue gets a specificity score (org/title rarity across the whole DB, recency, founder/lead roles, descriptions);
// generic jobs, plain education and anything the whole bucket shares (its school, its club) are demoted.
//   clue 1  = the 2nd most specific usable clue: identifying for anyone who knows the person (rare org/title, with dates), never the single giveaway,
//             and never below the rarity FLOOR (if the runner-up is too generic we lead with the best one instead).
//   clue 2+ = the giveaway, then the rest by descending specificity; bucket-shared and school clues last, then field, tags, bio.
// Niche picks (x1.5+) start with clues 1 and 2 already open.
export const CLUE_FLOOR = 2.0;
export function rankClues(p, { stats = null, bucketSchool = null, bucketOrgs = null, debug = null } = {}) {
  const n = p.clues.length;
  const idf = (m, k) => stats && k ? Math.log((stats.N + 1) / ((m.get(k) || 0) + 1)) : 0;
  const shared = c => (bucketSchool && c.org && schoolKey(c.org) === bucketSchool) || (bucketOrgs && c.org && [...bucketOrgs].some(b => key(c.org) === b || key(c.org).split(" ").includes(b) || (b.length > 5 && key(c.org).includes(b))));
  const scored = p.clues.map((c, i) => {
    const spec = !c.org || VAGUE_ORG.test(c.org.trim()) ? idf(stats?.title || new Map(), key(c.title)) : 0.65 * idf(stats?.org || new Map(), key(c.org)) + 0.35 * idf(stats?.title || new Map(), key(c.title));
    let sc = spec;
    const recency = n - 1 - i; // 0 = most recent
    sc += recency === 0 ? 0.9 : recency === 1 ? 0.45 : 0;
    if (FOUNDER.test(c.title)) sc += 0.8;
    if (c.desc) sc += 0.3;
    const low = GENERIC_TITLE.test(c.title.trim()) || LOWSKILL.test(c.title);
    if (low) sc -= 1.4;
    const school = isSchoolClue(c);
    if (school) sc -= 1.6;
    const sh = !!shared(c);
    if (sh) sc -= 10; // everyone in this bucket has it: last
    return { i, sc, spec, usable: !low && !school && !sh && !!c.org && spec >= CLUE_FLOOR - 0.8 };
  });
  scored.sort((a, b) => b.sc - a.sc || b.i - a.i);
  const usable = scored.filter(x => x.usable && x.sc >= CLUE_FLOOR);
  const lead = usable.length >= 2 ? usable[1] : usable[0] || scored[0];
  const order = [lead.i, ...scored.filter(x => x !== lead).map(x => x.i)];
  if (debug) debug.push(...scored.map(x => ({ ...x, lead: x === lead })));
  return order;
}


// ---- well-known people: the ramp runs backwards ----------------------------------------------------------------
// Someone everybody has heard of ("Co-founder & CEO, DeepMind") is solved by their famous role alone. So for popularity >= 70 clue 1 is their LEAST
// famous usable fact (an early job, a school with years, a side org) and the iconic role/org they are known for is always the LAST clue.
// "Iconic" = the orgs of their two highest-fame clues (founder/lead roles, recency, tenure). Clue 1 never mentions an iconic org.
export const FAMOUS_AT = 70;
const ORG_NOISE = /\b(inc|incorporated|corp|corporation|llc|ltd|limited|co|company|technologies|technology|group|holdings|labs?)\b/g;
const GENERIC_FIRST = new Set(["university", "national", "new", "college", "institute", "school", "the", "united", "advanced", "general", "royal", "american", "international", "san", "state"]);
const orgCore = o => { const k = key(o).replace(ORG_NOISE, " ").replace(/\s+/g, " ").trim(); const w = k.split(" ")[0]; return !k || k.length < 3 ? "" : w.length >= 4 && !GENERIC_FIRST.has(w) ? w : k; };
const ICONIC_ROLE = /\b(nobel|prize|creator|inventor|author of|knighted|laureate)\b/i;
export function famousProfile(p) { return p.source === "public" ? popularity(p) >= FAMOUS_AT : false; }
export function iconicOrgs(p) {
  const n = p.clues.length;
  const fame = p.clues.map((c, i) => ({ i, f: (FOUNDER.test(c.title) ? 2 : 0) + (/founder/i.test(c.title) && /\b(ceo|chief executive)\b/i.test(c.title) ? 1 : /\bceo\b|chief executive/i.test(c.title) ? 0.5 : 0) + (ICONIC_ROLE.test(c.title) ? 2.5 : 0) + (n - 1 - i === 0 ? 1.5 : n - 1 - i === 1 ? 0.75 : 0) + Math.min(Number(c.years) || 0, 12) / 12 + (c.desc ? 0.2 : 0) + (c.org ? 0.1 : 0) }));
  return { fame, top: [...fame].sort((a, b) => b.f - a.f || b.i - a.i) };
}
export function rankCluesFamous(p, { bucketSchool = null, bucketOrgs = null } = {}) {
  const n = p.clues.length, { fame, top } = iconicOrgs(p);
  const mentions = (c, cores) => cores.some(o => o && (orgCore(c.org) === o || key(c.title).includes(o) || key(c.org).includes(o)));
  let cores = [...new Set(top.slice(0, n >= 4 ? 2 : 1).map(x => orgCore(p.clues[x.i].org)).filter(Boolean))];
  let iconic = p.clues.map((c, i) => i).filter(i => mentions(p.clues[i], cores) || top[0].i === i);
  if (iconic.length === n) { cores = [orgCore(p.clues[top[0].i].org)].filter(Boolean); iconic = p.clues.map((c, i) => i).filter(i => mentions(p.clues[i], cores) || top[0].i === i); }
  // What the whole bucket shares (the UMich school in a UMich daily, a club's own org) never leads: it goes after the other non-iconic clues.
  const sharedC = c => (bucketSchool && c.org && schoolKey(c.org) === bucketSchool) || (bucketOrgs && c.org && [...bucketOrgs].some(b => key(c.org) === b || key(c.org).split(" ").includes(b) || (b.length > 5 && key(c.org).includes(b))));
  const rest = p.clues.map((c, i) => i).filter(i => !iconic.includes(i)).sort((a, b) => (sharedC(p.clues[a]) ? 1 : 0) - (sharedC(p.clues[b]) ? 1 : 0) || fame[a].f - fame[b].f || a - b);
  const last = iconic.sort((a, b) => fame[a].f - fame[b].f || a - b);
  return [...rest, ...last];
}

// Every clue a player can unlock, in the round's order, then field, tags, bio last. `order` = indices into p.clues (default: chronological).
export function buildSteps(p, order = null) {
  const idx = order && order.length === p.clues.length ? order : p.clues.map((_, i) => i);
  const steps = idx.map(i => p.clues[i]).map(c => ({ kind: "clue", order: c.order, title: maskNames(c.title, p), ...(c.org ? { org: maskNames(c.org, p, { glued: true }) } : {}), ...(c.when ? { when: c.when } : {}), ...(c.desc ? { desc: maskNames(scrubPersonal(c.desc), p) } : {}), years: c.years }));
  if (p.field) steps.push({ kind: "field", value: p.field });
  if (p.tags?.length) steps.push({ kind: "tags", value: p.tags.slice(0, 8) });
  if (p.bio) steps.push({ kind: "bio", value: maskNames(p.bio, p) });
  return steps;
}

// Hidden state for one round. `pool` = the other active profiles, used for the 3 decoy name choices.
export function makeRound(p, { pool = [], rnd = Math.random, degree = null, loggedIn = false, multiplier: fixedMultiplier = null, niche: fixedNiche = null, stats = null, bucketSchool = null, bucketOrgs = null, daily = false } = {}) {
  // Order is frozen with the round so clues never shuffle mid-game. Dailies: well-known picks open mid-specific, niche picks open sharp and with two clues.
  const mult = fixedMultiplier ?? nicheMultiplier(degree, loggedIn);
  const order = famousProfile(p) ? rankCluesFamous(p, { bucketSchool, bucketOrgs }) : rankClues(p, { stats, bucketSchool, bucketOrgs });
  const total = buildSteps(p, order).length;
  const start = daily && mult >= 1.5 && p.clues.length >= 3 ? 2 : 1;
  const decoys = shuffle(pool.filter(o => o.id !== p.id && o.displayName !== p.displayName), rnd).slice(0, 3);
  const options = shuffle([p, ...decoys], rnd).map((o, i) => ({ id: String(i), label: o.fullName || o.displayName, correct: o.id === p.id }));
  const multiplier = fixedMultiplier ?? nicheMultiplier(degree, loggedIn);
  return {
    profileId: p.id, total, revealed: Math.min(start, total), order, wrong: 0, options, eliminated: [],
    degree, multiplier, niche: fixedNiche ?? nicheLabel(degree, loggedIn), done: false
  };
}

// What the browser sees mid-round. Never includes the name, answer, link or unrevealed clues.
export function publicRound(r, p, { index, total, score }) {
  const steps = buildSteps(p, r.order).slice(0, r.revealed);
  return {
    index, total, steps, revealed: r.revealed, available: r.total, wrong: r.wrong,
    potential: {
      typed: Math.round(potentialPoints(r.revealed, r.total, "typed") * r.multiplier),
      choice: Math.round(potentialPoints(r.revealed, r.total, "choice") * r.multiplier),
      next: r.revealed < r.total ? Math.round(potentialPoints(r.revealed + 1, r.total, "typed") * r.multiplier) : 0
    },
    options: r.options.map(o => ({ id: o.id, label: o.label })), eliminated: r.eliminated,
    niche: { multiplier: r.multiplier, label: r.niche, degree: r.degree }, score, done: r.done
  };
}

// Apply a guess. Returns { status: "need-initial" | "wrong" | "correct" | "failed", ... } and mutates the round.
export function applyGuess(r, p, guess, firstCounts, lastCounts = null) {
  let correct, exact = true;
  if (guess.mode === "choice") {
    const opt = r.options.find(o => o.id === String(guess.optionId));
    if (!opt || r.eliminated.includes(opt.id)) return { status: "invalid" };
    correct = opt.correct;
    if (!correct) r.eliminated.push(opt.id);
  } else {
    const m = matchDetail(guess.text, p, firstCounts, lastCounts);
    if (m.status === "need-initial") return { status: "need-initial" };
    correct = m.status === "yes"; exact = m.exact;
  }
  const mode = guess.mode === "choice" ? "choice" : "typed";
  if (correct) {
    const sc = roundScore({ revealed: r.revealed, total: r.total, solved: true, mode, multiplier: r.multiplier });
    r.done = true;
    r.result = { solved: true, mode, revealed: r.revealed, steps: r.total, wrong: r.wrong, base: sc.base, points: sc.total, ...(mode === "typed" && !exact ? { typed: String(guess.text || "").trim().slice(0, 60) } : {}) };
    return { status: "correct" };
  }
  r.wrong += 1;
  if (r.revealed < r.total) { r.revealed += 1; return { status: "wrong", unlocked: true }; }
  r.done = true;
  r.result = { solved: false, mode, revealed: r.revealed, steps: r.total, wrong: r.wrong, base: 0, points: 0 };
  return { status: "failed" };
}

export { ROUNDS_PER_GAME };
