#!/usr/bin/env node
// Verify every clue in public-figures-src.mjs against the English Wikipedia article, then write data/public-figures.json.
// A clue passes only if the org name (and any extra evidence strings) appears in the article text. Failures are listed and exit 1.
import { writeFileSync } from "node:fs";
import { FIGURES } from "./public-figures-src.mjs";
const UA = "linkedinguessr-build/1.0 (https://linkedinguessr.pages.dev; contact via GitHub PJ1229)";
const norm = s => s.toLowerCase().replace(/[’']/g, "'").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
let bad = 0; const out = [];
for (const [i, f] of FIGURES.entries()) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&titles=${encodeURIComponent(f.wiki)}&format=json&redirects=1`;
  const r = await fetch(url, { headers: { "user-agent": UA } });
  const page = Object.values((await r.json()).query.pages)[0];
  const text = norm(page.extract || "");
  const clues = [];
  for (const [title, org, years, ...ev] of f.clues) {
    const need = ev.length ? ev : [org];
    const miss = need.filter(e => !text.includes(norm(e)));
    if (miss.length) { bad++; console.log(`✗ ${f.name}: "${title} @ ${org}" not in article: ${miss.join(", ")}`); }
    clues.push({ order: clues.length + 1, title, org, ...(years != null ? { years } : {}) });
  }
  if (!text.includes(norm(f.name.split(" ").slice(-1)[0]))) { bad++; console.log(`✗ ${f.name}: article ${page.title} does not mention the surname`); }
  out.push({ id: `pf-${String(i + 1).padStart(3, "0")}`, fullName: f.name, displayName: f.name, field: f.field, tags: f.tags, bio: f.bio, clues,
    sourceUrl: `https://en.wikipedia.org/wiki/${f.wiki}`, sourceLabel: "Wikipedia", verifiedAt: new Date().toISOString().slice(0, 10) });
  await new Promise(r => setTimeout(r, 150));
}
console.log(`${out.length} figures, ${bad} unverified claims`);
if (bad) process.exit(1);
writeFileSync(new URL("../data/public-figures.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
console.log("wrote data/public-figures.json");
