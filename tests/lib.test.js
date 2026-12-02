import { test } from "node:test";
import assert from "node:assert/strict";
import { similarity, accuracyFromSimilarity } from "../src/lib/match.js";
import { potentialPoints, nicheMultiplier, roundScore } from "../src/lib/scoring.js";
import { buildAdjacency, degreesFrom } from "../src/lib/graph.js";
import { validateProfileInput } from "../src/lib/profile.js";
import { makeRound, grade } from "../src/lib/game.js";

test("fuzzy matching accepts close titles and rejects unrelated ones", () => {
  assert.ok(similarity("sr software eng", "Senior Software Engineer") >= 0.85);
  assert.ok(similarity("software developer", "Software Engineer") >= 0.85);
  assert.ok(similarity("data scientst", "Data Scientist") >= 0.85);
  assert.ok(similarity("software engineer", "Senior Software Engineer") >= 0.7);
  assert.ok(similarity("nurse", "Registered Nurse") >= 0.55);
  assert.equal(accuracyFromSimilarity(similarity("chef", "Data Scientist")), 0);
});

test("scoring: 5,000 max, decays per clue, choices cap at 80%", () => {
  assert.equal(potentialPoints(1, 4), 5000);
  assert.equal(potentialPoints(2, 4), 3750);
  assert.equal(potentialPoints(4, 4), 1250);
  assert.equal(potentialPoints(1, 4, "choice"), 4000);
  assert.deepEqual(roundScore({ revealed: 1, available: 3, accuracy: 1, mode: "typed", multiplier: 2 }), { base: 5000, total: 10000 });
});

test("niche multiplier by degree", () => {
  assert.equal(nicheMultiplier(1, true), 1);
  assert.equal(nicheMultiplier(2, true), 1.5);
  assert.equal(nicheMultiplier(3, true), 2);
  assert.equal(nicheMultiplier(null, true), 2);
  assert.equal(nicheMultiplier(2, false), 1);
});

test("invite graph degrees", () => {
  const adj = buildAdjacency([["b", "a"], ["c", "b"], ["d", "c"], ["e", "a"]]);
  const d = degreesFrom(adj, "a");
  assert.equal(d.get("b"), 1); assert.equal(d.get("c"), 2); assert.equal(d.get("d"), 3); assert.equal(d.get("e"), 1);
  assert.equal(degreesFrom(adj, "z").get("a"), undefined);
});

test("sign-up validation rejects company names and bad input", () => {
  const ok = { displayName: "Maya R.", clues: [{ title: "Line Cook", orgType: "restaurant", years: 2 }, { title: "Analyst", orgType: "big tech", years: 1 }, { title: "Data Scientist", orgType: "tech startup", years: 2 }], field: "Engineering & Tech", bio: "Hi", tags: ["food"], consent: true };
  assert.ok(validateProfileInput(ok).value);
  assert.ok(validateProfileInput({ ...ok, consent: false }).errors);
  assert.ok(validateProfileInput({ ...ok, displayName: "Maya Rodriguez" }).errors);
  assert.ok(validateProfileInput({ ...ok, clues: [...ok.clues.slice(0, 2), { title: "Engineer at Google", orgType: "big tech", years: 1 }] }).errors);
  assert.ok(validateProfileInput({ ...ok, clues: [...ok.clues.slice(0, 2), { title: "Engineer", orgType: "Google", years: 1 }] }).errors);
  assert.ok(validateProfileInput({ ...ok, linkedinUrl: "https://evil.example/in/x" }).errors);
  assert.ok(validateProfileInput({ ...ok, linkedinUrl: "https://www.linkedin.com/in/maya-r" }).value);
  assert.ok(validateProfileInput({ ...ok, bio: "x".repeat(400) }).errors);
});

test("rounds hide the answer and grade both modes", () => {
  const p = { id: "x", field: "Engineering & Tech", clues: [{ order: 1, title: "Line Cook", orgType: "restaurant", years: 3 }, { order: 2, title: "Sous Chef", orgType: "restaurant", years: 2 }, { order: 3, title: "Bootcamp Student", orgType: "coding bootcamp", years: 1 }, { order: 4, title: "Data Scientist", orgType: "tech startup", years: 2 }] };
  const r = makeRound(p, { type: "role" });
  assert.equal(r.available, 3); assert.equal(r.answer, "Data Scientist");
  assert.equal(r.options.length, 4);
  assert.ok(r.options.some(o => o.label === "Data Scientist"));
  assert.equal(grade(r, { mode: "typed", text: "data scientist" }).base, 5000);
  const right = r.options.find(o => o.label === "Data Scientist");
  assert.equal(grade(r, { mode: "choice", optionId: right.id }).base, 4000);
  const f = makeRound(p, { type: "field" });
  assert.equal(grade(f, { mode: "typed", text: "tech" }).base, 5000);
});
