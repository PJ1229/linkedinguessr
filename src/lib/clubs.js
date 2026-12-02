// UMich club / community buckets for the Local Daily. A person is in a club when they picked it at sign-up, when the club's LinkedIn page lists them
// (stored in profiles.clubs), or when one of their orgs names it. Clue ranking demotes the club's own name (everyone in the bucket shares it).
export const CLUBS = [
  { key: "shift", name: "Shift Creator Space", short: "Shift", pitch: "UMich's creator community", org: /^shift\b|creator space|shift creator|creator shift/i, demote: ["shift", "creator space"] },
  { key: "v1", name: "V1 Michigan", short: "V1", pitch: "UMich builders and founders", org: /^v1\b(?! ?(ventures? capital))/i, demote: ["v1"] },
  { key: "tek", name: "TEK", short: "TEK", pitch: "UMich's tech fraternity", org: /^tek\b|tau epsilon kappa|\btek (fraternity|michigan)/i, demote: ["tek", "tau epsilon kappa"] }
];
export const getClub = key => CLUBS.find(c => c.key === String(key || "").toLowerCase()) || null;
export const cleanClubs = a => [...new Set((Array.isArray(a) ? a : []).map(x => String(x || "").toLowerCase()).filter(k => CLUBS.some(c => c.key === k)))];
// Club keys for a profile: stored picks plus anything its orgs say.
export function clubsOf(p) {
  const out = new Set(cleanClubs(p.clubs));
  for (const c of p.clues || []) for (const club of CLUBS) if (c.org && club.org.test(String(c.org).trim())) out.add(club.key);
  return [...out];
}
