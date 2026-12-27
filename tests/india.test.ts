import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ANSWER_ALIASES, INDIA_ANSWER_KEYS, GENERAL_ANSWER_KEYS, orderAnswers } from "../src/lib/india";

/* ---------- Form question matching (extension/lib/filler.js) ---------- */

// The filler is a browser script; it needs no DOM until fill() runs, so its similarity function loads in Node.
new Function(readFileSync(path.join(import.meta.dirname, "..", "extension", "lib", "filler.js"), "utf8")).call(globalThis);
const similarity = (globalThis as unknown as { JobFiller: { similarity(a: string, b: string): number } }).JobFiller.similarity;

/** The filler's own matcher, fed the way extensionQueue feeds it (key as words, plus aliases). */
const bestAnswer = (globalThis as unknown as { JobFiller: { bestAnswer(l: string, a: { question: string; answer: string; aliases?: string[] }[]): { question: string } | null } }).JobFiller.bestAnswer;
function match(label: string, answers: Record<string, string>): string | null {
  const list = Object.entries(answers).map(([k, v]) => ({ question: k.replace(/_/g, " "), answer: v, ...(ANSWER_ALIASES[k] ? { aliases: ANSWER_ALIASES[k] } : {}) }));
  return bestAnswer(label, list)?.question.replace(/ /g, "_") ?? null;
}

// Realistic stored text; the unit is stated, so "in LPA" labels fill.
const FILLED = orderAnswers(Object.fromEntries([...INDIA_ANSWER_KEYS, ...GENERAL_ANSWER_KEYS].map((k) => [k.key, /ctc/.test(k.key) ? "24 LPA" : `<${k.key}>`])));

const QUESTIONS: [string, string | null][] = [
  ["Current CTC", "current_ctc"],
  ["Current CTC (Fixed + Variable)", "current_ctc"],
  ["What is your current CTC?", "current_ctc"],
  ["Current CTC in LPA *", "current_ctc"],
  ["Expected CTC", "expected_ctc"],
  ["Expected CTC (in LPA)", "expected_ctc"],
  ["What is your expected CTC?", "expected_ctc"],
  ["Notice period", "notice_period"],
  ["Notice period (in days)", "notice_period"],
  ["What is your notice period?", "notice_period"],
  ["Is your notice period negotiable?", "notice_period_negotiable"],
  ["Last working day", "last_working_day"],
  ["Total years of experience", "total_years_of_experience"],
  ["Total experience (in years)", "total_years_of_experience"],
  ["Relevant years of experience", "relevant_years_of_experience"],
  ["Relevant experience (in years)", "relevant_years_of_experience"],
  ["Are you willing to relocate within India?", "willing_to_relocate"],
  ["Willing to relocate", "willing_to_relocate"],
  ["Preferred location", "preferred_location"],
  ["Preferred locations (select up to 3)", "preferred_location"],
  ["Reason for change", "reason_for_change"],
  ["Highest qualification", "highest_qualification"],
  ["Are you legally authorized to work in India?", "work_authorization"],
];

test("Indian form questions find the right standard answer", () => {
  const rows = QUESTIONS.map(([q, want]) => ({ q, want, got: match(q, FILLED) }));
  console.log("\n" + rows.map((r) => `${r.q.padEnd(48)} -> ${r.got ?? "(left blank)"}`).join("\n"));
  for (const r of rows) assert.equal(r.got, r.want, `"${r.q}"`);
});

/* ---------- Locations ---------- */

import { indiaLocationMatch, indiaPlaces, targetPlaces } from "../src/lib/mobility";
import { prefilter } from "../src/lib/prefilter";
import { job, profile as base } from "./helpers";
import type { Profile } from "../src/lib/types";

test("Indian city names and their variants are one place", () => {
  assert.deepEqual(indiaPlaces("Bengaluru/Bangalore").groups, ["bengaluru"]);
  assert.deepEqual(indiaPlaces("Gurugram").groups, indiaPlaces("Gurgaon, Haryana").groups);
  assert.deepEqual(indiaPlaces("Hyderabad/Secunderabad").groups, ["hyderabad"]);
  assert.deepEqual(indiaPlaces("Mumbai (All Areas)").groups, ["mumbai"]);
  assert.deepEqual(indiaPlaces("Delhi NCR").groups, ["ncr"]);
  assert.deepEqual(indiaPlaces("Pune, Mumbai, Chennai").groups.sort(), ["chennai", "mumbai", "pune"]);
  assert.deepEqual(indiaPlaces("Pan India"), { groups: [], country: true });
  assert.deepEqual(indiaPlaces("Anywhere in India"), { groups: [], country: true });
  assert.deepEqual(indiaPlaces("Puneet Street, London"), { groups: [], country: false }, "whole words only");
});

test("location strings from Indian postings match a candidate's places", () => {
  const mine = ["bengaluru", "pune"];
  const yes = ["Bangalore", "Bengaluru/Bangalore", "Bengaluru, Karnataka, India", "Pune (Hinjewadi)", "Mumbai / Pune / Hyderabad", "Hyderabad, Pune", "Pan India", "Anywhere in India", "India"];
  const no = ["Mumbai (All Areas)", "Gurugram", "Delhi NCR", "Chennai, Hyderabad", "London", "Indiana, US", ""];
  for (const l of yes) assert.equal(indiaLocationMatch(l, mine), true, l);
  for (const l of no) assert.equal(indiaLocationMatch(l, mine), false, l);
  // NCR is one region in postings: listing Gurgaon fits Delhi NCR and Noida, and the other way round.
  for (const l of ["Delhi NCR", "NCR", "Noida", "Gurgaon/Gurugram", "New Delhi"]) assert.equal(indiaLocationMatch(l, ["gurugram"]), true, l);
  assert.equal(indiaLocationMatch("Gurgaon", ["delhi ncr"]), true);
  // Saying "india" accepts every Indian city; a list with no Indian place accepts none.
  assert.equal(indiaLocationMatch("Kochi", ["india"]), true);
  assert.equal(indiaLocationMatch("Kochi", ["london", "remote"]), false);
});

const indian: Profile = { ...base, includeTitleKeywords: ["product manager"], locations: ["bangalore", "gurgaon"], remoteOk: false, mobility: { homeCountry: "IN", remoteFromHome: true, targets: [], answersByCountry: {} } };
const pass = (loc: string, p = indian) => prefilter(job("x", { title: "Senior Product Manager", location: loc }), p).pass;

test("prefilter keeps Indian postings in the candidate's cities and drops the rest", () => {
  for (const l of ["Bengaluru", "Bengaluru/Bangalore", "Gurugram, Haryana", "Delhi NCR", "Noida / Gurgaon", "Pan India", "Anywhere in India", "Mumbai, Bengaluru"]) assert.equal(pass(l), true, l);
  for (const l of ["Chennai", "Hyderabad/Secunderabad", "Mumbai (All Areas)", "Kolkata, Pune"]) assert.equal(pass(l), false, l);
  assert.equal(pass("Remote - India"), false, "remote is off");
  assert.equal(pass("Remote - India", { ...indian, remoteOk: true }), true);
  assert.equal(pass("Anywhere in India", { ...indian, locations: ["london"], mobility: undefined }), false, "Anywhere in India is not remote work");
});

test("a candidate who lists india, or no Indian city, still sees all Indian cities", () => {
  assert.equal(pass("Kochi", { ...indian, locations: ["india"] }), true);
  assert.equal(pass("Kochi", { ...indian, locations: ["remote"] }), true, "home country cities still count when no city is listed");
  assert.ok(!targetPlaces(indian.mobility, indian.locations).includes("chennai"), "listing cities replaces the home-country list");
  assert.ok(targetPlaces(indian.mobility, []).includes("chennai"));
});

/* ---------- CV convention ---------- */

import { bulletBudget, CONVENTIONS, conventionFor, conventionPrompt, spellingMismatches } from "../src/lib/conventions";
import { buildTailorPrompt } from "../src/lib/tailor";

test("home jobs in India get the India convention; other cases are unchanged", () => {
  const c = conventionFor("IN", "home");
  assert.equal(c.key, "IN");
  assert.equal(c.maxPages, 2);
  assert.equal(c.workRightsLine, false);
  assert.equal(c.spelling, null, "no spelling is imposed");
  assert.deepEqual(spellingMismatches("Optimized the organization's onboarding", c.spelling), []);
  assert.equal(conventionFor("IN", "remote_from_home").key, "intl");
  assert.equal(conventionFor("SG", "relocate_sponsored").key, "SG");
  assert.equal(CONVENTIONS.IN.dateStyle, "month-year");
  assert.equal(bulletBudget(c), 20);
});

test("the India convention reaches the tailoring prompt and forbids personal details and CTC on the CV", () => {
  const text = conventionPrompt(CONVENTIONS.IN).join("\n");
  assert.match(text, /India/);
  assert.match(text, /one to two page/);
  for (const w of ["photo", "date of birth", "marital status", "father's name"]) assert.ok(text.includes(w), w);
  assert.match(text, /CTC/);
  const prompt = buildTailorPrompt(job("t1"), base, [], null, null, CONVENTIONS.IN);
  assert.match(prompt, /CV conventions for India/);
});

/* ---------- Scoring prompt ---------- */

import { buildScoringPrompt, homeMarketLines, SCORING_SYSTEM, SCORE_JSON_SCHEMA } from "../src/lib/engines/prompt";
import { ProfileSchema } from "../src/lib/profile";
import { homeCountryOf } from "../src/lib/india";

const withMarket = (homeMarket?: NonNullable<Profile["mobility"]>["homeMarket"]): Profile => ({
  ...base,
  mobility: { homeCountry: "IN", remoteFromHome: true, targets: [], answersByCountry: {}, homeMarket },
});

test("the scoring prompt carries the candidate's India facts and rules for Indian postings", () => {
  const p = buildScoringPrompt(job("s1", { description: "CTC 28-35 LPA. 8-12 yrs. Immediate joiners only. WFO 5 days." }), withMarket({ totalExperienceYears: 9, noticePeriodDays: 60, minCtcLpa: 30 }));
  assert.match(p, /9 years of total experience/);
  assert.match(p, /notice period 60 days/);
  assert.match(p, /below 30 LPA/);
  for (const w of ["LPA", "8-12 yrs", "immediate joiners only", "WFO", "Pan India", "never estimate"]) assert.ok(p.toLowerCase().includes(w.toLowerCase()), w);
  assert.match(p, /outside the acceptable locations/);
  assert.match(SCORING_SYSTEM, /Never state or assume a salary/);
});

test("unstated India facts are not made up, and other markets get no India block", () => {
  const none = homeMarketLines(withMarket()).join("\n");
  assert.match(none, /none given|based in/);
  assert.doesNotMatch(none, /years of total experience|notice period \d|below \d/);
  assert.equal(homeMarketLines({ ...base, mobility: { homeCountry: "DE", remoteFromHome: true, targets: [], answersByCountry: {} } }).length, 0);
  assert.equal(homeMarketLines(base).length, 0);
  assert.match(homeMarketLines(withMarket({ noticePeriodDays: 0 })).join(" "), /can join immediately/);
});

test("the scoring output schema has the expected fields", () => {
  assert.deepEqual(Object.keys(SCORE_JSON_SCHEMA.properties), ["score", "reasons", "redFlags", "evidence", "interviewChance", "workAuth"]);
});

test("the home-market fields are optional in the profile schema and validated when present", () => {
  const raw = { ...base, includeTitleKeywords: ["pm"], mobility: { homeCountry: "in", targets: [] } };
  const ok = ProfileSchema.parse(raw);
  assert.equal(ok.mobility?.homeMarket, undefined);
  const full = ProfileSchema.parse({ ...raw, mobility: { homeCountry: "in", targets: [], homeMarket: { totalExperienceYears: 9.5, noticePeriodDays: 30, minCtcLpa: 28.5 } } });
  assert.deepEqual(full.mobility?.homeMarket, { totalExperienceYears: 9.5, noticePeriodDays: 30, minCtcLpa: 28.5 });
  assert.throws(() => ProfileSchema.parse({ ...raw, mobility: { homeCountry: "IN", targets: [], homeMarket: { noticePeriodDays: -5 } } }));
});

test("the home country comes from mobility, else from the contact location", () => {
  assert.equal(homeCountryOf({ mobility: { homeCountry: "de" }, contact: { location: "Pune, India" } }), "DE");
  assert.equal(homeCountryOf({ contact: { location: "Pune, India" } }), "IN");
  assert.equal(homeCountryOf({ contact: { location: "Bengaluru" } }), "IN");
  assert.equal(homeCountryOf({ contact: { location: "Somewhere" } }), "");
});

test("India answer keys are shown first for India, with labels and help text, and keep the filler's tie-break order", async () => {
  const { answerKeysFor, SENT_ONLY_ON_APPROVAL } = await import("../src/lib/india");
  const inKeys = answerKeysFor("IN");
  assert.equal(inKeys[0].key, "current_ctc");
  assert.ok(inKeys.every((k) => k.label && k.hint));
  assert.equal(new Set(inKeys.map((k) => k.key)).size, inKeys.length, "no key shown twice");
  assert.equal(answerKeysFor("DE").some((k) => k.key === "current_ctc"), false);
  assert.equal(answerKeysFor("DE")[0].key, "work_authorization");
  assert.match(SENT_ONLY_ON_APPROVAL, /only sent on applications you approve/);
  const ordered = Object.keys(orderAnswers({ notice_period: "60", custom_thing: "x", notice_period_negotiable: "yes", current_ctc: "a" }));
  assert.deepEqual(ordered, ["current_ctc", "notice_period_negotiable", "notice_period", "custom_thing"]);
});

const KNOWN_BLANK = ["Salary", "CTC", "Experience", "Current and expected salary"];
test("questions with no matching key stay blank rather than get a wrong answer", () => {
  for (const q of KNOWN_BLANK) assert.equal(match(q, FILLED), null, q);
});
