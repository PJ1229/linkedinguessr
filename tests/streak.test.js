import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, alive, weekDots, dayBefore } from "../public/streak.js";
import { clubStanding, inviteLine } from "../public/growth.js";

const base = { last_daily: "2026-12-01", streak: 3, best_streak: 3, freezes: 0, played_days: "", frozen_days: "" };

test("streak: consecutive day extends, same day is a no-op, a gap resets", () => {
  assert.equal(advance(base, "2026-12-02").streak, 4);
  const same = advance(base, "2026-12-01"); assert.equal(same.streak, 3); assert.equal(same.changed, false);
  assert.equal(advance(base, "2026-12-04").streak, 1);
});

test("freeze: covers exactly one missed day, then is spent", () => {
  const a = { ...base, freezes: 1 };
  const one = advance(a, "2026-12-03");           // missed Dec 2
  assert.equal(one.streak, 4); assert.equal(one.usedFreeze, true); assert.equal(one.freezes, 0);
  assert.ok(one.frozen.includes("2026-12-02"));
  const two = advance(a, "2026-12-04");           // missed two days: a freeze can't save that
  assert.equal(two.streak, 1); assert.equal(two.usedFreeze, false); assert.equal(two.freezes, 1, "unspent freeze is kept");
  assert.equal(advance(base, "2026-12-03").streak, 1, "no freeze, no save");
});

test("freeze: earned on every 7th streak day, max one held", () => {
  const six = { ...base, streak: 6, best_streak: 6 };
  const n = advance(six, "2026-12-02"); assert.equal(n.streak, 7); assert.equal(n.earned, true); assert.equal(n.freezes, 1);
  const have = advance({ ...six, freezes: 1 }, "2026-12-02"); assert.equal(have.freezes, 1); assert.equal(have.earned, false);
  assert.equal(advance({ ...base, streak: 4 }, "2026-12-02").freezes, 0);
});

test("alive: a banked freeze keeps a one-day-old gap alive on the home screen", () => {
  assert.equal(alive({ ...base, freezes: 1 }, "2026-12-03"), true);
  assert.equal(alive(base, "2026-12-03"), false);
  assert.equal(alive({ ...base, freezes: 1 }, "2026-12-04"), false);
});

test("week dots: played, frozen, missed, today; old accounts are inferred from the streak", () => {
  const w = weekDots("2026-12-03", "2026-12-01,2026-12-03", "2026-12-02", null, 0);
  assert.deepEqual(w.map(x => x.state), ["missed", "missed", "missed", "missed", "played", "frozen", "played"]);
  const inferred = weekDots("2026-12-03", "", "", "2026-12-02", 3);
  assert.deepEqual(inferred.slice(-4).map(x => x.state), ["played", "played", "played", "today"]);
  assert.equal(dayBefore("2026-03-01"), "2026-02-28");
});

test("club standing and invite line", () => {
  const cs = [{ key: "a", today: { players: 1, avg: 9000 } }, { key: "b", today: null }, { key: "c", today: { players: 5, avg: 12000 } }];
  const s = clubStanding(cs); assert.deepEqual(s.ranked.map(c => c.key), ["c", "a"]); assert.deepEqual(s.idle.map(c => c.key), ["b"]);
  assert.equal(inviteLine({ count: 0, initials: [] }), "No one has joined through your link yet.");
  assert.equal(inviteLine({ count: 2, initials: ["A.M.", "J.K."] }), "2 friends joined through your link: A.M. · J.K.");
});
