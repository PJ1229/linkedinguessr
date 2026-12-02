import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePaste, parsePdfLines, pdfToLines, normalizeLine, tidyDesc } from "../public/importer.js";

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

const pairs = rows => rows.map(r => [r.title, r.org]);

test("pdf: several roles at one company, a role with no location or description, then another company", () => {
  const rows = parsePdfLines(`Taylor Example
Experience
Google
4 years 2 months
Staff Software Engineer
June 2023 - Present (3 years 6 months)
Mountain View, California, United States
Led the ranking team and shipped a new index.
Software Engineer
June 2022 - June 2023 (1 year 1 month)
Software Engineering Intern
May 2021 - August 2021 (4 months)
Acme Robotics
Hardware Engineer
January 2020 - December 2020 (1 year)
Ann Arbor, Michigan
Built a fleet dashboard.
Education
University of Michigan
Bachelor of Science, Computer Science · (2018 - 2022)`.split("\n"), NOW);
  assert.deepEqual(pairs(rows), [["Bachelor of Science, Computer Science", "University of Michigan"], ["Hardware Engineer", "Acme Robotics"], ["Software Engineering Intern", "Google"], ["Software Engineer", "Google"], ["Staff Software Engineer", "Google"]]);
  assert.equal(rows[4].desc, "Led the ranking team and shipped a new index.");
  assert.equal(rows[1].desc, "Built a fleet dashboard.");
});

test("pdf: sidebar sections (Top Skills, Languages, Certifications) and page footers never become steps", () => {
  const rows = parsePdfLines(`Top Skills
Python
Languages
English (Native or Bilingual)
Experience
Cost of Trying
Founder
March 2022 - Present (4 years 9 months)
Detroit, Michigan
Page 1 of 2
Honors-Awards
Dean's List
Top Skills
Python
Page 2 of 2
Education
University of Michigan
Film, Television, and Media · (2022 - 2026)
Languages
Spanish`.split("\n"), NOW);
  assert.deepEqual(pairs(rows), [["Film, Television, and Media", "University of Michigan"], ["Founder", "Cost of Trying"]]);
  assert.equal(rows[1].desc, undefined);
});

test("pdf: Spanish, German, French and Japanese profiles parse the same way", () => {
  const es = parsePdfLines(`Experiencia
Cost of Trying
Cineasta
enero de 2023 - actualidad (3 años 11 meses)
Detroit, Míchigan
Educación
Universidad de Míchigan
Licenciatura en Cine · (2022 - 2026)`.split("\n"), NOW);
  assert.deepEqual(pairs(es), [["Cineasta", "Cost of Trying"], ["Licenciatura en Cine", "Universidad de Míchigan"]].reverse());
  assert.equal(es.find(r => r.title === "Cineasta").years, 4);
  const de = parsePdfLines(`Berufserfahrung
Siemens
Softwareentwickler
Januar 2020 - Heute (6 Jahre 11 Monate)
München
Ausbildung
TU München
Informatik · (2016 - 2020)`.split("\n"), NOW);
  assert.deepEqual(pairs(de).map(x => x[0]).sort(), ["Informatik", "Softwareentwickler"]);
  const fr = parsePaste(`Expérience
Développeur
Ubisoft
janvier 2021 - aujourd'hui (5 ans 11 mois)
Paris`, NOW);
  assert.deepEqual(pairs(fr), [["Développeur", "Ubisoft"]]);
  const ja = parsePdfLines(`経歴
Sony
エンジニア
2019年4月 - 現在 (7年8か月)
東京`.split("\n"), NOW);
  assert.deepEqual(pairs(ja), [["エンジニア", "Sony"]]);
  assert.equal(normalizeLine("agosto de 2019 - mayo de 2021 (1 año 9 meses)"), "Aug 2019 - May 2021 (1 years 9 months)");
});

test("pdfToLines: multi-page file, sidebar dropped by position, later pages without an Experience heading, footers removed", async () => {
  const it = (s, x, y) => ({ str: s, transform: [1, 0, 0, 1, x, y] });
  const pages = [
    [it("Contact", 30, 700), it("Top Skills", 30, 600), it("Python", 30, 580), it("Languages", 30, 500), it("Taylor Example", 200, 750), it("Experience", 200, 700), it("Cost of Trying", 200, 680), it("Founder", 200, 660), it("March 2022 - Present", 200, 640), it("(4 years 9 months)", 330, 640), it("Page 1 of 2", 300, 20)],
    [it("Honors-Awards", 30, 700), it("Dean's List", 30, 680), it("Acme Robotics", 200, 700), it("Intern", 200, 680), it("May 2021 - August 2021 (4 months)", 200, 660), it("Page 2 of 2", 300, 20)]
  ];
  const lib = { getDocument: () => ({ promise: Promise.resolve({ numPages: 2, getPage: async n => ({ getTextContent: async () => ({ items: pages[n - 1] }) }) }) }) };
  const lines = await pdfToLines({ arrayBuffer: async () => new ArrayBuffer(0) }, lib);
  assert.ok(!lines.some(l => /Python|Languages|Contact|Honors|Dean|Page/.test(l)), lines.join(" | "));
  const rows = parsePdfLines(lines, NOW);
  assert.deepEqual(pairs(rows), [["Intern", "Acme Robotics"], ["Founder", "Cost of Trying"]]);
});

test("paste: section headings after Experience (Top Skills, Languages) end the section", () => {
  const rows = parsePaste(`Experience
Barista
Cafe Nero · Part-time
Jan 2023 - Present · 3 yrs 11 mos
Top Skills
Teamwork
Languages
Spanish`, NOW);
  assert.deepEqual(pairs(rows), [["Barista", "Cafe Nero"]]);
});

test("dates are kept as printed: ranges, same-year ranges, Present, school years", () => {
  const pdf = parsePdfLines(`Experience
Google
Software Engineering Intern
May 2024 - August 2024 (4 months)
Mountain View
Acme
Founder
January 2022 - Present (4 years 11 months)
Education
University of Michigan
Bachelor of Science, Computer Engineering · (2021 - 2025)`.split("\n"), NOW);
  assert.deepEqual(pdf.map(r => r.when).sort(), ["2021 – 2025", "Jan 2022 – Present", "May – Aug 2024"]);
  const paste = parsePaste(`Experience
Busser
Buddy's Pizza · Part-time
Jul 2022 - Aug 2024 · 2 yrs 2 mos
Education
University of Michigan
Bachelor of Science - BS, Computer Science
Aug 2024 – May 2028`, NOW);
  assert.deepEqual(paste.map(r => r.when), ["Jul 2022 – Aug 2024", "Aug 2024 – May 2028"]);
});

test("fmtYears: under a year (including 0 from a short stint) reads <1 yr; numbers are untouched", async () => {
  const { fmtYears } = await import("../public/importer.js");
  assert.equal(fmtYears(0), "<1 yr");
  assert.equal(fmtYears(0.5), "<1 yr");
  assert.equal(fmtYears(1), "1 yr");
  assert.equal(fmtYears(1.5), "1.5 yrs");
  assert.equal(fmtYears(4), "4 yrs");
  assert.equal(fmtYears("2"), "2 yrs");
  assert.equal(fmtYears(null), "");
  assert.equal(fmtYears(undefined), "");
  assert.equal(fmtYears(NaN), "");
  assert.equal(fmtYears(""), "");
});

test("yearsFromWhen: years are derived from the printed date range, null when there is nothing to read", async () => {
  const { yearsFromWhen } = await import("../public/importer.js");
  const now = new Date("2026-12-02T12:00:00Z");
  assert.equal(yearsFromWhen("Sep 2024 – Present", now), 2.5);
  assert.equal(yearsFromWhen("Jan 2023 – Present", now), 4);
  assert.equal(yearsFromWhen("2021 – 2025", now), 4);
  assert.equal(yearsFromWhen("Jun – Aug 2024", now), 0);
  assert.equal(yearsFromWhen("Jun 2021 – Aug 2021", now), 0);
  assert.equal(yearsFromWhen("2020", now), 0);
  assert.equal(yearsFromWhen("Spring", now), null);
  assert.equal(yearsFromWhen("", now), null);
  assert.equal(yearsFromWhen(undefined, now), null);
});

test("clueBadge: dates when the clue has them, otherwise the years (never blank for rows with years)", async () => {
  const { clueBadge } = await import("../public/importer.js");
  assert.equal(clueBadge({ when: "Sep 2024 – Present", years: 2.5 }), "Sep 2024 – Present");
  assert.equal(clueBadge({ years: 4 }), "4 yrs");
  assert.equal(clueBadge({ years: 0 }), "<1 yr");
  assert.equal(clueBadge({ when: "", years: 1 }), "1 yr");
  assert.equal(clueBadge({}), "");
});
