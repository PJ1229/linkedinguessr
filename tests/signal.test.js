import { test } from "node:test";
import assert from "node:assert/strict";
import { signalScore, isTech, popularity, dailyMultiplier, dailyLabel, composeDaily } from "../src/lib/signal.js";
import { seeded } from "../src/lib/game.js";

const P = (clues, extra = {}) => ({ id: "x", source: "seed", clues, ...extra });

test("signal: big tech + top internship + CS major scores high; a local job with no tech scores 0", () => {
  const hi = P([{ title: "Software Engineer Intern", org: "Google" }, { title: "Bachelor of Science, Computer Science", org: "University of Michigan" }, { title: "Software Engineer", org: "NVIDIA" }]);
  const lo = P([{ title: "Busser", org: "Buddy's Pizza" }, { title: "Lifeguard", org: "City Pool" }]);
  assert.ok(signalScore(hi) >= 70, `high was ${signalScore(hi)}`);
  assert.equal(signalScore(lo), 0);
  assert.ok(isTech(hi)); assert.ok(!isTech(lo));
});
test("signal: founder at a real company counts, freelance founder does not", () => {
  assert.ok(signalScore(P([{ title: "Co-Founder & CTO", org: "Acme Robotics" }])) >= 15);
  assert.ok(signalScore(P([{ title: "Founder", org: "Freelance" }])) < 15);
});
test("niche bonus: x1.0 for the well known, rising to x2.0 at zero signal", () => {
  assert.equal(dailyMultiplier(100), 1); assert.equal(dailyMultiplier(70), 1);
  assert.equal(dailyMultiplier(0), 2); assert.equal(dailyMultiplier(35), 1.5); assert.equal(dailyMultiplier(45), 1.4);
  assert.equal(dailyLabel(1), "Well-known pick"); assert.equal(dailyLabel(1.3), "Mid-profile pick"); assert.equal(dailyLabel(1.8), "Niche pick");
  assert.equal(popularity({ id: "pf-003", source: "public", clues: [] }), 100);
});
test("composeDaily: 3 popular + 1 mid + 1 niche, easiest first, deterministic", () => {
  const cands = Array.from({ length: 30 }, (_, i) => ({ id: `p${String(i).padStart(2, "0")}`, pop: 100 - i * 3, tech: 1 }));
  const a = composeDaily(cands, seeded("d1")), b = composeDaily(cands, seeded("d1"));
  assert.deepEqual(a, b); assert.equal(a.length, 5);
  const pop = id => cands.find(c => c.id === id).pop;
  assert.ok(pop(a[0]) >= pop(a[1]) && pop(a[1]) >= pop(a[2]) && pop(a[2]) >= pop(a[3]) && pop(a[3]) >= pop(a[4]), "ordered easy to hard");
  assert.ok(pop(a[2]) > 60 && pop(a[4]) < 40, "three popular, last one niche");
  assert.notDeepEqual(a, composeDaily(cands, seeded("d2")));
});
test("composeDaily: tech people outrank non-tech; small pools just sort by popularity", () => {
  const cands = [...Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, pop: 50 + i, tech: 1 })), ...Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, pop: 90 - i, tech: 0 }))];
  const day = composeDaily(cands, seeded("x"));
  assert.ok(day.slice(0, 3).every(id => id.startsWith("t")), day.join());
  assert.equal(composeDaily(cands.slice(0, 3), seeded("x")).length, 3);
});
