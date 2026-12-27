import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/lib/db";
import { getAppSettings } from "../src/lib/app-settings";
import { approveForSubmit, approveJob, getApplication, tailorApplication } from "../src/lib/applications";
import { insertJob, setFitScore } from "../src/lib/jobs";
import { evaluateEligibility, type Mobility, type WorkAuth } from "../src/lib/mobility";
import {
  bulletBudget, CONVENTIONS, conventionFlags, conventionFor, conventionPrompt, formatCvDate, spellingMismatches, workRightsLine,
} from "../src/lib/conventions";
import { renderCvHtml } from "../src/lib/cv";
import { buildTailorPrompt } from "../src/lib/tailor";
import { ProfileSchema } from "../src/lib/profile";
import { FakeJsonModel, goodTailor, job, profile as base } from "./helpers";
import type { Profile } from "../src/lib/types";

const mobility: Mobility = {
  homeCountry: "IN",
  remoteFromHome: true,
  targets: [
    { country: "SG", mode: "relocate_sponsored", priority: 1 },
    { country: "DE", mode: "relocate_sponsored", priority: 2 },
    { country: "AU", mode: "relocate_own_visa", priority: 3 },
    { country: "NL", mode: "relocate_sponsored", priority: 4 },
  ],
  answersByCountry: { NL: { cv_work_rights: "" } },
};
const profile: Profile = { ...base, mobility };
const wa = (over: Partial<WorkAuth>): WorkAuth => ({
  arrangement: "onsite", countries: [], regions: [], sponsorship: "offered", relocationSupport: "not_mentioned", ...over,
});

test("the destination decides the convention; remote and home jobs use the international one", () => {
  assert.equal(conventionFor("DE", "relocate_sponsored").key, "DE");
  assert.equal(conventionFor("AU", "relocate_own_visa").key, "AU");
  assert.equal(conventionFor("IN", "home").key, "IN", "home in India has its own convention");
  assert.equal(conventionFor("DE", "home").key, "intl", "other home countries keep the default");
  assert.equal(conventionFor("IN", "remote_from_home").key, "intl");
  assert.equal(conventionFor("JP", "relocate_sponsored").key, "intl", "unknown country falls back");
  assert.equal(conventionFor(null, null).key, "intl");
});

test("dates follow the convention", () => {
  assert.equal(formatCvDate("2023-04"), "Apr 2023");
  assert.equal(formatCvDate("2023-04", "numeric"), "04/2023");
  assert.equal(formatCvDate(null, "numeric"), "Present");
  assert.equal(formatCvDate("2019"), "2019");
});

test("work-rights line comes from your own mobility settings, and can be changed or hidden per country", () => {
  assert.equal(workRightsLine(profile, "SG", "relocate_sponsored"), "Relocating to Singapore; requires sponsorship for an Employment Pass");
  assert.equal(workRightsLine(profile, "AU", "relocate_own_visa"), "Full right to work in Australia");
  assert.equal(workRightsLine(profile, "NL", "relocate_sponsored"), null, "empty override hides it");
  assert.equal(workRightsLine(profile, "IN", "home"), null);
  assert.equal(workRightsLine(profile, "IN", "remote_from_home"), null);
  const custom: Profile = { ...profile, mobility: { ...mobility, answersByCountry: { SG: { cv_work_rights: "Eligible for an Employment Pass" } } } };
  assert.equal(workRightsLine(custom, "SG", "relocate_sponsored"), "Eligible for an Employment Pass");
});

test("spelling check finds the other variant as whole words only", () => {
  assert.deepEqual(spellingMismatches("Optimized the organization's onboarding", "british"), ["organization → organisation", "optimized → optimised"]);
  assert.deepEqual(spellingMismatches("Optimised the organisation", "american"), ["organisation → organization", "optimised → optimized"]);
  assert.deepEqual(spellingMismatches("Reorganizational centerpiece", "british"), [], "no partial-word matches");
  assert.deepEqual(spellingMismatches("organization", null), []);
});

test("convention flags: spelling per field, length budget, missing languages; all warnings", () => {
  const cv = structuredClone(goodTailor);
  cv.summary = "Product manager who prioritized GenAI work across the organization.";
  const flags = conventionFlags(profile, cv, [], "I optimized field reports.", CONVENTIONS.DE);
  assert.deepEqual(flags.map((f) => f.target), ["summary", "cover", "cv"]);
  assert.ok(flags.every((f) => f.severity === "warning" && f.source === "rule"));
  assert.match(flags[2].message, /Languages section/);
  assert.deepEqual(conventionFlags({ ...profile, languages: [{ language: "English", level: "C2" }] }, goodTailor, [], "", CONVENTIONS.DE), []);

  const long = structuredClone(goodTailor);
  long.roles[0].bullets = Array.from({ length: bulletBudget(CONVENTIONS.SG) + 1 }, () => ({ text: "Built an LLM evaluation harness", achievementIds: ["a2"] }));
  assert.match(conventionFlags(profile, long, [], "", CONVENTIONS.SG)[0].message, /more than 2 pages, the usual length in Singapore/);
  assert.equal(conventionFlags(profile, long, [], "", CONVENTIONS.AU).length, 0, "Australia allows 3 pages");
});

test("tailoring prompt carries spelling, page budget and the no-personal-details rule", () => {
  const p = buildTailorPrompt(job("j"), profile, [], null, null, CONVENTIONS.SG);
  assert.match(p, /## CV conventions for Singapore/);
  assert.match(p, /British spelling/);
  assert.match(p, /Fit the CV in 2 A4 pages\. Each role's bullet cap is listed with the role/);
  assert.match(p, /r1: AI Product Manager, MedCo .*up to 5 bullets/);
  assert.match(p, /Never mention age, date of birth, marital status/);
  assert.doesNotMatch(buildTailorPrompt(job("j"), profile, []), /CV conventions/);
  assert.match(conventionPrompt(CONVENTIONS.intl).join("\n"), /Keep the spelling used in the candidate's sources/);
});

test("CV: date style, work-rights line, languages; never a photo or personal details", () => {
  const de = renderCvHtml({ ...profile, languages: [{ language: "English", level: "C2" }, { language: "German", level: "A2" }] }, goodTailor, {
    convention: CONVENTIONS.DE, workRights: workRightsLine(profile, "DE", "relocate_sponsored"), locationNote: "relocating to Germany",
  });
  assert.match(de, /04\/2023 – Present/);
  assert.match(de, /Work rights: Relocating to Germany; requires sponsorship for an EU Blue Card/);
  assert.match(de, /<h2>Languages<\/h2><p>English \(C2\), German \(A2\)<\/p>/);
  assert.doesNotMatch(de, /<img|date of birth|marital/i);
  const intl = renderCvHtml(profile, goodTailor);
  assert.match(intl, /Apr 2023 – Present/);
  assert.doesNotMatch(intl, /Work rights|Languages/);
});

test("languages validate in the profile", () => {
  const raw = JSON.parse(JSON.stringify(profile));
  assert.deepEqual(ProfileSchema.parse({ ...raw, languages: [{ language: "English", level: "native" }] }).languages, [{ language: "English", level: "native" }]);
  assert.throws(() => ProfileSchema.parse({ ...raw, languages: [{ language: "English", level: "" }] }));
});

test("end to end: a German job is tailored, checked and rendered with German conventions", async () => {
  const db = openDb(":memory:");
  insertJob(db, job("lever:de:1", { ats: "lever", company: "Berlin Co", location: "Berlin" }), true, "t");
  setFitScore(db, "lever:de:1", 5, "claude-code", wa({ countries: ["DE"] }), evaluateEligibility(wa({ countries: ["DE"] }), mobility));
  const settings = getAppSettings(db);
  const app = approveJob(db, "lever:de:1", settings, profile);
  assert.equal(app.country, "DE");

  const reply = structuredClone(goodTailor);
  reply.summary = "Product manager who optimized GenAI tools for field teams.";
  const model = new FakeJsonModel(reply);
  await tailorApplication(db, app.id, profile, { model });
  assert.match(model.calls[0].prompt, /## CV conventions for Germany/);

  const checked = getApplication(db, app.id)!;
  const conv = checked.flags.filter((f) => f.source === "rule" && f.severity === "warning");
  assert.ok(conv.some((f) => f.target === "summary" && /optimized → optimised/.test(f.message)));
  assert.ok(conv.some((f) => /Languages section/.test(f.message)));
  assert.equal(checked.checkStatus, "passed", "convention warnings never block approval");

  let html = "";
  const res = await approveForSubmit(db, app.id, profile, settings, async (h, o) => ((html = h), o));
  assert.equal(res.ok, true);
  assert.match(html, /04\/2023/);
  assert.match(html, /Work rights: Relocating to Germany; requires sponsorship for an EU Blue Card/);
});
