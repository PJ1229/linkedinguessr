// GeoGuessr-style scoring: 5,000 max per round, fewer clues = more points.
export const MAX_POINTS = 5000;
export const ROUNDS_PER_GAME = 5;
export const CHOICE_CAP = 0.8; // picking from choices earns up to 80%; typing earns 100%

// revealed: clues shown so far (1..available)
export function clueFactor(revealed, available) {
  if (available <= 1) return 1;
  const r = Math.min(Math.max(revealed, 1), available);
  return 1 - (r - 1) / available;
}

export function potentialPoints(revealed, available, mode = "typed") {
  return Math.round(MAX_POINTS * clueFactor(revealed, available) * (mode === "choice" ? CHOICE_CAP : 1));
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

export function roundScore({ revealed, available, accuracy, mode, multiplier }) {
  const base = Math.round(potentialPoints(revealed, available, mode) * accuracy);
  return { base, total: Math.round(base * multiplier) };
}
