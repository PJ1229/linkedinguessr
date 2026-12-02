import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { makeD1 } from "./d1-shim.js";
import { figuresSql } from "../scripts/figures-sql.mjs";
import { seedSql } from "../scripts/seed-sql.mjs";
import { deriveDisplayName } from "../src/auth.js";

const fixtures = JSON.parse(readFileSync(new URL("./fixtures/dev-profiles.json", import.meta.url)));
const ORIGIN = "https://lg.test";
const ON = { LINKEDIN_CLIENT_ID: "cid-123", LINKEDIN_CLIENT_SECRET: "never-in-repo", ENVIRONMENT: "dev" };

function client(env) {
  const jar = {};
  const call = async (path, { method = "GET", body, token, ip = "203.0.113.9", raw = false } = {}) => {
    const headers = { "content-type": "application/json", origin: ORIGIN, "cf-connecting-ip": ip };
    if (token) headers.authorization = `Bearer ${token}`;
    const ck = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
    if (ck) headers.cookie = ck;
    const res = await worker.fetch(new Request(ORIGIN + path, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: "manual" }), env);
    for (const c of res.headers.getSetCookie?.() || []) {
      const [kv, ...attrs] = c.split("; "); const [k, v] = [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)];
      if (attrs.some(a => a === "Max-Age=0")) delete jar[k]; else jar[k] = v;
    }
    if (raw) return res;
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  call.jar = jar;
  return call;
}

// Fake LinkedIn: token endpoint + userinfo. Never touches the network.
function fakeLinkedIn(user) {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    seen.push({ url: String(url), init });
    if (String(url).includes("/oauth/v2/accessToken")) {
      const nonce = fakeLinkedIn.nonce;
      const payload = btoa(JSON.stringify({ sub: user.sub, nonce })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
      return new Response(JSON.stringify({ access_token: "at-1", id_token: `x.${payload}.y` }), { status: 200 });
    }
    if (String(url).includes("/v2/userinfo")) return new Response(JSON.stringify(user), { status: 200 });
    throw new Error("unexpected fetch " + url);
  };
  return { seen, restore: () => { globalThis.fetch = real; } };
}

async function signIn(api, user, invite) {
  const start = await api(`/api/auth/linkedin/start${invite ? `?invite=${invite}` : ""}`, { raw: true });
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get("location"));
  fakeLinkedIn.nonce = loc.searchParams.get("nonce");
  const fl = fakeLinkedIn(user);
  try {
    const cb = await api(`/api/auth/linkedin/callback?code=abc&state=${encodeURIComponent(loc.searchParams.get("state"))}`, { raw: true });
    return { cb, loc, fl };
  } finally { fl.restore(); }
}
const maya = { sub: "li-maya", name: "Maya Rodriguez", given_name: "Maya", family_name: "Rodriguez", picture: "https://media.licdn.com/x.jpg", email: "maya@example.com" };
const profileBody = (extra = {}) => ({
  displayName: "Maya R.", consent: true, field: "Engineering & Tech", bio: "Test profile", tags: ["engineering"],
  clues: [{ title: "Robotics Team Lead", orgType: "student organization", years: 2 }, { title: "Engineering Intern", orgType: "auto supplier", years: 1 }, { title: "Controls Engineer", orgType: "automaker", years: 2 }], ...extra
});

test("display names come from the LinkedIn name", () => {
  assert.equal(deriveDisplayName("Maya Rodriguez", "Maya", "Rodriguez"), "Maya R.");
  assert.equal(deriveDisplayName("Ana María de la Cruz"), "Ana C.");
  assert.equal(deriveDisplayName("Prince"), "Prince");
});

test("login is off until both secrets exist; guests are unaffected", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  const off = client({ DB, ENVIRONMENT: "dev" });
  assert.equal((await off("/api/config")).data.linkedinLogin, false);
  assert.equal((await off("/api/auth/linkedin/start")).status, 404);
  assert.equal((await off("/api/auth/me")).data.account, null);
  assert.equal((await off("/api/games", { method: "POST" })).status, 201);
  const half = client({ DB, ENVIRONMENT: "dev", LINKEDIN_CLIENT_ID: "only-id" });
  assert.equal((await half("/api/config")).data.linkedinLogin, false);
});

test("OIDC: start redirect, state check, hidden profile + session, never in the public deck", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  const env = { DB, ...ON };
  const api = client(env);
  assert.equal((await api("/api/config")).data.linkedinLogin, true);

  const start = await api("/api/auth/linkedin/start?invite=abc-DEF%3Cscript%3E", { raw: true });
  const loc = new URL(start.headers.get("location"));
  assert.equal(loc.origin + loc.pathname, "https://www.linkedin.com/oauth/v2/authorization");
  assert.equal(loc.searchParams.get("scope"), "openid profile email");
  assert.equal(loc.searchParams.get("client_id"), "cid-123");
  assert.equal(loc.searchParams.get("redirect_uri"), `${ORIGIN}/api/auth/linkedin/callback`);
  assert.ok(!start.headers.get("location").includes("never-in-repo"));
  assert.match(start.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Lax/);

  // wrong state -> failure, no account
  const bad = await api("/api/auth/linkedin/callback?code=abc&state=nope", { raw: true });
  assert.equal(bad.headers.get("location"), "/#/?login=failed");
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM accounts").get().n, 0);
  // user cancelled
  assert.equal((await api("/api/auth/linkedin/callback?error=user_cancelled_login", { raw: true })).headers.get("location"), "/#/?login=cancelled");

  const { cb, fl } = await signIn(api, maya);
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get("location"), "/#/me?welcome=1");
  assert.ok(api.jar.lg_session, "session cookie set");
  const tokenCall = fl.seen.find(x => x.url.includes("accessToken"));
  assert.match(String(tokenCall.init.body), /client_secret=never-in-repo/); // secret only goes to LinkedIn, server-side
  assert.match(String(tokenCall.init.body), /redirect_uri=https%3A%2F%2Flg\.test%2Fapi%2Fauth%2Flinkedin%2Fcallback/);

  const me = (await api("/api/auth/me")).data.account;
  assert.equal(me.name, "Maya Rodriguez"); assert.equal(me.profileStatus, "hidden"); assert.ok(me.inviteCode);
  // the hidden profile is out of the deck, autocomplete and counts
  assert.equal((await api("/api/config")).data.playableCount, 8);
  assert.deepEqual((await api("/api/names?q=may")).data.names, []);
  assert.equal(DB.raw.prepare("SELECT status, full_name FROM profiles WHERE id = (SELECT profile_id FROM accounts)").get().full_name, null);
  // can't be edited into the deck without consent + steps
  assert.equal((await api("/api/me", { method: "PUT", body: profileBody() })).status, 409);
  assert.equal((await api("/api/auth/join", { method: "POST", body: profileBody({ consent: false }) })).status, 400);
  assert.equal((await api("/api/auth/join", { method: "POST", body: profileBody({ clues: profileBody().clues.slice(0, 2) }) })).status, 400);
  assert.equal(DB.raw.prepare("SELECT status FROM profiles WHERE id = (SELECT profile_id FROM accounts)").get().status, "hidden");

  // join with consent: picks categories, name comes from LinkedIn
  assert.equal((await api("/api/auth/join", { method: "POST", body: profileBody() })).status, 200);
  const row = DB.raw.prepare("SELECT status, full_name, display_name, consent_at FROM profiles WHERE id = (SELECT profile_id FROM accounts)").get();
  assert.equal(row.status, "active"); assert.equal(row.full_name, "Maya Rodriguez"); assert.ok(row.consent_at);
  assert.equal((await api("/api/config")).data.playableCount, 9);
  assert.equal((await api("/api/auth/join", { method: "POST", body: profileBody() })).status, 409);
  assert.equal((await api("/api/me", { method: "PUT", body: profileBody({ bio: "Edited" }) })).status, 200);

  // logout
  assert.equal((await api("/api/auth/logout", { method: "POST" })).status, 200);
  assert.equal((await api("/api/auth/me")).data.account, null);
  assert.equal((await api("/api/me")).status, 401);
  // sign back in: same account, no duplicate
  await signIn(api, { ...maya, name: "Maya Rodriguez-Lee" });
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM accounts").get().n, 1);
  assert.equal((await api("/api/auth/me")).data.account.name, "Maya Rodriguez-Lee");
});

test("invite circle: decks start from your circle and the public pool fills the rest; multipliers apply", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  const env = { DB, ...ON };
  const guest = client(env);
  // Ann (guest sign-up) invites Maya (LinkedIn), Maya's link brings Raj (LinkedIn), Raj's brings Cy (guest).
  const ann = (await guest("/api/signup", { method: "POST", body: { ...profileBody({ displayName: "Ann A." }) } })).data;
  const maya_ = client(env); await signIn(maya_, maya, ann.inviteCode);
  await maya_("/api/auth/join", { method: "POST", body: profileBody() });
  const mayaInvite = (await maya_("/api/auth/me")).data.account.inviteCode;
  const raj_ = client(env); await signIn(raj_, { sub: "li-raj", name: "Raj Patel", given_name: "Raj", family_name: "Patel" }, mayaInvite);
  await raj_("/api/auth/join", { method: "POST", body: profileBody({ displayName: "Raj P." }) });
  const rajInvite = (await raj_("/api/auth/me")).data.account.inviteCode;
  assert.deepEqual((await maya_("/api/auth/me")).data.account.invited, { count: 1, initials: ["R.P."] }, "invite tally is a count plus initials, never names");
  const cy = (await guest("/api/signup", { method: "POST", body: { ...profileBody({ displayName: "Cy C." }), invite: rajInvite }, ip: "198.51.100.7" })).data;
  assert.ok(cy.id);
  const invitedBy = id => DB.raw.prepare("SELECT invited_by FROM profiles WHERE id = ?").get(id).invited_by;
  assert.equal(invitedBy(DB.raw.prepare("SELECT profile_id p FROM accounts WHERE sub='li-maya'").get().p), ann.id);

  // Maya's circle: Ann (1st) and Raj (1st). Raj's circle: Maya (1st), Ann (2nd).
  const mayaPid = DB.raw.prepare("SELECT profile_id p FROM accounts WHERE sub='li-maya'").get().p;
  const rajPid = DB.raw.prepare("SELECT profile_id p FROM accounts WHERE sub='li-raj'").get().p;
  const mult = {};
  for (let g = 0; g < 6; g++) {
    let v = (await maya_("/api/games", { method: "POST" })).data;
    assert.equal(v.deck.circle, 3); assert.equal(v.deck.public, 2);
    const first = JSON.parse(DB.raw.prepare("SELECT state FROM games WHERE id = ?").get(v.gameId).state).rounds.map(r => r.profileId);
    assert.ok(first.includes(ann.id) && first.includes(rajPid) && first.includes(cy.id), "circle members always in the deck");
    for (let i = 0; i < 5; i++) {
      v = (await maya_(`/api/games/${v.gameId}/giveup`, { method: "POST" })).data;
      mult[v.reveal.profile.id] = v.reveal.niche.multiplier;
      v = (await maya_(`/api/games/${v.gameId}/next`, { method: "POST" })).data;
    }
  }
  assert.equal(mult[ann.id], 1); assert.equal(mult[rajPid], 1); assert.equal(mult[cy.id], 1.5); const pub = Object.keys(mult).filter(k => k.startsWith("dev-"));
  assert.ok(pub.length > 0 && pub.every(k => mult[k] === 2), "public-pool people get 2x");
  // Raj sees Ann as 2nd degree (1.5x)
  let v = (await raj_("/api/games", { method: "POST" })).data;
  for (let g = 0; g < 4 && mult.rajAnn === undefined; g++) {
    v = (await raj_("/api/games", { method: "POST" })).data;
    for (let i = 0; i < 5; i++) {
      v = (await raj_(`/api/games/${v.gameId}/giveup`, { method: "POST" })).data;
      if (v.reveal.profile.id === ann.id) mult.rajAnn = v.reveal.niche.multiplier;
      v = (await raj_(`/api/games/${v.gameId}/next`, { method: "POST" })).data;
    }
  }
  assert.equal(mult.rajAnn, 1.5);
  // a brand-new account (no circle yet) still gets a full public game
  const solo = client(env); await signIn(solo, { sub: "li-new", name: "Nia Ortiz", given_name: "Nia", family_name: "Ortiz" });
  const sv = (await solo("/api/games", { method: "POST" })).data;
  assert.equal(sv.round.total, 5); assert.equal(sv.deck.circle, 0);
  // a guest's deck is unchanged: public pool, no deck info
  assert.equal((await guest("/api/games", { method: "POST" })).data.deck, null);
  // the network screen counts hidden members too
  assert.deepEqual((await maya_("/api/me")).data.network, { 1: 2, 2: 1, 3: 0 }); // Ann, Raj | Cy
});

test("daily streak is saved for signed-in players, once per day", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  for (const s of figuresSql()) DB.raw.exec(s);
  const env = { DB, ...ON };
  const api = client(env); await signIn(api, maya);
  const play = async () => {
    let v = (await api("/api/games", { method: "POST", body: { mode: "daily" } })).data;
    for (let i = 0; i < 5; i++) { await api(`/api/games/${v.gameId}/giveup`, { method: "POST" }); v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data; }
    return v.summary;
  };
  assert.equal((await play()).daily.streak.streak, 1);
  assert.equal((await play()).daily.streak.streak, 1, "replays the same day don't extend it");
  const day = DB.raw.prepare("SELECT last_daily d FROM accounts").get().d;
  const yesterday = new Date(Date.parse(day + "T12:00:00Z") - 86400000).toISOString().slice(0, 10);
  DB.raw.prepare("UPDATE accounts SET last_daily = ?, streak = 4, best_streak = 4").run(yesterday);
  assert.equal((await play()).daily.streak.streak, 5);
  assert.equal((await api("/api/auth/me")).data.account.streak, 5);
  DB.raw.prepare("UPDATE accounts SET last_daily = '2020-01-01'").run();
  assert.equal((await api("/api/auth/me")).data.account.streak, 0);
});

test("a guest profile can be linked to a LinkedIn account; deleting removes account and profile", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  const env = { DB, ...ON };
  const api = client(env);
  const guestP = (await api("/api/signup", { method: "POST", body: profileBody({ displayName: "Maya R." }) })).data;
  await signIn(api, maya);
  assert.equal((await api("/api/auth/link", { method: "POST", token: "bad".repeat(10) })).status, 401);
  assert.equal((await api("/api/auth/link", { method: "POST", token: guestP.editToken })).status, 200);
  const a = DB.raw.prepare("SELECT profile_id p FROM accounts").get();
  assert.equal(a.p, guestP.id);
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM profiles WHERE status = 'hidden'").get().n, 0);
  assert.equal(DB.raw.prepare("SELECT full_name f FROM profiles WHERE id = ?").get(guestP.id).f, "Maya Rodriguez");
  assert.equal((await api("/api/auth/me")).data.account.inJoinedDeck, true);
  assert.equal((await api("/api/me", { method: "DELETE" })).status, 200);
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM accounts").get().n, 0);
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM sessions").get().n, 0);
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM profiles WHERE id = ?").get(guestP.id).n, 0);
});

test("streak freeze: banked on day 7, spent server-side on exactly one missed day, week dots show it", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  for (const s of figuresSql()) DB.raw.exec(s);
  const api = client({ DB, ...ON }); await signIn(api, maya);
  const play = async () => {
    let v = (await api("/api/games", { method: "POST", body: { mode: "daily" } })).data;
    for (let i = 0; i < 5; i++) { await api(`/api/games/${v.gameId}/giveup`, { method: "POST" }); v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data; }
    return v.summary.daily.streak;
  };
  const today = (await api("/api/daily")).data.day;
  const ago = n => new Date(Date.parse(today + "T12:00:00Z") - n * 86400000).toISOString().slice(0, 10);
  const set = (last, streak, freezes) => DB.raw.prepare("UPDATE accounts SET last_daily = ?, streak = ?, best_streak = ?, freezes = ?, played_days = '', frozen_days = ''").run(last, streak, streak, freezes);
  set(ago(1), 6, 0);
  let r = await play(); assert.equal(r.streak, 7); assert.equal(r.earned, true); assert.equal(r.freezes, 1);
  assert.equal((await api("/api/auth/me")).data.account.freezes, 1);
  set(ago(2), 3, 1);                                   // missed yesterday, one freeze banked
  assert.equal((await api("/api/auth/me")).data.account.streak, 3, "the streak is still alive until you play");
  r = await play(); assert.equal(r.streak, 4); assert.equal(r.usedFreeze, true); assert.equal(r.freezes, 0);
  assert.equal(r.week.at(-2).state, "frozen"); assert.equal(r.week.at(-1).state, "played");
  set(ago(2), 3, 0);                                   // no freeze: the streak resets
  assert.equal((await play()).streak, 1);
  set(ago(3), 3, 1);                                   // two days missed: a freeze can't cover it
  r = await play(); assert.equal(r.streak, 1); assert.equal(r.freezes, 1);
});
