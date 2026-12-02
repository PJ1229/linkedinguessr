// LinkedInGuessr API: Cloudflare Pages advanced-mode worker (_worker.js) with a D1 binding named DB.
// Everything outside /api/* is a static asset served by env.ASSETS.
import { scraperEnabled } from "./lib/scraper.js";
import { validateProfileInput, LIMITS } from "./lib/profile.js";
import { ORG_TYPES, FIELDS, SUGGESTED_TAGS } from "./lib/taxonomy.js";
import { buildClueStats, makeRound, publicRound, applyGuess, buildSteps, shuffle, seeded, ROUNDS_PER_GAME } from "./lib/game.js";
import { suggest, didYouMean, firstNameCounts, lastNameCounts } from "./lib/names.js";
import { schoolsOf, schoolKey } from "./lib/schools.js";
import { CLUBS, getClub, clubsOf } from "./lib/clubs.js";
import { rankForYou, myOrgKeys } from "./lib/foryou.js";
const UMICH = "university of michigan";
import { popularity, isTech, composeDaily, dailyMultiplier, dailyLabel, fieldBucket, bucketLabel, BUCKETS } from "./lib/signal.js";
import { buildAdjacency, degreesFrom } from "./lib/graph.js";
import { MAX_POINTS, CHOICE_CAP } from "./lib/scoring.js";
import { linkedinEnabled, linkedinStart, linkedinCallback, authMe, authLogout, authJoin, authEvent, authLink, authMatch, authClaim, authLookup, claimedProfile, sessionProfile, recordDaily, deleteAccountFor } from "./auth.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
export const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
export const err = (status, message, extra) => json({ error: message, ...(extra || {}) }, status);

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://media.licdn.com; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

function withSecurity(res) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) r.headers.set(k, v);
  return r;
}

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export function randomToken(n = 24) { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); }
export async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// Only fixtures in local dev; never in production.
const visibleSources = env => (env.ENVIRONMENT === "dev" ? ["seed", "signup", "fixture"] : ["seed", "signup"]);

export function rowToProfile(r) {
  return {
    id: r.id, source: r.source, displayName: r.display_name, fullName: r.full_name, linkedinUrl: r.linkedin_url,
    clues: JSON.parse(r.clues), bio: r.bio, tags: JSON.parse(r.tags || "[]"), field: r.field, currentRole: r.current_role,
    seniority: r.seniority, pivot: !!r.pivot, status: r.status, invitedBy: r.invited_by, isOwner: !!r.is_owner,
    inviteCode: r.invite_code, createdAt: r.created_at, clubs: JSON.parse(r.clubs || "[]")
  };
}

export async function rateLimit(env, key, limit, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT n, reset_at FROM rate_limits WHERE k = ?").bind(key).first();
  if (!row || row.reset_at <= now) {
    await env.DB.prepare("INSERT INTO rate_limits (k, n, reset_at) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = 1, reset_at = excluded.reset_at").bind(key, now + windowSec).run();
    return true;
  }
  if (row.n >= limit) return false;
  await env.DB.prepare("UPDATE rate_limits SET n = n + 1 WHERE k = ?").bind(key).run();
  return true;
}

export async function clientKey(request, env) {
  const ip = request.headers.get("cf-connecting-ip") || "local";
  return (await sha256(`${env.RATE_SALT || "lg"}:${ip}`)).slice(0, 24);
}

async function verifyTurnstile(env, token, request) {
  if (!env.TURNSTILE_SECRET) return true; // not configured (local dev)
  if (!token) return false;
  const body = new FormData();
  body.append("secret", env.TURNSTILE_SECRET);
  body.append("response", token);
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) body.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  const d = await r.json().catch(() => ({}));
  return !!d.success;
}

export async function readJson(request, max = 16_000) {
  const text = await request.text();
  if (text.length > max) throw Object.assign(new Error("Request too large"), { status: 413 });
  try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); }
}

async function currentPlayer(request, env) {
  // A LinkedIn session (cookie) wins; otherwise a guest's private edit token (Bearer).
  const sp = await sessionProfile(request, env);
  if (sp) return sp;
  const auth = request.headers.get("authorization") || "";
  const m = auth.match(/^Bearer ([A-Za-z0-9_-]{20,64})$/);
  if (!m) return null;
  const row = await env.DB.prepare("SELECT * FROM profiles WHERE edit_token_hash = ? AND source IN ('signup','fixture')").bind(await sha256(m[1])).first();
  return row ? rowToProfile(row) : null;
}

export function rowToFigure(r) {
  return { id: r.id, source: "public", displayName: r.full_name, fullName: r.full_name, linkedinUrl: null, sourceUrl: r.source_url, sourceLabel: r.source_label,
    clues: JSON.parse(r.clues), bio: r.bio, tags: JSON.parse(r.tags || "[]"), field: r.field, status: r.status, pivot: false };
}
async function activeFigures(env) {
  const { results } = await env.DB.prepare("SELECT * FROM public_figures WHERE status = 'active' ORDER BY id").all();
  return results.map(rowToFigure);
}

async function activeProfiles(env) {
  const src = visibleSources(env);
  const { results } = await env.DB.prepare(
    `SELECT * FROM profiles WHERE status = 'active' AND source IN (${src.map(() => "?").join(",")})`
  ).bind(...src).all();
  return results.map(rowToProfile);
}

async function graphEdges(env) {
  const { results } = await env.DB.prepare("SELECT id, source, invited_by, is_owner, status FROM profiles WHERE status != 'removed'").all();
  const edges = [];
  const owners = results.filter(r => r.is_owner).map(r => r.id);
  for (const r of results) {
    if (r.invited_by) edges.push([r.id, r.invited_by]);
    if (r.source === "seed") for (const o of owners) edges.push([r.id, o]);
  }
  return edges;
}

export async function degreesForPlayer(env, playerId) {
  return degreesFrom(buildAdjacency(await graphEdges(env)), playerId);
}

const DAILY_START = Date.UTC(2026, 11, 2); // Daily #1 = Dec 2, 2026
export function detroitDay(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Detroit", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
function dailyNumber(day) { const [y, m, d] = day.split("-").map(Number); return Math.round((Date.UTC(y, m - 1, d) - DAILY_START) / 86400000) + 1; }

async function statsFor(env, id) {
  const r = await env.DB.prepare("SELECT plays, solved, stumped, clues_total FROM profile_stats WHERE profile_id = ?").bind(id).first();
  if (!r || r.plays < 3) return null; // too few plays to say anything
  return { plays: r.plays, stumpedPct: Math.round((r.stumped / r.plays) * 100), avgClues: r.solved ? Math.round((r.clues_total / r.solved) * 10) / 10 : null };
}

function revealPayload(p, r, stats) {
  return {
    profile: {
      id: p.id, source: p.source, name: p.fullName || p.displayName, displayName: p.displayName,
      linkedinUrl: p.linkedinUrl || null, sourceUrl: p.sourceUrl || null, sourceLabel: p.sourceLabel || null, bio: p.bio, tags: p.tags, field: p.field,
      clues: p.clues.map(c => ({ ...c }))
    },
    result: r.result, stats, why: r.why || null, niche: { multiplier: r.multiplier, label: r.niche, degree: r.degree }
  };
}

async function loadGame(env, id) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) return null;
  const row = await env.DB.prepare("SELECT * FROM games WHERE id = ?").bind(id).first();
  return row ? { ...row, state: JSON.parse(row.state) } : null;
}
const saveGame = (env, g) => env.DB.prepare("UPDATE games SET state = ?, finished = ? WHERE id = ?").bind(JSON.stringify(g.state), g.state.finished ? 1 : 0, g.id).run();

async function profileById(env, id) {
  if (id.startsWith("pf-")) { const f = await env.DB.prepare("SELECT * FROM public_figures WHERE id = ?").bind(id).first(); return f ? rowToFigure(f) : null; }
  const row = await env.DB.prepare("SELECT * FROM profiles WHERE id = ?").bind(id).first();
  return row ? rowToProfile(row) : null;
}

async function recordRound(env, r) {
  const res = r.result;
  if (!res || res.mode === "skip") return;
  const p = await env.DB.prepare("SELECT source FROM profiles WHERE id = ?").bind(r.profileId).first();
  if (!p || p.source === "fixture") return;
  await env.DB.prepare(`INSERT INTO profile_stats (profile_id, plays, solved, stumped, clues_total) VALUES (?, 1, ?, ?, ?)
    ON CONFLICT(profile_id) DO UPDATE SET plays = plays + 1, solved = solved + excluded.solved, stumped = stumped + excluded.stumped, clues_total = clues_total + excluded.clues_total`)
    .bind(r.profileId, res.solved ? 1 : 0, res.solved ? 0 : 1, res.solved ? res.revealed : 0).run();
}

async function gameView(env, g) {
  const s = g.state;
  if (s.finished) return { gameId: g.id, finished: true, summary: await summary(env, g) };
  const r = s.rounds[s.current];
  const p = await profileById(env, r.profileId);
  if (!p || p.status === "removed") return { gameId: g.id, finished: false, loggedIn: s.loggedIn, mode: s.mode, round: { index: s.current + 1, total: s.rounds.length, missing: true, score: s.score } };
  const view = { gameId: g.id, finished: false, loggedIn: s.loggedIn, mode: s.mode, daily: s.daily || null, deck: s.deck || null, round: publicRound(r, p, { index: s.current + 1, total: s.rounds.length, score: s.score }) };
  if (r.done) view.reveal = revealPayload(p, r, await statsFor(env, p.id));
  return view;
}

async function summary(env, g) {
  const s = g.state;
  const out = {
    score: s.score,
    max: s.rounds.reduce((t, r) => t + MAX_POINTS * r.multiplier, 0),
    loggedIn: s.loggedIn, mode: s.mode,
    rounds: s.rounds.map(r => ({
      solved: !!r.result?.solved, points: r.result?.points ?? 0, base: r.result?.base ?? 0, multiplier: r.multiplier,
      revealed: r.revealed, steps: r.total, wrong: r.wrong, mode: r.result?.mode || null, name: r.revealName || null
    }))
  };
  if (s.mode === "daily") {
    const day = s.daily.day, scope = s.daily.scope || day;
    await env.DB.prepare("INSERT OR IGNORE INTO daily_results (day, game_id, score) VALUES (?, ?, ?)").bind(scope, g.id, s.score).run();
    const t = await env.DB.prepare("SELECT count(*) n, sum(CASE WHEN score < ? THEN 1 ELSE 0 END) below FROM daily_results WHERE day = ?").bind(s.score, scope).first();
    out.daily = { day, number: s.daily.number, kind: s.daily.kind || "global", label: s.daily.label || null, school: s.daily.school || null, field: s.daily.field || null, club: s.daily.club || null, players: t.n, beatPct: t.n > 1 ? Math.round(((t.below || 0) / (t.n - 1)) * 100) : null };
    // Leaderboard for this bucket today: top 5 plus you. Signed-in players appear as their public "First L." name, everyone else is "Guest"; never anything about who was guessed.
    const top = (await env.DB.prepare(`SELECT d.game_id, d.score, p.display_name AS name FROM daily_results d JOIN games g ON g.id = d.game_id LEFT JOIN profiles p ON p.id = g.player_id
      WHERE d.day = ? ORDER BY d.score DESC, d.rowid ASC LIMIT 5`).bind(scope).all()).results || [];
    const rank = ((await env.DB.prepare("SELECT count(*) n FROM daily_results WHERE day = ? AND score > ?").bind(scope, s.score).first())?.n || 0) + 1;
    out.daily.rank = rank;
    out.daily.board = top.map((r, i) => ({ rank: i + 1, name: r.name || "Guest", score: r.score, you: r.game_id === g.id }));
    { const st = await recordDaily(env, g.player_id, day); if (st) out.daily.streak = st; } // any daily keeps the streak
  }
  if (s.challenge) out.challenge = { code: s.challenge, creatorScore: s.challengeScore };
  if (s.challengeCode) out.challengeCode = s.challengeCode;
  return out;
}

// ---- route handlers ----

async function getConfig(env) {
  const count = (await activeProfiles(env)).length;
  return json({
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || null,
    playableCount: count, roundsPerGame: ROUNDS_PER_GAME, maxPoints: MAX_POINTS, choiceCap: CHOICE_CAP,
    orgTypes: ORG_TYPES, fields: FIELDS, suggestedTags: SUGGESTED_TAGS, limits: LIMITS,
    linkedinLogin: linkedinEnabled(env),
    scraperLookup: scraperEnabled(env),
    day: detroitDay(), dailyNumber: dailyNumber(detroitDay())
  });
}

// Global Daily: 5 well-known public tech figures, same for everyone, picked by a seeded shuffle of the day.
async function dailyDeck(env, key, cands, salt) {
  const day = detroitDay();
  const k = `${day}:${key}`; // namespaced: the pre-figures daily used the bare date
  let row = await env.DB.prepare("SELECT ids FROM daily_decks WHERE day = ?").bind(k).first();
  if (!row) {
    const picked = composeDaily(cands, seeded(`linkedinguessr:${salt}:${day}`), ROUNDS_PER_GAME); // ~3 popular + 1 mid + 1 niche, easiest first
    const mult = Object.fromEntries(picked.map(id => [id, dailyMultiplier(cands.find(c => c.id === id).pop)]));
    // Cached per (school, field, day): everyone in the same bucket gets the same five people AND the same bonuses.
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO daily_decks (day, ids) VALUES (?, ?)").bind(k, JSON.stringify(picked)),
      env.DB.prepare("INSERT OR IGNORE INTO daily_decks (day, ids) VALUES (?, ?)").bind(`${k}#m`, JSON.stringify(mult))]);
    row = await env.DB.prepare("SELECT ids FROM daily_decks WHERE day = ?").bind(k).first();
  }
  const mrow = await env.DB.prepare("SELECT ids FROM daily_decks WHERE day = ?").bind(`${k}#m`).first();
  return { day, ids: JSON.parse(row.ids), mult: mrow ? JSON.parse(mrow.ids) : {} };
}

// Local Daily: people who list the same school, topped up with public figures from that school, then other public figures.
export async function localPool(env, school, selfId) {
  const people = (await activeProfiles(env)).filter(p => p.id !== selfId && schoolsOf(p).some(x => x.key === school));
  const figures = await activeFigures(env);
  const fromSchool = figures.filter(f => schoolsOf(f).some(x => x.key === school));
  return { people, figures, fromSchool };
}
export async function schoolsIndex(env) {
  const counts = new Map();
  for (const p of await activeProfiles(env)) for (const sc of schoolsOf(p)) { const c = counts.get(sc.key) || { key: sc.key, label: sc.label, count: 0 }; c.count += 1; counts.set(sc.key, c); }
  return [...counts.values()].filter(c => c.count >= 3).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, 12);
}

async function startGame(request, env) {
  if (!(await rateLimit(env, `game:${await clientKey(request, env)}`, 120, 3600))) return err(429, "Too many games this hour. Try again later.");
  let body = {};
  try { body = await readJson(request, 2000); } catch { body = {}; }
  const player = await currentPlayer(request, env);
  // A tap-confirmed "that's me" claim stands in for an imported profile (read-only: it only drives For You and the personal daily).
  const claimed = player && player.status === "active" && player.clues?.length ? null : await claimedProfile(request, env);
  const me = claimed || player;
  const everyone = await activeProfiles(env);
  const all = everyone.filter(p => (!player || p.id !== player.id) && (!claimed || p.id !== claimed.id));
  if (!all.length) return json({ empty: true, message: "No profiles yet. Be the first to add yours." }, 200);

  const state = { rounds: [], current: 0, score: 0, finished: false, loggedIn: !!player, mode: "solo" };
  let picks, decoyPool = all, forYouWhy = null, bucketKeys = null;
  // One Daily: your school + field when we know them (signed in with a profile, or an old shared link names them), otherwise the global one.
  if (body.mode === "daily" && !body.club) {
    const sch = body.school ? schoolKey(String(body.school).toLowerCase().slice(0, 80)) : me?.clues?.length ? schoolsOf(me)[0]?.key : null;
    if (sch) body = { mode: "local", school: sch, field: body.field || (me?.clues?.length ? fieldBucket(me) : "tech") };
  }
  if (body.mode === "foryou") {
    // For You: the five closest to the player's own profile (employer > club > school+field > field). Needs an imported, published profile.
    if (!me || me.status !== "active" || !me.clues?.length) return json({ needProfile: true, signedIn: !!player }, 200);
    const club = body.club ? getClub(body.club) : null;
    let pool = all;
    if (club) { const m = all.filter(p => clubsOf(p).includes(club.key)); if (m.length >= ROUNDS_PER_GAME) pool = m; }
    const ranked = rankForYou(me, pool);
    const top = shuffle(ranked.filter(r => r.score > 0).slice(0, 14));
    const rest = shuffle(ranked.filter(r => r.score <= 0).slice(0, 20));
    const chosen = [...top, ...rest].slice(0, ROUNDS_PER_GAME).sort((a, b) => b.score - a.score);
    picks = chosen.map(c => c.p);
    forYouWhy = new Map(chosen.map(c => [c.p.id, c.why]));
    bucketKeys = myOrgKeys(me);
    state.mode = "foryou"; state.forYou = { club: club?.key || null };
  } else if (body.mode === "daily") {
    const figures = await activeFigures(env);
    if (!figures.length) return err(503, "Today's daily isn't ready yet.");
    const deck = await dailyDeck(env, "global", figures.map(f => ({ id: f.id, pop: popularity(f), tech: 1 })), "global");
    const byId = new Map(figures.map(f => [f.id, f]));
    picks = deck.ids.map(id => byId.get(id)).filter(Boolean);
    state.mode = "daily"; state.daily = { day: deck.day, number: dailyNumber(deck.day), kind: "global", label: "Top tech people", scope: deck.day, mult: deck.mult };
    decoyPool = figures;
  } else if (body.mode === "local" && body.club) {
    // Club daily: members of one UMich club (picked at sign-up, listed on the club's page, or naming it in their orgs); thin clubs are topped up with UMich people.
    const club = getClub(body.club);
    if (!club) return err(404, "That club isn't on LinkedInGuessr yet.");
    const members = all.filter(p => clubsOf(p).includes(club.key));
    const day0 = detroitDay();
    const fill = members.length >= ROUNDS_PER_GAME * 2 ? [] : shuffle(all.filter(p => !members.includes(p) && schoolsOf(p).some(x => x.key === UMICH)).sort((a, b) => (a.id < b.id ? -1 : 1)), seeded(`linkedinguessr:clubfill:${club.key}:${day0}`)).slice(0, ROUNDS_PER_GAME * 2 - members.length);
    const pool = [...members, ...fill];
    if (pool.length < 1) return err(404, `Nobody from ${club.name} is in the game yet.`);
    const cands = pool.map(p => ({ id: p.id, pop: popularity(p), tech: 1 }));
    const deck = await dailyDeck(env, `club:${club.key}`, cands, `club:${club.key}`);
    const byId = new Map(pool.map(p => [p.id, p]));
    picks = deck.ids.map(id => byId.get(id)).filter(Boolean);
    state.mode = "daily";
    state.daily = { day: deck.day, number: dailyNumber(deck.day), kind: "local", label: club.name, club: club.key, school: UMICH, field: "club", filler: picks.filter(p => !members.includes(p)).length, scope: `${deck.day}:club:${club.key}`, mult: deck.mult };
    decoyPool = pool.length >= 8 ? pool : [...pool, ...all.filter(p => !pool.includes(p))];
  } else if (body.mode === "local") {
    let school = String(body.school || "").toLowerCase().slice(0, 80);
    const mine = me ? schoolsOf(player) : [];
    if (!school && mine.length) school = mine[0].key;
    if (!school) school = UMICH; else school = schoolKey(school);
    // Same school AND same field: the player's own field when we know it, else what they picked, else tech.
    const wanted = String(body.field || "").toLowerCase();
    const field = BUCKETS.some(b => b.key === wanted) ? wanted : me?.clues?.length ? fieldBucket(me) : "tech";
    const { people, figures, fromSchool } = await localPool(env, school, me?.id);
    const label = (mine.find(x => x.key === school) || (await schoolsIndex(env)).find(x => x.key === school) || {}).label || (school === UMICH ? "University of Michigan" : school);
    const inField = [...people, ...fromSchool].filter(p => p.source === "public" || fieldBucket(p) === field);
    const rest = people.filter(p => !inField.includes(p));
    const pool = inField.length >= ROUNDS_PER_GAME ? inField : [...inField, ...rest];
    // Popularity: tech uses the absolute signal score; other fields rank within their own pool (top = x1.0, bottom = x2.0).
    const abs = new Map(pool.map(p => [p.id, popularity(p)]));
    const ranked = pool.slice().sort((a, b) => abs.get(a.id) - abs.get(b.id) || (a.clues || []).length - (b.clues || []).length || (a.id < b.id ? -1 : 1));
    const pop = p => field === "tech" || p.source === "public" ? abs.get(p.id) : ranked.length < 2 ? 70 : Math.round(100 * ranked.indexOf(p) / (ranked.length - 1));
    const cands = pool.map(p => ({ id: p.id, pop: pop(p), tech: inField.includes(p) ? 1 : 0 }));
    const topUp = figures.filter(f => !pool.includes(f)).map(f => f.id);
    const deck = await dailyDeck(env, `local:${school}:${field}`, cands, `local:${school}:${field}`);
    let chosen = deck.ids;
    let filler = 0;
    if (chosen.length < ROUNDS_PER_GAME) {
      const extra = shuffle(topUp.slice().sort(), seeded(`linkedinguessr:fill:${school}:${field}:${deck.day}`)).slice(0, ROUNDS_PER_GAME - chosen.length);
      filler = extra.length; chosen = [...chosen, ...extra];
    }
    const byId = new Map([...all, ...figures].map(p => [p.id, p]));
    picks = chosen.map(id => byId.get(id)).filter(Boolean);
    if (!picks.length) return err(404, "Nobody from that school is in the game yet.");
    state.mode = "daily";
    state.daily = { day: deck.day, number: dailyNumber(deck.day), kind: "local", label: `${label} · ${bucketLabel(field)}`, school, field, filler, scope: `${deck.day}:local:${school}:${field}`, mult: deck.mult };
    decoyPool = [...people, ...figures];
  } else if (body.challenge) {
    const ch = await env.DB.prepare("SELECT * FROM challenges WHERE code = ?").bind(String(body.challenge).slice(0, 20)).first();
    if (!ch) return err(404, "That challenge link has expired.");
    const byId = new Map([...all, ...(await activeFigures(env))].map(p => [p.id, p]));
    picks = JSON.parse(ch.ids).map(id => byId.get(id)).filter(Boolean);
    if (!picks.length) return err(410, "Nobody from that challenge is in the game anymore.");
    state.mode = "challenge"; state.challenge = ch.code; state.challengeScore = ch.creator_score;
  } else if (player) {
    // Signed-in players: their invite circle first (1st, 2nd, 3rd degree), then the public pool fills the rest.
    const degrees = await degreesForPlayer(env, player.id);
    const circle = shuffle(all.filter(p => degrees.get(p.id) >= 1));
    const rest = shuffle(all.filter(p => !(degrees.get(p.id) >= 1)));
    picks = [...circle, ...rest].slice(0, ROUNDS_PER_GAME);
    state.deck = { circle: Math.min(circle.length, ROUNDS_PER_GAME), public: picks.length - Math.min(circle.length, ROUNDS_PER_GAME) };
  } else {
    picks = shuffle(all).slice(0, ROUNDS_PER_GAME);
  }
  if (!picks.length) return json({ empty: true, message: "No profiles yet. Be the first to add yours." }, 200);

  const isDaily = state.mode === "daily";
  const isForYou = state.mode === "foryou"; // dailies are the same for everyone: the niche bonus comes from how well known the person is, not from who you know
  const degrees = player && !isDaily ? await degreesForPlayer(env, player.id) : new Map();
  const stats = buildClueStats([...all, ...(await activeFigures(env))]); // how rare each org/title is: rare clues go first
  const bucketSchool = isDaily && state.daily.kind === "local" ? state.daily.school : null;
  const bucketOrgs = isDaily && state.daily.club ? getClub(state.daily.club)?.demote : null;
  state.rounds = picks.map(p => {
    if (isDaily) { const m = state.daily.mult?.[p.id] ?? dailyMultiplier(popularity(p)); return makeRound(p, { pool: decoyPool, multiplier: m, niche: dailyLabel(m), daily: true, stats, bucketSchool, bucketOrgs }); }
    const rd = makeRound(p, { pool: decoyPool, degree: player ? degrees.get(p.id) ?? null : null, loggedIn: !!player, stats, bucketOrgs: isForYou ? bucketKeys : null });
    if (isForYou && forYouWhy?.get(p.id)) rd.why = forYouWhy.get(p.id);
    return rd;
  });
  const id = randomToken(16);
  await env.DB.prepare("INSERT INTO games (id, player_id, state) VALUES (?, ?, ?)").bind(id, player?.id || null, JSON.stringify(state)).run();
  if (Math.random() < 0.05) await env.DB.batch([
    env.DB.prepare("DELETE FROM games WHERE created_at < datetime('now', '-3 days')"),
    env.DB.prepare("DELETE FROM challenges WHERE created_at < datetime('now', '-30 days')"),
    env.DB.prepare("DELETE FROM rate_limits WHERE reset_at < strftime('%s','now')")
  ]);
  return json(await gameView(env, { id, state }), 201);
}

async function finishRound(env, g, r) {
  const s = g.state;
  const p = await profileById(env, r.profileId);
  r.revealName = p ? p.fullName || p.displayName : null;
  s.score += r.result.points;
  await recordRound(env, r);
}

async function gameAction(request, env, id, action) {
  const g = await loadGame(env, id);
  if (!g) return err(404, "Game not found");
  const s = g.state;
  if (action === "view") return json(await gameView(env, g));
  if (s.finished) return err(409, "Game is over");
  const r = s.rounds[s.current];
  if (action === "clue") {
    if (r.done) return err(409, "Round is over");
    if (r.revealed < r.total) r.revealed += 1;
    await saveGame(env, g);
    return json(await gameView(env, g));
  }
  if (action === "guess") {
    if (r.done) return err(409, "Already guessed");
    const body = await readJson(request, 2000);
    const mode = body.mode === "choice" ? "choice" : "typed";
    const text = String(body.text || "").trim().slice(0, 60);
    if (mode === "typed" && !text) return err(400, "Type a name");
    const p = await profileById(env, r.profileId);
    if (!p || p.status === "removed") return err(409, "This profile was removed. Skip to the next round.");
    const pool = [...(await activeProfiles(env)), ...(await activeFigures(env))];
    const res = applyGuess(r, p, { mode, optionId: body.optionId, text }, firstNameCounts(pool), lastNameCounts(pool));
    if (res.status === "invalid") return err(400, "Pick one of the choices");
    if (res.status === "need-initial") return json({ ...(await gameView(env, g)), feedback: { status: "need-initial", message: "A few people share that first name. Add a last initial, like “Maya R.”" } });
    if (r.done) await finishRound(env, g, r);
    await saveGame(env, g);
    return json({ ...(await gameView(env, g)), feedback: { status: res.status, unlocked: !!res.unlocked } });
  }
  if (action === "giveup") {
    if (r.done) return err(409, "Round is over");
    r.done = true; r.result = { solved: false, mode: "giveup", revealed: r.revealed, steps: r.total, wrong: r.wrong, base: 0, points: 0 };
    await finishRound(env, g, r);
    await saveGame(env, g);
    return json(await gameView(env, g));
  }
  if (action === "next") {
    if (!r.done) { r.done = true; r.result = { solved: false, mode: "skip", revealed: r.revealed, steps: r.total, wrong: r.wrong, base: 0, points: 0 }; }
    if (s.current + 1 >= s.rounds.length) s.finished = true; else s.current += 1;
    await saveGame(env, g);
    return json(await gameView(env, g));
  }
  return err(404, "Unknown action");
}

async function names(request, env, url) {
  if (!(await rateLimit(env, `names:${await clientKey(request, env)}`, 1500, 3600))) return err(429, "Slow down a little.");
  const q = (url.searchParams.get("q") || "").slice(0, 40);
  if (!/^[\p{L}\s.'’-]{1,40}$/u.test(q)) return json({ names: [] });
  const pool = [...(await activeProfiles(env)), ...(await activeFigures(env))]; // the WHOLE pool, never just today's answer
  const found = suggest(q, pool);
  const dym = found.length ? null : didYouMean(q, pool);
  return json({ names: found, ...(dym ? { didYouMean: dym } : {}) });
}

async function stumpers(env) {
  const { results } = await env.DB.prepare(`SELECT s.profile_id id, s.plays, s.solved, s.stumped, s.clues_total, p.display_name FROM profile_stats s JOIN profiles p ON p.id = s.profile_id
    WHERE p.status = 'active' AND p.source IN ('seed','signup') AND s.plays >= 3 ORDER BY (s.stumped * 1.0 / s.plays) DESC, s.plays DESC LIMIT 5`).all();
  return json({ hardest: results.map(r => ({ name: r.display_name, plays: r.plays, stumpedPct: Math.round((r.stumped / r.plays) * 100), avgClues: r.solved ? Math.round((r.clues_total / r.solved) * 10) / 10 : null })) });
}

async function createChallenge(request, env) {
  if (!(await rateLimit(env, `challenge:${await clientKey(request, env)}`, 30, 3600))) return err(429, "Too many challenges. Try again later.");
  const body = await readJson(request, 1000);
  const g = await loadGame(env, String(body.gameId || ""));
  if (!g || !g.state.finished) return err(400, "Finish a game first");
  if (g.state.challengeCode) return json({ code: g.state.challengeCode });
  const code = randomToken(6);
  await env.DB.prepare("INSERT INTO challenges (code, ids, creator_score) VALUES (?, ?, ?)").bind(code, JSON.stringify(g.state.rounds.map(r => r.profileId)), g.state.score).run();
  g.state.challengeCode = code;
  await saveGame(env, g);
  return json({ code }, 201);
}

async function getChallenge(env, code) {
  const ch = await env.DB.prepare("SELECT creator_score, ids FROM challenges WHERE code = ?").bind(code.slice(0, 20)).first();
  if (!ch) return err(404, "That challenge link has expired.");
  return json({ creatorScore: ch.creator_score, rounds: JSON.parse(ch.ids).length });
}

// Today's finished club dailies: { shift: { players, avg }, ... }. Real numbers only.
async function clubsToday(env, day) {
  const rows = (await env.DB.prepare("SELECT day, count(*) n, avg(score) a FROM daily_results WHERE day LIKE ? GROUP BY day").bind(`${day}:club:%`).all()).results || [];
  return Object.fromEntries(rows.map(r => [r.day.slice(`${day}:club:`.length), { players: r.n, avg: Math.round(r.a) }]));
}

async function getDaily(request, env) {
  const day = detroitDay();
  const t = await env.DB.prepare("SELECT count(*) n FROM daily_results WHERE day = ?").bind(day).first();
  // Everyone who finished any of today's dailies (global, local, club): the real number the home page shows.
  const all = await env.DB.prepare("SELECT count(*) n FROM daily_results WHERE day = ? OR day LIKE ?").bind(day, `${day}:%`).first();
  const player = await currentPlayer(request, env);
  const mine = player ? schoolsOf(player) : [];
  const schools = await schoolsIndex(env);
  const people = await activeProfiles(env);
  // Club vs club today: how many finished that club's daily and their average (real numbers; clubs nobody played yet have none).
  const today = await clubsToday(env, day);
  const clubs = CLUBS.map(c => ({ key: c.key, name: c.name, short: c.short, pitch: c.pitch, members: people.filter(p => clubsOf(p).includes(c.key)).length, today: today[c.key] || null }));
  return json({ day, clubs, number: dailyNumber(day), players: t.n, playedToday: all?.n || 0, title: "Top tech people", figures: (await activeFigures(env)).length,
    local: { mine, schools, loggedIn: !!player, mineField: player?.clues?.length ? fieldBucket(player) : null, fields: BUCKETS, defaults: { school: UMICH, field: "tech" } } });
}

// Landing data for /c/<club>: member count and today's top scores (first name + initial or "Guest"; never who was guessed).
async function clubInfo(env, key) {
  const club = getClub(key);
  if (!club) return err(404, "That club isn't on LinkedInGuessr yet.");
  const day = detroitDay(), scope = `${day}:club:${club.key}`;
  const members = (await activeProfiles(env)).filter(p => clubsOf(p).includes(club.key)).length;
  const top = (await env.DB.prepare(`SELECT d.score, p.display_name AS name FROM daily_results d JOIN games g ON g.id = d.game_id LEFT JOIN profiles p ON p.id = g.player_id
    WHERE d.day = ? ORDER BY d.score DESC, d.rowid ASC LIMIT 5`).bind(scope).all()).results || [];
  const n = (await env.DB.prepare("SELECT count(*) n FROM daily_results WHERE day = ?").bind(scope).first())?.n || 0;
  const today = await clubsToday(env, day);
  const vs = CLUBS.map(c => ({ key: c.key, short: c.short, today: today[c.key] || null }));
  return json({ club: { key: club.key, name: club.name, short: club.short, pitch: club.pitch }, vs, members, players: n, board: top.map((r, i) => ({ rank: i + 1, name: r.name || "Guest", score: r.score })), number: dailyNumber(day) });
}

async function signup(request, env) {
  const key = await clientKey(request, env);
  if (!(await rateLimit(env, `signup-try:${key}`, 30, 3600))) return err(429, "Too many attempts from this network. Try again in an hour.");
  const body = await readJson(request);
  const res = validateProfileInput(body);
  if (res.errors) return err(400, "Check your profile", { errors: res.errors });
  if (!(await verifyTurnstile(env, body.turnstileToken, request))) return err(400, "Please complete the human check.", { turnstile: true });
  if (!(await rateLimit(env, `signup:${key}`, 5, 3600))) return err(429, "Too many sign-ups from this network. Try again in an hour.");
  const v = res.value;
  let invitedBy = null;
  if (body.invite) {
    const inv = await env.DB.prepare("SELECT id FROM profiles WHERE invite_code = ? AND status != 'removed'").bind(String(body.invite).slice(0, 40)).first();
    invitedBy = inv?.id || null;
  }
  const id = "su-" + randomToken(6).replace(/[^A-Za-z0-9]/g, "x").toLowerCase();
  const editToken = randomToken(24);
  const inviteCode = randomToken(6);
  await env.DB.prepare(`INSERT INTO profiles (id, source, display_name, linkedin_url, clues, bio, tags, field, current_role, seniority, pivot,
      edit_token_hash, invite_code, invited_by, clubs, consent_at) VALUES (?, 'signup', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
    .bind(id, v.displayName, v.linkedinUrl, JSON.stringify(v.clues), v.bio, JSON.stringify(v.tags), v.field,
      v.clues[v.clues.length - 1].title, v.seniority, v.pivot ? 1 : 0, await sha256(editToken), inviteCode, invitedBy, JSON.stringify(v.clubs)).run();
  return json({ id, editToken, inviteCode, invitedBy }, 201);
}

async function me(request, env) {
  const player = await currentPlayer(request, env);
  if (!player) return err(401, "That edit link isn't valid anymore.");
  if (request.method === "GET") {
    const deg = await degreesForPlayer(env, player.id);
    const counts = { 1: 0, 2: 0, 3: 0 };
    for (const [id, d] of deg) if (id !== player.id && d >= 1) counts[Math.min(d, 3)] += 1;
    const inviter = player.invitedBy ? await profileById(env, player.invitedBy) : null;
    return json({ profile: { ...player, status: player.status }, network: counts, invitedBy: inviter ? inviter.displayName : null });
  }
  if (request.method === "PUT") {
    if (!(await rateLimit(env, `edit:${await clientKey(request, env)}`, 30, 3600))) return err(429, "Too many edits. Try again later.");
    if (player.status === "hidden") return err(409, "Add your career steps and join the game first.");
    const body = await readJson(request);
    const res = validateProfileInput({ ...body, consent: true });
    if (res.errors) return err(400, "Check your profile", { errors: res.errors });
    const v = res.value;
    await env.DB.prepare(`UPDATE profiles SET display_name = ?, linkedin_url = ?, clues = ?, bio = ?, tags = ?, field = ?, current_role = ?, seniority = ?, pivot = ?, clubs = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(v.displayName, v.linkedinUrl, JSON.stringify(v.clues), v.bio, JSON.stringify(v.tags), v.field, v.clues[v.clues.length - 1].title, v.seniority, v.pivot ? 1 : 0, JSON.stringify(v.clubs), player.id).run();
    return json({ ok: true });
  }
  if (request.method === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM profiles WHERE id = ?").bind(player.id),
      env.DB.prepare("DELETE FROM profile_stats WHERE profile_id = ?").bind(player.id),
      env.DB.prepare("UPDATE games SET player_id = NULL WHERE player_id = ?").bind(player.id),
      ...(await deleteAccountFor(env, player.id))
    ]);
    return json({ ok: true, deleted: player.id }, 200, { "set-cookie": "lg_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" });
  }
  return err(405, "Method not allowed");
}

async function removalRequest(request, env) {
  if (!(await rateLimit(env, `removal:${await clientKey(request, env)}`, 10, 3600))) return err(429, "Too many requests. Try again later.");
  const body = await readJson(request, 4000);
  const id = String(body.profileId || "").slice(0, 40);
  const p = await profileById(env, id);
  if (!p || p.source === "fixture" && env.ENVIRONMENT !== "dev") return err(404, "Profile not found");
  const note = String(body.note || "").slice(0, 500);
  const contact = String(body.contact || "").slice(0, 200);
  // Privacy first: hide right away; the owner reviews later and either removes for good or restores.
  await env.DB.batch([
    env.DB.prepare("INSERT INTO removal_requests (profile_id, note, contact) VALUES (?, ?, ?)").bind(id, note, contact),
    env.DB.prepare("UPDATE profiles SET status = 'removal_requested', updated_at = datetime('now') WHERE id = ? AND status = 'active'").bind(id)
  ]);
  return json({ ok: true, message: "Thanks. This profile is out of the game while the request is reviewed." });
}

export async function handleApi(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "");
  const m = request.method;
  if (path === "/api/config" && m === "GET") return getConfig(env);
  if (path === "/api/games" && m === "POST") return startGame(request, env);
  if (path === "/api/names" && m === "GET") return names(request, env, url);
  if (path === "/api/stumpers" && m === "GET") return stumpers(env);
  if (path === "/api/daily" && m === "GET") return getDaily(request, env);
  const ci = path.match(/^\/api\/clubs\/([a-z0-9-]{1,20})$/);
  if (ci && m === "GET") return clubInfo(env, ci[1]);
  if (path === "/api/challenges" && m === "POST") return createChallenge(request, env);
  const cm = path.match(/^\/api\/challenges\/([A-Za-z0-9_-]{4,20})$/);
  if (cm && m === "GET") return getChallenge(env, cm[1]);
  let mm = path.match(/^\/api\/games\/([A-Za-z0-9_-]+)(?:\/(clue|guess|giveup|next))?$/);
  if (mm) {
    const action = mm[2] || "view";
    if ((action === "view") !== (m === "GET")) return err(405, "Method not allowed");
    return gameAction(request, env, mm[1], action);
  }
  if (path === "/api/auth/linkedin/start" && m === "GET") return linkedinStart(request, env, url);
  if (path === "/api/auth/linkedin/callback" && m === "GET") return linkedinCallback(request, env, url);
  if (path === "/api/auth/me" && m === "GET") return authMe(request, env);
  if (path === "/api/auth/logout" && m === "POST") return authLogout(request, env);
  if (path === "/api/auth/join" && m === "POST") return authJoin(request, env);
  if (path === "/api/auth/event" && m === "POST") return authEvent(request, env);
  if (path === "/api/auth/link" && m === "POST") return authLink(request, env);
  if (path === "/api/auth/match" && m === "GET") return authMatch(request, env);
  if (path === "/api/auth/claim" && m === "POST") return authClaim(request, env);
  if (path === "/api/auth/lookup" && m === "POST") return authLookup(request, env);
  if (path === "/api/signup" && m === "POST") return signup(request, env);
  if (path === "/api/me") return me(request, env);
  if (path === "/api/removal-requests" && m === "POST") return removalRequest(request, env);
  if (path === "/api/health") return json({ ok: true });
  return err(404, "Not found");
}

// Name-free link-preview text for a share URL, or null to serve the page as-is.
//   /c/<club>[?beat=N&d=N]   a club's daily          /p?beat=N&d=N   a friend's score on a daily
//   /p?c=<code>              a challenge             /p?invite=<code> an invite
export async function previewFor(env, url, club) {
  const q = url.searchParams, n = k => { const v = Number(q.get(k)); return Number.isInteger(v) && v > 0 && v < 1e6 ? v : null; };
  const beat = n("beat"), day = n("d"), fmt = x => x.toLocaleString("en-US");
  const what = club ? `today's ${club.name} daily` : day ? `Daily #${day}` : "today's daily";
  if (club) {
    const t = beat ? `Can you beat ${fmt(beat)}? ${club.name} daily on LinkedInGuessr` : `Today's ${club.name} daily on LinkedInGuessr`;
    const d = `Five people from ${club.name}. Read their career one clue at a time and guess who.${beat ? ` A friend scored ${fmt(beat)}.` : " Same five for everyone today, new set tomorrow."} Free, no sign-up.`;
    return { t, d, url: `${url.origin}/c/${club.key}` };
  }
  if (url.pathname !== "/p") return null;
  const code = (q.get("c") || "").match(/^[A-Za-z0-9_-]{4,20}$/)?.[0];
  if (code) {
    const ch = await env.DB?.prepare("SELECT creator_score FROM challenges WHERE code = ?").bind(code).first().catch(() => null);
    if (ch) return { t: `Can you beat ${fmt(ch.creator_score)}? Name the same five people`, d: `A friend challenged you on LinkedInGuessr. Read each career one clue at a time and guess who. Fewer clues, more points. Free, no sign-up.`, url: `${url.origin}/p?c=${code}` };
  }
  if (beat) return { t: `Can you beat ${fmt(beat)} on ${what}?`, d: "Read five careers one clue at a time and name the person. Same five for everyone today. Free, no sign-up.", url: `${url.origin}/` };
  if (q.get("invite")) return { t: "You're invited to play LinkedInGuessr", d: "A friend invited you. Read a career one clue at a time and name the person: new daily every day. Free, no sign-up.", url: `${url.origin}/` };
  return null;
}

export function injectPreview(html, pv) {
  const esc = x => String(x).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return html.replace(/<title>[^<]*<\/title>/, `<title>${esc(pv.t)}</title>`)
    .replace(/(<meta (?:property="og:title"|name="twitter:title") content=")[^"]*"/g, `$1${esc(pv.t)}"`)
    .replace(/(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*"/g, `$1${esc(pv.d)}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, `$1${esc(pv.url)}"`);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (!env.DB) return withSecurity(err(503, "Database not bound"));
      if (!["GET", "HEAD"].includes(request.method)) {
        const origin = request.headers.get("origin");
        if (origin && origin !== url.origin) return withSecurity(err(403, "Cross-origin request blocked"));
      }
      try { return withSecurity(await handleApi(request, env, url)); }
      catch (e) { if (!e.status) console.error("api error", url.pathname, e?.stack || e); return withSecurity(err(e.status || 500, e.status ? e.message : "Something went wrong")); }
    }
    const cp = url.pathname.match(/^\/c\/([a-z0-9-]{1,20})\/?$/i);
    const isRoot = url.pathname === "/p"; // share links live at /p?...#/... so the homepage itself stays a plain static file
    if ((cp || isRoot) && ["GET", "HEAD"].includes(request.method)) {
      // Link previews: crawlers never see the #fragment, so share links carry what the preview needs in the query string. Text only ever names a club, a score or a day number, never a person.
      const club = cp ? getClub(cp[1]) : null;
      const pv = await previewFor(env, url, club);
      if (pv || (isRoot && !cp)) {   // /p is not a file: it is always the app shell, with preview text when the query asks for it
        const page = await env.ASSETS.fetch(new Request(new URL("/", url), { headers: request.headers }));
        if (page.ok) return withSecurity(new Response(pv ? injectPreview(await page.text(), pv) : await page.text(), { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } }));
      }
    }
    return withSecurity(await env.ASSETS.fetch(request));
  }
};
