#!/usr/bin/env node
// Print SQL for common admin jobs. Run it with the Cloudflare MCP execute tool
// (POST /accounts/<acct>/d1/database/<db>/query { sql }) or `npx wrangler d1 execute linkedinguessr --remote --command "<sql>"`.
const [cmd, id] = process.argv.slice(2);
const q = s => `'${String(s).replace(/'/g, "''")}'`;
const SQL = {
  "removals": "SELECT r.id, r.profile_id, p.display_name, p.source, r.note, r.contact, r.created_at FROM removal_requests r LEFT JOIN profiles p ON p.id = r.profile_id WHERE r.resolved_at IS NULL ORDER BY r.created_at;",
  // Remove for good: wipe personal data, keep a tombstone so a re-seed never brings the person back.
  "remove": id && `UPDATE profiles SET status = 'removed', display_name = 'removed', full_name = NULL, linkedin_url = NULL, clues = '[]', bio = '', tags = '[]', current_role = NULL, edit_token_hash = NULL, updated_at = datetime('now') WHERE id = ${q(id)};\nUPDATE removal_requests SET resolved_at = datetime('now'), resolution = 'removed' WHERE profile_id = ${q(id)} AND resolved_at IS NULL;`,
  "restore": id && `UPDATE profiles SET status = 'active', updated_at = datetime('now') WHERE id = ${q(id)} AND status = 'removal_requested';\nUPDATE removal_requests SET resolved_at = datetime('now'), resolution = 'restored' WHERE profile_id = ${q(id)} AND resolved_at IS NULL;`,
  "set-owner": id && `UPDATE profiles SET is_owner = 1 WHERE id = ${q(id)} AND source = 'signup';`,
  // Counts only: never selects names, emails or photos.
  "funnel": "SELECT count(*) AS signed_in, count(import_started_at) AS import_started, count(imported_at) AS imported, count(published_at) AS published, sum(import_method = 'pdf') AS via_pdf, sum(import_method = 'paste') AS via_paste, sum(import_method = 'hand') AS by_hand FROM accounts;",
  "signups": "SELECT (SELECT count(*) FROM accounts) AS signups, (SELECT count(*) FROM accounts a JOIN profiles p ON p.id = a.profile_id WHERE p.status = 'active') AS opted_in_playable, (SELECT count(*) FROM accounts WHERE created_at >= datetime('now','-1 day')) AS signups_last_24h, (SELECT count(*) FROM accounts WHERE streak > 0) AS with_streak;",
  "stats": "SELECT source, status, count(*) n FROM profiles GROUP BY source, status;"
};
if (!SQL[cmd]) { console.error("Usage: node scripts/admin-sql.mjs <removals|remove ID|restore ID|set-owner PROFILE_ID|stats|signups|funnel>"); process.exit(1); }
console.log(SQL[cmd]);
