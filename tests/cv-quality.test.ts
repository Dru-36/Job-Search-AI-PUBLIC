import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/lib/db";
import { getAppSettings } from "../src/lib/app-settings";
import {
  approvalBlockers, approveForSubmit, approveJob, checkApplication, extensionQueue, getApplication, saveEdits, tailorApplication,
} from "../src/lib/applications";
import { insertJob } from "../src/lib/jobs";
import { claudeCheck, firstPersonWords, hasBlockingFlags, nearDuplicate, ruleCheck } from "../src/lib/claims";
import { renderCvHtml } from "../src/lib/cv";
import { applyAnswerSettings, fillableStandardAnswers, reasonForChangeFor } from "../src/lib/india";
import { ProfileSchema } from "../src/lib/profile";
import { buildTailorPrompt, tailor } from "../src/lib/tailor";
import { baseCv, roleBulletCap } from "../src/lib/tracks";
import type { Profile } from "../src/lib/types";
import { FakeJsonModel, goodTailor, job, profile as base } from "./helpers";

const NOW = new Date("2026-11-15T00:00:00Z");

/** Three roles: current, previous, and one that ended more than eight years ago. Two achievements have metrics. */
const profile: Profile = {
  ...base,
  roles: [
    { id: "r1", company: "MedCo", title: "Manager, Digital Products", marketTitle: "Product Manager (AI/ML)", start: "2023-04", end: null },
    { id: "r2", company: "OldCo", title: "Product Manager", start: "2020-01", end: "2023-03" },
    { id: "r3", company: "FirstCo", title: "Analyst", start: "2012-06", end: "2015-05" },
  ],
  achievements: [
    { id: "a1", roleId: "r1", text: "Launched a GenAI assistant for 400 field clinicians", metric: "cut report time 35%" },
    { id: "a2", roleId: "r1", text: "Built an LLM evaluation harness" },
    { id: "a3", roleId: "r2", text: "Shipped a pricing tool used by 12 sales teams", metric: "12 sales teams" },
    { id: "a4", roleId: "r3", text: "Built weekly sales dashboards" },
  ],
};

const many = (roleId: string, ids: string[], n: number) =>
  Array.from({ length: n }, (_, i) => ({ text: `Line ${i} for ${roleId}`, achievementIds: [ids[i % ids.length]] }));

const reply = (over: Record<string, unknown> = {}) => ({
  ...structuredClone(goodTailor),
  impact: [
    { text: "Cut report time 35% for 400 clinicians", achievementIds: ["a1"] },
    { text: "Built an LLM evaluation harness", achievementIds: ["a2"] }, // no metric: dropped
    { text: "Cut report time 35% again", achievementIds: ["a1"] }, // same achievement again: dropped
    { text: "Pricing tool for 12 sales teams", achievementIds: ["a3"] },
    { text: "Invented", achievementIds: ["a9"] }, // unknown: dropped
  ],
  roles: [
    { roleId: "r1", title: "Product Manager (AI/ML)", bullets: many("r1", ["a1", "a2"], 7) },
    { roleId: "r2", title: "Head of Product", bullets: many("r2", ["a3"], 5) },
    { roleId: "r3", title: "Analyst", bullets: many("r3", ["a4"], 4) },
  ],
  needsMetric: ["a1", "a2", "a9"],
  outreach: { message: "Your posting stresses LLM evaluation. I cut report time 35% with a GenAI assistant. Could we talk for a few minutes?", followUp: "Following up on my note last week.", achievementIds: ["a1"] },
  ...over,
});

test("impact: only from achievements with a metric, one line per achievement, never more than three", async () => {
  const res = await tailor(new FakeJsonModel(reply()), job("j"), profile, []);
  assert.deepEqual(res.cv.impact!.map((b) => b.achievementIds), [["a1"], ["a3"]]);
  const one: Profile = { ...profile, achievements: profile.achievements.map((a) => (a.id === "a3" ? { ...a, metric: undefined } : a)) };
  assert.equal((await tailor(new FakeJsonModel(reply()), job("j"), one, [])).cv.impact!.length, 1, "fewer metrics, fewer lines");
  const none: Profile = { ...profile, achievements: profile.achievements.map((a) => ({ ...a, metric: undefined })) };
  assert.deepEqual((await tailor(new FakeJsonModel(reply()), job("j"), none, [])).cv.impact, []);
  assert.match(buildTailorPrompt(job("j"), none, []), /0 achievements have a metric, so impact may have at most 0 lines/);
  const base3 = baseCv(profile, null, NOW);
  assert.ok(base3.impact!.length <= 3 && base3.impact!.every((b) => ["a1", "a3"].includes(b.achievementIds[0])));
});

test("title: always the company title or the market title, whatever the model returns", async () => {
  const res = await tailor(new FakeJsonModel(reply()), job("j"), profile, []);
  assert.equal(res.cv.roles[0].title, "Product Manager (AI/ML)");
  assert.equal(res.cv.roles[1].title, "Product Manager", "an invented title falls back to the company title");
  const html = renderCvHtml(profile, res.cv);
  assert.match(html, /<strong>Product Manager \(AI\/ML\)<\/strong>, MedCo <span class="official">\(company title: Manager, Digital Products\)<\/span>/);
  assert.doesNotMatch(html, /Head of Product/);
  const refined: Profile = { ...profile, roles: [{ ...profile.roles[0], title: "Product Manager", marketTitle: "Product Manager (AI/ML)" }, ...profile.roles.slice(1)] };
  assert.doesNotMatch(renderCvHtml(refined, res.cv), /company title/, "a market title that keeps every word of the company title needs no note");
  // A stored draft or edit with any other title still renders the company title, and the rule check flags it.
  const bad = structuredClone(res.cv);
  bad.roles[0].title = "Director of AI";
  assert.match(renderCvHtml(profile, bad), /<strong>Manager, Digital Products<\/strong>/);
  assert.ok(ruleCheck(profile, bad, [], "").some((f) => f.target === "title:r1" && f.severity === "error"));
  assert.match(buildTailorPrompt(job("j"), profile, []), /title options: "Manager, Digital Products" or "Product Manager \(AI\/ML\)"/);
});

test("market title may not add seniority the company title doesn't have", () => {
  const raw = JSON.parse(JSON.stringify(profile));
  raw.roles[0].marketTitle = "Senior Product Manager (AI/ML)";
  assert.throws(() => ProfileSchema.parse(raw), /senior/);
  raw.roles[0].marketTitle = "Product Manager (AI/ML)";
  assert.doesNotThrow(() => ProfileSchema.parse(raw));
});

test("bullet caps by role age: current 5, previous 3, ended over eight years ago 2", async () => {
  assert.deepEqual(["r1", "r2", "r3"].map((r) => roleBulletCap(profile, r, NOW)), [5, 3, 2]);
  const res = await tailor(new FakeJsonModel(reply()), job("j"), profile, []);
  assert.deepEqual(res.cv.roles.map((r) => r.bullets.length), [5, 3, 2]);
  assert.match(res.cv.roles[0].bullets[0].text, /Line 1/, "a1 is in Selected impact, so a different achievement leads");
  assert.deepEqual(res.cv.roles[0].bullets.map((b) => b.achievementIds[0]), ["a2", "a2", "a1", "a1", "a1"], "impact duplicates sink but stay in Experience");
  const lots: Profile = { ...profile, achievements: [...profile.achievements, ...Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, roleId: "r1", text: `More ${i}` }))] };
  assert.equal(baseCv(lots, null, NOW).roles[0].bullets.length, 5, "baseCv no longer dumps the whole bank");
});

test("needsMetric: only achievements in the draft that really have no number", async () => {
  const res = await tailor(new FakeJsonModel(reply()), job("j"), profile, []);
  assert.deepEqual(res.cv.needsMetric, ["a2"]);
  const fallback = await tailor(new FakeJsonModel(reply({ needsMetric: undefined })), job("j"), profile, []);
  assert.deepEqual(fallback.cv.needsMetric!.sort(), ["a2", "a4"], "without a list from the model, every cited achievement lacking a number");
});

test("claim checks cover impact lines and the outreach message; an invented number in either blocks approval", async () => {
  const r = reply();
  r.impact = [{ text: "Cut report time 50% for 400 clinicians", achievementIds: ["a1"] }];
  r.outreach = { message: "I grew revenue 40% at MedCo. Could we talk?", followUp: "Any news on the 3 roles?", achievementIds: ["a1"] };
  const db = openDb(":memory:");
  insertJob(db, job("greenhouse:q:1", { ats: "lever" }), true, "t");
  const settings = getAppSettings(db);
  const app = approveJob(db, "greenhouse:q:1", settings, profile);
  const model = new FakeJsonModel(r);
  await tailorApplication(db, app.id, profile, { model });
  const out = getApplication(db, app.id)!;
  const msgs = out.flags.filter((f) => f.severity === "error").map((f) => `${f.target}:${f.message}`);
  assert.ok(msgs.some((m) => m.startsWith('impact:0:"50"')), msgs.join("\n"));
  assert.ok(msgs.some((m) => m.startsWith('outreach:"40"')), msgs.join("\n"));
  assert.ok(msgs.some((m) => m.startsWith('outreach-followup:"3"')), msgs.join("\n"));
  assert.equal(out.checkStatus, "flagged");
  assert.ok(approvalBlockers(db, out, settings, profile).some((b) => /flagged claim/.test(b)));
  const checkPrompt = model.calls[1].prompt;
  assert.match(checkPrompt, /### impact:0\nClaim: Cut report time 50%/);
  assert.match(checkPrompt, /### outreach\nClaim: I grew revenue 40%/);
  assert.match(checkPrompt, /<job_posting>[\s\S]*supports statements about the employer or role only/);

  // Claude's verdict on the outreach message is a blocking flag like any other.
  const flags = await claudeCheck(new FakeJsonModel(r, () => ({ results: [{ id: "outreach", supported: false, issue: "40% not in sources" }] })), profile, r, []);
  assert.equal(hasBlockingFlags(flags), true);
});

test("edits: impact, title and outreach go through saveEdits, make the check stale, and titles stay within the two", async () => {
  const db = openDb(":memory:");
  insertJob(db, job("lever:e:1", { ats: "lever" }), true, "t");
  const app = approveJob(db, "lever:e:1", getAppSettings(db), profile);
  await tailorApplication(db, app.id, profile, { model: new FakeJsonModel(reply()) });
  const edited = saveEdits(db, app.id, { impact: { 1: "" }, titles: { r1: "Chief AI Officer", r2: "Product Manager" }, outreachMessage: "Shorter note." }, profile);
  assert.equal(edited.checkStatus, "stale");
  assert.equal(edited.tailored!.impact!.length, 1);
  assert.equal(edited.tailored!.roles[0].title, "Manager, Digital Products");
  assert.equal(edited.tailored!.outreach!.message, "Shorter note.");
});

test("reason for change: the variant for the application's track, else the untied one, else the standard answer", () => {
  const p: Profile = {
    ...profile,
    standardAnswers: { ...profile.standardAnswers, reason_for_change: "Standard reason" },
    answerSettings: { reasonForChange: [{ text: "Platform reason", trackId: "platform" }, { text: "Default variant" }] },
  };
  assert.equal(reasonForChangeFor(p, "platform"), "Platform reason");
  assert.equal(reasonForChangeFor(p, "healthtech"), "Default variant");
  assert.equal(reasonForChangeFor({ ...p, answerSettings: { reasonForChange: [{ text: "Platform reason", trackId: "platform" }] } }, null), "Standard reason");
  assert.throws(() => ProfileSchema.parse({ ...p, answerSettings: { reasonForChange: [{ text: "x", trackId: "nope" }] } }), /doesn't exist/);
  assert.throws(() => ProfileSchema.parse({ ...p, answerSettings: { reasonForChange: [{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }] } }));
});

test("expected CTC only when required: optional answers are left empty and the filler doesn't get a figure", async () => {
  const p: Profile = {
    ...profile,
    standardAnswers: { ...profile.standardAnswers, expected_ctc: "32 LPA", salary_expectation: "Open to discussing", reason_for_change: "Std" },
    answerSettings: { expectedCtcOnlyWhenRequired: true, reasonForChange: [{ text: "Platform reason", trackId: "platform" }] },
  };
  const answers = applyAnswerSettings(p, [
    { question: "Expected CTC (in LPA)", answer: "32 LPA", sourceIds: ["standard:expected_ctc"], required: false },
    { question: "What are your salary expectations?", answer: "32 LPA", sourceIds: [], required: true },
    { question: "Notice period", answer: "60 days", sourceIds: [], required: false },
  ]);
  assert.deepEqual(answers.map((a) => a.answer), ["", "32 LPA", "60 days"]);
  assert.deepEqual(Object.keys(fillableStandardAnswers(p, p.standardAnswers)).filter((k) => /ctc|salary/.test(k)), ["salary_expectation"], "a figure is held back; words are not");
  assert.equal(fillableStandardAnswers(profile, { expected_ctc: "32 LPA" }).expected_ctc, "32 LPA", "off by default");

  // In the queue: no expected_ctc standard answer, and the track's reason variant.
  const db = openDb(":memory:");
  insertJob(db, job("lever:c:1", { ats: "lever", title: "Product Manager, LLM Platform" }), true, "t");
  const settings = getAppSettings(db);
  const app = approveJob(db, "lever:c:1", settings, p);
  assert.equal(app.trackId, "platform");
  await tailorApplication(db, app.id, p, { model: new FakeJsonModel(reply({ roles: goodTailor.roles })) });
  const res = await approveForSubmit(db, app.id, p, settings, async (_h, o) => o);
  assert.equal(res.ok, true, res.reasons.join("; "));
  const [item] = extensionQueue(db, p);
  assert.ok(!item.answers.some((a) => a.question === "expected ctc"));
  assert.equal(item.answers.find((a) => a.question === "reason for change")?.answer, "Platform reason");
});

test("old drafts without the new fields still render, check and approve", async () => {
  const db = openDb(":memory:");
  insertJob(db, job("lever:o:1", { ats: "lever" }), true, "t");
  const settings = getAppSettings(db);
  const app = approveJob(db, "lever:o:1", settings, base);
  const { coverNote, answers: _a, ...oldCv } = structuredClone(goodTailor);
  db.prepare("UPDATE applications SET tailored = ?, cover_note = ?, stage = 'review' WHERE id = ?").run(JSON.stringify(oldCv), coverNote, app.id);
  const checked = await checkApplication(db, app.id, base, { model: new FakeJsonModel() });
  assert.equal(checked.checkStatus, "passed", JSON.stringify(checked.flags));
  let html = "";
  const res = await approveForSubmit(db, app.id, base, settings, async (h, o) => ((html = h), o));
  assert.equal(res.ok, true, res.reasons.join("; "));
  assert.match(html, /<strong>AI Product Manager<\/strong>, MedCo/);
  assert.doesNotMatch(html, /Selected impact/);
});

test("top of the CV: years beside the headline, notice period only when chosen, education placement", () => {
  const p: Profile = {
    ...profile,
    mobility: { homeCountry: "IN", targets: [], remoteFromHome: true, answersByCountry: {}, homeMarket: { totalExperienceYears: 9, relevantExperienceYears: 6, relevantExperienceLabel: "product", noticePeriodDays: 60 } },
  };
  const cv = { ...structuredClone(goodTailor), impact: [{ text: "Cut report time 35%", achievementIds: ["a1"] }] };
  const off = renderCvHtml(p, cv);
  assert.match(off, /AI Product Manager for GenAI products <span class="years">· 9 yrs total · 6 yrs product<\/span>/);
  assert.doesNotMatch(off, /Notice period/);
  assert.ok(off.indexOf("Selected impact") < off.indexOf("Experience") && off.indexOf("Experience") < off.indexOf("Education"));
  const on = renderCvHtml({ ...p, cvSettings: { noticeOnCv: true, educationPlacement: "top" } }, cv);
  assert.match(on, /Notice period: 60 days/);
  assert.ok(on.indexOf("Education") < on.indexOf("Selected impact"));
  assert.doesNotMatch(renderCvHtml(profile, cv), /yrs/, "no years unless entered");
});

const cvWith = (over: Record<string, unknown>) => {
  const cv = structuredClone(baseCv(profile, null, NOW)) as ReturnType<typeof baseCv>;
  return Object.assign(cv, over);
};

test("first person: caught as whole words in CV text, with conservative exclusions", () => {
  for (const t of ["a tool I shipped", "I've led it", "I'm owning", "my team", "gave me access", "we shipped", "our platform", "helped us grow", "We built it", "I\u2019d lead"]) {
    assert.ok(firstPersonWords(t).length > 0, t);
  }
  for (const t of [
    "Ran Phase I trials", "Raised Series I funding", "Class I devices", "Built I/O layer", "Expanded in the US and EU", "US-based customers",
    "Shipped a slotting tool adopted by 40 customers", "Hit 5 usage targets", "Weekend summit", "Me&Co account", "Led the ME region", "Grade I listed",
  ]) {
    assert.deepEqual(firstPersonWords(t), [], t);
  }
});

test("first person: an error on headline, summary, impact and bullets; not on cover note, outreach or answers", () => {
  const cv = cvWith({
    headline: "Product manager who ships",
    summary: "I build AI products",
    impact: [{ text: "40 enterprise customers adopted a slotting tool I shipped", achievementIds: ["a1"] }],
  });
  cv.roles[0].bullets[0] = { text: "Cut report time 35% for 400 clinicians with my team", achievementIds: ["a1"] };
  const answers = [{ question: "Why us?", answer: "I like your product", sourceIds: [], required: false }];
  const flags = ruleCheck(profile, cv, answers, "I would love to join us", "").filter((f) => f.message.startsWith("First person"));
  assert.deepEqual(flags.map((f) => f.target).sort(), ["bullet:r1:0", "impact:0", "summary"]);
  assert.ok(flags.every((f) => f.severity === "error"));
  assert.match(flags.find((f) => f.target === "impact:0")!.message, /"I"/);
  assert.equal(hasBlockingFlags(flags), true);
});

test("near-duplicates: same numbers and mostly the same words", () => {
  assert.ok(nearDuplicate(
    "27% lower average handling time for 1,200 dispatchers using an LLM-based exception assistant",
    "Cut average handling time 27% for 1,200 dispatchers by launching an LLM-based shipment exception assistant",
  ));
  assert.ok(!nearDuplicate(
    "27% lower average handling time for 1,200 dispatchers using an LLM-based exception assistant",
    "Led a team of 6 to build the LLM exception assistant on Bedrock, rolled out to 1,200 dispatchers across 4 hubs",
  ));
  assert.ok(!nearDuplicate("Cut report time 35%", "Cut report time 40%"), "different numbers are never duplicates");
});

test("a bullet that repeats its impact line gets a warning; one that adds the how does not", () => {
  const impact = [{ text: "Cut report time 35% for 400 clinicians", achievementIds: ["a1"] }];
  const dupe = cvWith({ impact });
  dupe.roles[0].bullets = [{ text: "Cut report time 35% for 400 field clinicians", achievementIds: ["a1"] }];
  const warn = ruleCheck(profile, dupe, [], "", "").filter((f) => f.target === "bullet:r1:0" && /Repeats Selected impact/.test(f.message));
  assert.equal(warn.length, 1);
  assert.equal(warn[0].severity, "warning");
  const fresh = cvWith({ impact });
  fresh.roles[0].bullets = [{ text: "Launched a GenAI assistant for 400 field clinicians, built with a team of five on Bedrock", achievementIds: ["a1"] }];
  assert.equal(ruleCheck(profile, fresh, [], "", "").filter((f) => /Repeats Selected impact/.test(f.message)).length, 0);
});

test("old drafts without impact still load and check", () => {
  const cv = cvWith({});
  delete (cv as { impact?: unknown }).impact;
  assert.doesNotThrow(() => ruleCheck(profile, cv, [], "", ""));
});

test("impact lines name the employer the result came from, taken from the cited achievement's role", () => {
  const first = profile.achievements.find((a) => a.roleId)!;
  const company = profile.roles.find((r) => r.id === first.roleId)!.company;
  const cv = { ...structuredClone(goodTailor), impact: [{ text: "Cut report time 35%", achievementIds: [first.id] }] };
  assert.ok(renderCvHtml(profile, cv).includes(`Cut report time 35% <span class="at">(${company})</span>`));
  // Not repeated when the line already names the company, and not shown when the sources span two roles or are unknown.
  const named = { ...cv, impact: [{ text: `Cut report time 35% at ${company}`, achievementIds: [first.id] }] };
  assert.doesNotMatch(renderCvHtml(profile, named), /class="at"/);
  const unknown = { ...cv, impact: [{ text: "Cut report time 35%", achievementIds: ["nope"] }] };
  assert.doesNotMatch(renderCvHtml(profile, unknown), /class="at"/);
});
