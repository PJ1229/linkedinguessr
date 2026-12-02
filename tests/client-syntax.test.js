import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The client has no build-time type check: make sure every browser module at least parses (a stray paren once shipped past the other tests).
test("browser modules parse", () => {
  const dir = mkdtempSync(join(tmpdir(), "lg-"));
  for (const f of ["app.js", "importer.js", "growth.js", "streak.js"]) {
    cpSync(new URL(`../public/${f}`, import.meta.url), join(dir, f.replace(/\.js$/, ".mjs")));
    assert.doesNotThrow(() => execFileSync(process.execPath, ["--check", join(dir, f.replace(/\.js$/, ".mjs"))], { stdio: "pipe" }), f);
  }
});
