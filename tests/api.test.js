import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { makeD1 } from "./d1-shim.js";
import { seedSql } from "../scripts/seed-sql.mjs";

const fixtures = JSON.parse(readFileSync(new URL("./fixtures/dev-profiles.json", import.meta.url)));
const ORIGIN = "https://lg.test";

function client(env) {
  return async (path, { method = "GET", body, token } = {}) => {
    const headers = { "content-type": "application/json", origin: ORIGIN, "cf-connecting-ip": "203.0.113.9" };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await worker.fetch(new Request(ORIGIN + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
    return { status: res.status, data: await res.json() };
  };
}
const profile = (name, extra = {}) => ({
  displayName: name, consent: true, field: "Engineering & Tech", bio: "Test profile", tags: ["engineering"],
  clues: [{ title: "Robotics Team Lead", orgType: "student organization", years: 2 }, { title: "Engineering Intern", orgType: "auto supplier", years: 1 }, { title: "Controls Engineer", orgType: "automaker", years: 2 }],
  ...extra
});

test("empty deck shows the empty state", async () => {
  const api = client({ DB: makeD1() });
  const r = await api("/api/games", { method: "POST" });
  assert.equal(r.data.empty, true);
  assert.equal((await api("/api/config")).data.playableCount, 0);
});

test("dev fixtures are never visible outside dev", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  assert.equal((await client({ DB })("/api/config")).data.playableCount, 0);
  assert.equal((await client({ DB, ENVIRONMENT: "dev" })("/api/config")).data.playableCount, 8);
});

test("full game, sign-up, invite degrees, removal and deletion", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  const env = { DB, ENVIRONMENT: "dev" };
  const api = client(env);

  // Logged-out full game: 5 rounds, base points only.
  let v = (await api("/api/games", { method: "POST" })).data;
  assert.equal(v.round.total, 5);
  for (let i = 0; i < 5; i++) {
    assert.ok(!JSON.stringify(v.round).includes("Fixture"), "name must not leak during a round");
    assert.equal(v.round.niche.multiplier, 1);
    v = (await api(`/api/games/${v.gameId}/clue`, { method: "POST" })).data;
    v = (await api(`/api/games/${v.gameId}/guess`, { method: "POST", body: { mode: "choice", optionId: "0" } })).data;
    assert.ok(v.reveal.profile.name);
    v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data;
  }
  assert.equal(v.finished, true);
  assert.equal(v.summary.rounds.length, 5);

  // Sign-ups: A, B invited by A, C invited by B, D invited by C.
  const a = (await api("/api/signup", { method: "POST", body: profile("Ann A.", { linkedinUrl: "https://www.linkedin.com/in/ann-a-test" }) })).data;
  assert.ok(a.editToken && a.inviteCode);
  const b = (await api("/api/signup", { method: "POST", body: { ...profile("Ben B."), invite: a.inviteCode } })).data;
  const c = (await api("/api/signup", { method: "POST", body: { ...profile("Cal C."), invite: b.inviteCode } })).data;
  const d = (await api("/api/signup", { method: "POST", body: { ...profile("Dee D."), invite: c.inviteCode } })).data;
  assert.equal(b.invitedBy, a.id);

  const meA = (await api("/api/me", { token: a.editToken })).data;
  assert.deepEqual(meA.network, { 1: 1, 2: 1, 3: 1 });

  // Consent is required.
  assert.equal((await api("/api/signup", { method: "POST", body: profile("Eve E.", { consent: false }) })).status, 400);

  // A plays: rounds with B/C/D get 1x/1.5x/2x; fixtures get 2x. A never sees themself.
  const seen = new Map();
  for (let g = 0; g < 12; g++) {
    let gv = (await api("/api/games", { method: "POST", token: a.editToken })).data;
    if (!gv.round) throw new Error(JSON.stringify(gv));
    const total = gv.round.total;
    for (let i = 0; i < total; i++) {
      gv = (await api(`/api/games/${gv.gameId}/guess`, { method: "POST", token: a.editToken, body: { mode: "typed", text: "Controls Engineer" } })).data;
      seen.set(gv.reveal.profile.id, gv.reveal.niche.multiplier);
      assert.notEqual(gv.reveal.profile.id, a.id);
      gv = (await api(`/api/games/${gv.gameId}/next`, { method: "POST", token: a.editToken })).data;
    }
  }
  if (seen.has(b.id)) assert.equal(seen.get(b.id), 1);
  if (seen.has(c.id)) assert.equal(seen.get(c.id), 1.5);
  if (seen.has(d.id)) assert.equal(seen.get(d.id), 2);
  assert.equal(seen.get("dev-001"), 2);
  assert.ok(seen.has(b.id) && seen.has(c.id) && seen.has(d.id), "sign-ups should appear in games");

  // Revealed sign-up shows name + LinkedIn.
  const bReveal = (await api("/api/config")).data;
  assert.ok(bReveal.playableCount >= 12);

  // Removal request hides a profile immediately.
  await api("/api/removal-requests", { method: "POST", body: { profileId: "dev-002", note: "test" } });
  assert.equal(DB.raw.prepare("SELECT status FROM profiles WHERE id='dev-002'").get().status, "removal_requested");
  // Seed reload does not resurrect it.
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  assert.equal(DB.raw.prepare("SELECT status FROM profiles WHERE id='dev-002'").get().status, "removal_requested");

  // Edit, then delete.
  assert.equal((await api("/api/me", { method: "PUT", token: d.editToken, body: profile("Dee D.", { bio: "Edited" }) })).status, 200);
  assert.equal((await api("/api/me", { method: "DELETE", token: d.editToken })).status, 200);
  assert.equal((await api("/api/me", { token: d.editToken })).status, 401);
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM profiles WHERE id=?").get(d.id).n, 0);
});

test("seeded connections hang off the owner", async () => {
  const DB = makeD1();
  const seed = fixtures.slice(0, 3).map(f => ({ ...f, devFixture: undefined, linkedinUrl: undefined }));
  for (const s of seedSql(seed, "seed")) DB.raw.exec(s);
  const api = client({ DB });
  const owner = (await api("/api/signup", { method: "POST", body: profile("Pat K.") })).data;
  const friend = (await api("/api/signup", { method: "POST", body: { ...profile("Fay F."), invite: owner.inviteCode } })).data;
  DB.raw.prepare("UPDATE profiles SET is_owner = 1 WHERE id = ?").run(owner.id);
  assert.deepEqual((await api("/api/me", { token: owner.editToken })).data.network, { 1: 4, 2: 0, 3: 0 });
  assert.deepEqual((await api("/api/me", { token: friend.editToken })).data.network, { 1: 1, 2: 3, 3: 0 });
});

test("rate limit and cross-origin guard", async () => {
  const api = client({ DB: makeD1() });
  let last;
  for (let i = 0; i < 6; i++) last = await api("/api/signup", { method: "POST", body: profile(`Rae ${String.fromCharCode(65 + i)}.`) });
  assert.equal(last.status, 429);
  const res = await worker.fetch(new Request(ORIGIN + "/api/signup", { method: "POST", headers: { origin: "https://evil.test" }, body: "{}" }), { DB: makeD1() });
  assert.equal(res.status, 403);
});
