import { test } from "node:test";
import assert from "node:assert/strict";
import { rankLine, socialProof, untilMidnightDetroit, firstGameCard } from "../public/growth.js";

test("rank line only ever states real numbers", () => {
  assert.equal(rankLine(null), "");
  assert.equal(rankLine({ players: 0 }), "");
  assert.equal(rankLine({ players: 1, rank: 1 }), "First player today");
  assert.equal(rankLine({ players: 4, rank: 2 }), "#2 of 4 players so far");   // too few for a percentage
  assert.equal(rankLine({ players: 4 }), "4 players so far");
  assert.equal(rankLine({ players: 50, rank: 6 }), "Top 12% of today's players");
  assert.equal(rankLine({ players: 50, rank: 40 }), "#40 of 50 players today");   // bottom half: plain rank, no "Top 80%"
  assert.equal(rankLine({ players: 1000, rank: 1 }), "Top 1% of today's players");   // never "Top 0%"
});

test("social proof: a real count or an honest invitation", () => {
  assert.equal(socialProof(0), "Be the first to play today");
  assert.equal(socialProof(1), "1 player today");
  assert.equal(socialProof(37), "37 players today");
});

test("countdown to midnight Detroit", () => {
  assert.equal(untilMidnightDetroit(new Date("2026-12-03T04:59:50Z")), "00:00:10");   // 11:59:50 PM EST
  assert.equal(untilMidnightDetroit(new Date("2026-12-03T05:00:00Z")), "24:00:00");   // just rolled over
  assert.match(untilMidnightDetroit(), /^\d\d:\d\d:\d\d$/);
});

test("club card shows once, on the first game, unless skipped", () => {
  const mk = o => ({ getItem: k => o[k] ?? null });
  assert.equal(firstGameCard(mk({ lg_games: "1" })), true);
  assert.equal(firstGameCard(mk({ lg_games: "2" })), false);
  assert.equal(firstGameCard(mk({ lg_games: "1", lg_clubcard: "done" })), false);
});
