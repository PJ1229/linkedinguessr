// Build dist/: static assets from public/ plus the bundled _worker.js and _routes.json.
// Never copies data/, tests/fixtures or any seed file. Real profiles live only in D1.
import { build } from "esbuild";
import { cpSync, rmSync, mkdirSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, "public"), dist, { recursive: true });
await build({
  entryPoints: [join(root, "src/worker.js")], bundle: true, format: "esm", target: "es2022",
  outfile: join(dist, "_worker.js"), minify: false, legalComments: "none"
});
// pdf.js for the optional LinkedIn "Save to PDF" import: copied from node_modules, served from our own origin, loaded only on demand.
mkdirSync(join(dist, "vendor"), { recursive: true });
for (const f of ["pdf.min.mjs", "pdf.worker.min.mjs"]) cpSync(join(root, "node_modules/pdfjs-dist/build", f), join(dist, "vendor", f));
writeFileSync(join(dist, "_routes.json"), JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }));

// Guard: nothing that looks like profile data may ship as a static asset.
const walk = d => readdirSync(d).flatMap(f => statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]);
for (const f of walk(dist)) {
  if (/connections|profiles|fixture|seed/i.test(f.slice(dist.length))) throw new Error(`refusing to ship ${f}`);
}
console.log("built dist/:", walk(dist).map(f => f.slice(dist.length + 1)).join(", "));
