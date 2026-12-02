import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { makeD1 } from "./d1-shim.js";
import { figuresSql } from "../scripts/figures-sql.mjs";
import { seedSql } from "../scripts/seed-sql.mjs";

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


const devon = { sub: "li-devon", name: "Devon Aster", given_name: "Devon", family_name: "Aster", picture: "https://media.licdn.com/d.jpg", email: "devon-private@example.com" };
const nobody = { sub: "li-nobody", name: "Zed Quillfeather", given_name: "Zed", family_name: "Quillfeather", email: "zed@example.com" };
const setup = (extra = {}) => { const DB = makeD1(); for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s); return { DB, api: client({ DB, ...ON, ...extra }) }; };

test("Is this you?: one confident name match, tap to claim, For You unlocks, no emails leak", async () => {
  const { DB, api } = setup();
  await signIn(api, devon);
  const m = await api("/api/auth/match");
  assert.equal(m.status, 200);
  assert.equal(m.data.match.name, "Devon Aster");
  assert.ok(m.data.match.id);
  assert.ok(!JSON.stringify(m.data).includes("@"), "no emails in the match card");
  // before the tap: no profile, so For You asks to import and nothing is linked
  assert.equal((await api("/api/games", { method: "POST", body: { mode: "foryou" } })).data.needProfile, true);
  assert.equal(DB.raw.prepare("SELECT claimed_profile_id c FROM accounts").get().c, null);
  // the server only accepts the profile it matched itself
  assert.equal((await api("/api/auth/claim", { method: "POST", body: { profileId: "fx-other" } })).status, 409);
  assert.equal((await api("/api/auth/claim", { method: "POST", body: { profileId: m.data.match.id } })).status, 200);
  assert.equal((await api("/api/auth/me")).data.account.claimed, true);
  const g = await api("/api/games", { method: "POST", body: { mode: "foryou" } });
  assert.ok(!g.data.needProfile, "For You is unlocked by the claim");
  assert.equal(g.status, 201);
  // the claim is read-only: it never became the account's own profile, and the claimed person is not in their own deck
  assert.notEqual(DB.raw.prepare("SELECT profile_id p FROM accounts").get().p, m.data.match.id);
  assert.equal((await api("/api/auth/match")).data.claimed, true);
  // "not me" can be undone server-side
  assert.equal((await api("/api/auth/claim", { method: "POST", body: { profileId: null } })).status, 200);
  assert.equal((await api("/api/games", { method: "POST", body: { mode: "foryou" } })).data.needProfile, true);
});

test("Is this you?: no match for an unknown name, and sign-in required", async () => {
  const { api } = setup();
  assert.equal((await api("/api/auth/match")).status, 401);
  await signIn(api, nobody);
  assert.equal((await api("/api/auth/match")).data.match, null);
  assert.equal((await api("/api/auth/claim", { method: "POST", body: { profileId: "fx-001" } })).status, 409);
});

test("fuzzy name match: middle names, suffixes and accents still find the one person", async () => {
  const { api } = setup();
  await signIn(api, { ...devon, sub: "li-d2", name: "Dr. Devon J. Åster, MBA" });
  assert.equal((await api("/api/auth/match")).data.match.name, "Devon Aster");
});

test("one-button lookup: off without a key; with a key it fills the preview but only for your own name", async () => {
  const off = setup();
  await signIn(off.api, devon);
  assert.equal((await off.api("/api/config")).data.scraperLookup, false);
  assert.equal((await off.api("/api/auth/lookup", { method: "POST", body: { url: "https://www.linkedin.com/in/devon-aster", consent: true } })).status, 404);

  const keyOnly = setup({ SCRAPER_API_KEY: "test-key-not-real" }); // LinkedIn data rule: a key alone does not switch it on
  await signIn(keyOnly.api, devon);
  assert.equal((await keyOnly.api("/api/config")).data.scraperLookup, false);
  assert.equal((await keyOnly.api("/api/auth/lookup", { method: "POST", body: { url: "https://www.linkedin.com/in/devon-aster", consent: true } })).status, 404);

  const { DB, api } = setup({ SCRAPER_API_KEY: "test-key-not-real", SCRAPER_ENABLED: "1" });
  await signIn(api, nobody);
  assert.equal((await api("/api/config")).data.scraperLookup, true);
  assert.equal((await api("/api/auth/lookup", { method: "POST", body: { url: "https://evil.example/in/x", consent: true } })).status, 400);
  const item = (first, last) => [{ firstName: first, lastName: last, experience: [
    { position: "Controls Engineer", companyName: "Rivian", startDate: { month: "Jan", year: 2023, text: "Jan 2023" }, endDate: { text: "Present" }, description: "Built things." },
    { position: "Engineering Intern", companyName: "Ford", startDate: { month: "Jun", year: 2021, text: "Jun 2021" }, endDate: { month: "Aug", year: 2021, text: "Aug 2021" } }],
    education: [{ schoolName: "University of Michigan", degree: "Bachelor's degree", fieldOfStudy: "Mechanical Engineering", startDate: { year: 2019 }, endDate: { year: 2023 } }] }];
  const real = globalThis.fetch; let called = 0, auth = "";
  globalThis.fetch = async (url, init) => {
    called++; auth = init.headers.authorization; const u = String(url);
    if (u.includes("/runs?")) return new Response(JSON.stringify({ data: { id: "run1", status: "SUCCEEDED", defaultDatasetId: "ds1" } }), { status: 201 });
    if (u.includes("/datasets/ds1/items")) return new Response(JSON.stringify(item(globalThis.__first, globalThis.__last)), { status: 200 });
    if (u.includes("/actor-runs/run1")) return new Response(JSON.stringify({ data: { usageTotalUsd: 0.004 } }), { status: 200 });
    throw new Error("unexpected " + u);
  };
  try {
    globalThis.__first = "Someone"; globalThis.__last = "Else";
    const wrong = await api("/api/auth/lookup", { method: "POST", body: { url: "https://www.linkedin.com/in/someone-else", consent: true } });
    assert.equal(wrong.status, 409); // not your profile: nothing returned
    assert.ok(!wrong.data.rows);
    globalThis.__first = "Zed"; globalThis.__last = "Quillfeather, MBA";
    const ok = await api("/api/auth/lookup", { method: "POST", body: { url: "https://www.linkedin.com/in/zed-q/?utm=x", consent: true } });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.linkedinUrl, "https://www.linkedin.com/in/zed-q");
    assert.deepEqual(ok.data.rows.map(r => r.org), ["University of Michigan", "Ford", "Rivian"]); // earliest first
    assert.equal(ok.data.rows[2].when, "Jan 2023 – Present");
    assert.equal(auth, "Bearer test-key-not-real");
    // the ledger recorded both paid lookups with the confirmed cost; only your own profile counts as the account's one fetch
    const led = DB.raw.prepare("SELECT count(*) n, round(sum(cost_usd), 3) c, sum(ok) o FROM scraper_usage").get();
    assert.equal(led.n, 2); assert.equal(led.c, 0.008); assert.equal(led.o, 1);
    // opt-in and one fetch per account: no consent -> 400; a second fetch needs the player's own "Fetch again" tap, once a day, 3 ever
    const calls0 = called;
    assert.equal((await api("/api/auth/lookup", { method: "POST", body: { url: "https://www.linkedin.com/in/zed-q" } })).status, 400);
    assert.equal((await api("/api/auth/lookup", { method: "POST", body: { url: "https://www.linkedin.com/in/zed-q", consent: true } })).status, 409);
    assert.equal((await api("/api/auth/lookup", { method: "POST", body: { url: "https://www.linkedin.com/in/zed-q", consent: true, refetch: true } })).status, 429); // fetched moments ago
    assert.equal(called, calls0, "none of those reached the provider");
    DB.raw.prepare("UPDATE scraper_usage SET created_at = datetime('now', '-2 days')").run();
    assert.equal((await api("/api/auth/lookup", { method: "POST", body: { url: "https://www.linkedin.com/in/zed-q", consent: true, refetch: true } })).status, 200);
  } finally { globalThis.fetch = real; }
  // lookup never publishes anything: still hidden until the consent tap
  assert.equal(DB.raw.prepare("SELECT status s FROM profiles WHERE source = 'signup'").get().s, "hidden");
});

test("spend caps: monthly $ cap stops lookups before any provider call", async () => {
  const { DB, api } = setup({ SCRAPER_API_KEY: "k", SCRAPER_ENABLED: "1", SCRAPER_MONTHLY_CAP_USD: "0.02", SCRAPER_DAILY_CAP: "100" });
  await signIn(api, nobody);
  const real = globalThis.fetch; let calls = 0;
  globalThis.fetch = async url => { calls++; const u = String(url);
    if (u.includes("/runs?")) return new Response(JSON.stringify({ data: { id: "r", status: "SUCCEEDED", defaultDatasetId: "d" } }));
    if (u.includes("/datasets/")) return new Response(JSON.stringify([{ firstName: "Zed", lastName: "Quillfeather", experience: [{ position: "A", companyName: "B", startDate: { year: 2020 }, endDate: { text: "Present" } }] }]));
    return new Response(JSON.stringify({ data: { usageTotalUsd: 0.004 } })); };
  const body = { url: "https://www.linkedin.com/in/zed-q", consent: true };
  try {
    assert.equal((await api("/api/auth/lookup", { method: "POST", body })).status, 200);
    DB.raw.prepare("INSERT INTO scraper_usage (account_id, cost_usd, ok) VALUES ('other', 0.02, 1)").run(); // the month is now at the cap
    const before = calls;
    const api2 = client({ DB, ...ON, SCRAPER_API_KEY: "k", SCRAPER_ENABLED: "1", SCRAPER_MONTHLY_CAP_USD: "0.02", SCRAPER_DAILY_CAP: "100" });
    await signIn(api2, { ...nobody, sub: "li-n2" });
    const capped = await api2("/api/auth/lookup", { method: "POST", body });
    assert.equal(capped.status, 429); assert.match(capped.data.error, /PDF/);
    assert.equal(calls, before, "no provider call once capped");
  } finally { globalThis.fetch = real; }
});

test("daily soft cap: a spike can't burn the month in a day", async () => {
  const { DB, api } = setup({ SCRAPER_API_KEY: "k", SCRAPER_ENABLED: "1", SCRAPER_DAILY_CAP: "2" });
  await signIn(api, nobody);
  for (let i = 0; i < 2; i++) DB.raw.prepare("INSERT INTO scraper_usage (account_id, cost_usd, ok) VALUES ('x', 0.004, 1)").run();
  const real = globalThis.fetch; let calls = 0; globalThis.fetch = async () => { calls++; throw new Error("must not be called"); };
  try { const r = await api("/api/auth/lookup", { method: "POST", body: { url: "https://www.linkedin.com/in/zed-q", consent: true } }); assert.equal(r.status, 429); assert.equal(calls, 0); }
  finally { globalThis.fetch = real; }
});
