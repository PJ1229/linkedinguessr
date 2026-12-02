// Optional "Sign in with LinkedIn" (OpenID Connect, scopes: openid profile email).
// Off until LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET exist as Pages secrets.
// LinkedIn shares no connections or engagement data with this scope set, and none is requested.
import { randomToken, sha256, rowToProfile, json, err, readJson, rateLimit, clientKey, degreesForPlayer, detroitDay } from "./worker.js";
import { advance, alive, weekDots } from "../public/streak.js";
import { validateProfileInput } from "./lib/profile.js";
import { findLinkMatch, sameName } from "./lib/automatch.js";
import { scraperEnabled, parseProfileUrl, lookupProfile, scraperBudget, COST_PER_PROFILE_USD } from "./lib/scraper.js";

// Local development and e2e tests can point at a fake LinkedIn (ENVIRONMENT=dev only; ignored everywhere else).
const li = env => {
  const b = env.ENVIRONMENT === "dev" && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(env.LINKEDIN_MOCK_BASE || "") ? env.LINKEDIN_MOCK_BASE : null;
  return b ? { auth: `${b}/oauth/v2/authorization`, token: `${b}/oauth/v2/accessToken`, userinfo: `${b}/v2/userinfo` }
    : { auth: "https://www.linkedin.com/oauth/v2/authorization", token: "https://www.linkedin.com/oauth/v2/accessToken", userinfo: "https://api.linkedin.com/v2/userinfo" };
};
const SESSION_DAYS = 30;

export const linkedinEnabled = env => !!(env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET);
const redirectUri = (env, url) => env.LINKEDIN_REDIRECT_URI || `${url.origin}/api/auth/linkedin/callback`;

function cookies(request) {
  const out = {};
  for (const part of (request.headers.get("cookie") || "").split(/;\s*/)) {
    const i = part.indexOf("="); if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}
const cookie = (name, value, { maxAge, path = "/" } = {}) =>
  `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

function redirect(location, setCookies = []) {
  const h = new Headers({ location, "cache-control": "no-store" });
  for (const c of setCookies) h.append("set-cookie", c);
  return new Response(null, { status: 302, headers: h });
}

// "Maya Rodriguez" -> "Maya R."
export function deriveDisplayName(name, given, family) {
  const clean = s => String(s || "").normalize("NFC").replace(/[^\p{L}'.\- ]/gu, "").trim();
  const parts = clean(name).split(/\s+/).filter(Boolean);
  const first = clean(given) || parts[0] || "Player";
  const last = clean(family) || (parts.length > 1 ? parts[parts.length - 1] : "");
  const out = last ? `${first.split(/\s+/)[0]} ${[...last][0].toUpperCase()}.` : first.split(/\s+/)[0];
  return out.slice(0, 40);
}
const safeFullName = name => {
  const n = String(name || "").normalize("NFC").replace(/[^\p{L}'.\- ]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return /^[\p{L}][\p{L}'.\- ]{1,79}$/u.test(n) ? n : null;
};

function jwtPayload(jwt) {
  try {
    const p = String(jwt).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(p.padEnd(Math.ceil(p.length / 4) * 4, "=")));
  } catch { return null; }
}

// ---- sessions ----
export async function sessionAccount(request, env) {
  const tok = cookies(request).lg_session;
  if (!tok || !/^[A-Za-z0-9_-]{20,64}$/.test(tok)) return null;
  const row = await env.DB.prepare(`SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id
    WHERE s.token_hash = ? AND s.created_at > datetime('now', ?)`).bind(await sha256(tok), `-${SESSION_DAYS} days`).first();
  return row || null;
}
export async function sessionProfile(request, env) {
  const a = await sessionAccount(request, env);
  if (!a || !a.profile_id) return null;
  const row = await env.DB.prepare("SELECT * FROM profiles WHERE id = ?").bind(a.profile_id).first();
  return row ? rowToProfile(row) : null;
}

async function startSession(env, accountId) {
  const token = randomToken(24);
  await env.DB.prepare("INSERT INTO sessions (token_hash, account_id) VALUES (?, ?)").bind(await sha256(token), accountId).run();
  if (Math.random() < 0.1) await env.DB.prepare("DELETE FROM sessions WHERE created_at < datetime('now', ?)").bind(`-${SESSION_DAYS + 5} days`).run();
  return token;
}

// ---- OAuth ----
export async function linkedinStart(request, env, url) {
  if (!linkedinEnabled(env)) return err(404, "Sign in with LinkedIn isn't set up yet.");
  if (!(await rateLimit(env, `lstart:${await clientKey(request, env)}`, 60, 3600))) return err(429, "Too many sign-in attempts. Try again later.");
  const state = randomToken(18), nonce = randomToken(18);
  const invite = (url.searchParams.get("invite") || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  const q = new URLSearchParams({ response_type: "code", client_id: env.LINKEDIN_CLIENT_ID, redirect_uri: redirectUri(env, url), state, nonce, scope: "openid profile email" });
  return redirect(`${li(env).auth}?${q}`, [cookie("lg_oauth", `${state}.${nonce}.${invite}`, { maxAge: 600, path: "/api/auth" })]);
}

export async function linkedinCallback(request, env, url) {
  if (!linkedinEnabled(env)) return redirect("/#/?login=off");
  const clearOauth = cookie("lg_oauth", "", { maxAge: 0, path: "/api/auth" });
  const fail = why => redirect(`/#/?login=${why}`, [clearOauth]);
  if (url.searchParams.get("error")) return fail("cancelled");
  const saved = (cookies(request).lg_oauth || "").split(".");
  const [state, nonce, invite = ""] = saved;
  const code = url.searchParams.get("code");
  if (!state || !nonce || !code || url.searchParams.get("state") !== state) return fail("failed");

  let access, idToken;
  try {
    const tr = await fetch(li(env).token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: env.LINKEDIN_CLIENT_ID, client_secret: env.LINKEDIN_CLIENT_SECRET, redirect_uri: redirectUri(env, url) }) });
    const td = await tr.json().catch(() => ({}));
    if (!tr.ok || !td.access_token) return fail("failed");
    access = td.access_token; idToken = td.id_token;
  } catch { return fail("failed"); }
  const claims = idToken ? jwtPayload(idToken) : null;
  if (claims?.nonce && claims.nonce !== nonce) return fail("failed");

  let info;
  try {
    const ur = await fetch(li(env).userinfo, { headers: { authorization: `Bearer ${access}` } });
    info = await ur.json().catch(() => null);
    if (!ur.ok || !info?.sub) return fail("failed");
  } catch { return fail("failed"); }
  if (claims?.sub && claims.sub !== info.sub) return fail("failed");

  const sub = String(info.sub).slice(0, 100);
  const name = String(info.name || [info.given_name, info.family_name].filter(Boolean).join(" ") || "LinkedIn member").slice(0, 120);
  const email = info.email ? String(info.email).slice(0, 200) : null;
  const picture = /^https:\/\//.test(info.picture || "") ? String(info.picture).slice(0, 500) : null;

  let acct = await env.DB.prepare("SELECT * FROM accounts WHERE provider = 'linkedin' AND sub = ?").bind(sub).first();
  if (acct) {
    await env.DB.prepare("UPDATE accounts SET name = ?, email = ?, picture = ? WHERE id = ?").bind(name, email, picture, acct.id).run();
  } else {
    // New accounts get a hidden profile straight away: it carries the invite link and the spot in the invite graph.
    // It is never in the public deck (status 'hidden') until the player adds career steps and consents.
    let invitedBy = null;
    if (invite) {
      const inv = await env.DB.prepare("SELECT id FROM profiles WHERE invite_code = ? AND status != 'removed'").bind(invite).first();
      invitedBy = inv?.id || null;
    }
    const pid = "su-" + randomToken(6).replace(/[^A-Za-z0-9]/g, "x").toLowerCase();
    const aid = "ac-" + randomToken(8).replace(/[^A-Za-z0-9]/g, "x").toLowerCase();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO profiles (id, source, display_name, clues, bio, tags, status, invite_code, invited_by) VALUES (?, 'signup', ?, '[]', '', '[]', 'hidden', ?, ?)`)
        .bind(pid, deriveDisplayName(name, info.given_name, info.family_name), randomToken(6), invitedBy),
      env.DB.prepare("INSERT INTO accounts (id, provider, sub, name, email, picture, profile_id) VALUES (?, 'linkedin', ?, ?, ?, ?, ?)").bind(aid, sub, name, email, picture, pid)
    ]);
    acct = { id: aid };
  }
  const token = await startSession(env, acct.id);
  return redirect("/#/me?welcome=1", [clearOauth, cookie("lg_session", token, { maxAge: SESSION_DAYS * 86400 })]);
}

// ---- JSON endpoints ----
export async function authMe(request, env) {
  const a = await sessionAccount(request, env);
  if (!a) return json({ account: null });
  const p = a.profile_id ? await env.DB.prepare("SELECT status, invite_code, display_name FROM profiles WHERE id = ?").bind(a.profile_id).first() : null;
  const day = detroitDay();
  return json({ account: {
    name: a.name, firstName: a.name.split(/\s+/)[0], picture: a.picture, profileStatus: p?.status || null,
    inJoinedDeck: p?.status === "active", claimed: !!a.claimed_profile_id, inviteCode: p?.invite_code || null, suggestedDisplayName: p?.display_name || "",
    streak: alive(a, day) ? a.streak : 0, bestStreak: a.best_streak, playedToday: a.last_daily === day,
    freezes: a.freezes || 0, week: weekDots(day, a.played_days, a.frozen_days, a.last_daily, a.streak),
    invited: await invitedTally(env, a.profile_id)
  } });
}

export async function authLogout(request, env) {
  const tok = cookies(request).lg_session;
  if (tok) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(tok)).run();
  return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "set-cookie": cookie("lg_session", "", { maxAge: 0 }) } });
}

// Turn the account's hidden profile into a public one: the player picks career steps from the category lists and consents.
export async function authJoin(request, env) {
  const a = await sessionAccount(request, env);
  if (!a || !a.profile_id) return err(401, "Sign in with LinkedIn first.");
  if (!(await rateLimit(env, `join:${await clientKey(request, env)}`, 10, 3600))) return err(429, "Too many attempts. Try again later.");
  const cur = await env.DB.prepare("SELECT status FROM profiles WHERE id = ?").bind(a.profile_id).first();
  if (!cur) return err(404, "Profile not found");
  if (cur.status === "active") return err(409, "You're already in the game. Edit your profile instead.");
  if (cur.status !== "hidden") return err(409, "This profile is under review.");
  // One quick screen: the name already came from LinkedIn at sign-in, so only steps + consent are required.
  const body = await readJson(request);
  const prof = await env.DB.prepare("SELECT display_name FROM profiles WHERE id = ?").bind(a.profile_id).first();
  const res = validateProfileInput({ ...body, displayName: body.displayName || prof?.display_name }, { requireField: false, strictName: false });
  if (res.errors) return err(400, "Check your profile", { errors: res.errors });
  const v = res.value;
  await env.DB.prepare(`UPDATE profiles SET display_name = ?, full_name = ?, linkedin_url = ?, clues = ?, bio = ?, tags = ?, field = ?, current_role = ?, seniority = ?, pivot = ?, clubs = ?,
      status = 'active', consent_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`)
    .bind(v.displayName, safeFullName(a.name) || v.displayName, v.linkedinUrl, JSON.stringify(v.clues), v.bio, JSON.stringify(v.tags), v.field,
      v.clues[v.clues.length - 1].title, v.seniority, v.pivot ? 1 : 0, JSON.stringify(v.clubs || []), a.profile_id).run();
  await env.DB.prepare("UPDATE accounts SET published_at = COALESCE(published_at, datetime('now')) WHERE id = ?").bind(a.id).run().catch(() => {});
  return json({ ok: true });
}

// Funnel marks from the import screen: first time only, no content stored. kind: started | imported; method: pdf | paste | hand.
export async function authEvent(request, env) {
  const a = await sessionAccount(request, env);
  if (!a) return err(401, "Sign in first.");
  const b = await readJson(request).catch(() => ({}));
  const method = ["pdf", "paste", "hand", "scrape"].includes(b?.method) ? b.method : null;
  if (b?.kind === "started") await env.DB.prepare("UPDATE accounts SET import_started_at = COALESCE(import_started_at, datetime('now')) WHERE id = ?").bind(a.id).run();
  else if (b?.kind === "imported") await env.DB.prepare("UPDATE accounts SET imported_at = COALESCE(imported_at, datetime('now')), import_method = COALESCE(?, import_method) WHERE id = ?").bind(method, a.id).run();
  else return err(400, "Unknown event");
  return json({ ok: true });
}

// A guest who already has a profile (private edit link) can attach it to their LinkedIn account.
export async function authLink(request, env) {
  const a = await sessionAccount(request, env);
  if (!a) return err(401, "Sign in with LinkedIn first.");
  const m = (request.headers.get("authorization") || "").match(/^Bearer ([A-Za-z0-9_-]{20,64})$/);
  if (!m) return err(400, "Open this from your private edit link.");
  const g = await env.DB.prepare("SELECT * FROM profiles WHERE edit_token_hash = ? AND source = 'signup'").bind(await sha256(m[1])).first();
  if (!g) return err(401, "That edit link isn't valid anymore.");
  if (g.id === a.profile_id) return json({ ok: true });
  const h = a.profile_id ? await env.DB.prepare("SELECT * FROM profiles WHERE id = ?").bind(a.profile_id).first() : null;
  if (h && h.status !== "hidden") return err(409, "Your LinkedIn account already has a profile.");
  const taken = await env.DB.prepare("SELECT id FROM accounts WHERE profile_id = ? AND id != ?").bind(g.id, a.id).first();
  if (taken) return err(409, "That profile is already linked to another account.");
  const stmts = [];
  if (h) {
    stmts.push(env.DB.prepare("UPDATE profiles SET invited_by = ? WHERE invited_by = ?").bind(g.id, h.id));
    if (!g.invited_by && h.invited_by && h.invited_by !== g.id) stmts.push(env.DB.prepare("UPDATE profiles SET invited_by = ? WHERE id = ?").bind(h.invited_by, g.id));
    stmts.push(env.DB.prepare("DELETE FROM profiles WHERE id = ?").bind(h.id));
  }
  stmts.push(env.DB.prepare("UPDATE accounts SET profile_id = ? WHERE id = ?").bind(g.id, a.id));
  stmts.push(env.DB.prepare("UPDATE profiles SET full_name = COALESCE(full_name, ?) WHERE id = ?").bind(safeFullName(a.name), g.id));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ---- "Is this you?" auto-link ----
// A confirmed claim is read-only: it feeds For You with that profile's career and keeps it out of the player's own deck.
// It never changes accounts.profile_id, so a claim grants no edit or removal rights over someone else's profile.
async function matchFor(env, a) {
  const rows = (await env.DB.prepare("SELECT * FROM profiles WHERE status = 'active' AND id != ?").bind(a.profile_id || "").all()).results || [];
  return findLinkMatch(a.name, rows.map(rowToProfile));
}
export async function claimedProfile(request, env) {
  const a = await sessionAccount(request, env);
  if (!a?.claimed_profile_id) return null;
  const row = await env.DB.prepare("SELECT * FROM profiles WHERE id = ? AND status = 'active'").bind(a.claimed_profile_id).first();
  return row ? rowToProfile(row) : null;
}
// What the confirm card shows: the public name, current role and field of the one confident match. Never an email, photo URL or edit link.
const card = p => ({ id: p.id, name: p.fullName || p.displayName, role: p.currentRole || p.clues?.[p.clues.length - 1]?.title || "", org: p.clues?.[p.clues.length - 1]?.org || "", field: p.field || "" });

export async function authMatch(request, env) {
  const a = await sessionAccount(request, env);
  if (!a) return err(401, "Sign in with LinkedIn first.");
  if (a.claimed_profile_id) { const p = await claimedProfile(request, env); if (p) return json({ claimed: true, match: card(p) }); }
  const own = a.profile_id ? await env.DB.prepare("SELECT status FROM profiles WHERE id = ?").bind(a.profile_id).first() : null;
  if (own?.status === "active") return json({ match: null, hasProfile: true });
  if (!(await rateLimit(env, `match:${a.id}`, 30, 3600))) return err(429, "Too many attempts. Try again later.");
  const { match } = await matchFor(env, a);
  return json({ match: match ? card(match) : null });
}

export async function authClaim(request, env) {
  const a = await sessionAccount(request, env);
  if (!a) return err(401, "Sign in with LinkedIn first.");
  if (!(await rateLimit(env, `claim:${a.id}`, 20, 3600))) return err(429, "Too many attempts. Try again later.");
  const b = await readJson(request, 500).catch(() => ({}));
  if (b?.profileId === null) { await env.DB.prepare("UPDATE accounts SET claimed_profile_id = NULL WHERE id = ?").bind(a.id).run(); return json({ ok: true }); }
  const { match } = await matchFor(env, a); // the server decides who is a confident match; the client can only confirm it
  if (!match || match.id !== String(b?.profileId || "")) return err(409, "That doesn't look like a match for your LinkedIn name.");
  await env.DB.prepare("UPDATE accounts SET claimed_profile_id = ? WHERE id = ?").bind(match.id, a.id).run();
  return json({ ok: true });
}

// One-button import: the player pastes their LinkedIn link once, we fetch the public profile and fill the same editable preview the PDF import uses.
// Nothing is saved here. Publishing still needs the consent tap (authJoin). The scraped name must match the LinkedIn sign-in name.
export async function authLookup(request, env) {
  if (!scraperEnabled(env)) return err(404, "Automatic import isn't switched on.");
  const a = await sessionAccount(request, env);
  if (!a) return err(401, "Sign in with LinkedIn first.");
  const own = a.profile_id ? await env.DB.prepare("SELECT status FROM profiles WHERE id = ?").bind(a.profile_id).first() : null;
  if (own?.status === "active") return err(409, "You're already in the game.");
  const b = await readJson(request, 1000).catch(() => ({}));
  const u = parseProfileUrl(b?.url);
  if (!u) return err(400, "Paste your profile link, like https://www.linkedin.com/in/your-name");
  // Opt-in only (LinkedIn data rule, Dec 2 2026): the player's own explicit "Add me to the game" tap, for their own profile, once.
  if (b?.consent !== true) return err(400, "Tap \"Add me to the game\" to let us fetch your own profile.");
  // One fetch per account, ever. A second fetch only on the player's own "Fetch again" tap, at most once a day and 3 in total; failed lookups don't count.
  const prior = await env.DB.prepare("SELECT COUNT(*) AS n, MAX(created_at) AS last FROM scraper_usage WHERE account_id = ? AND ok = 1").bind(a.id).first();
  if (prior?.n >= 1) {
    if (b?.refetch !== true) return err(409, "We already fetched your profile. Tap \"Fetch again\" or use the PDF import below.");
    if (prior.n >= 3) return err(429, "You've reached the fetch limit for your account. Use the PDF import below instead.");
    if (prior.last && Date.now() - Date.parse(prior.last.replace(" ", "T") + "Z") < 86400000) return err(429, "You fetched a moment ago. Try again tomorrow or use the PDF import below.");
  }
  const attempts = await env.DB.prepare("SELECT COUNT(*) AS n FROM scraper_usage WHERE account_id = ?").bind(a.id).first();
  if (attempts?.n >= 6) return err(429, "That's enough attempts for your account. Use the PDF import below instead.");
  if (!(await rateLimit(env, `lookup:${a.id}`, 3, 86400))) return err(429, "That's enough attempts for today. Use the PDF import below instead.");
  const budget = await scraperBudget(env);
  if (!budget.ok) return err(429, "Automatic import is resting for now. Use the PDF import below instead.");
  // Reserve the estimated cost first so a burst can't overshoot the cap; settle to the real cost (or zero on a miss) afterwards.
  const led = await env.DB.prepare("INSERT INTO scraper_usage (account_id, cost_usd) VALUES (?, ?)").bind(a.id, COST_PER_PROFILE_USD).run();
  const rowId = led.meta?.last_row_id;
  const settle = (cost, runId, ok) => env.DB.prepare("UPDATE scraper_usage SET cost_usd = ?, run_id = ?, ok = ? WHERE id = ?").bind(cost, runId || null, ok ? 1 : 0, rowId).run().catch(() => {});
  let res;
  try { res = await lookupProfile(env, u.url); }
  catch (e) { await settle(0, e.runId, false); return err(e.code === "notfound" ? 404 : 502, e.code === "notfound" ? "We couldn't find career steps on that profile (it may be private). Use the PDF import below instead." : "Automatic import didn't work. Use the PDF import below instead."); }
  const mine = sameName(a.name, res.name);
  await settle(res.costUsd, res.runId, mine); // a paid fetch of someone else's profile is logged as not ok: nothing is returned or kept, and it still counts toward the attempt limit
  if (!mine) return err(409, "That profile's name doesn't match your LinkedIn sign-in. Paste your own profile link.");
  await env.DB.prepare("UPDATE accounts SET import_started_at = COALESCE(import_started_at, datetime('now')) WHERE id = ?").bind(a.id).run().catch(() => {});
  return json({ rows: res.rows, linkedinUrl: u.url });
}

// Who joined through my link: a count and initials only (never full names).
async function invitedTally(env, profileId) {
  if (!profileId) return { count: 0, initials: [] };
  const rows = (await env.DB.prepare("SELECT display_name FROM profiles WHERE invited_by = ? AND status != 'removed' ORDER BY created_at ASC, id ASC").bind(profileId).all()).results || [];
  const initials = rows.slice(0, 5).map(r => String(r.display_name || "").split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase()).slice(0, 2).join(".")).filter(Boolean).map(x => x + ".");
  return { count: rows.length, initials };
}

export function prevDay(day) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

// Called when a daily game finishes: keeps a server-side streak for signed-in players.
export async function recordDaily(env, playerId, day) {
  if (!playerId) return null;
  const a = await env.DB.prepare("SELECT * FROM accounts WHERE profile_id = ?").bind(playerId).first();
  if (!a) return null;
  const n = advance(a, day);
  if (n.changed) await env.DB.prepare("UPDATE accounts SET streak = ?, best_streak = ?, last_daily = ?, freezes = ?, played_days = ?, frozen_days = ? WHERE id = ?").bind(n.streak, n.best, day, n.freezes, n.played, n.frozen, a.id).run();
  return { streak: n.streak, best: n.best, freezes: n.freezes, usedFreeze: n.usedFreeze, earned: n.earned, week: weekDots(day, n.played, n.frozen, day, n.streak) };
}

export async function deleteAccountFor(env, profileId) {
  return [
    env.DB.prepare("DELETE FROM sessions WHERE account_id IN (SELECT id FROM accounts WHERE profile_id = ?)").bind(profileId),
    env.DB.prepare("DELETE FROM accounts WHERE profile_id = ?").bind(profileId)
  ];
}
