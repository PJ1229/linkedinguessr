// Small pure helpers for the results screen and home. Real numbers only: nothing here invents a count, a rank or a percentage.

// "Top 12% of today's players" once there are enough players for a percentage to mean something; before that, plain facts.
export function rankLine(d) {
  const n = Number(d?.players) || 0;
  if (!d || n < 1) return "";
  if (n === 1) return "First player today";
  const rank = Number(d.rank);
  if (n < 10 || !Number.isFinite(rank) || rank < 1) return Number.isFinite(rank) && rank >= 1 ? `#${rank} of ${n} players so far` : `${n} players so far`;
  return `Top ${Math.max(1, Math.round((rank / n) * 100))}% of today's players`;
}

// Home page line: how many people have played a daily today (any daily), or an honest invitation when nobody has.
export const socialProof = n => (n > 0 ? `${n} ${n === 1 ? "player" : "players"} today` : "Be the first to play today");

// h:mm:ss until the next daily (they roll over at midnight America/Detroit).
export function untilMidnightDetroit(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Detroit", hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(now).map(x => [x.type, +x.value]));
  const left = 86400 - (p.hour * 3600 + p.minute * 60 + p.second);
  return [Math.floor(left / 3600), Math.floor((left % 3600) / 60), left % 60].map(n => String(n).padStart(2, "0")).join(":");
}

// First game ever on this device? Used to show the "challenge your club" card once.
export function firstGameCard(store) {
  try {
    if (store.getItem("lg_clubcard") === "done") return false;
    return Number(store.getItem("lg_games") || 0) <= 1;
  } catch { return false; }
}
