import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/lib/db";
import { getAppSettings, saveAppSettings } from "../src/lib/app-settings";
import {
  approvalBlockers, approveForSubmit, approveJob, checkApplication, extensionQueue, getApplication,
  recordExtensionResult, saveEdits, setDryRun, setStage, tailorApplication,
} from "../src/lib/applications";
import { callsToday, importJob, recentFeedback, decide, insertJob } from "../src/lib/jobs";
import { insights } from "../src/lib/metrics";
import { FakeJsonModel, goodTailor, job, profile } from "./helpers";

const noPdf = async (_html: string, out: string) => out;
const ghQuestions = async () => ({
  questions: [
    { label: "First Name", required: true, fields: [{ name: "first_name", type: "input_text" }] },
    { label: "What is your notice period?", required: true, fields: [{ name: "question_1", type: "input_text" }] },
    { label: "Do you need sponsorship?", required: true, fields: [{ name: "question_2", type: "multi_value_single_select", values: [{ label: "Yes" }, { label: "No" }] }] },
  ],
});

function setup(dbJob = job("greenhouse:acme:1", { company: "Acme" })) {
  const db = openDb(":memory:");
  insertJob(db, dbJob, true, "test");
  const settings = getAppSettings(db);
  const app = approveJob(db, dbJob.id, settings);
  return { db, settings, app };
}

test("Gate 1 approval opens one draft application in dry-run mode", () => {
  const { db, app, settings } = setup();
  assert.equal(app.stage, "drafting");
  assert.equal(app.dryRun, true);
  assert.equal(approveJob(db, app.jobId, settings).id, app.id);
});

test("tailoring pulls Greenhouse questions, skips standard fields, runs both checks and lands in Gate 2", async () => {
  const { db, app } = setup();
  const model = new FakeJsonModel();
  const out = await tailorApplication(db, app.id, profile, { model, fetcher: ghQuestions });
  assert.equal(out.stage, "review");
  assert.deepEqual(out.questions.map((q) => q.label), ["What is your notice period?", "Do you need sponsorship?"]);
  assert.deepEqual(out.questions[1].options, ["Yes", "No"]);
  // Sponsorship had no answer from the model and is required: blocks approval.
  assert.equal(out.checkStatus, "flagged");
  assert.ok(out.flags.some((f) => f.target === "answer:1" && f.severity === "error"));
  assert.ok(out.keywords && out.keywords.coverage > 0);
  assert.equal(callsToday(db, "claude-code"), 2); // tailor + check
});

test("edits make the check stale; re-check passes; approve renders the PDF and queues it", async () => {
  const { db, app, settings } = setup();
  const model = new FakeJsonModel();
  await tailorApplication(db, app.id, profile, { model, fetcher: ghQuestions });
  let a = saveEdits(db, app.id, { answers: { 1: "No" } });
  assert.equal(a.checkStatus, "stale");
  assert.deepEqual(approvalBlockers(db, a, settings, profile).length > 0, true);
  a = await checkApplication(db, app.id, profile, { model });
  assert.equal(a.checkStatus, "passed", JSON.stringify(a.flags));

  let rendered = "";
  const res = await approveForSubmit(db, app.id, profile, settings, async (html, out) => ((rendered = html), out));
  assert.equal(res.ok, true, res.reasons.join("; "));
  assert.equal(res.app.stage, "approved");
  assert.match(rendered, /Launched a GenAI assistant/);

  const [item] = extensionQueue(db, profile);
  assert.equal(item.applicationId, app.id);
  assert.equal(item.autoSubmit, false, "dry run never auto-submits");
  assert.equal(item.fields.firstName, "Test");
  assert.ok(item.answers.some((x) => x.question === "Do you need sponsorship?" && x.answer === "No"));
});

test("a Claude check that can't run blocks approval", async () => {
  const { db, app } = setup(job("lever:acme:2", { ats: "lever" }));
  const model = new FakeJsonModel(goodTailor, () => { throw new Error("usage limit"); });
  const a = await tailorApplication(db, app.id, profile, { model });
  assert.equal(a.checkStatus, "flagged");
  assert.ok(a.flags.some((f) => f.id === "claude-check-missing"));
});

test("daily Claude Code cap stops tailoring before any call", async () => {
  const { db, app } = setup(job("lever:acme:3", { ats: "lever" }));
  const model = new FakeJsonModel();
  await assert.rejects(tailorApplication(db, app.id, profile, { model, dailyCap: 1 }), /daily Claude Code cap/);
  assert.equal(model.calls.length, 0);
});

test("failed tailoring keeps the draft and records the error", async () => {
  const { db, app } = setup(job("lever:acme:4", { ats: "lever" }));
  const model = new FakeJsonModel({ nonsense: true });
  const a = await tailorApplication(db, app.id, profile, { model });
  assert.equal(a.stage, "drafting");
  assert.match(a.error ?? "", /Tailoring failed/);
});

async function queued(id: string, company: string, ats: "lever" | "workday" = "lever") {
  const { db, app, settings } = setup(job(id, { ats, company }));
  const model = new FakeJsonModel();
  await tailorApplication(db, app.id, profile, { model });
  const res = await approveForSubmit(db, app.id, profile, settings, noPdf);
  assert.equal(res.ok, true, res.reasons.join("; "));
  return { db, app, settings, model };
}

test("auto-submit only for Greenhouse, Lever and Ashby with dry run off", async () => {
  const lever = await queued("lever:a:1", "A");
  setDryRun(lever.db, lever.app.id, false);
  assert.equal(extensionQueue(lever.db, profile)[0].autoSubmit, true);
  const wd = await queued("workday:b:1", "B", "workday");
  setDryRun(wd.db, wd.app.id, false);
  assert.equal(extensionQueue(wd.db, profile)[0].autoSubmit, false);
});

test("extension results: submitted moves the funnel; needs_input sends it back with the new questions", async () => {
  const one = await queued("lever:c:1", "C");
  const sub = recordExtensionResult(one.db, one.app.id, { outcome: "submitted", confirmation: "Thanks!" });
  assert.equal(sub.stage, "submitted");
  assert.ok(sub.submittedAt);
  assert.throws(() => recordExtensionResult(one.db, one.app.id, { outcome: "submitted" }), /isn't queued/);

  const two = await queued("lever:d:1", "D");
  const back = recordExtensionResult(two.db, two.app.id, {
    outcome: "needs_input",
    unknownFields: [{ label: "Years of experience with LLMs?", required: true }],
  });
  assert.equal(back.stage, "needs_input");
  assert.equal(back.checkStatus, "stale");
  assert.ok(back.answers.some((a) => a.question === "Years of experience with LLMs?" && a.required && a.answer === ""));
  assert.equal(back.approvedAt, null);
});

test("guardrails: daily submission cap and the optional company cooldown", async () => {
  const { db, app, settings } = await queued("lever:e:1", "Echo");
  recordExtensionResult(db, app.id, { outcome: "submitted" });

  insertJob(db, job("lever:e:2", { ats: "lever", company: "Echo" }), true, "t");
  const second = approveJob(db, "lever:e:2", settings);
  await tailorApplication(db, second.id, profile, { model: new FakeJsonModel() });
  // The flat cooldown is off by default now: one active application at Echo doesn't block a second (the cap is 2).
  assert.ok(!approvalBlockers(db, getApplication(db, second.id)!, settings, profile).some((r) => /Echo/.test(r)));
  // Switched on, it is a second rule beside the per-company cap.
  const withCooldown = saveAppSettings(db, { cooldownDays: 30 });
  const blocked = approvalBlockers(db, getApplication(db, second.id)!, withCooldown, profile);
  assert.ok(blocked.some((r) => r.includes("within the last 30 days")));

  const tight = saveAppSettings(db, { submitDailyCap: 1, cooldownDays: 0 });
  const capped = approvalBlockers(db, getApplication(db, second.id)!, tight, profile);
  assert.ok(capped.some((r) => r.includes("Daily cap")));
});

test("manual stages, funnel metrics and the learning-loop feedback", async () => {
  const { db, app } = await queued("lever:f:1", "Foxtrot");
  recordExtensionResult(db, app.id, { outcome: "submitted" });
  setStage(db, app.id, "interview", "Hiring manager call");
  setStage(db, app.id, "rejected");
  importJob(db, job("other:manual:1", { ats: "other", company: "Golf", title: "PM, Billing" }));
  decide(db, "other:manual:1", "rejected", "no AI scope");

  const i = insights(db);
  assert.equal(i.submitted, 1);
  assert.equal(i.interviews, 1, "rejection after interview still counts the interview");
  assert.equal(i.interviewRate, 1);
  assert.deepEqual(i.topRejectReasons, [{ reason: "no ai scope", count: 1 }]);

  const fb = recentFeedback(db);
  assert.equal(fb.approved[0].company, "Foxtrot");
  assert.equal(fb.rejected[0].reason, "no AI scope");
});

test("closed posting: tailoring skipped, approval blocked, queue skips it, dashboard lists it", async () => {
  const { syncBoard, applicationsOnClosedJobs } = await import("../src/lib/jobs");
  // Closed before tailoring: no Claude calls are spent.
  const one = setup(job("lever:zulu:1", { ats: "lever", company: "Zulu" }));
  syncBoard(one.db, "lever:zulu:", new Set());
  const model = new FakeJsonModel();
  const skipped = await tailorApplication(one.db, one.app.id, profile, { model });
  assert.equal(model.calls.length, 0);
  assert.match(skipped.error ?? "", /taken down/);

  // Closed after approval: blocked at Gate 2 and dropped from the extension's queue.
  const two = await queued("lever:yank:1", "Yankee");
  syncBoard(two.db, "lever:yank:", new Set());
  assert.equal(extensionQueue(two.db, profile).length, 0);
  assert.ok(approvalBlockers(two.db, getApplication(two.db, two.app.id)!, two.settings, profile).some((r) => r.includes("taken down")));
  assert.deepEqual(applicationsOnClosedJobs(two.db).map((a) => a.company), ["Yankee"]);
});
