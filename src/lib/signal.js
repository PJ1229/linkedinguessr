// "Signal" = how notable a profile is, computed from the career steps themselves (real data only; nothing invented).
// It drives three things: which people the Local Daily favours, the order of the daily drip-seed, and the daily niche bonus.
const BIG = /\b(google|alphabet|apple|meta|facebook|microsoft|amazon|aws|nvidia|tesla|openai|anthropic|deepmind|spacex|stripe|netflix|uber|lyft|airbnb|palantir|databricks|snowflake|salesforce|adobe|intel|amd|qualcomm|ibm|oracle|linkedin|waymo|cruise|rivian|lucid|figma|notion|coinbase|robinhood|ramp|scale ai|jane street|citadel|two sigma|bloomberg|goldman sachs|jpmorgan|twitter|snap|pinterest|dropbox|slack|github|gitlab|vercel|cloudflare|datadog|samsung|sony|toyota|ford|general motors|apple|zoom|shopify|square|block|plaid|duolingo|roblox|epic games|riot games|valve|blizzard|electronic arts|sierra space|blue origin|rocket lab|boston dynamics|zipline)\b/i;
const RESEARCH = /\b(research|laborator(y|ies)|lab|deepmind|fair|darpa|nasa|jpl|reu|phd)\b/i;
const FOUNDER = /\b(founder|co-?founder|ceo|cto|chief)\b/i;
const TECHTITLE = /\b(software|engineer(ing)?|developer|machine learning|ml|ai|data (scien\w+|engineer\w*|analyst)|robotic\w*|firmware|embedded|hardware|swe|sde|devops|security|cloud|backend|frontend|full[- ]stack|product manager|quant\w*)\b/i;
const EDU_TECH = /\b(computer science|computer engineering|electrical|software|data science|robotics|mechanical|engineering|informatics|aerospace|information|cs)\b/i;
const INTERN = /\bintern(ship)?\b/i;

const clueText = c => `${c.title || ""} | ${c.org || ""}`;
export function isTech(p) {
  const clues = p.clues || [];
  return p.field === "Engineering & Tech" || clues.some(c => EDU_TECH.test(clueText(c)) || TECHTITLE.test(c.title || ""));
}
export function signalScore(p) {
  const clues = p.clues || [];
  let s = 0;
  const big = clues.filter(c => BIG.test(c.org || ""));
  if (big.length) { s += 30; if (big.some(c => INTERN.test(c.title || ""))) s += 10; if (big.length > 1) s += 5; }
  if (clues.some(c => RESEARCH.test(clueText(c)))) s += 10;
  if (clues.some(c => FOUNDER.test(c.title || "") && !/self[- ]employed|freelance/i.test(c.org || ""))) s += 15;
  s += Math.min(15, 5 * clues.filter(c => TECHTITLE.test(c.title || "")).length);
  if (clues.some(c => EDU_TECH.test(c.title || ""))) s += 15;
  return Math.min(100, s);
}

// Public figures are famous by definition: tier by household-name fame instead of career text.
const FAME_A = new Set(["pf-001", "pf-002", "pf-003", "pf-004", "pf-005", "pf-006", "pf-007", "pf-008", "pf-009", "pf-010", "pf-011", "pf-027"]);
const FAME_C = new Set(["pf-022", "pf-026", "pf-029", "pf-030", "pf-031", "pf-032", "pf-033", "pf-034"]);
export const popularity = p => p.source === "public" ? (FAME_A.has(p.id) ? 100 : FAME_C.has(p.id) ? 45 : 70) : signalScore(p);

// Niche bonus for dailies: ×1.0 at popularity >= 70, rising linearly to ×2.0 at 0. Rounded to 0.1.
export const NICHE_FULL_FAME = 70;
export function dailyMultiplier(pop) {
  const m = 1 + Math.min(1, Math.max(0, (NICHE_FULL_FAME - pop) / NICHE_FULL_FAME));
  return Math.round(m * 10) / 10;
}
export const dailyLabel = m => (m < 1.15 ? "Well-known pick" : m < 1.5 ? "Mid-profile pick" : "Niche pick");

// Build a Daily: ~3 popular + 1 mid + 1 niche, easiest first. `cands` = [{id, pop, tech}] already ordered by preference
// (school match is applied by the caller). `rnd` is a seeded random in [0,1). Deterministic for a given day.
export function composeDaily(cands, rnd, size = 5) {
  const sorted = cands.slice().sort((a, b) => (b.tech - a.tech) || (b.pop - a.pop) || (a.id < b.id ? -1 : 1));
  if (sorted.length <= size) return sorted.sort((a, b) => b.pop - a.pop).map(c => c.id);
  const n = sorted.length, hi = Math.max(3, Math.ceil(n * 0.4)), mid = Math.max(1, Math.ceil(n * 0.3));
  const tiers = [sorted.slice(0, hi), sorted.slice(hi, hi + mid), sorted.slice(hi + mid)];
  const want = [size - 2, 1, 1], chosen = [];
  const take = (arr, k) => { const a = arr.filter(x => !chosen.includes(x)); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, k); };
  tiers.forEach((t, i) => chosen.push(...take(t, want[i])));
  for (const x of sorted) { if (chosen.length >= size) break; if (!chosen.includes(x)) chosen.push(x); } // top up if a tier was short
  const grp = c => (tiers[0].includes(c) ? 0 : tiers[1].includes(c) ? 1 : 2);
  return chosen.sort((a, b) => grp(a) - grp(b) || b.pop - a.pop).map(c => c.id);
}

// Field buckets for the personalised Local Daily: same school AND same kind of work.
export const BUCKETS = [
  { key: "tech", label: "Tech & engineering" }, { key: "creative", label: "Film & creative" }, { key: "business", label: "Business & finance" },
  { key: "health", label: "Health & science" }, { key: "sports", label: "Sports" }, { key: "education", label: "Education" },
  { key: "public", label: "Law & public service" }, { key: "other", label: "Everything else" }
];
const FIELD_TO_BUCKET = { "Engineering & Tech": "tech", "Creative & Film": "creative", "Finance & Consulting": "business", "Sales & Marketing": "business", "Healthcare & Science": "health",
  "Sports & Fitness": "sports", "Education": "education", "Law & Public Service": "public" };
const TEXT_RULES = [["creative", /\b(film|video|photograph\w*|cinema\w*|media|design\w*|music|animat\w*|journalis\w*|editor|content|creative|theat\w*)\b/i],
  ["business", /\b(financ\w*|bank\w*|invest\w*|consult\w*|marketing|sales|accounting|business|entrepreneur\w*|economics)\b/i],
  ["health", /\b(health\w*|hospital|medic\w*|clinic\w*|nurs\w*|biolog\w*|pharma\w*|neuro\w*|pre-?med)\b/i],
  ["sports", /\b(athlet\w*|coach|sports?|fitness|football|basketball|hockey|soccer|swim\w*)\b/i],
  ["public", /\b(law|legal|government|policy|political|campaign)\b/i], ["education", /\b(teach\w*|tutor\w*|educat\w*)\b/i]];
// Tech wins when the career steps or the degree say so (a tech/engineering degree or role); otherwise the declared field, then keywords.
export function fieldBucket(p) {
  if (isTech(p) && (p.field === "Engineering & Tech" || (p.clues || []).some(c => EDU_TECH.test(c.title || "")))) return "tech";
  if (FIELD_TO_BUCKET[p.field]) return FIELD_TO_BUCKET[p.field];
  const text = (p.clues || []).map(c => `${c.title || ""} ${c.org || ""}`).join(" ");
  for (const [k, rx] of TEXT_RULES) if (rx.test(text)) return k;
  return isTech(p) ? "tech" : "other";
}
export const bucketLabel = k => (BUCKETS.find(b => b.key === k) || BUCKETS[0]).label;
