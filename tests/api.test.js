import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { makeD1 } from "./d1-shim.js";
import { seedSql } from "../scripts/seed-sql.mjs";
import { figuresSql } from "../scripts/figures-sql.mjs";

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

// Test helper: the answer lives only in D1 game state, so peek there to play a round correctly.
function answerFor(DB, gameId) {
  const g = JSON.parse(DB.raw.prepare("SELECT state FROM games WHERE id = ?").get(gameId).state);
  const r = g.rounds[g.current];
  const p = r.profileId.startsWith("pf-") ? DB.raw.prepare("SELECT id, full_name FROM public_figures WHERE id = ?").get(r.profileId)
    : DB.raw.prepare("SELECT id, full_name, display_name FROM profiles WHERE id = ?").get(r.profileId);
  return { id: p.id, name: p.full_name || p.display_name, optionId: r.options.find(o => o.correct).id };
}

test("name-guess game: clues unlock, wrong costs points, autocomplete, stats", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  const api = client({ DB, ENVIRONMENT: "dev" });
  let v = (await api("/api/games", { method: "POST" })).data;
  assert.equal(v.round.total, 5);
  assert.equal(v.round.steps.length, 1);
  const noLeak = view => assert.ok(!/Aster|Brandt|Cole|Dunn|Estrada|Fox|Grant|Hale/.test(JSON.stringify({ ...view.round, options: [] })), "name must not leak during a round");
  noLeak(v);

  // Round 1: wrong typed guess unlocks a clue; then a correct typed guess scores less than max.
  const r1 = answerFor(DB, v.gameId);
  let g = (await api(`/api/games/${v.gameId}/guess`, { method: "POST", body: { mode: "typed", text: "Zzyzx Qwerty" } })).data;
  assert.equal(g.feedback.status, "wrong"); assert.equal(g.round.revealed, 2); assert.equal(g.round.steps.length, 2); noLeak(g);
  g = (await api(`/api/games/${v.gameId}/guess`, { method: "POST", body: { mode: "typed", text: r1.name.toLowerCase() } })).data;
  assert.equal(g.feedback.status, "correct");
  assert.equal(g.reveal.profile.name, r1.name);
  assert.ok(g.reveal.result.points > 0 && g.reveal.result.points < 5000);
  v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data;

  // Round 2: pick from choices -> capped at half.
  const r2 = answerFor(DB, v.gameId);
  g = (await api(`/api/games/${v.gameId}/guess`, { method: "POST", body: { mode: "choice", optionId: r2.optionId } })).data;
  assert.equal(g.reveal.result.points, 2500);
  v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data;

  // Round 3: give up reveals the name for zero. Round 4: reveal all clues by wrong guesses.
  g = (await api(`/api/games/${v.gameId}/giveup`, { method: "POST" })).data;
  assert.equal(g.reveal.result.points, 0); assert.ok(g.reveal.profile.name);
  v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data;
  for (let i = 0; i < 12 && !v.reveal; i++) v = (await api(`/api/games/${v.gameId}/guess`, { method: "POST", body: { mode: "typed", text: "Nobody Atall" } })).data;
  assert.ok(v.reveal && !v.reveal.result.solved);
  v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data;
  // Round 5: skip straight through.
  v = (await api(`/api/games/${v.gameId}/clue`, { method: "POST" })).data;
  const r5 = answerFor(DB, v.gameId);
  v = (await api(`/api/games/${v.gameId}/guess`, { method: "POST", body: { mode: "typed", text: r5.name } })).data;
  v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data;
  assert.equal(v.finished, true);
  assert.equal(v.summary.rounds.length, 5);
  assert.equal(v.summary.score, v.summary.rounds.reduce((t, r) => t + r.points, 0));

  // Fixtures never count toward public stumper stats.
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM profile_stats").get().n, 0);

  // Autocomplete returns display names only.
  const sug = (await api("/api/names?q=pri")).data.names;
  assert.deepEqual(sug, ["Priya Brandt"]); // full names
  assert.deepEqual((await api("/api/names?q=<script>")).data.names, []);
});

test("daily deck is identical for everyone; challenge links replay the same people without names", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  for (const s of figuresSql()) DB.raw.exec(s);
  const env = { DB, ENVIRONMENT: "dev" };
  const api = client(env);
  const ids = async () => {
    const v = (await api("/api/games", { method: "POST", body: { mode: "daily" } })).data;
    assert.equal(v.mode, "daily"); assert.ok(v.daily.number >= 1);
    return JSON.parse(DB.raw.prepare("SELECT state FROM games WHERE id = ?").get(v.gameId).state).rounds.map(r => r.profileId);
  };
  const a = await ids(), b = await ids();
  assert.deepEqual(a, b);
  assert.equal(a.length, 5);
  assert.ok(a.every(id => id.startsWith("pf-")), "the Global Daily is public tech figures only, never connections");
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM daily_decks").get().n, 2, "one deck row + one bonus row, cached for everyone");

  // Play a full daily, then challenge a friend.
  let v = (await api("/api/games", { method: "POST", body: { mode: "daily" } })).data;
  for (let i = 0; i < 5; i++) {
    const ans = answerFor(DB, v.gameId);
    await api(`/api/games/${v.gameId}/guess`, { method: "POST", body: { mode: "typed", text: ans.name } });
    v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data;
  }
  assert.equal(v.finished, true);
  assert.equal(v.summary.daily.players, 1);
  assert.equal(v.summary.score, 25000);
  assert.equal((await api("/api/challenges", { method: "POST", body: { gameId: "x".repeat(20) } })).status, 400);
  const ch = (await api("/api/challenges", { method: "POST", body: { gameId: v.gameId } })).data;
  assert.ok(/^[A-Za-z0-9_-]{6,}$/.test(ch.code));
  assert.ok(!/Aster|Brandt|Cole|Dunn|Estrada|Fox|Grant|Hale/.test(ch.code));
  assert.equal((await api(`/api/challenges/${ch.code}`)).data.creatorScore, 25000);
  const cv = (await api("/api/games", { method: "POST", body: { challenge: ch.code } })).data;
  assert.equal(cv.mode, "challenge");
  assert.deepEqual(JSON.parse(DB.raw.prepare("SELECT state FROM games WHERE id = ?").get(cv.gameId).state).rounds.map(r => r.profileId), a);
  assert.equal((await api("/api/games", { method: "POST", body: { challenge: "nope1234" } })).status, 404);
});

test("public figures reveal their source; every figure carries a Wikipedia source URL", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  for (const s of figuresSql()) DB.raw.exec(s);
  const api = client({ DB, ENVIRONMENT: "dev" });
  assert.ok(DB.raw.prepare("SELECT count(*) n FROM public_figures WHERE source_url LIKE 'https://en.wikipedia.org/wiki/%'").get().n >= 30);
  let v = (await api("/api/games", { method: "POST", body: { mode: "daily" } })).data;
  const ans = answerFor(DB, v.gameId);
  assert.ok(!JSON.stringify({ ...v.round, options: [] }).includes(ans.name), "name hidden mid-round");
  v = (await api(`/api/games/${v.gameId}/guess`, { method: "POST", body: { mode: "typed", text: ans.name } })).data;
  assert.equal(v.reveal.profile.source, "public");
  assert.ok(v.reveal.profile.sourceUrl.startsWith("https://en.wikipedia.org/wiki/") && v.reveal.profile.linkedinUrl === null);
  assert.equal(v.reveal.niche.multiplier, 1);
  // public figures also show up in autocomplete
  assert.ok((await api("/api/names?q=larry")).data.names.includes("Larry Page"));
});

test("Local Daily: same-school people first, public figures from that school next, then other figures", async () => {
  const DB = makeD1();
  const person = (id, name, school) => ({ id, displayName: name.split(" ")[0] + " " + name.split(" ")[1][0] + ".", fullName: name, field: "Engineering & Tech", tags: ["x"], bio: "b", consentAt: "2026-12-01",
    clues: [{ order: 1, title: "B.S.", org: school, orgType: "other", years: 4 }, { order: 2, title: "Intern", org: "Acme", orgType: "other", years: 1 }, { order: 3, title: "Engineer", org: "Beta", orgType: "other", years: 2 }] });
  const rows = [person("t1", "Ann Mich", "University of Michigan"), person("t2", "Bo Mich", "University of Michigan - Ann Arbor"), person("t3", "Cy Mich", "UMich"),
    person("t4", "Di State", "Michigan State University"), person("t5", "Ed Other", "Yale University")];
  for (const s of seedSql(rows, "seed")) DB.raw.exec(s);
  for (const s of figuresSql()) DB.raw.exec(s);
  const api = client({ DB });
  const d = (await api("/api/daily")).data;
  assert.ok(d.local.schools.some(x => x.key === "university of michigan" && x.count === 3), JSON.stringify(d.local));
  const play = async school => (await api("/api/games", { method: "POST", body: { mode: "local", school } })).data;
  const ids = async school => { const v = await play(school); return { v, ids: JSON.parse(DB.raw.prepare("SELECT state FROM games WHERE id = ?").get(v.gameId).state).rounds.map(r => r.profileId) }; };
  const um = await ids("university of michigan");
  assert.equal(um.v.daily.kind, "local"); assert.equal(um.ids.length, 5);
  assert.ok(["t1", "t2", "t3"].every(id => um.ids.includes(id)), "all Michigan people are in");
  const figs = um.ids.filter(id => id.startsWith("pf-")).map(id => DB.raw.prepare("SELECT full_name FROM public_figures WHERE id = ?").get(id).full_name);
  assert.ok(figs.every(n => ["Larry Page", "Tony Fadell"].includes(n)), "figures from the same school fill the rest: " + figs);
  const ms = await ids("michigan state university");
  assert.ok(ms.ids.includes("t4") && ms.ids.length === 5 && ms.v.daily.filler === 4, "sparse school is topped up with figures");
  assert.equal((await api("/api/games", { method: "POST", body: { mode: "local" } })).status, 201); // guests with no pick default to UMich + tech
  // field bucket: same school AND same field. Nobody here is in film, so the film daily falls back to same-school people + figures
  const film = (await api("/api/games", { method: "POST", body: { mode: "local", school: "university of michigan", field: "creative" } })).data;
  assert.equal(film.daily.field, "creative"); assert.match(film.daily.label, /Film & creative/);
  assert.ok(DB.raw.prepare("SELECT count(*) n FROM daily_decks WHERE day LIKE '%local:university of michigan:creative%'").get().n >= 1);
  // same school, same day: same deck
  assert.deepEqual((await ids("university of michigan")).ids, um.ids);
  // finishing a local daily returns the bucket (school + field) so the client can build a no-names challenge link
  let g = film;
  for (let i = 0; i < 5; i++) { await api(`/api/games/${g.gameId}/giveup`, { method: "POST" }); g = (await api(`/api/games/${g.gameId}/next`, { method: "POST" })).data; }
  assert.equal(g.finished, true);
  assert.equal(g.summary.daily.school, "university of michigan"); assert.equal(g.summary.daily.field, "creative");
  // leaderboard: this bucket today, guests are just "Guest", nothing about who was guessed
  assert.equal(g.summary.daily.rank, 1); assert.equal(g.summary.daily.board.length, 1);
  assert.deepEqual(Object.keys(g.summary.daily.board[0]).sort(), ["name", "rank", "score", "you"]);
  assert.equal(g.summary.daily.board[0].name, "Guest"); assert.equal(g.summary.daily.board[0].you, true);
  // home social proof counts every daily finished today (here one local daily), but the global board stays at zero
  const after = (await api("/api/daily")).data;
  assert.equal(after.playedToday, 1); assert.equal(after.players, 0);
});

test("stumped stats accrue for real (non-fixture) profiles and show after enough plays", async () => {
  const DB = makeD1();
  const seed = fixtures.slice(0, 5).map(f => ({ ...f, devFixture: undefined, linkedinUrl: undefined }));
  for (const s of seedSql(seed, "seed")) DB.raw.exec(s);
  const api = client({ DB });
  for (let i = 0; i < 4; i++) {
    let v = (await api("/api/games", { method: "POST" })).data;
    for (let k = 0; k < 5; k++) {
      v = (await api(`/api/games/${v.gameId}/giveup`, { method: "POST" })).data;
      v = (await api(`/api/games/${v.gameId}/next`, { method: "POST" })).data;
    }
  }
  const s = (await api("/api/stumpers")).data.hardest;
  assert.ok(s.length >= 1 && s.every(h => h.stumpedPct === 100 && /^[A-Z][a-z]+ [A-Z]\.$/.test(h.name)), JSON.stringify(s));
});

test("sign-ups, invite degrees, removal and deletion", async () => {
  const DB = makeD1();
  for (const s of seedSql(fixtures, "fixture")) DB.raw.exec(s);
  const env = { DB, ENVIRONMENT: "dev" };
  const api = client(env);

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
      gv = (await api(`/api/games/${gv.gameId}/giveup`, { method: "POST", token: a.editToken })).data;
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
  assert.ok((await api("/api/config")).data.playableCount >= 12);

  // Removal request hides a profile immediately.
  await api("/api/removal-requests", { method: "POST", body: { profileId: "dev-002", note: "test" } });
  assert.equal(DB.raw.prepare("SELECT status FROM profiles WHERE id='dev-002'").get().status, "removal_requested");
  assert.deepEqual((await api("/api/names?q=pri")).data.names, []);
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
