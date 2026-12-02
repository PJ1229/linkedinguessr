// Local dev only: apply migrations and load the clearly-marked dev fixtures into the LOCAL D1.
// Fixtures are only visible when the worker runs with ENVIRONMENT=dev and are never sent to production.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { seedSql } from "./seed-sql.mjs";
import { figuresSql } from "./figures-sql.mjs";

const fixtures = JSON.parse(readFileSync(new URL("../tests/fixtures/dev-profiles.json", import.meta.url)));
mkdirSync(".wrangler", { recursive: true });
writeFileSync(".wrangler/dev-fixtures.sql", [...seedSql(fixtures, "fixture"), ...figuresSql()].join("\n"));
const run = file => execFileSync("npx", ["wrangler", "d1", "execute", "linkedinguessr", "--local", "--file", file], { stdio: "inherit" });
run("migrations/0001_init.sql");
run("migrations/0002_names.sql");
run("migrations/0003_accounts.sql");
run("migrations/0004_public_figures.sql");
run("migrations/0005_funnel.sql");
run("migrations/0006_clubs.sql");
run("migrations/0007_claim.sql");
run("migrations/0008_scraper_usage.sql");
run("migrations/0009_streak_freeze.sql");
run(".wrangler/dev-fixtures.sql");
