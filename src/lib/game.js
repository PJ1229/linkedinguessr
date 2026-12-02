import { maskNames, matchName, scrubPersonal } from "./names.js";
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

// Every clue a player can unlock, in order: career steps (earliest first), then field, tags, bio last.
export function buildSteps(p) {
  const steps = p.clues.map(c => ({ kind: "clue", order: c.order, title: maskNames(c.title, p), ...(c.org ? { org: maskNames(c.org, p, { glued: true }) } : {}), ...(c.desc ? { desc: maskNames(scrubPersonal(c.desc), p) } : {}), years: c.years }));
  if (p.field) steps.push({ kind: "field", value: p.field });
  if (p.tags?.length) steps.push({ kind: "tags", value: p.tags.slice(0, 8) });
  if (p.bio) steps.push({ kind: "bio", value: maskNames(p.bio, p) });
  return steps;
}

// Hidden state for one round. `pool` = the other active profiles, used for the 3 decoy name choices.
export function makeRound(p, { pool = [], rnd = Math.random, degree = null, loggedIn = false, multiplier: fixedMultiplier = null, niche: fixedNiche = null } = {}) {
  const total = buildSteps(p).length;
  const decoys = shuffle(pool.filter(o => o.id !== p.id && o.displayName !== p.displayName), rnd).slice(0, 3);
  const options = shuffle([p, ...decoys], rnd).map((o, i) => ({ id: String(i), label: o.fullName || o.displayName, correct: o.id === p.id }));
  const multiplier = fixedMultiplier ?? nicheMultiplier(degree, loggedIn);
  return {
    profileId: p.id, total, revealed: 1, wrong: 0, options, eliminated: [],
    degree, multiplier, niche: fixedNiche ?? nicheLabel(degree, loggedIn), done: false
  };
}

// What the browser sees mid-round. Never includes the name, answer, link or unrevealed clues.
export function publicRound(r, p, { index, total, score }) {
  const steps = buildSteps(p).slice(0, r.revealed);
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
export function applyGuess(r, p, guess, firstCounts) {
  let correct;
  if (guess.mode === "choice") {
    const opt = r.options.find(o => o.id === String(guess.optionId));
    if (!opt || r.eliminated.includes(opt.id)) return { status: "invalid" };
    correct = opt.correct;
    if (!correct) r.eliminated.push(opt.id);
  } else {
    const m = matchName(guess.text, p, firstCounts);
    if (m === "need-initial") return { status: "need-initial" };
    correct = m === "yes";
  }
  const mode = guess.mode === "choice" ? "choice" : "typed";
  if (correct) {
    const sc = roundScore({ revealed: r.revealed, total: r.total, solved: true, mode, multiplier: r.multiplier });
    r.done = true;
    r.result = { solved: true, mode, revealed: r.revealed, steps: r.total, wrong: r.wrong, base: sc.base, points: sc.total };
    return { status: "correct" };
  }
  r.wrong += 1;
  if (r.revealed < r.total) { r.revealed += 1; return { status: "wrong", unlocked: true }; }
  r.done = true;
  r.result = { solved: false, mode, revealed: r.revealed, steps: r.total, wrong: r.wrong, base: 0, points: 0 };
  return { status: "failed" };
}

export { ROUNDS_PER_GAME };
