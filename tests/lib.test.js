import { test } from "node:test";
import assert from "node:assert/strict";
import { matchName, suggest, maskNames, firstNameCounts, norm } from "../src/lib/names.js";
import { potentialPoints, nicheMultiplier, roundScore } from "../src/lib/scoring.js";
import { buildAdjacency, degreesFrom } from "../src/lib/graph.js";
import { validateProfileInput } from "../src/lib/profile.js";
import { makeRound, publicRound, applyGuess, buildSteps, seeded, shuffle } from "../src/lib/game.js";

test("scoring: 5,000 max, decays per clue, choices cap at 50%", () => {
  assert.equal(potentialPoints(1, 4), 5000);
  assert.equal(potentialPoints(2, 4), 3750);
  assert.equal(potentialPoints(4, 4), 1250);
  assert.equal(potentialPoints(1, 4, "choice"), 2500);
  assert.deepEqual(roundScore({ revealed: 1, total: 3, solved: true, mode: "typed", multiplier: 2 }), { base: 5000, total: 10000 });
  assert.deepEqual(roundScore({ revealed: 3, total: 3, solved: false, mode: "typed", multiplier: 2 }), { base: 0, total: 0 });
});

test("niche multiplier by degree", () => {
  assert.equal(nicheMultiplier(1, true), 1);
  assert.equal(nicheMultiplier(2, true), 1.5);
  assert.equal(nicheMultiplier(3, true), 2);
  assert.equal(nicheMultiplier(null, true), 2);
  assert.equal(nicheMultiplier(2, false), 1);
});

test("invite graph degrees", () => {
  const adj = buildAdjacency([["b", "a"], ["c", "b"], ["d", "c"], ["e", "a"]]);
  const d = degreesFrom(adj, "a");
  assert.equal(d.get("b"), 1); assert.equal(d.get("c"), 2); assert.equal(d.get("d"), 3); assert.equal(d.get("e"), 1);
  assert.equal(degreesFrom(adj, "z").get("a"), undefined);
});

test("sign-up validation: real org names allowed, links and bad input rejected", () => {
  const ok = { displayName: "Maya R.", clues: [{ title: "Line Cook", orgType: "restaurant", years: 2 }, { title: "Analyst", orgType: "big tech", years: 1 }, { title: "Data Scientist", orgType: "tech startup", years: 2 }], field: "Engineering & Tech", bio: "Hi", tags: ["food"], consent: true };
  assert.ok(validateProfileInput(ok).value);
  assert.ok(validateProfileInput({ ...ok, consent: false }).errors);
  assert.ok(validateProfileInput({ ...ok, displayName: "Maya Rodriguez" }).errors);
  // the real organization name travels with the clue; orgType stays a category from the list
  const withOrg = o => ({ ...ok, clues: [...ok.clues.slice(0, 2), { title: "Staff Writer", org: o, orgType: "magazine", years: 1 }] });
  assert.equal(validateProfileInput(withOrg("The Michigan Daily")).value.clues[2].org, "The Michigan Daily");
  assert.equal(validateProfileInput(withOrg("r/cfb | @RedditCFB")).value.clues[2].org, "r/cfb | @RedditCFB");
  assert.equal(validateProfileInput(withOrg("")).value.clues[2].org, undefined);
  assert.ok(validateProfileInput(withOrg("Google")).value);
  assert.ok(validateProfileInput(withOrg("see https://spam.example")).errors);
  assert.ok(validateProfileInput(withOrg("x".repeat(121))).errors);
  assert.ok(validateProfileInput({ ...ok, clues: [...ok.clues.slice(0, 2), { title: "Engineer", orgType: "Google", years: 1 }] }).errors); // category must come from the list
  assert.ok(validateProfileInput({ ...ok, linkedinUrl: "https://evil.example/in/x" }).errors);
  assert.ok(validateProfileInput({ ...ok, linkedinUrl: "https://www.linkedin.com/in/maya-r" }).value);
  assert.ok(validateProfileInput({ ...ok, bio: "x".repeat(400) }).errors);
});

const people = [
  { id: "a", displayName: "Mitch C.", fullName: "Mitchell Cole" },
  { id: "b", displayName: "Priya B.", fullName: "Priya Brandt" },
  { id: "c", displayName: "Alex M.", fullName: "Alexander Moreau" },
  { id: "d", displayName: "Alex T.", fullName: "Alex Tran" },
  { id: "e", displayName: "José R.", fullName: "José Ríos" }
];
const counts = firstNameCounts(people);

test("name matching is forgiving but not careless", () => {
  const [mitch, priya, alexM, , jose] = people;
  assert.equal(matchName("Mitchell Cole", mitch, counts), "yes");
  assert.equal(matchName("  mitch c ", mitch, counts), "yes");
  assert.equal(matchName("Mitchel Cole", mitch, counts), "yes");       // typo
  assert.equal(matchName("Mitch", mitch, counts), "yes");              // unique first name
  assert.equal(matchName("Cole", mitch, counts), "no");                // last name alone is not enough
  assert.equal(matchName("Mike C", mitch, counts), "no");              // Mike is Michael, not Mitchell
  assert.equal(matchName("Piya Brandt", priya, counts), "yes");
  assert.equal(matchName("priya b.", priya, counts), "yes");
  assert.equal(matchName("Alex", alexM, counts), "need-initial");      // two Alexes in the deck
  assert.equal(matchName("Alex M", alexM, counts), "yes");
  assert.equal(matchName("Alex T", alexM, counts), "no");
  assert.equal(matchName("Alexander Moreau", alexM, counts), "yes");
  assert.equal(matchName("Jose Rios", jose, counts), "yes");           // accents
  assert.equal(matchName("Priya B", mitch, counts), "no");
  assert.equal(norm("José  Ríos"), "jose rios");
});

test("autocomplete suggests full names (display name when there is none)", () => {
  assert.deepEqual(suggest("mit", people), ["Mitchell Cole"]);
  assert.deepEqual(suggest("mitch c", people), ["Mitchell Cole"]);
  assert.deepEqual(suggest("alex", people).sort(), ["Alex Tran", "Alexander Moreau"]);
  assert.deepEqual(suggest("dev", [{ id: "g", displayName: "Devon A.", fullName: null }]), ["Devon A."]);
  assert.deepEqual(suggest("zz", people), []);
});

test("names are masked inside clue text", () => {
  assert.ok(!maskNames("Mitchell led the team; Cole shipped it", people[0]).match(/Mitchell|Cole/));
});

test("seeded shuffle is deterministic (daily deck)", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  assert.deepEqual(shuffle(ids, seeded("d1")), shuffle(ids, seeded("d1")));
  assert.notDeepEqual(shuffle(ids, seeded("d1")), shuffle(ids, seeded("d2")));
});

test("rounds reveal clues in order, hide the name, and score by clues used", () => {
  const p = { id: "x", displayName: "Mitch C.", fullName: "Mitchell Cole", field: "Engineering & Tech", tags: ["robots"], bio: "Mitchell builds things.",
    clues: [{ order: 1, title: "Line Cook", orgType: "restaurant", years: 3 }, { order: 2, title: "Sous Chef", orgType: "restaurant", years: 2 }, { order: 3, title: "Data Scientist", orgType: "tech startup", years: 2 }] };
  const steps = buildSteps(p);
  assert.deepEqual(steps.map(s => s.kind), ["clue", "clue", "clue", "field", "tags", "bio"]);
  assert.ok(!steps.at(-1).value.includes("Mitchell"));
  const pool = people.slice(1).map(o => ({ ...o, id: "o" + o.id }));
  const mk = () => makeRound(p, { pool, degree: 1, loggedIn: true });
  let r = mk();
  assert.equal(r.total, 6); assert.equal(r.revealed, 1);
  const pub = publicRound(r, p, { index: 1, total: 5, score: 0 });
  assert.equal(pub.steps.length, 1);
  assert.ok(!JSON.stringify({ ...pub, options: [] }).includes("Mitchell") && !JSON.stringify({ ...pub, options: [] }).includes("Cole"));
  assert.equal(pub.options.length, 4);
  assert.ok(pub.options.every(o => o.label.includes(" ") && !/\.$/.test(o.label)), "choices show full names, not 'Mitch C.'");
  assert.ok(pub.options.some(o => o.label === "Mitchell Cole"));
  // wrong guess unlocks the next clue and costs points
  assert.equal(applyGuess(r, p, { mode: "typed", text: "Priya B" }, counts).status, "wrong");
  assert.equal(r.revealed, 2);
  const ok = applyGuess(r, p, { mode: "typed", text: "mitch cole" }, counts);
  assert.equal(ok.status, "correct");
  assert.equal(r.result.base, Math.round(5000 * (1 - 1 / 6)));
  // picking from choices earns half
  r = mk();
  const right = r.options.find(o => o.correct);
  assert.equal(applyGuess(r, p, { mode: "choice", optionId: right.id }, counts).status, "correct");
  assert.equal(r.result.base, 2500);
  // running out of clues ends the round with zero
  r = mk();
  let last;
  for (let i = 0; i < 6; i++) last = applyGuess(r, p, { mode: "typed", text: "Priya Brandt" }, counts);
  assert.equal(last.status, "failed"); assert.equal(r.result.points, 0); assert.ok(r.done);
});

test("clues carry the real organization name and category; the person's own name is masked inside it", () => {
  const p = { id: "z", displayName: "Belva F.", fullName: "Belva Fianko", field: "Wildcards", tags: [], bio: "",
    clues: [{ order: 1, title: "Nail Artist", org: "Miss Belva's Nails", orgType: "self-employed", years: 2 },
      { order: 2, title: "Staff Writer", org: "The Michigan Daily", orgType: "newsroom", years: 1 },
      { order: 3, title: "Intern", orgType: "magazine", years: 1 }] };
  const steps = buildSteps(p);
  assert.equal(steps[1].org, "The Michigan Daily"); assert.equal("orgType" in steps[1], false); // no category subtitle
  assert.equal(steps[0].org, "Miss ▇▇▇'s Nails");   // a name inside an org name never leaks the answer
  assert.equal("org" in steps[2], false);           // no org captured: category only, nothing invented
});

test("descriptions are verbatim, scrubbed of contact details and the person's own name", () => {
  const p = { id: "z", displayName: "Belva F.", fullName: "Belva Fianko", field: null, tags: [], bio: "",
    clues: [{ order: 1, title: "Intern", org: "Acme", desc: "Reach me at belva@example.com or (734) 555-0123.\nBelva built the roster tool.", years: 1 }] };
  const d = buildSteps(p)[0].desc;
  assert.ok(!d.includes("@") && !/555/.test(d) && !/Belva/i.test(d));
  assert.ok(d.includes("built the roster tool"));
  assert.equal(d, "Belva built the roster tool.".replace("Belva", "▇▇▇"), "contact sentence dropped whole");
});

import { schoolKey, schoolsOf } from "../src/lib/schools.js";
test("school keys normalise variants and never throw on odd input", () => {
  assert.equal(schoolKey("University of Michigan - Ann Arbor"), "university of michigan");
  assert.equal(schoolKey("UMich"), "university of michigan");
  assert.equal(schoolKey("Ross School of Business, University of Michigan"), "university of michigan");
  assert.equal(schoolKey("University of California, Los Angeles"), "university of california los angeles");
  for (const odd of ["", " - ", "|", undefined, null, "(x)"]) assert.equal(typeof schoolKey(odd), "string");
  assert.deepEqual(schoolsOf({ clues: [{ title: "Intern", org: "" }, { title: "B.S.", org: "Yale University" }, { title: "x" }] }).map(x => x.key), ["yale university"]);
});

import { rankClues, buildClueStats } from "../src/lib/game.js";
import { didYouMean, lastNameCounts } from "../src/lib/names.js";

const mkP = (id, clues, extra = {}) => ({ id, displayName: id, fullName: id, field: "tech", tags: [], bio: "", clues: clues.map(([title, org, when], i) => ({ order: i + 1, title, org, when, years: 1 })), ...extra });

test("clue order: rare org first, bucket school and plain education last, order frozen with the round", () => {
  const crowd = Array.from({ length: 30 }, (_, i) => mkP(`c${i}`, [["B.S., Computer Engineering", "University of Michigan"], ["Software Engineering Intern", "Google"]]));
  const me = mkP("me", [["B.S., Computer Engineering", "University of Michigan", "2021 – 2025"], ["Software Engineering Intern", "Google", "Summer 2024"], ["Hardware Intern", "Ford", "2023"], ["Founding Engineer", "Tiny Robotics Co", "2025 – Present"]]);
  const stats = buildClueStats([...crowd, me]);
  const order = rankClues(me, { stats, bucketSchool: "university of michigan" });
  assert.equal(order[0], 2);            // clue 1: identifying (rare org, dated) but not the single giveaway
  assert.equal(order[1], 3);            // clue 2: the giveaway
  assert.equal(order[order.length - 1], 0); // the school everyone in the bucket shares comes last
  const r = makeRound(me, { stats, bucketSchool: "university of michigan", daily: true, multiplier: 1.6 });
  assert.equal(r.revealed, 2);          // niche picks open with two clues
  const pub = publicRound(r, me, { index: 0, total: 5, score: 0 });
  assert.equal(pub.steps[0].title, "Hardware Intern");
  assert.equal(pub.steps[1].title, "Founding Engineer");
  assert.equal(pub.steps[1].when, "2025 – Present");
  const famous = makeRound(me, { stats, daily: true, multiplier: 1 });
  assert.equal(famous.revealed, 1);      // well-known picks open with one clue
});

test("fuzzy names: typos, accents, nicknames, unique last name, did-you-mean", () => {
  const ps = [mkP("a", [["x"]], { displayName: "Alexandra Kowalski", fullName: "Alexandra Kowalski" }), mkP("b", [["x"]], { displayName: "Jose Garcia", fullName: "José García" }), mkP("c", [["x"]], { displayName: "Michael Smith", fullName: "Michael Smith" }), mkP("d", [["x"]], { displayName: "Michelle Smith", fullName: "Michelle Smith" })];
  const fc = firstNameCounts(ps), lc = lastNameCounts(ps);
  assert.equal(matchName("Alexandra Kowalsky", ps[0], fc, lc), "yes");
  assert.equal(matchName("jose garcia", ps[1], fc, lc), "yes");
  assert.equal(matchName("Kowalski", ps[0], fc, lc), "yes");        // unique last name
  assert.equal(matchName("Smith", ps[2], fc, lc), "no");          // ambiguous
  assert.equal(matchName("Mike Smith", ps[2], fc, lc), "yes");      // nickname group
  assert.equal(matchName("Mike Smith", ps[3], fc, lc), "no");
  assert.equal(didYouMean("Alexandrea Kowalsky", ps), "Alexandra Kowalski");
  assert.equal(didYouMean("zzz", ps), null);
});

import { overlap, rankForYou, myOrgKeys } from "../src/lib/foryou.js";
test("For You: same employer beats club beats school+field beats field; shared attributes stay off clue 1", () => {
  const me = mkP("me", [["B.S., Computer Engineering", "University of Michigan", "2021 – 2025"], ["Software Engineering Intern", "NVIDIA", "May – Aug 2024"]], { field: "Engineering & Tech" });
  const nv = mkP("nv", [["Hardware Engineer", "NVIDIA", "2023 – Present"], ["Intern", "Acme"]], { field: "Sales & Marketing" });
  const club = mkP("club", [["Designer", "Shift Creator Space"], ["Intern", "Beta"]], { field: "Creative & Film" });
  const sf = mkP("sf", [["B.S., EE", "University of Michigan", "2020 – 2024"], ["Engineer", "Gamma"]], { field: "Engineering & Tech" });
  const f = mkP("f", [["Engineer", "Delta"]], { field: "Engineering & Tech" });
  const none = mkP("none", [["Chef", "Diner"]], { field: "Food & Hospitality" });
  const meClub = { ...me, clubs: ["shift"] };
  const r = rankForYou(meClub, [none, f, sf, club, nv]).map(x => x.p.id);
  assert.deepEqual(r, ["nv", "club", "sf", "f", "none"]);
  assert.match(overlap(me, nv).why, /NVIDIA/);
  assert.ok(myOrgKeys(me).includes("nvidia") && myOrgKeys(me).includes("university of michigan"));
  const stats = buildClueStats([me, nv, club, sf, f, none]);
  const round = makeRound(nv, { stats, bucketOrgs: myOrgKeys(me) });
  assert.notEqual(nv.clues[round.order[0]].org, "NVIDIA"); // the shared employer is not clue 1
});

// ---- famous people: the ramp runs backwards ----
import { rankCluesFamous, famousProfile, iconicOrgs } from "../src/lib/game.js";
import { loadFigures } from "../scripts/figures-sql.mjs";
test("well-known people: clue 1 is never their most-associated org, the iconic role is last", () => {
  const figs = loadFigures().map(f => ({ ...f, source: "public", displayName: f.fullName }));
  let checked = 0;
  for (const f of figs) {
    if (!famousProfile(f)) continue;
    checked++;
    const order = rankCluesFamous(f);
    assert.deepEqual([...order].sort(), f.clues.map((_, i) => i).sort(), `${f.fullName}: a permutation of all clues`);
    const { top } = iconicOrgs(f);
    const iconic = f.clues[top[0].i];
    const core = String(iconic.org).toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ")[0];
    const first = f.clues[order[0]];
    if (core.length >= 4 && f.clues.length > 1) assert.ok(!`${first.title} ${first.org}`.toLowerCase().includes(core), `${f.fullName}: clue 1 mentions ${core}`);
    assert.ok(order.indexOf(top[0].i) >= order.length - 2, `${f.fullName}: the iconic clue is among the last`);
  }
  assert.ok(checked >= 20);
  // niche / friends keep the friendly lead
  const demis = figs.find(f => f.fullName === "Demis Hassabis");
  assert.equal(demis.clues[rankCluesFamous(demis)[0]].org.includes("UCL"), true);
});
