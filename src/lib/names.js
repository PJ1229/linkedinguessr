// Name matching + autocomplete. The goal of every round is guessing WHO someone is.
// Forgiving about case, accents, punctuation, nicknames and small typos.

const NICK_GROUPS = [
  ["alexander", "alex", "xander", "al"], ["alexandra", "alex", "alexa", "sasha"], ["andrew", "andy", "drew"],
  ["anthony", "tony"], ["benjamin", "ben", "benji", "benny"], ["catherine", "katherine", "kathryn", "kate", "katie", "kat", "cathy", "kathy"],
  ["charles", "charlie", "chuck", "chas"], ["christopher", "chris", "topher"], ["christina", "christine", "chris", "tina"],
  ["daniel", "dan", "danny"], ["david", "dave", "davey"], ["dominic", "dominick", "dom"], ["edward", "ed", "eddie", "ted", "teddy"],
  ["eleanor", "ellie", "nora", "elle"], ["eliana", "ellie"], ["elizabeth", "liz", "beth", "lizzie", "eliza", "betty", "ellie"], ["emily", "em", "emmy", "emmie"],
  ["emma", "em", "emmy", "emmie"], ["eric", "erik", "ricky"], ["gabriel", "gabe", "gabi"], ["gabriella", "gabby", "gabi", "ella"],
  ["isabel", "isabella", "isabelle", "izzy", "bella", "belle", "izzie"], ["jacob", "jake", "jack"], ["james", "jim", "jimmy", "jamie", "jay"],
  ["jaeeun", "jae", "jaeun"], ["jennifer", "jen", "jenny", "jenn"], ["jessica", "jess", "jessie"], ["john", "jon", "johnny", "jack"],
  ["jonathan", "jon", "jonny", "nathan"], ["joseph", "joe", "joey"], ["joshua", "josh"], ["katarina", "kat", "katya"],
  ["matthew", "matt", "matty"], ["michael", "mike", "mikey", "mick"], ["mitchell", "mitch"], ["nathaniel", "nate", "nathan"],
  ["nicholas", "nick", "nico", "nicky"], ["olivia", "liv", "livvy", "olive"], ["patrick", "pat", "paddy", "rick"],
  ["philip", "phillip", "phil"], ["rebecca", "becca", "becky"], ["richard", "rick", "rich", "ricky", "dick", "richie"],
  ["robert", "rob", "bob", "bobby", "robbie", "bert"], ["ronald", "ron", "ronnie"], ["samantha", "sam", "sammy"], ["samuel", "sam", "sammy"],
  ["sarah", "sadie", "sara", "sally"], ["stephanie", "steph", "stephie"], ["stephen", "steven", "steve", "stevie"], ["sophia", "sophie", "sofia"],
  ["theodore", "ted", "theo", "teddy"], ["thomas", "tom", "tommy"], ["timothy", "tim", "timmy"], ["victoria", "vicky", "tori", "vic"],
  ["vincent", "vince", "vinny"], ["william", "will", "bill", "billy", "liam", "willy"], ["zachary", "zach", "zack", "zak"],
  ["reyana", "rey", "reya"], ["maria", "mia"], ["madeline", "madeleine", "maddie", "maddy", "madi"], ["abigail", "abby", "abbie"],
  ["amanda", "mandy"], ["angela", "angie"], ["brittany", "britt"], ["carolyn", "caroline", "carrie", "caro"], ["deborah", "debbie", "deb"],
  ["frederick", "fred", "freddie"], ["gregory", "greg"], ["jeffrey", "geoffrey", "jeff"], ["kenneth", "ken", "kenny"], ["lawrence", "larry"],
  ["margaret", "maggie", "meg", "peggy", "marge"], ["natalie", "nat", "nattie"], ["peter", "pete"], ["rachel", "rach"], ["sebastian", "seb", "bash"],
  ["suzanne", "susan", "sue", "suzy"], ["tyler", "ty"], ["xinrui", "xin"]
];
const NICK = new Map();
for (const g of NICK_GROUPS) for (const a of g) { if (!NICK.has(a)) NICK.set(a, new Set()); for (const b of g) NICK.get(a).add(b); }

export function norm(s) {
  return String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[’'`]/g, "").replace(/[^a-z\s-]/g, " ").replace(/-/g, " ").replace(/\s+/g, " ").trim();
}
const tok = s => norm(s).split(" ").filter(Boolean);

function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}

// Does a typed first name refer to this first name?
export function firstMatches(guess, cand) {
  if (!guess || !cand) return false;
  if (guess === cand) return true;
  if (NICK.get(guess)?.has(cand) || NICK.get(cand)?.has(guess)) return true;
  const [s, l] = guess.length <= cand.length ? [guess, cand] : [cand, guess];
  if (s.length >= 3 && l.startsWith(s)) return true; // dom / dominic, mitch / mitchell
  const d = lev(guess, cand);
  if (Math.max(guess.length, cand.length) >= 5 && d <= 1) return true;
  if (Math.max(guess.length, cand.length) >= 8 && d <= 2) return true;
  return false;
}

function lastMatches(guessLast, candLastTokens) {
  const g = guessLast.join(" ");
  const c = candLastTokens.join(" ");
  if (!g || !c) return false;
  if (g === c || g === candLastTokens[candLastTokens.length - 1]) return true;
  const d = lev(g, c), dl = lev(g, candLastTokens[candLastTokens.length - 1]);
  return Math.min(d, dl) <= (Math.max(g.length, c.length) >= 7 ? 2 : 1);
}

export function nameParts(profile) {
  const d = tok(profile.displayName);
  const f = tok(profile.fullName);
  const initial = (d.length > 1 ? d[d.length - 1] : f[f.length - 1] || "").slice(0, 1);
  return {
    firsts: [...new Set([d[0], f[0]].filter(Boolean))],
    initial,
    fullLast: f.length > 1 ? f.slice(1) : []
  };
}

// Returns "yes" | "no" | "need-initial". Single-token guesses need the first name to be unique in the deck.
// firstCounts: Map of normalized first name -> how many active profiles share it.
export function matchName(raw, profile, firstCounts = new Map()) {
  const t = tok(raw);
  if (!t.length) return "no";
  const p = nameParts(profile);
  const first = t[0];
  if (!p.firsts.some(f => firstMatches(first, f))) return "no";
  if (t.length === 1) {
    const shared = p.firsts.some(f => (firstCounts.get(f) || 0) > 1);
    return shared ? "need-initial" : "yes";
  }
  const last = t.slice(1);
  const lastTok = last[last.length - 1];
  if (last.length === 1 && lastTok.length === 1) return lastTok === p.initial ? "yes" : "no";
  if (p.fullLast.length) return lastMatches(last, p.fullLast) ? "yes" : "no";
  return lastTok[0] === p.initial ? "yes" : "no"; // sign-ups only store an initial
}

export function firstNameCounts(profiles) {
  const m = new Map();
  for (const pr of profiles) for (const f of nameParts(pr).firsts.slice(0, 1)) m.set(f, (m.get(f) || 0) + 1);
  return m;
}

// Autocomplete: display names only ("Belva F."), never full names.
export function suggest(query, profiles, limit = 6) {
  const q = norm(query);
  if (q.length < 1) return [];
  const qt = q.split(" ");
  const out = [];
  for (const p of profiles) {
    const dn = norm(p.displayName), fn = norm(p.fullName);
    const firstTok = dn.split(" ")[0];
    let score = 0;
    if (dn.startsWith(q)) score = 3;
    else if (fn && fn.startsWith(q)) score = 3;
    else if (qt.length === 1 && firstMatches(qt[0], firstTok) && qt[0].length >= 2) score = 2;
    else if (qt.length > 1 && firstMatches(qt[0], firstTok) && (dn.split(" ").slice(1).join(" ").startsWith(qt.slice(1).join(" ")) || fn.split(" ").slice(1).join(" ").startsWith(qt.slice(1).join(" ")))) score = 2;
    if (score) out.push({ label: p.fullName || p.displayName, score });
  }
  const seen = new Set();
  return out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).filter(o => !seen.has(o.label) && seen.add(o.label)).slice(0, limit).map(o => o.label);
}

// Hide the person's own name inside text shown mid-round (bio, titles).
// Emails and phone numbers never show in a clue.
export function scrubPersonal(s) {
  // Any sentence that holds an email or phone number is dropped whole ("Reach me at x@y.com for catering." leaves no gap).
  const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/, PHONE = /\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/;
  return String(s ?? "").split("\n").map(line => line.split(/(?<=[.!?])\s+/).filter(x => !EMAIL.test(x) && !PHONE.test(x)).join(" ").replace(/[ \t]{2,}/g, " ").trim())
    .filter(Boolean).join("\n").trim();
}

export function maskNames(text, profile, { glued = false } = {}) {
  const words = new Set();
  for (const n of [profile.displayName, profile.fullName]) for (const w of tok(n)) if (w.length >= 3) words.add(w);
  let out = String(text ?? "");
  for (const w of words) {
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`\\b${esc}\\b`, "gi"), "▇▇▇");
    if (glued && w.length >= 4) out = out.replace(new RegExp(esc, "gi"), "▇▇▇"); // names glued into a business name
  }
  return out;
}
