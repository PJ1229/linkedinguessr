#!/usr/bin/env node
// Writes a JS file for the Cloudflare MCP execute tool that upserts the verified public figures into prod D1.
// Public data only (safe to keep), unlike the connections seed.
import { writeFileSync } from "node:fs";
import { figuresSql, loadFigures } from "./figures-sql.mjs";
const figs = loadFigures();
const DB_ID = process.env.LG_D1_ID || "12a333bf-0f4d-4a65-a28f-ceef4623e0b9", ACCOUNT = process.env.CF_ACCOUNT_ID || "be843dda3784308eefdbce97caf68a7a";
const sql = figuresSql(figs).join("\n");
const out = process.argv[2] || ".cf-stage/seed-figures.js";
writeFileSync(out, `async () => { await cloudflare.request({ method: 'POST', path: '/accounts/${ACCOUNT}/d1/database/${DB_ID}/query', body: { sql: ${JSON.stringify(sql)} } });
  const c = await cloudflare.request({ method: 'POST', path: '/accounts/${ACCOUNT}/d1/database/${DB_ID}/query', body: { sql: "SELECT count(*) n FROM public_figures WHERE status='active'" } }); return c.result[0].results; }`);
console.log(`wrote ${out} (${figs.length} figures)`);
