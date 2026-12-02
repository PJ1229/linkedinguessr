import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePaste, parsePdfLines, tidyDesc } from "../public/importer.js";

const NOW = new Date("2026-12-02T12:00:00Z");

test("paste: Experience + Education copied from LinkedIn become editable rows, earliest first", () => {
  const text = `Experience
Busser
Buddy's Pizza · Part-time
Jul 2022 - Aug 2024 · 2 yrs 2 mos
Plymouth, Michigan, United States · On-site
Upheld company standards and worked hard.
Communication and Customer Service
Software Engineering Intern
Acme Robotics
Jun 2025 - Aug 2025 · 3 mos
Built a fleet dashboard. Email me at me@example.com or call 734-555-0123.
Education
University of Michigan
Bachelor of Science - BS, Computer Science
Aug 2024 – May 2028`;
  const rows = parsePaste(text, NOW);
  assert.deepEqual(rows.map(r => [r.title, r.org]), [
    ["Busser", "Buddy's Pizza"],
    ["Bachelor of Science - BS, Computer Science", "University of Michigan"],
    ["Software Engineering Intern", "Acme Robotics"]]);
  assert.equal(rows[0].years, 2);
  assert.equal(rows[0].desc, "Upheld company standards and worked hard.");
  assert.equal(rows[2].desc, "Built a fleet dashboard.", "contact sentences are dropped whole");
});

test("paste: roles grouped under one company keep the company name", () => {
  const rows = parsePaste(`Experience
Google
2 yrs 3 mos
Software Engineer
Full-time
Mar 2025 - Present · 1 yr 9 mos
Mountain View, California, United States
Analyst
Full-time
Sep 2024 - Mar 2025 · 7 mos`, NOW);
  assert.deepEqual(rows.map(r => [r.title, r.org]), [["Analyst", "Google"], ["Software Engineer", "Google"]]);
});

test("pdf: lines from LinkedIn's Save to PDF layout (company / title / dates / location / description, group headings, education)", () => {
  const rows = parsePdfLines(`Taylor Example
Experience
Cost of Trying
Freelance Filmmaker
January 2023 - Present (3 years 11 months)
Detroit, Michigan, United States
Shot and edited short films.
Managed a small crew.
Google
6 years 2 months
Software Engineer
June 2019 - Present (6 years 6 months)
Mountain View, California
Built things.
Education
University of Michigan
Bachelor of Science, Computer Science · (2020 - 2024)`.split("\n"), NOW);
  assert.deepEqual(rows.map(r => [r.title, r.org]), [["Software Engineer", "Google"], ["Bachelor of Science, Computer Science", "University of Michigan"], ["Freelance Filmmaker", "Cost of Trying"]]);
  assert.equal(rows[2].desc, "Shot and edited short films. Managed a small crew.");
  assert.equal(rows[2].years, 4);
});

test("pdf/paste import keeps at most 6 steps (the most recent) and never throws on junk", () => {
  const many = Array.from({ length: 9 }, (_, i) => `Role ${i}\nOrg ${i}\nJan ${2010 + i} - Dec ${2010 + i} · 1 yr`).join("\n");
  const rows = parsePaste("Experience\n" + many, NOW);
  assert.equal(rows.length, 6); assert.equal(rows[5].title, "Role 8");
  for (const junk of ["", "hello", "Experience", "\n\n"]) { assert.deepEqual(parsePaste(junk, NOW), []); assert.deepEqual(parsePdfLines(junk.split("\n"), NOW), []); }
});

test("descriptions lose links, emails and phone sentences", () => {
  assert.equal(tidyDesc("Great job. Reach me at a@b.com. See https://x.com/me for more."), "Great job. See for more.");
});
