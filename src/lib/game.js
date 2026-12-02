import { FIELDS, FIELD_ALIASES, DECOY_TITLES } from "./taxonomy.js";
import { similarity, bestSimilarity, accuracyFromSimilarity, tokens } from "./match.js";
import { potentialPoints, roundScore, nicheMultiplier, nicheLabel, ROUNDS_PER_GAME } from "./scoring.js";

const PROMPTS = {
  role: "What do they do now?",
  next: "What was their next move?",
  field: "What field are they in now?"
};

export function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function roundTypesFor(p) {
  const t = ["role"];
  if (p.clues.length >= 4) t.push("next");
  if (p.field) t.push("field");
  return t;
}

// Build the hidden state for one round.
export function makeRound(p, { type, pool = [], rnd = Math.random, degree = null, loggedIn = false } = {}) {
  const n = p.clues.length;
  type = type || shuffle(roundTypesFor(p), rnd)[0];
  let shown, answer, answerField = p.field || null, hiddenIndex = null;
  if (type === "next") {
    hiddenIndex = 2 + Math.floor(rnd() * (n - 3)); // 2..n-2
    shown = hiddenIndex;
    answer = p.clues[hiddenIndex].title;
  } else if (type === "field") {
    shown = n - 1;
    answer = p.field;
  } else {
    type = "role";
    hiddenIndex = n - 1;
    shown = n - 1;
    answer = p.currentRole || p.clues[n - 1].title;
  }
  const options = type === "field" ? fieldOptions(answer, rnd) : titleOptions(answer, answerField, pool, rnd);
  const multiplier = nicheMultiplier(degree, loggedIn);
  return {
    profileId: p.id, type, available: shown, revealed: 1, hiddenIndex, answer, answerField,
    options, degree, multiplier, niche: nicheLabel(degree, loggedIn), done: false
  };
}

function fieldOptions(answer, rnd) {
  const others = shuffle(FIELDS.filter(f => f !== answer && f !== "Student"), rnd).slice(0, 3);
  return shuffle([answer, ...others], rnd).map((label, i) => ({ id: String(i), label, field: label }));
}

function titleOptions(answer, answerField, pool, rnd) {
  const cands = shuffle([...pool, ...DECOY_TITLES.map(([title, field]) => ({ title, field }))], rnd);
  const picked = [];
  const ok = t => similarity(t, answer) < 0.6 && picked.every(p => similarity(p.title, t) < 0.6);
  const same = cands.find(c => c.field === answerField && ok(c.title));
  if (same) picked.push(same);
  for (const c of cands) { if (picked.length >= 3) break; if (!picked.includes(c) && ok(c.title)) picked.push(c); }
  return shuffle([{ title: answer, field: answerField }, ...picked], rnd)
    .map((c, i) => ({ id: String(i), label: c.title, field: c.field || null }));
}

// What the browser sees during a round. Never includes the answer or name.
export function publicRound(r, profile, { index, total, score }) {
  return {
    index, total, type: r.type, prompt: PROMPTS[r.type],
    clues: profile.clues.slice(0, r.revealed).map(c => ({ order: c.order, title: c.title, orgType: c.orgType, years: c.years })),
    revealed: r.revealed, available: r.available,
    hiddenStep: r.hiddenIndex != null ? { order: r.hiddenIndex + 1, orgType: null } : null,
    potential: { typed: Math.round(potentialPoints(r.revealed, r.available, "typed") * r.multiplier), choice: Math.round(potentialPoints(r.revealed, r.available, "choice") * r.multiplier) },
    options: r.options.map(o => ({ id: o.id, label: o.label })),
    niche: { multiplier: r.multiplier, label: r.niche, degree: r.degree },
    score, done: r.done
  };
}

export function grade(r, guess) {
  let accuracy = 0, matched = null, sim = 0;
  if (guess.mode === "choice") {
    const opt = r.options.find(o => o.id === String(guess.optionId));
    matched = opt ? opt.label : "";
    if (opt && opt.label === r.answer) accuracy = 1;
    else if (opt && r.type !== "field" && opt.field && opt.field === r.answerField) accuracy = 0.25;
    sim = accuracy;
  } else {
    matched = String(guess.text || "").slice(0, 120);
    if (r.type === "field") {
      const aliases = [r.answer, ...(FIELD_ALIASES[r.answer] || [])];
      sim = bestSimilarity(matched, aliases);
      if (aliases.some(a => tokens(matched).includes(tokens(a)[0]) && tokens(a).length === 1)) sim = Math.max(sim, 0.9);
    } else {
      sim = similarity(matched, r.answer);
    }
    accuracy = accuracyFromSimilarity(sim);
  }
  const mode = guess.mode === "choice" ? "choice" : "typed";
  const pts = roundScore({ revealed: r.revealed, available: r.available, accuracy, mode, multiplier: r.multiplier });
  return { guess: matched, mode, accuracy, similarity: Math.round(sim * 100) / 100, ...pts };
}

export { ROUNDS_PER_GAME };
