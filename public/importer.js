// Client-side import of a LinkedIn profile into career-step rows. Nothing here talks to a server:
// a "Save to PDF" file or pasted text is parsed in the browser, the player edits the rows, and only the rows they confirm are saved.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const M = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const DATE = new RegExp(`^((?:${M} )?\\d{4})(?: [-–] ((?:${M} )?\\d{4}|Present))?(?: [·(] ?(.+?)\\)?)?$`);
const DUR = /^\d+ (?:yrs?|years?|mos?|months?)(?: \d+ (?:mos?|months?))?$/;
const TYPE = /^(Full-time|Part-time|Internship|Contract|Freelance|Seasonal|Self-employed|Apprenticeship|Temporary)$/;
const TYPEDUR = /^(Full-time|Part-time|Internship|Contract|Freelance|Seasonal|Self-employed|Apprenticeship|Temporary) · \d/;
const LOC = /(, United States|Area$|· On-site|· Hybrid|· Remote|^Remote$|^Hybrid$|^On-site$| Metropolitan| Region)/;
const SKILLS = /(^Skills:|\+\d+ skills?$|^Show (more|less|all)|^…see more|^Skills \(\d+\))/i;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/, PHONE = /\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/;

const isDate = l => !!l && DATE.test(l) && (/ [-–] /.test(l) || / · /.test(l) || new RegExp(`^(?:${M} )?\\d{4}$`).test(l)) && /\d{4}/.test(l);
const ym = s => { if (!s) return null; const m = s.match(new RegExp(`^(?:(${M}) )?(\\d{4})$`)); return m ? { y: +m[2], m: m[1] ? MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) : null } : null; };
const key = d => d ? d.y * 12 + (d.m ?? 0) : 0;

function yearsBetween(a, b, now = new Date()) {
  const s = ym(a); if (!s) return 0;
  const e = b && b !== "Present" ? ym(b) : { y: now.getUTCFullYear(), m: now.getUTCMonth() };
  if (!e) return 0;
  const months = (e.y * 12 + (e.m ?? (s.m == null ? 0 : s.m))) - (s.y * 12 + (s.m ?? 0));
  return Math.max(0, Math.min(50, Math.round(Math.max(0, months) / 6) / 2));
}

// Contact details never go in a clue: drop any sentence that holds one, links and handles are removed too.
export function tidyDesc(text) {
  const out = String(text || "").split("\n").map(line => line.split(/(?<=[.!?])\s+/).filter(x => !EMAIL.test(x) && !PHONE.test(x)).join(" ")
    .replace(/https?:\/\/\S+|www\.\S+|\b[\w-]+\.(?:com|org|net|io|co)\b\S*/gi, "").replace(/[ \t]{2,}/g, " ").trim()).filter(Boolean).join("\n");
  return out.slice(0, 1000);
}

const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const finish = rows => {
  const clean = rows.filter(r => r.title).map(r => ({ title: clip(r.title, 150), org: clip(r.org, 120), years: r.years ?? 0, desc: tidyDesc(r.desc), sort: r.sort || 0 }));
  clean.sort((a, b) => a.sort - b.sort);
  return clean.slice(-6).map(({ sort, ...r }) => ({ ...r, ...(r.org ? {} : { org: undefined }), ...(r.desc ? {} : { desc: undefined }) }));
};

function entryStart(L, j) {
  const n = L.length;
  if (j + 1 < n && (isDate(L[j + 1]) || DUR.test(L[j + 1]) || TYPEDUR.test(L[j + 1]))) return true;
  if (j + 2 < n && isDate(L[j + 2]) && !isDate(L[j + 1]) && L[j + 1].length < 120) return true;
  return false;
}

// Paste: the Experience (and optionally Education) section copied from the LinkedIn website.
export function parsePaste(text, now = new Date()) {
  const all = String(text || "").replace(/\r/g, "").split("\n").map(l => l.trim()).filter(Boolean);
  const ei = all.findIndex(l => /^Education$/i.test(l));
  const xi = all.findIndex(l => /^Experience$/i.test(l));
  const expL = (ei > xi && ei >= 0 ? all.slice(0, ei) : all).filter(l => !/^Experience$/i.test(l));
  const eduL = ei >= 0 ? all.slice(ei + 1) : [];
  const rows = [];
  let group = null;
  expL.forEach((l, i) => {
    if (!isDate(l) || !/ [-–] | · /.test(l) && !/^\d{4}$/.test(l)) {
      if (i + 1 < expL.length && DUR.test(expL[i + 1]) && !isDate(l)) group = l;
      return;
    }
    const m = l.match(DATE); const start = m[1], end = m[2] || start;
    const p1 = expL[i - 1] || "", p2 = expL[i - 2] || "";
    const junk2 = x => !x || DUR.test(x) || isDate(x) || /United States/.test(x) || /(On-site|Hybrid|Remote)$/.test(x) || x.startsWith("Skills") || x.length > 90 || x.endsWith(".") || /\+\d+ skills?|and \+\d/.test(x) || x.startsWith("–");
    let title, org;
    if (TYPE.test(p1)) { title = p2; org = group || ""; }
    else if (p1.includes(" · ")) { org = p1.split(" · ")[0]; title = p2; group = null; }
    else if (group && junk2(p2)) { title = p1; org = group; }
    else { org = p1; title = p2; group = null; }
    // description: sentence-like lines after the date until the next entry
    const d = []; let j = i + 1;
    while (j < expL.length && !entryStart(expL, j)) {
      const t = expL[j++];
      if (LOC.test(t) && t.length < 90) continue;
      if (SKILLS.test(t) || /^Skills\b/.test(t)) continue;
      if (/[.!;)]$/.test(t) || t.length >= 60 || /^[•·\-*]/.test(t)) d.push(t.replace(/^[•·\-*]\s*/, ""));
    }
    rows.push({ title, org, years: yearsBetween(start, end, now), desc: d.join("\n"), sort: key(ym(start)) });
  });
  // Education (optional): School / Degree / dates
  let buf = [];
  for (const l of eduL) {
    if (isDate(l) && /\d{4}/.test(l)) {
      const b = buf.filter(x => !/(\+\d+ skills?|^Grade:|^Activities|^Skills)/.test(x) && x.length < 120);
      const school = b.length >= 2 ? b[b.length - 2] : b[b.length - 1] || "", degree = b.length >= 2 ? b[b.length - 1] : "";
      const m = l.match(DATE);
      if (school) rows.push({ title: degree || school, org: degree ? school : "", years: yearsBetween(m[1], m[2] || m[1], now), desc: "", sort: key(ym(m[1])) });
      buf = [];
    } else buf.push(l);
  }
  return finish(rows);
}

// PDF: lines of the main column of LinkedIn's "Save to PDF" file (layout: Experience / Company / Title / dates (duration) / location / description).
export function parsePdfLines(lines, now = new Date()) {
  const L = lines.map(l => String(l).replace(/\s+/g, " ").trim()).filter(Boolean);
  const xi = L.findIndex(l => /^Experience$/i.test(l)), ei = L.findIndex((l, i) => i > xi && /^Education$/i.test(l));
  const exp = xi >= 0 ? L.slice(xi + 1, ei > xi ? ei : undefined) : [];
  const edu = ei >= 0 ? L.slice(ei + 1) : [];
  const D = new RegExp(`^((?:${M} )?\\d{4}) [-–] ((?:${M} )?\\d{4}|Present)(?: \\((.+)\\))?$`);
  const rows = []; const starts = [];
  exp.forEach((l, i) => { if (D.test(l)) starts.push(i); });
  starts.forEach((i, k) => {
    const m = exp[i].match(D);
    const title = exp[i - 1] || "";
    let org = exp[i - 2] || "";
    if (DUR.test(org) || /^\d+ (?:years?|months?)/.test(org)) org = exp[i - 3] || ""; // role inside a company group
    let end = k + 1 < starts.length ? starts[k + 1] - 2 : exp.length; // next entry's company + title lines
    if (k + 1 < starts.length && (DUR.test(exp[starts[k + 1] - 2]) || /^\d+ (?:years?|months?)/.test(exp[starts[k + 1] - 2]))) end = starts[k + 1] - 3;
    let desc = exp.slice(i + 1, Math.max(i + 1, end));
    if (desc.length && (/,/.test(desc[0]) && desc[0].length < 70 || /^(Remote|Hybrid|On-site)/.test(desc[0]))) desc = desc.slice(1); // location line
    rows.push({ title, org, years: yearsBetween(m[1], m[2], now), desc: desc.join(" ").replace(/\s{2,}/g, " "), sort: key(ym(m[1])) });
  });
  for (let i = 0; i + 1 < edu.length; i++) {
    const m = edu[i + 1].match(/^(.*?)\s*·\s*\((\d{4})\s*[-–]\s*(\d{4}|Present)\)$/) || edu[i + 1].match(/^(.*?)\s*\((\d{4})\s*[-–]\s*(\d{4}|Present)\)$/);
    if (m && !/\(\d{4}/.test(edu[i])) {
      rows.push({ title: m[1] || edu[i], org: m[1] ? edu[i] : "", years: yearsBetween(m[2], m[3], now), desc: "", sort: key(ym(m[2])) });
      i++;
    }
  }
  return finish(rows);
}

// Read a PDF in the browser (pdf.js is loaded on demand from our own origin; the file is never uploaded).
export async function pdfToLines(file, lib = null) {
  const pdfjs = lib || await import("/vendor/pdf.min.mjs");
  if (!lib) pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true, useWorkerFetch: false }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    pages.push(tc.items.filter(it => it.str && it.str.trim()).map(it => ({ s: it.str, x: it.transform[4], y: Math.round(it.transform[5]) })));
  }
  const exp = pages.flat().find(it => /^Experience$/.test(it.s.trim()));
  const mainX = exp ? exp.x - 4 : 0; // drop the sidebar (contact, skills, languages)
  const lines = [];
  for (const items of pages) {
    const rows = new Map();
    for (const it of items) if (it.x >= mainX) { const k = [...rows.keys()].find(y => Math.abs(y - it.y) <= 2) ?? it.y; rows.set(k, [...(rows.get(k) || []), it]); }
    for (const y of [...rows.keys()].sort((a, b) => b - a)) lines.push(rows.get(y).sort((a, b) => a.x - b.x).map(i => i.s).join(" ").replace(/\s{2,}/g, " ").trim());
  }
  return lines;
}
