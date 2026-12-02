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


// ---- other languages and page furniture -------------------------------------------------------
// LinkedIn writes the PDF in the member's language. Everything is normalised to the English forms the parsers expect
// (month names, "present", duration units, section headings) before parsing; unknown languages simply fall through unchanged.
const MONTH_WORDS = {
  jan: ["enero", "janvier", "januar", "janeiro", "gennaio", "januari", "janv", "ene", "jän"], feb: ["febrero", "février", "fevrier", "februar", "fevereiro", "febbraio", "februari", "févr", "fevr", "fev"],
  mar: ["marzo", "mars", "märz", "marz", "março", "marco", "maart", "mär"], apr: ["abril", "avril", "aprile", "avr", "abr"], may: ["mayo", "mai", "maio", "maggio", "mei", "mag"],
  jun: ["junio", "juin", "juni", "junho", "giugno"], jul: ["julio", "juillet", "juli", "julho", "luglio"], aug: ["agosto", "août", "aout", "ago"],
  sep: ["septiembre", "setiembre", "septembre", "setembro", "settembre", "sept", "set"], oct: ["octubre", "octobre", "oktober", "outubro", "ottobre", "okt", "out", "ott"],
  nov: ["noviembre", "novembre", "novembro", "nov"], dec: ["diciembre", "décembre", "decembre", "dezember", "dezembro", "dicembre", "déc", "dez", "dic", "dic"]
};
const MONTH_MAP = new Map(Object.entries(MONTH_WORDS).flatMap(([en, xs]) => xs.map(x => [x, en[0].toUpperCase() + en.slice(1)])));
const MONTH_RE = new RegExp(`\\b(${[...MONTH_MAP.keys()].sort((a, b) => b.length - a.length).join("|")})\\.?(?= (?:de |del |of )?\\d{4})`, "gi");
const PRESENT_RE = /\b(actualidad|actualmente|presente|présent|present|aujourd'hui|actuel|heute|heute|gegenwart|oggi|attuale|heden|nu|atualmente|atualidade)\b/i;
const UNITS = [[/\b(años?|anos?|ans?|jahre?n?|anni|anno|jaar|jaren)\b/gi, "years"], [/\b(meses|mes|mois|monate?n?|mesi|mese|maanden|maand)\b/gi, "months"]];
const SECTION_NAMES = {
  Experience: /^(experience|expérience|experiencia|experiência|berufserfahrung|erfahrung|esperienza|ervaring|工作经历|工作經歷|经历|経歴|職歴|경력)$/i,
  Education: /^(education|formation|formación|educación|educacion|ausbildung|bildung|istruzione|formazione|educação|educacao|formação académica|formação|opleiding|教育经历|教育背景|教育|学歴|학력)$/i,
  Other: /^(top skills|skills|languages|idiomas|langues|sprachen|lingue|talen|certifications|licenses & certifications|honors-awards|honors & awards|publications|projects|volunteer experience|courses|patents|organizations|test scores|recommendations|contact|summary|resumen|résumé|zusammenfassung|riepilogo|principais competências|compétences principales|principales aptitudes|wichtigste kenntnisse|competenze principali|belangrijkste vaardigheden)$/i
};
export function sectionOf(line) {
  const t = String(line || "").trim().replace(/[:：]$/, "");
  for (const [k, re] of Object.entries(SECTION_NAMES)) if (re.test(t)) return k;
  return null;
}
const PAGE_FOOTER = /^(page|seite|página|pagina|pág\.?|p\.)\s*\d+\s*(of|de|di|von|sur|van|\/)\s*\d+$|^\d+\s*\/\s*\d+$|^第\s*\d+\s*页/i;
export function normalizeLine(raw) {
  let l = String(raw || "").replace(/[\u00a0\u2009\u202f]/g, " ").replace(/[‒–—―]/g, "–").replace(/\s+/g, " ").trim();
  // CJK dates: 2020年1月 / 2020년 1월
  l = l.replace(/(\d{4})\s*[年년]\s*(\d{1,2})\s*[月월]/g, (_, y, m) => `${MONTHS[Math.min(12, Math.max(1, +m)) - 1][0].toUpperCase()}${MONTHS[Math.min(12, Math.max(1, +m)) - 1].slice(1)} ${y}`);
  l = l.replace(/(\d{4})\s*[年년]/g, "$1").replace(/(?:現在|现在|至今|현재)/g, "Present");
  l = l.replace(MONTH_RE, (_, w) => MONTH_MAP.get(w.toLowerCase().replace(/\.$/, "")) || w).replace(/\b(?:de|del|of) (?=\d{4})/gi, "");
  if (/\d{4}/.test(l) && / [-–] /.test(l)) {
    l = l.replace(PRESENT_RE, "Present");
    l = l.replace(/\((.*)\)\s*$/, (m, inner) => `(${UNITS.reduce((a, [re, to]) => a.replace(re, to), inner)})`);
  } else if (/^\d+\s+\S+(?:\s+\d+\s+\S+)?$/.test(l)) l = UNITS.reduce((a, [re, to]) => a.replace(re, to), l);
  const sec = sectionOf(l);
  return sec === "Experience" || sec === "Education" ? sec : l;
}
const isFooter = l => PAGE_FOOTER.test(l);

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

// Dates as printed on the profile, with months shortened: "Jun – Aug 2024", "Jan 2023 – Present", "2021 – 2025".
const short = d => String(d || "").replace(new RegExp(`^(${M})\\b`), m => m.slice(0, 3));
export function fmtWhen(a, b) {
  const s = short(a), e = b === "Present" ? "Present" : short(b);
  if (!s) return "";
  if (!e || e === s) return s;
  const ms = s.match(/^([A-Z][a-z]{2}) (\d{4})$/), me = e.match(/^([A-Z][a-z]{2}) (\d{4})$/);
  if (ms && me && ms[2] === me[2]) return `${ms[1]} – ${me[1]} ${ms[2]}`;
  return `${s} – ${e}`;
}
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const finish = rows => {
  const clean = rows.filter(r => r.title).map(r => ({ title: clip(r.title, 150), org: clip(r.org, 120), years: r.years ?? 0, ...(r.when ? { when: clip(r.when, 40) } : {}), desc: tidyDesc(r.desc), sort: r.sort || 0 }));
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
  const all = String(text || "").replace(/\r/g, "").split("\n").map(normalizeLine).filter(l => l && !isFooter(l));
  const xi = all.findIndex(l => l === "Experience");
  // sections: Experience runs to the next heading (Education, Top Skills, Languages, ...); Education likewise
  const endOf = from => { const k = all.findIndex((l, i) => i > from && sectionOf(l)); return k < 0 ? all.length : k; };
  const ei = all.findIndex((l, i) => l === "Education" && i !== xi);
  const expL = xi >= 0 ? all.slice(xi + 1, endOf(xi)) : (ei >= 0 ? all.slice(0, ei) : all).filter(l => !sectionOf(l));
  const eduL = ei >= 0 ? all.slice(ei + 1, endOf(ei)) : [];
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
    rows.push({ title, org, years: yearsBetween(start, end, now), when: fmtWhen(start, m[2] || (/ [-–] /.test(l) ? "" : start)), desc: d.join("\n"), sort: key(ym(start)) });
  });
  // Education (optional): School / Degree / dates
  let buf = [];
  for (const l of eduL) {
    if (isDate(l) && /\d{4}/.test(l)) {
      const b = buf.filter(x => !/(\+\d+ skills?|^Grade:|^Activities|^Skills)/.test(x) && x.length < 120);
      const school = b.length >= 2 ? b[b.length - 2] : b[b.length - 1] || "", degree = b.length >= 2 ? b[b.length - 1] : "";
      const m = l.match(DATE);
      if (school) rows.push({ title: degree || school, org: degree ? school : "", years: yearsBetween(m[1], m[2] || m[1], now), when: fmtWhen(m[1], m[2] || m[1]), desc: "", sort: key(ym(m[1])) });
      buf = [];
    } else buf.push(l);
  }
  return finish(rows);
}

// PDF: lines of the main column of LinkedIn's "Save to PDF" file.
// Layout: Experience / Company / Title / dates (duration) / location / description. A company with several roles prints
// "Company / total duration / Title / dates / ... / Title / dates / ..." (no company line between its roles).
export function parsePdfLines(lines, now = new Date()) {
  const L = lines.map(normalizeLine).filter(l => l && !isFooter(l));
  const xi = L.findIndex(l => l === "Experience");
  const endOf = from => { const k = L.findIndex((l, i) => i > from && sectionOf(l)); return k < 0 ? L.length : k; };
  const ei = L.findIndex((l, i) => l === "Education" && i !== xi);
  const exp = xi >= 0 ? L.slice(xi + 1, endOf(xi)) : [];
  const edu = ei >= 0 ? L.slice(ei + 1, endOf(ei)) : [];
  const D = new RegExp(`^((?:${M} )?\\d{4}) [-–] ((?:${M} )?\\d{4}|Present)(?: \\((.+)\\))?$`);
  const isDur = x => DUR.test(x || "") || /^\d+ (?:years?|months?)/.test(x || "");
  const sentence = x => !!x && (x.length >= 70 || /[.!?;:)]$/.test(x) || /^[•·\-*]/.test(x));
  const starts = []; exp.forEach((l, i) => { if (D.test(l)) starts.push(i); });
  // For each dated line work out which lines above it are its title / company: head = number of lines (title, company, optional total) it owns.
  let group = null;
  const metas = starts.map((i, k) => {
    const prev = k ? starts[k - 1] : -1;
    const title = exp[i - 1] || "", p2 = exp[i - 2] || "";
    if (isDur(p2) && i - 3 > prev) { group = exp[i - 3] || ""; return { i, title, org: group, head: 3 }; } // first role of a company group
    const companyish = /\b(inc|llc|ltd|corp|co|gmbh|plc)\.?$/i.test(p2);
    const cont = group && prev >= 0 && (i - 2 === prev || sentence(p2) || LOC.test(p2) || (i - 2 === prev + 1 && /,/.test(p2) && !companyish)); // p2 is the previous role's location/description, so no company line here
    if (cont) return { i, title, org: group, head: 1 }; // a further role in the same company
    group = null;
    return { i, title, org: p2, head: 2 };
  });
  const rows = metas.map((m, k) => {
    const d0 = exp[m.i].match(D);
    const stop = k + 1 < metas.length ? metas[k + 1].i - metas[k + 1].head : exp.length;
    let desc = exp.slice(m.i + 1, Math.max(m.i + 1, stop));
    if (desc.length && (/,/.test(desc[0]) && desc[0].length < 70 && !/[.!?]$/.test(desc[0]) || /^(Remote|Hybrid|On-site)/.test(desc[0]) || LOC.test(desc[0]) && desc[0].length < 90)) desc = desc.slice(1); // location line
    desc = desc.filter(x => !SKILLS.test(x));
    return { title: m.title, org: m.org, years: yearsBetween(d0[1], d0[2], now), when: fmtWhen(d0[1], d0[2]), desc: desc.join(" ").replace(/\s{2,}/g, " "), sort: key(ym(d0[1])) };
  });
  for (let i = 0; i + 1 < edu.length; i++) {
    const m = edu[i + 1].match(/^(.*?)\s*·\s*\((\d{4})\s*[-–]\s*(\d{4}|Present)\)$/) || edu[i + 1].match(/^(.*?)\s*\((\d{4})\s*[-–]\s*(\d{4}|Present)\)$/);
    if (m && !/\(\d{4}/.test(edu[i])) {
      rows.push({ title: m[1] || edu[i], org: m[1] ? edu[i] : "", years: yearsBetween(m[2], m[3], now), when: fmtWhen(m[2], m[3]), desc: "", sort: key(ym(m[2])) });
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
  // The sidebar (contact, Top Skills, Languages, certifications) sits left of the main column. Find the main column's left edge from the
  // Experience heading (any language); pages without that heading reuse it, and if nothing sits right of it, the page is taken whole.
  const heading = pages.flat().find(it => sectionOf(it.s.trim()) === "Experience");
  const globalX = heading ? heading.x - 4 : 0;
  const lines = [];
  for (const items of pages) {
    const own = items.find(it => sectionOf(it.s.trim()) === "Experience");
    let mainX = own ? own.x - 4 : globalX;
    if (!items.some(it => it.x >= mainX)) mainX = 0;
    const rows = new Map();
    for (const it of items) if (it.x >= mainX) { const k = [...rows.keys()].find(y => Math.abs(y - it.y) <= 2) ?? it.y; rows.set(k, [...(rows.get(k) || []), it]); }
    for (const y of [...rows.keys()].sort((a, b) => b - a)) lines.push(rows.get(y).sort((a, b) => a.x - b.x).map(i => i.s).join(" ").replace(/\s{2,}/g, " ").trim());
  }
  return lines.filter(l => !isFooter(l));
}

// Years in a role or school, for display only (stored values stay numbers): anything under a year, including 0 from a short stint, reads "<1 yr".
export const fmtYears = y => (y == null || y === "" || Number.isNaN(Number(y)) ? "" : Number(y) < 1 ? "<1 yr" : `${Number(y)} yr${Number(y) === 1 ? "" : "s"}`);

// Years between the two ends of a printed date range ("Sep 2024 – Present", "Jun – Aug 2024", "2021 – 2025"), rounded to the half year the way
// the importers do. Null when the text has no year to work from, so callers keep whatever years they already had.
export function yearsFromWhen(when, now = new Date()) {
  const t = String(when || "").replace(/[‒–—―]/g, "–").replace(/\s+/g, " ").trim();
  const MON = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  const parse = x => { const m = String(x || "").trim().match(/^(?:([A-Za-z]{3})[a-z]*\.? )?(\d{4})$/); return m ? { y: +m[2], m: m[1] && MON.includes(m[1].toLowerCase()) ? MON.indexOf(m[1].toLowerCase()) : null } : null; };
  const [a, b] = t.split(/ ?– ?/);
  if (!a) return null;
  let s = parse(a);
  if (!s) { // "Jun – Aug 2024": the first end borrows the year of the second
    const mo = a.match(/^([A-Za-z]{3})[a-z]*\.?$/), e2 = parse(b);
    if (mo && e2 && MON.includes(mo[1].toLowerCase())) s = { y: e2.y, m: MON.indexOf(mo[1].toLowerCase()) }; else return null;
  }
  const e = b == null || b === "" ? s : /^present$/i.test(b.trim()) ? { y: now.getUTCFullYear(), m: now.getUTCMonth() } : parse(b);
  if (!e) return null;
  const months = (e.y * 12 + (e.m ?? (s.m == null ? 0 : s.m))) - (s.y * 12 + (s.m ?? 0));
  return Math.max(0, Math.min(50, Math.round(Math.max(0, months) / 6) / 2));
}

// What a clue card shows in its corner badge: the date range when there is one, else the years (old profiles and pasted rows without dates).
export const clueBadge = c => (c?.when ? String(c.when) : fmtYears(c?.years));
