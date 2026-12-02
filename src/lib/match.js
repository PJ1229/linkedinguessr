// Fuzzy matching for typed answers.

const ABBR = {
  sr: "senior", snr: "senior", jr: "junior", swe: "software engineer", sde: "software engineer", eng: "engineer",
  engr: "engineer", mgr: "manager", pm: "product manager", tpm: "technical program manager", vp: "vice president",
  svp: "senior vice president", evp: "executive vice president", cto: "chief technology officer",
  ceo: "chief executive officer", cfo: "chief financial officer", coo: "chief operating officer",
  rn: "registered nurse", np: "nurse practitioner", pa: "physician assistant", md: "physician", dr: "doctor",
  prof: "professor", asst: "assistant", assoc: "associate", dir: "director", ops: "operations", dev: "developer",
  ml: "machine learning", ai: "artificial intelligence", ux: "user experience", ui: "user interface",
  qa: "quality assurance", hr: "human resources", ta: "teaching assistant", ra: "research assistant",
  gm: "general manager", dp: "director of photography", dop: "director of photography", ad: "assistant director",
  ib: "investment banking", pe: "private equity", vc: "venture capital", cs: "computer science", ee: "electrical engineering",
  me: "mechanical engineering", phd: "doctoral", postdoc: "postdoctoral", intl: "international", mktg: "marketing"
};
const SYN = {
  developer: "engineer", programmer: "engineer", coder: "engineer", engineering: "engineer", doctor: "physician",
  educator: "teacher", instructor: "teacher", cook: "chef", lawyer: "attorney", counsel: "attorney",
  founder: "founder", cofounder: "founder", "co-founder": "founder", owner: "founder", lead: "lead", head: "lead",
  analytics: "analyst", analysis: "analyst", researcher: "scientist", film: "film", filmmaker: "director",
  undergraduate: "student", undergrad: "student", intern: "intern", internship: "intern"
};
const STOP = new Set(["a", "an", "the", "of", "and", "at", "in", "for", "to", "on", "i", "ii", "iii", "iv", "with"]);
// Seniority words matter less than the role itself.
const LIGHT = new Set(["senior", "junior", "staff", "principal", "associate", "assistant", "lead", "chief", "executive", "intern", "entry", "level", "sous"]);

export function tokens(s) {
  const raw = String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9+#\s-]/g, " ").replace(/-/g, " ")
    .split(/\s+/).filter(Boolean);
  const out = [];
  for (let t of raw) {
    const exp = ABBR[t];
    for (let w of (exp ? exp.split(" ") : [t])) {
      if (STOP.has(w)) continue;
      if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("ics")) w = w.slice(0, -1);
      out.push(SYN[w] || w);
    }
  }
  return out;
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
const ratio = (a, b) => 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1);
const weight = t => (LIGHT.has(t) ? 0.35 : 1);

// 0..1 similarity between a guess and an answer.
export function similarity(guess, answer) {
  const A = tokens(guess), B = tokens(answer);
  if (!A.length || !B.length) return 0;
  const used = new Set();
  let matched = 0;
  for (const a of A) {
    let best = 0, bj = -1;
    B.forEach((b, j) => { if (used.has(j)) return; const r = ratio(a, b); if (r > best) { best = r; bj = j; } });
    if (bj >= 0 && best >= 0.8) { used.add(bj); matched += best * Math.min(weight(a), weight(B[bj])) * 2; }
  }
  const total = A.reduce((s, t) => s + weight(t), 0) + B.reduce((s, t) => s + weight(t), 0);
  const dice = matched / total;
  const whole = ratio(A.join(" "), B.join(" "));
  return Math.max(dice, whole);
}

// Turn similarity into the share of points earned.
export function accuracyFromSimilarity(sim) {
  if (sim >= 0.85) return 1;
  if (sim >= 0.55) return Math.round((0.4 + ((sim - 0.55) / 0.3) * 0.6) * 100) / 100;
  return 0;
}

export function bestSimilarity(guess, answers) {
  return Math.max(0, ...answers.map(a => similarity(guess, a)));
}
