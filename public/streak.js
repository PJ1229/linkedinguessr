// Streak rules, shared by the worker (signed-in players, the source of truth) and the browser (guests, device only).
// A streak is the run of consecutive days with a finished daily. A freeze covers exactly one missed day; you earn one on every 7th streak day and can hold one.
export const FREEZE_EVERY = 7, MAX_FREEZES = 1, KEEP_DAYS = 14;

export function dayBefore(day, n = 1) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}
const list = s => (s ? String(s).split(",").filter(Boolean) : []);
const keep = a => [...new Set(a)].sort().slice(-KEEP_DAYS).join(",");

// Accounts that existed before played_days did: the streak tells us which days they played.
export function inferPlayed(last, streak) {
  return last && streak > 0 ? Array.from({ length: Math.min(streak, KEEP_DAYS) }, (_, i) => dayBefore(last, i)) : [];
}

// a: { last_daily, streak, best_streak, freezes, played_days, frozen_days }. Returns the new state plus what happened.
export function advance(a, day) {
  const played = list(a.played_days).length ? list(a.played_days) : inferPlayed(a.last_daily, a.streak);
  const frozen = list(a.frozen_days);
  let freezes = Math.min(MAX_FREEZES, Math.max(0, a.freezes || 0)), streak, usedFreeze = false, earned = false;
  if (a.last_daily === day) return { streak: a.streak, best: a.best_streak, freezes, usedFreeze, earned, played: keep(played), frozen: keep(frozen), changed: false };
  if (a.last_daily === dayBefore(day)) streak = a.streak + 1;
  else if (a.last_daily && a.last_daily === dayBefore(day, 2) && freezes > 0 && a.streak > 0) { streak = a.streak + 1; freezes -= 1; usedFreeze = true; frozen.push(dayBefore(day)); }
  else streak = 1;
  if (streak % FREEZE_EVERY === 0 && freezes < MAX_FREEZES) { freezes += 1; earned = true; }
  played.push(day);
  return { streak, best: Math.max(a.best_streak || 0, streak), freezes, usedFreeze, earned, played: keep(played), frozen: keep(frozen), changed: true };
}

// Is the streak still alive today (played today, played yesterday, or a freeze will cover yesterday)?
export function alive(a, day) {
  if (!a.last_daily || !(a.streak > 0)) return false;
  return a.last_daily === day || a.last_daily === dayBefore(day) || (a.last_daily === dayBefore(day, 2) && (a.freezes || 0) > 0);
}

// Seven dots ending today, oldest first: played | frozen | missed | today (not played yet).
export function weekDots(day, playedCsv, frozenCsv, last, streak) {
  const played = new Set(list(playedCsv).length ? list(playedCsv) : inferPlayed(last, streak)), frozen = new Set(list(frozenCsv));
  return Array.from({ length: 7 }, (_, i) => {
    const d = dayBefore(day, 6 - i);
    return { day: d, state: played.has(d) ? "played" : frozen.has(d) ? "frozen" : d === day ? "today" : "missed" };
  });
}
