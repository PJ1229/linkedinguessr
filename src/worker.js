// LinkedInGuessr API: Cloudflare Pages advanced-mode worker (_worker.js) with a D1 binding named DB.
// Everything outside /api/* is a static asset served by env.ASSETS.
import { validateProfileInput, LIMITS } from "./lib/profile.js";
import { ORG_TYPES, FIELDS, SUGGESTED_TAGS } from "./lib/taxonomy.js";
import { makeRound, publicRound, grade, shuffle, ROUNDS_PER_GAME } from "./lib/game.js";
import { buildAdjacency, degreesFrom } from "./lib/graph.js";
import { MAX_POINTS, CHOICE_CAP } from "./lib/scoring.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
const err = (status, message, extra) => json({ error: message, ...(extra || {}) }, status);

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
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

function rowToProfile(r) {
  return {
    id: r.id, source: r.source, displayName: r.display_name, fullName: r.full_name, linkedinUrl: r.linkedin_url,
    clues: JSON.parse(r.clues), bio: r.bio, tags: JSON.parse(r.tags || "[]"), field: r.field, currentRole: r.current_role,
    seniority: r.seniority, pivot: !!r.pivot, status: r.status, invitedBy: r.invited_by, isOwner: !!r.is_owner,
    inviteCode: r.invite_code, createdAt: r.created_at
  };
}

async function rateLimit(env, key, limit, windowSec) {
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

async function clientKey(request, env) {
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

async function readJson(request, max = 16_000) {
  const text = await request.text();
  if (text.length > max) throw Object.assign(new Error("Request too large"), { status: 413 });
  try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); }
}

async function currentPlayer(request, env) {
  const auth = request.headers.get("authorization") || "";
  const m = auth.match(/^Bearer ([A-Za-z0-9_-]{20,64})$/);
  if (!m) return null;
  const row = await env.DB.prepare("SELECT * FROM profiles WHERE edit_token_hash = ? AND source IN ('signup','fixture')").bind(await sha256(m[1])).first();
  return row ? rowToProfile(row) : null;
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

function revealPayload(p, r, result) {
  const hiddenIdx = r.hiddenIndex;
  return {
    profile: {
      id: p.id, source: p.source,
      name: p.fullName || p.displayName, displayName: p.displayName,
      linkedinUrl: p.linkedinUrl || null, bio: p.bio, tags: p.tags, field: p.field,
      clues: p.clues.map((c, i) => ({ ...c, highlight: i === hiddenIdx }))
    },
    answer: r.answer, type: r.type, result, niche: { multiplier: r.multiplier, label: r.niche, degree: r.degree }
  };
}

async function loadGame(env, id) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) return null;
  const row = await env.DB.prepare("SELECT * FROM games WHERE id = ?").bind(id).first();
  return row ? { ...row, state: JSON.parse(row.state) } : null;
}
const saveGame = (env, g) => env.DB.prepare("UPDATE games SET state = ?, finished = ? WHERE id = ?").bind(JSON.stringify(g.state), g.state.finished ? 1 : 0, g.id).run();

async function profileById(env, id) {
  const row = await env.DB.prepare("SELECT * FROM profiles WHERE id = ?").bind(id).first();
  return row ? rowToProfile(row) : null;
}

async function gameView(env, g) {
  const s = g.state;
  if (s.finished) return { gameId: g.id, finished: true, summary: summary(s) };
  const r = s.rounds[s.current];
  const p = await profileById(env, r.profileId);
  if (!p) return { gameId: g.id, error: "This profile was removed. Skip to the next round." };
  const view = { gameId: g.id, finished: false, loggedIn: s.loggedIn, round: publicRound(r, p, { index: s.current + 1, total: s.rounds.length, score: s.score }) };
  if (r.done) view.reveal = revealPayload(p, r, r.result);
  return view;
}

function summary(s) {
  return {
    score: s.score,
    max: s.rounds.reduce((t, r) => t + MAX_POINTS * r.multiplier, 0),
    baseMax: s.rounds.length * MAX_POINTS,
    loggedIn: s.loggedIn,
    rounds: s.rounds.map(r => ({ type: r.type, answer: r.answer, points: r.result?.total ?? 0, base: r.result?.base ?? 0, multiplier: r.multiplier, revealed: r.revealed, available: r.available, accuracy: r.result?.accuracy ?? 0, name: r.revealName || null }))
  };
}

// ---- route handlers ----

async function getConfig(env) {
  const count = (await activeProfiles(env)).length;
  return json({
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || null,
    playableCount: count, roundsPerGame: ROUNDS_PER_GAME, maxPoints: MAX_POINTS, choiceCap: CHOICE_CAP,
    orgTypes: ORG_TYPES, fields: FIELDS, suggestedTags: SUGGESTED_TAGS, limits: LIMITS
  });
}

async function startGame(request, env) {
  if (!(await rateLimit(env, `game:${await clientKey(request, env)}`, 120, 3600))) return err(429, "Too many games this hour. Try again later.");
  const player = await currentPlayer(request, env);
  const all = (await activeProfiles(env)).filter(p => !player || p.id !== player.id);
  if (!all.length) return json({ empty: true, message: "No profiles yet. Be the first to add yours." }, 200);
  const picks = shuffle(all).slice(0, ROUNDS_PER_GAME);
  const degrees = player ? await degreesForPlayer(env, player.id) : new Map();
  const pool = all.flatMap(p => p.clues.map(c => ({ title: c.title, field: p.field })));
  const rounds = picks.map(p => makeRound(p, { pool, degree: player ? degrees.get(p.id) ?? null : null, loggedIn: !!player }));
  const id = randomToken(16);
  const state = { rounds, current: 0, score: 0, finished: false, loggedIn: !!player };
  await env.DB.prepare("INSERT INTO games (id, player_id, state) VALUES (?, ?, ?)").bind(id, player?.id || null, JSON.stringify(state)).run();
  if (Math.random() < 0.05) await env.DB.prepare("DELETE FROM games WHERE created_at < datetime('now', '-3 days')").run();
  return json(await gameView(env, { id, state }), 201);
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
    if (r.revealed < r.available) r.revealed += 1;
    await saveGame(env, g);
    return json(await gameView(env, g));
  }
  if (action === "guess") {
    if (r.done) return err(409, "Already guessed");
    const body = await readJson(request, 2000);
    const mode = body.mode === "choice" ? "choice" : "typed";
    if (mode === "typed" && !String(body.text || "").trim()) return err(400, "Type a guess");
    const result = grade(r, { mode, optionId: body.optionId, text: body.text });
    r.done = true; r.result = result;
    s.score += result.total;
    const p = await profileById(env, r.profileId);
    r.revealName = p ? p.fullName || p.displayName : null;
    await saveGame(env, g);
    return json(await gameView(env, g));
  }
  if (action === "next") {
    if (!r.done) {
      // skipped (e.g. profile removed mid-game): zero points
      r.done = true; r.result = { guess: null, mode: "skip", accuracy: 0, similarity: 0, base: 0, total: 0 };
    }
    if (s.current + 1 >= s.rounds.length) s.finished = true; else s.current += 1;
    await saveGame(env, g);
    return json(await gameView(env, g));
  }
  return err(404, "Unknown action");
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
      edit_token_hash, invite_code, invited_by, consent_at) VALUES (?, 'signup', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
    .bind(id, v.displayName, v.linkedinUrl, JSON.stringify(v.clues), v.bio, JSON.stringify(v.tags), v.field,
      v.clues[v.clues.length - 1].title, v.seniority, v.pivot ? 1 : 0, await sha256(editToken), inviteCode, invitedBy).run();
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
    const body = await readJson(request);
    const res = validateProfileInput({ ...body, consent: true });
    if (res.errors) return err(400, "Check your profile", { errors: res.errors });
    const v = res.value;
    await env.DB.prepare(`UPDATE profiles SET display_name = ?, linkedin_url = ?, clues = ?, bio = ?, tags = ?, field = ?, current_role = ?, seniority = ?, pivot = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(v.displayName, v.linkedinUrl, JSON.stringify(v.clues), v.bio, JSON.stringify(v.tags), v.field, v.clues[v.clues.length - 1].title, v.seniority, v.pivot ? 1 : 0, player.id).run();
    return json({ ok: true });
  }
  if (request.method === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM profiles WHERE id = ?").bind(player.id),
      env.DB.prepare("UPDATE games SET player_id = NULL WHERE player_id = ?").bind(player.id)
    ]);
    return json({ ok: true, deleted: player.id });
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
  let mm = path.match(/^\/api\/games\/([A-Za-z0-9_-]+)(?:\/(clue|guess|next))?$/);
  if (mm) {
    const action = mm[2] || "view";
    if ((action === "view") !== (m === "GET")) return err(405, "Method not allowed");
    return gameAction(request, env, mm[1], action);
  }
  if (path === "/api/signup" && m === "POST") return signup(request, env);
  if (path === "/api/me") return me(request, env);
  if (path === "/api/removal-requests" && m === "POST") return removalRequest(request, env);
  if (path === "/api/health") return json({ ok: true });
  return err(404, "Not found");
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
      catch (e) { return withSecurity(err(e.status || 500, e.status ? e.message : "Something went wrong")); }
    }
    return withSecurity(await env.ASSETS.fetch(request));
  }
};
