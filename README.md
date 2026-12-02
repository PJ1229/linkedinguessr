# LinkedInGuessr

A GeoGuessr-style game about people. Each round shows someone's career path one clue at a time (earliest role first, then field, tags and a short bio) and you guess **who they are**. Fewer clues, more points.

**Live:** https://linkedinguessr.pages.dev

Not affiliated with LinkedIn. Nothing here scrapes LinkedIn.

## Consent first

- Every profile in the game is a real person who agreed to be in it: people who sign up on the site, and connections who gave the owner permission (the seed).
- During a round, players see each role's title, organization and description exactly as written on the person's profile (their own name is masked wherever it appears), plus years. The name, bio and optional LinkedIn link show after the guess.
- Every round result has an **"Is this you? Remove me"** link. The profile leaves the game immediately; the owner then removes it for good or restores it.
- Sign-ups get a private edit link to edit or delete their profile at any time.
- Real profile data never goes in this repo. The seed lives outside it (`/workspace/linkedinguessr-data/connections.json` on the build box) and is loaded straight into D1.
- `tests/fixtures/dev-profiles.json` holds clearly marked, made-up **dev fixtures** for local development and tests only. The worker never serves `source = 'fixture'` rows unless `ENVIRONMENT=dev`, and the build refuses to ship any file that looks like profile data.

## How it plays

- 5 rounds a game. Every round has one goal: **name the person**. Clues unlock one at a time: each career step (earliest first), then field, tags, and the bio last. A wrong guess unlocks the next clue. Type with autocomplete (full names; forgiving about case, accents, nicknames and typos; a bare first name needs a last initial when others share it), or pick from 4 full names for half the points. Names never appear in URLs or share text.
- Answer by **typing** (fuzzy matched: abbreviations like "sr swe", typos and synonyms count) or by **picking** one of four choices.
- **Scoring** follows GeoGuessr: up to **5,000 points** a round. Each extra clue costs `5000 / clues available`. Typed answers earn up to 100%, picked choices up to 50%. A stumped round scores 0.
- **Daily challenge:** the same 5 people for everyone each day (America/Detroit), with a device-local streak and a "beat X% of players" line.
- **Challenge a friend:** after a game, share a link (`/#/play?c=<random code>`) that replays the same 5 people. The code never contains a name.
- **Share card:** a Wordle-style grid, one row per round (🟨 per extra clue, then 🟩 typed, 🟦 picked, 🟥 stumped). No names.
- **Stumped stats:** the home page lists the people who stump the most players (3+ plays, real profiles only).
- **Niche bonus:** signed-up players earn ×1 for 1st connections, ×1.5 for 2nd and ×2 for 3rd+ or anyone outside their network. Logged-out players get base points.
- **Connection degree** comes from an invite graph. Every sign-up gets an invite link; whoever joins through it is a 1st-degree connection. Seeded connections are 1st-degree to the owner's profile (see "Owner" below). Degrees are a breadth-first search over those edges.
- A round result screen with an animated points bar, then a final summary with a per-round breakdown and a share card (image + emoji text).

## Stack

- **Cloudflare Pages** (free tier), direct upload, no Git connection.
- **Pages advanced-mode worker** (`src/worker.js` → `dist/_worker.js`) for `/api/*`; everything else is static (`public/`).
- **D1** (`linkedinguessr`, binding `DB`) for profiles, games, removal requests, rate limits, daily decks and results, challenges and per-profile stats.
- **Turnstile** on sign-up, plus per-network rate limits (hashed IP) and strict length limits.
- Vanilla JS + CSS, system font (SF Pro on Apple devices). No framework, one dev dependency (esbuild).

The repo has an old Vercel integration from the first scaffold; `vercel.json` turns off its Git deployments because the app now runs on Cloudflare. Disconnect the Vercel project if it is no longer needed.

## Run it locally

Needs Node 22.5+ (for `node:sqlite` in tests) and Wrangler (`npx wrangler`).

```bash
npm install
npm run check          # validate fixtures + unit/API tests + build
npm run dev            # build, load migrations + dev fixtures into LOCAL D1, serve on http://localhost:8788
```

`npm run dev` sets `ENVIRONMENT=dev`, which is the only way fixtures are visible.

## Data schema

One JSON array. Same shape as PJ's original spec, with optional extras:

```jsonc
{
  "id": "fx-001",                       // required, like fx-###
  "displayName": "Maya R.",             // required; first name + last initial (sign-ups must use this form)
  "fullName": "Maya Rodriguez",         // optional, seed only: shown at the reveal instead of displayName
  "linkedinUrl": "https://www.linkedin.com/in/maya-r", // optional; shown as a button at the reveal
  "clues": [                            // 3–6 steps, earliest first, order = 1..n
    { "order": 1, "title": "Line Cook", "org": "Dev Diner", "desc": "Optional, verbatim description.", "orgType": "restaurant", "years": 3 },
    { "order": 2, "title": "Data Science Bootcamp Student", "orgType": "coding bootcamp", "years": 1 },
    { "order": 3, "title": "Data Scientist", "orgType": "tech startup", "years": 2 }
  ],
  "bio": "Short, no links (≤280 chars)",
  "tags": ["food", "data"],             // ≤8 lowercase words
  "field": "Engineering & Tech",        // optional; else derived from tags. One of src/lib/taxonomy.js FIELDS
  "currentRole": "Data Scientist",      // optional; defaults to the last clue's title
  "seniority": "mid",                   // optional: student | early | mid | late
  "pivot": true                         // optional: surprising career change
}
```

`title`, `org` and `desc` are shown verbatim. `orgType` is hidden metadata only (default `other`), never shown on a card. Links, over-long text and abuse are still rejected; contact details and the person's own name are scrubbed from `desc` and `org` when a round is served.

### Validate a seed

```bash
npm run validate                                   # /workspace/linkedinguessr-data/connections.json
node scripts/validate-seed.mjs path/to/file.json   # any file
```

It prints the field mix, seniority mix, pivot share and clue counts, and fails on schema errors, duplicates, fixtures in the seed, or links in an org name.

## Dailies

- **Global Daily** (the home page's yellow button): 5 well-known public tech figures, the same for everyone each day (seeded shuffle of the day, America/Detroit). Data is `data/public-figures.json`, built by `node scripts/verify-figures.mjs`, which fetches each person's English Wikipedia article and refuses to write the file unless every organization and date claim appears in it. Each figure carries its source URL (shown on the reveal). Load into prod D1 with `node scripts/seed-figures.mjs` and the MCP `execute` tool (public data, safe to keep).
- **Local Daily**: people who list the same school (normalised: "University of Michigan - Ann Arbor" and "UMich" match), then public figures from that school, then other figures, with a note when topped up. Signed-in players default to their own school; guests pick one.
- Dailies have no niche multiplier, so scores compare fairly. Only the Global Daily extends the streak.

## Sign in with LinkedIn (optional, off by default)

OIDC (`openid profile email` only). Signed-in players get a deck built from their invite circle (1st/2nd/3rd degree, with the niche multipliers), filled from the public pool. Guest play always works. The feature stays off until `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` exist as Pages secrets. See [docs/linkedin-login-setup.md](docs/linkedin-login-setup.md). Migration `0003_accounts.sql` adds `accounts` and `sessions`. Nothing is scraped and no unofficial LinkedIn API is used.

## LinkedIn data rule (Dec 2 2026)

LinkedIn restricted the owner's account for excessive profile access, so:

- **No LinkedIn collection of any kind** (browser, scraper, API, scheduled job) without the owner's fresh, explicit OK for that pull. An old OK does not carry over. That covers club members, overlap targets and any cron.
- **Never the owner's session**, and no second or burner account.
- **The one exception (owner OK'd Dec 2 2026): opt-in self-import.** Apify (harvestapi) may fetch **only the signed-in player's own public profile**, after that player taps "Add me to the game" under copy that says so. One fetch per account (a re-fetch only on the player's own "Fetch again" tap, once a day, 3 ever), monthly spend cap $9.50 of the $10 budget with a soft daily cap, then PDF/paste fallback. It is behind `SCRAPER_API_KEY` **and** `SCRAPER_ENABLED=1`, off by default.
- Anything else through Apify (`scripts/apify-collect.mjs`) needs the owner's fresh OK and is capped at ~10 profiles a day. The script refuses to run unless `LINKEDIN_PULL_OK` is set to today's date.
- Otherwise the game uses only profiles already collected plus data players submit themselves (their own LinkedIn PDF export or pasted text). Sign-in with LinkedIn only reads the player's own OIDC name; "Is this you?" matches that against the existing pool.

## Deploy

Direct upload through the Cloudflare API (the same stage → upload → deploy pattern as Job Stats). Account `be843dda3784308eefdbce97caf68a7a`, project `linkedinguessr`.

1. `scripts/deploy.sh stage` builds `dist/` and hashes the assets.
2. With the Cloudflare MCP `execute` tool, `GET /accounts/<acct>/pages/projects/linkedinguessr/upload-token` and write the result to a file.
3. `CF_PAGES_UPLOAD_JWT_FILE=<file> scripts/deploy.sh upload`, then delete the file.
4. `scripts/deploy.sh deploy-js main` (or `preview`) writes `.cf-stage/deploy-main.js`; run it with the MCP `execute` tool (`code: "$file:<path>"`). Every deployment must include `_worker.js` and `_routes.json` (the script always does).
5. Check `curl https://linkedinguessr.pages.dev/api/config`.

Project settings (already set, both environments): D1 binding `DB → linkedinguessr (12a333bf-0f4d-4a65-a28f-ceef4623e0b9)`, secrets `RATE_SALT`, `TURNSTILE_SECRET`, and `TURNSTILE_SITE_KEY`. Preview and production share the one D1 database. No secrets live in this repo.

Schema changes: add a file under `migrations/` and run it with the D1 query API (or `npx wrangler d1 execute linkedinguessr --remote --file ...`). Migrations so far: `0001_init.sql`, `0002_names.sql` (additive, safe to apply before deploying the code that uses it).

## Loading the real seed

```bash
node scripts/seed-d1.mjs                 # validates, then writes /workspace/linkedinguessr-data/seed-d1.js
```

Run that file with the MCP `execute` tool, then delete it. Upserts never bring back anyone who was removed or has a pending removal request.

## Admin

`node scripts/admin-sql.mjs <command>` prints the SQL to run against D1: (`signups` prints counts only: total sign-ins and how many opted in as a playable profile; never names or emails.)

- `removals`: open removal requests
- `removal-summary` (pending, new in 24h, total, oldest wait in hours), `removal-daily` (per-day counts, ET) and `removal-pending` (ids and display names only, no notes or contact details): what the owner's bot polls to notify about removal requests. A request already hides the profile immediately.
- `remove <id>`: remove for good (wipes the data, keeps a tombstone so a re-seed skips them)
- `restore <id>`: put a profile back after a mistaken request
- `set-owner <profileId>`: mark the owner's sign-up so seeded connections count as their 1st-degree connections
- `stats`: counts by source and status

## Tests

`npm test` runs unit tests (fuzzy matching, scoring, graph, validation) and API tests that drive the real worker against an in-memory SQLite stand-in for D1: a full game, sign-ups with invite chains and degree multipliers, removal requests, edits, deletion, rate limits and the cross-origin guard.

## License

MIT. See [LICENSE](LICENSE).

## Daily composition, signal and the drip-seed
- **Signal** (`src/lib/signal.js`): 0–100 from the career steps only (big tech / notable startups +30, top internship there +10, research lab +10, real founder role +15, tech titles up to +15, engineering/CS degree +15). Public figures use fixed fame tiers.
- **Daily mix**: ~3 popular + 1 mid + 1 niche, easiest first. **Niche bonus** on every daily round = `1 + clamp((70 − popularity) / 70, 0, 1)`, rounded to 0.1 (×1.0 for well-known, up to ×2.0). Tech Local dailies use the signal score; other fields rank inside their own pool (top ×1.0, bottom ×2.0). Bonuses are stored with the deck, so everyone gets the same ones.
- **Local Daily** = same school AND same field (tech, film/creative, business, health, sports, education, public service). Detected from your profile; guests pick (default UMich + tech). Decks are cached per (school, field, day).
- **Drip-seed**: `node scripts/seed-next.mjs --limit 20` writes `/workspace/linkedinguessr-data/seed-next.js`; run it with the Cloudflare MCP `execute` tool, then delete it. Order: UMich → tech → signal → id. It only inserts ids D1 has never seen (removed people are never revived).
