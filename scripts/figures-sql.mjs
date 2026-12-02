// SQL for loading data/public-figures.json (public record, verified by scripts/verify-figures.mjs) into D1.
import { readFileSync } from "node:fs";
const q = v => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
export const loadFigures = () => JSON.parse(readFileSync(new URL("../data/public-figures.json", import.meta.url), "utf8"));
export function figuresSql(figs = loadFigures()) {
  return figs.map(f => {
    const cols = { id: f.id, full_name: f.fullName, field: f.field, tags: JSON.stringify(f.tags || []), bio: f.bio || "", clues: JSON.stringify(f.clues),
      source_url: f.sourceUrl, source_label: f.sourceLabel || "Wikipedia", verified_at: f.verifiedAt || null };
    const names = Object.keys(cols);
    return `INSERT INTO public_figures (${names.join(", ")}) VALUES (${names.map(n => q(cols[n])).join(", ")}) ON CONFLICT(id) DO UPDATE SET ${names.filter(n => n !== "id").map(n => `${n} = excluded.${n}`).join(", ")} WHERE public_figures.status = 'active';`;
  });
}
