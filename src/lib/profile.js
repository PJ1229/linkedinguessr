import { ORG_TYPES, FIELDS, SENIORITY, fieldFromTags } from "./taxonomy.js";
import { findCompanyNames } from "./companies.js";
import { cleanClubs } from "./clubs.js";

export const LIMITS = { name: 40, title: 150, org: 120, desc: 1000, bio: 280, tag: 24, tags: 8, minClues: 3, maxClues: 6, maxYears: 50, url: 200 };
const ORG_SET = new Set(ORG_TYPES.map(o => o.toLowerCase()));
const LINKEDIN_RE = /^https:\/\/(www\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]{3,100}\/?$/;
const NAME_RE = /^[\p{L}][\p{L}'\- ]{0,30} [\p{L}]\.$/u; // "Maya R."
const LINKISH = /(https?:\/\/|www\.|\.com\b|\.net\b|\.org\b)/i; // organization names may contain handles like "r/cfb | @RedditCFB", never links
const URLISH = /(https?:\/\/|www\.|\.com\b|@[a-z0-9_]{3,})/i;

const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max + 1);

const cleanDesc = (s, max) => String(s ?? "").replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").split("\n").map(l => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n").slice(0, max + 1);

// Validate a sign-up or edit. Returns { value } or { errors }.
// strictOrg: sign-ups must pick an orgType from the list.
export function validateProfileInput(input, { verbatim = false, strictOrg = true, requireConsent = true, strictName = true, requireField = true } = {}) {
  const errors = [];
  const displayName = clean(input.displayName, LIMITS.name);
  if (strictName ? !NAME_RE.test(displayName) : !/^[\p{L}][\p{L}'.\- ]{1,39}$/u.test(displayName)) errors.push("displayName must be a first name and last initial, like “Maya R.”");
  if (displayName.length > LIMITS.name) errors.push("displayName is too long");

  const rawClues = Array.isArray(input.clues) ? input.clues : [];
  if (rawClues.length < LIMITS.minClues || rawClues.length > LIMITS.maxClues) errors.push("Add 3 to 6 career steps");
  const clues = rawClues.slice(0, LIMITS.maxClues).map((c, i) => {
    const title = clean(c?.title, LIMITS.title);
    const orgType = clean(c?.orgType, 60);
    const years = Number(c?.years);
    if (!title) errors.push(`Step ${i + 1}: add a title`);
    if (title.length > LIMITS.title) errors.push(`Step ${i + 1}: title is too long`);
    if (!verbatim && URLISH.test(title)) errors.push(`Step ${i + 1}: no links or handles in titles`);
    // orgType is hidden metadata now (the card shows the real name); default it, but never accept junk from the list.
    if (orgType && strictOrg && !ORG_SET.has(orgType.toLowerCase())) errors.push(`Step ${i + 1}: unknown organization type`);
    // The real organization name (company, publication, school, team) is shown with the clue; orgType stays the category.
    const org = clean(c?.org, LIMITS.org);
    if (org.length > LIMITS.org) errors.push(`Step ${i + 1}: organization name is too long`);
    if (!verbatim && LINKISH.test(org)) errors.push(`Step ${i + 1}: no links in organization names`);
    const desc = cleanDesc(c?.desc, LIMITS.desc);
    if (desc.length > LIMITS.desc) errors.push(`Step ${i + 1}: description is too long`);
    if (!verbatim && LINKISH.test(desc)) errors.push(`Step ${i + 1}: no links in descriptions`);
    if (!Number.isFinite(years) || years < 0 || years > LIMITS.maxYears) errors.push(`Step ${i + 1}: years must be 0–${LIMITS.maxYears}`);
    // Dates as shown on the profile ("Jun – Aug 2024", "2021 – 2025"); anything odd is simply dropped, never an error.
    const whenRaw = clean(c?.when, 40);
    const when = /^[\p{L}\p{N} –—\-\/.,]{3,40}$/u.test(whenRaw) && /\d{4}/.test(whenRaw) ? whenRaw : "";
    return { order: i + 1, title, ...(org ? { org } : {}), ...(when ? { when } : {}), ...(desc ? { desc } : {}), orgType: orgType || "other", years: Math.round(years * 2) / 2 };
  });

  const bio = clean(input.bio, LIMITS.bio);
  if (bio.length > LIMITS.bio) errors.push(`Bio must be ${LIMITS.bio} characters or fewer`);
  if (URLISH.test(bio)) errors.push("No links or handles in the bio");

  const tagsIn = Array.isArray(input.tags) ? input.tags : String(input.tags || "").split(",");
  const tags = [...new Set(tagsIn.map(t => clean(t, LIMITS.tag).toLowerCase()).filter(Boolean))];
  if (tags.length > LIMITS.tags) errors.push(`Up to ${LIMITS.tags} tags`);
  for (const t of tags) if (!/^[a-z][a-z0-9-]{1,23}$/.test(t)) errors.push(`Tag “${t}” should be one short lowercase word`);

  let linkedinUrl = clean(input.linkedinUrl, LIMITS.url) || null;
  if (linkedinUrl) {
    linkedinUrl = linkedinUrl.replace(/^http:\/\//, "https://").replace(/^(www\.)?linkedin/, "https://www.linkedin").split("?")[0];
    if (!LINKEDIN_RE.test(linkedinUrl)) errors.push("LinkedIn URL should look like https://www.linkedin.com/in/your-name");
  }

  let field = clean(input.field, 40) || fieldFromTags(tags);
  if (field && !FIELDS.includes(field)) errors.push("Pick a field from the list");
  if (!field && requireField) errors.push("Pick the field you work in now");

  let seniority = clean(input.seniority, 10) || null;
  if (seniority && !SENIORITY.includes(seniority)) errors.push("Seniority must be student, early, mid or late");

  if (requireConsent && input.consent !== true) errors.push("You need to agree that your profile joins the public game");

  if (errors.length) return { errors };
  return { value: { displayName, clues, bio, tags: tags.slice(0, LIMITS.tags), linkedinUrl, field, seniority, pivot: !!input.pivot, clubs: cleanClubs(input.clubs) } };
}

// Seed records come from PJ's consented connections file.
// Same shape plus id; orgType outside the list is a warning (reviewed by hand). Clues carry the real organization name in org.
export function validateSeedRecord(rec) {
  const errors = [];
  const warnings = [];
  if (!/^[a-z]{1,6}-\d{1,6}$/.test(String(rec.id || ""))) errors.push("id must look like fx-001");
  const res = validateProfileInput(rec, { verbatim: true, strictOrg: false, requireConsent: false, strictName: false, requireField: false });
  if (res.value && !res.value.field) warnings.push("no field (add field or a field tag); field rounds will skip this profile");
  const fullName = clean(rec.fullName, 80) || null;
  if (fullName && !/^[\p{L}][\p{L}'.\- ]{1,79}$/u.test(fullName)) errors.push("fullName has unexpected characters");
  if (res.errors) errors.push(...res.errors);
  for (const c of rec.clues || []) {
    if (c.orgType && !ORG_SET.has(String(c.orgType).toLowerCase())) warnings.push(`orgType “${c.orgType}” is not in the standard list`);
  }
  if (Array.isArray(rec.clues)) rec.clues.forEach((c, i) => { if (c.order !== i + 1) errors.push(`clue ${i + 1} has order ${c.order}; clues must be earliest first, 1..n`); });
  if (findCompanyNames(rec.bio).length) warnings.push(`bio mentions ${findCompanyNames(rec.bio).join(", ")}`);
  if (rec.synthetic) errors.push("synthetic profiles are not allowed in the seed");
  if (rec.devFixture) errors.push("dev fixtures are not allowed in the seed");
  return { errors, warnings, value: res.value ? { ...res.value, id: rec.id, fullName, currentRole: clean(rec.currentRole, LIMITS.title) || null } : null };
}
