// SQL for loading profiles into D1. Upserts never resurrect a profile that was removed or has a pending removal request.
const q = v => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

export function seedSql(records, source = "seed") {
  return records.map(r => {
    const clues = r.clues.map((c, i) => ({ order: i + 1, title: c.title, ...(c.org ? { org: c.org } : {}), ...(c.when ? { when: c.when } : {}), ...(c.desc ? { desc: c.desc } : {}), orgType: c.orgType, years: c.years }));
    const cols = {
      id: r.id, source, display_name: r.displayName, full_name: r.fullName || null, linkedin_url: r.linkedinUrl || null,
      clues: JSON.stringify(clues), bio: r.bio || "", tags: JSON.stringify(r.tags || []), field: r.field || null,
      current_role: r.currentRole || null, seniority: r.seniority || null, pivot: r.pivot ? 1 : 0,
      consent_at: r.consentAt || null, clubs: JSON.stringify(r.clubs || [])
    };
    const names = Object.keys(cols);
    const updates = names.filter(n => n !== "id" && n !== "source").map(n => `${n} = excluded.${n}`).join(", ");
    return `INSERT INTO profiles (${names.join(", ")}) VALUES (${names.map(n => q(cols[n])).join(", ")}) ` +
      `ON CONFLICT(id) DO UPDATE SET ${updates}, updated_at = datetime('now') WHERE profiles.status = 'active' AND profiles.source = '${source}';`;
  });
}
