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

function jaroWinkler(a, b) {
  if (a === b) return 1; if (!a || !b) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1), ma = [], mb = [];
  let m = 0;
  for (let i = 0; i < a.length; i++) for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) if (!mb[j] && a[i] === b[j]) { ma[i] = mb[j] = true; m++; break; }
  if (!m) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < a.length; i++) if (ma[i]) { while (!mb[k]) k++; if (a[i] !== b[k]) t++; k++; }
  const j = (m / a.length + m / b.length + (m - t / 2) / m) / 3;
  let l = 0; while (l < 4 && a[l] && a[l] === b[l]) l++;
  return j + l * 0.1 * (1 - j);
}
// Rough phonetic key for names (Krillion ~ Killian-ish, Catherine ~ Katherine, Shawn ~ Sean): keeps the first letter, drops vowels, folds look-alike consonants.
export function phon(raw) {
  let s = norm(raw).replace(/\s/g, "");
  if (s.length < 3) return s;
  s = s.replace(/^(kn|gn|pn|wr)/, m => m[1]).replace(/ph/g, "f").replace(/ck|cq/g, "k").replace(/sch/g, "sk").replace(/sh|ch|tch/g, "x").replace(/c(?=[eiy])/g, "s").replace(/[cq]/g, "k")
    .replace(/z/g, "s").replace(/dg/g, "j").replace(/gh/g, "").replace(/w/g, "").replace(/h(?![aeiou])/g, "").replace(/(?<=.)[aeiouy]/g, "").replace(/(.)\1+/g, "$1");
  return s;
}
// A typo-level match between two name tokens: edit distance scaled to length, Jaro-Winkler, or the same phonetic key.
function closeTokens(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const L = Math.max(a.length, b.length);
  if (L < 4) return lev(a, b) === 0;
  const d = lev(a, b);
  if (d <= (L >= 9 ? 3 : L >= 6 ? 2 : 1)) return true;
  if (L >= 5 && jaroWinkler(a, b) >= 0.92) return true;
  return Math.min(a.length, b.length) >= 4 && phon(a) === phon(b) && phon(a).length >= 3;
}

// Does a typed first name refer to this first name?
export function firstMatches(guess, cand) {
  if (!guess || !cand) return false;
  if (guess === cand) return true;
  if (NICK.get(guess)?.has(cand) || NICK.get(cand)?.has(guess)) return true;
  const [s, l] = guess.length <= cand.length ? [guess, cand] : [cand, guess];
  if (s.length >= 3 && l.startsWith(s)) return true; // dom / dominic, mitch / mitchell
  return closeTokens(guess, cand);
}

function lastMatches(guessLast, candLastTokens) {
  const g = guessLast.join(" ");
  const c = candLastTokens.join(" ");
  if (!g || !c) return false;
  if (g === c || g === candLastTokens[candLastTokens.length - 1]) return true;
  const lastTok = candLastTokens[candLastTokens.length - 1];
  return closeTokens(g, c) || closeTokens(g, lastTok) || (guessLast.length === 1 && candLastTokens.some(t => closeTokens(guessLast[0], t)));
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
// firstCounts: Map of normalized first name -> how many active profiles share it. lastCounts (optional) does the same for last names:
// a single word that is not their first name can still be their LAST name when it is unique in the deck.
export function matchName(raw, profile, firstCounts = new Map(), lastCounts = null) {
  return matchDetail(raw, profile, firstCounts, lastCounts).status;
}
// Same as matchName, plus `exact` (the typed text was their name as shown, up to case/accents, so no "autocorrected" note is needed).
export function matchDetail(raw, profile, firstCounts = new Map(), lastCounts = null) {
  const t = tok(raw);
  if (!t.length) return { status: "no", exact: false };
  const p = nameParts(profile);
  const shown = [norm(profile.fullName), norm(profile.displayName)];
  const exactText = shown.includes(t.join(" "));
  const first = t[0];
  const firstOk = p.firsts.some(f => firstMatches(first, f));
  if (t.length === 1) {
    if (firstOk) {
      const shared = p.firsts.some(f => (firstCounts.get(f) || 0) > 1);
      return { status: shared ? "need-initial" : "yes", exact: p.firsts.includes(first) };
    }
    const last = p.fullLast[p.fullLast.length - 1];
    if (last && lastCounts && closeTokens(first, last) && (lastCounts.get(last) || 0) === 1) return { status: "yes", exact: first === last };
    return { status: "no", exact: false };
  }
  // "Last First" order is fine too when the first word is their last name and the rest their first
  if (!firstOk) {
    const lastToks = p.fullLast;
    if (lastToks.length && t.length === 2 && closeTokens(t[0], lastToks[lastToks.length - 1]) && p.firsts.some(f => firstMatches(t[1], f))) return { status: "yes", exact: false };
    return { status: "no", exact: false };
  }
  const last = t.slice(1);
  const lastTok = last[last.length - 1];
  let ok;
  if (last.length === 1 && lastTok.length === 1) ok = lastTok === p.initial;
  else if (p.fullLast.length) ok = lastMatches(last, p.fullLast);
  else ok = lastTok[0] === p.initial; // sign-ups only store an initial
  return { status: ok ? "yes" : "no", exact: ok && (exactText || (last.length === 1 && lastTok.length === 1 && p.firsts.includes(first))) };
}

export function lastNameCounts(profiles) {
  const m = new Map();
  for (const pr of profiles) { const l = nameParts(pr).fullLast; if (l.length) m.set(l[l.length - 1], (m.get(l[l.length - 1]) || 0) + 1); }
  return m;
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
  if (!out.length && q.length >= 3) for (const p of profiles) { const sc = fuzzyScore(q, p); if (sc >= 0.8) out.push({ label: p.fullName || p.displayName, score: sc }); }
  const seen = new Set();
  return out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).filter(o => !seen.has(o.label) && seen.add(o.label)).slice(0, limit).map(o => o.label);
}

// How close is what the player typed to this person's name? 0..1 over first / last / "first last" with phonetics; used for typo-level suggestions.
function fuzzyScore(q, p) {
  const qt = q.split(" ").filter(Boolean);
  const first = tok(p.displayName)[0] || "", full = tok(p.fullName), last = full.length > 1 ? full[full.length - 1] : "";
  const sc = (a, b) => !a || !b ? 0 : Math.max(jaroWinkler(a, b), phon(a) === phon(b) && a.length >= 4 ? 0.95 : 0, a.length >= 3 && b.startsWith(a) ? 0.9 : 0);
  if (qt.length === 1) return Math.max(sc(qt[0], first), sc(qt[0], last) * 0.97);
  const lq = qt[qt.length - 1];
  const f = sc(qt[0], first), l = last ? sc(lq, last) : (lq.length === 1 ? (lq === (tok(p.displayName).pop() || "")[0] ? 1 : 0) : 0);
  return f && l ? (f + l) / 2 : 0;
}
// "Did you mean ...?": the closest name in the WHOLE pool (never just the answer), or null when nothing is close.
export function didYouMean(query, profiles, minScore = 0.86) {
  const q = norm(query);
  if (q.length < 3) return null;
  let best = null;
  for (const p of profiles) { const sc = fuzzyScore(q, p); if (sc >= minScore && (!best || sc > best.sc)) best = { sc, label: p.fullName || p.displayName }; }
  return best ? best.label : null;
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
