// GeoGuessr-style scoring for name guessing: 5,000 max per round, each extra clue costs a slice.
export const MAX_POINTS = 5000;
export const ROUNDS_PER_GAME = 5;
export const CHOICE_CAP = 0.5; // picking from 4 name choices earns up to 50%; typing earns 100%

// revealed: clues shown so far (1..total)
export function clueFactor(revealed, total) {
  if (total <= 1) return 1;
  const r = Math.min(Math.max(revealed, 1), total);
  return 1 - (r - 1) / total;
}

export function potentialPoints(revealed, total, mode = "typed") {
  return Math.round(MAX_POINTS * clueFactor(revealed, total) * (mode === "choice" ? CHOICE_CAP : 1));
}

// Niche bonus from connection degree. null/undefined degree = not connected.
export function nicheMultiplier(degree, loggedIn) {
  if (!loggedIn) return 1;
  if (degree === 1) return 1;
  if (degree === 2) return 1.5;
  return 2;
}

export function nicheLabel(degree, loggedIn) {
  if (!loggedIn) return "Sign up for a niche bonus";
  if (degree === 1) return "1st connection";
  if (degree === 2) return "2nd connection";
  if (degree >= 3) return `${degree === 3 ? "3rd" : degree + "th"} connection`;
  return "Outside your network";
}

export function roundScore({ revealed, total, solved, mode, multiplier }) {
  const base = solved ? potentialPoints(revealed, total, mode) : 0;
  return { base, total: Math.round(base * multiplier) };
}
