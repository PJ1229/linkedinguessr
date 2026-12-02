// Invite graph: an edge joins a profile and the profile that invited it.
// Seeded connections hang off the owner's profile once one is marked owner.
export function buildAdjacency(edges) {
  const adj = new Map();
  const add = (a, b) => { if (!adj.has(a)) adj.set(a, new Set()); adj.get(a).add(b); };
  for (const [a, b] of edges) { if (!a || !b || a === b) continue; add(a, b); add(b, a); }
  return adj;
}

export function degreesFrom(adj, start, maxDepth = 6) {
  const deg = new Map([[start, 0]]);
  let frontier = [start];
  for (let d = 1; d <= maxDepth && frontier.length; d++) {
    const next = [];
    for (const n of frontier) for (const m of adj.get(n) || []) if (!deg.has(m)) { deg.set(m, d); next.push(m); }
    frontier = next;
  }
  return deg;
}
