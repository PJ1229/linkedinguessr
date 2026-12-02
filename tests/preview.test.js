import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { makeD1 } from "./d1-shim.js";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const ASSETS = { fetch: async () => new Response(html, { headers: { "content-type": "text/html" } }) };
const get = async (path, env) => { const r = await worker.fetch(new Request("https://lg.test" + path), env); return { status: r.status, body: await r.text() }; };
const meta = (b, key) => b.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`))?.[1];

test("link previews: score, challenge, invite and club links say a score or a club, never a person", async () => {
  const DB = makeD1();
  DB.raw.prepare("INSERT INTO challenges (code, ids, creator_score) VALUES ('abcd1234', '[]', 12300)").run();
  const env = { DB, ASSETS };
  let r = await get("/p?beat=15800&d=3&invite=xyz", env);
  assert.equal(meta(r.body, "og:title"), "Can you beat 15,800 on Daily #3?"); assert.equal(meta(r.body, "twitter:title"), meta(r.body, "og:title"));
  assert.match(meta(r.body, "og:image"), /og\.png$/);
  r = await get("/p?c=abcd1234", env); assert.match(meta(r.body, "og:title"), /Can you beat 12,300\?/);
  assert.equal(meta(r.body, "og:url"), "https://lg.test/p?c=abcd1234");
  r = await get("/p?c=nope1234", env); assert.equal(meta(r.body, "og:title"), "LinkedInGuessr: who is this?", "unknown challenge falls back to the default card");
  r = await get("/p?invite=abc", env); assert.equal(meta(r.body, "og:title"), "You're invited to play LinkedInGuessr");
  r = await get("/c/shift?beat=9000&d=2", env); assert.match(meta(r.body, "og:title"), /Can you beat 9,000\? Shift Creator Space daily/);
  r = await get("/c/shift", env); assert.match(meta(r.body, "og:title"), /^Today's Shift Creator Space daily/);
  r = await get("/p", env); assert.equal(meta(r.body, "og:title"), "LinkedInGuessr: who is this?");
});

test("link previews: junk in the query can't inject markup", async () => {
  const env = { DB: makeD1(), ASSETS };
  for (const path of ['/p?beat="><script>alert(1)</script>&d=1', "/p?beat=1e9&d=-4", "/p?beat=15800&d=<b>"]) {
    const r = await get(path, env);
    assert.ok(!r.body.includes("<script>alert"), path);
    assert.equal(meta(r.body, "og:title"), path.includes("d=<b>") ? "Can you beat 15,800 on today's daily?" : "LinkedInGuessr: who is this?");
  }
});
