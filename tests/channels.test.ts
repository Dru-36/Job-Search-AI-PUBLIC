import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../src/lib/db";
import { getAppSettings, saveAppSettings } from "../src/lib/app-settings";
import {
  approvalBlockers, approveJob, getApplication, listApplications, setStage, tailorApplication, type Stage,
} from "../src/lib/applications";
import { overrideCompanyRule, setChannel, type Channel } from "../src/lib/channels";
import { draftFollowUp, followUpState, checkFollowUp } from "../src/lib/followup";
import { callsToday, insertJob } from "../src/lib/jobs";
import { inboundContacts, MIN_RATE_SAMPLE, pipeline, readRate, setInboundContacts, weekStart } from "../src/lib/metrics";
import type { JsonCall, JsonModel } from "../src/lib/engines/claude-code";
import { FakeJsonModel, job, profile } from "./helpers";

type Db = ReturnType<typeof openDb>;
let seq = 0;

/** A draft application at `company`, created through Gate 1. */
function draft(db: Db, company = "Acme", channel?: Channel) {
  const id = `lever:ch:${++seq}`;
  insertJob(db, job(id, { ats: "lever", company, title: `PM ${seq}` }), true, "t");
  return approveJob(db, id, getAppSettings(db), profile, channel);
}

/** An application moved by hand to `stage`, with its submission dated `daysAgo`. */
function at(db: Db, stage: Stage, opts: { company?: string; channel?: Channel; daysAgo?: number; path?: Stage[] } = {}) {
  const app = draft(db, opts.company ?? `Co${seq}`, opts.channel);
  for (const s of opts.path ?? []) setStage(db, app.id, s);
  setStage(db, app.id, stage);
  if (opts.daysAgo !== undefined) {
    db.prepare("UPDATE applications SET submitted_at = ? WHERE id = ?").run(new Date(Date.now() - opts.daysAgo * 864e5).toISOString(), app.id);
  }
  return app.id;
}

/* ---------- Channel: default, migration ---------- */

test("channel defaults to cold, can be set at creation and changed, and refuses unknown values", () => {
  const db = openDb(":memory:");
  const a = draft(db);
  assert.equal(a.channel, "cold");
  assert.equal(a.channelNote, null);
  const b = draft(db, "Beta", "referral");
  assert.equal(b.channel, "referral");
  setChannel(db, a.id, "direct", "  messaged Priya, head of product ");
  assert.deepEqual([getApplication(db, a.id)!.channel, getApplication(db, a.id)!.channelNote], ["direct", "messaged Priya, head of product"]);
  assert.throws(() => setChannel(db, a.id, "friend" as Channel), /Unknown channel/);
  assert.equal(listApplications(db).length, 2);
});

test("an old database without the new columns is migrated and its applications read as cold", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "channels-")), "old.db");
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE jobs (id TEXT PRIMARY KEY, company TEXT NOT NULL, ats TEXT NOT NULL, title TEXT NOT NULL, location TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', posted_at TEXT, discovered_at TEXT NOT NULL, prefilter_pass INTEGER NOT NULL DEFAULT 0,
    prefilter_reason TEXT, fit_score INTEGER, fit_engine TEXT, status TEXT NOT NULL DEFAULT 'new', decided_at TEXT, reject_reason TEXT);
    CREATE TABLE applications (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id), stage TEXT NOT NULL,
    tailored TEXT, cover_note TEXT, questions TEXT, answers TEXT, flags TEXT, check_status TEXT NOT NULL DEFAULT 'pending', keywords TEXT,
    dry_run INTEGER NOT NULL DEFAULT 1, max_stage_rank INTEGER NOT NULL DEFAULT 0, submission TEXT, notes TEXT, error TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, approved_at TEXT, submitted_at TEXT);
    INSERT INTO jobs (id, company, ats, title, url, discovered_at) VALUES ('j1', 'Old Co', 'lever', 'PM', 'https://x', '2026-01-01');
    INSERT INTO applications (job_id, stage, created_at, updated_at, max_stage_rank, submitted_at) VALUES ('j1', 'submitted', '2026-01-02', '2026-01-02', 4, '2026-01-02');`);
  old.close();
  const db = openDb(file);
  const app = getApplication(db, 1)!;
  assert.equal(app.channel, "cold");
  assert.equal(app.channelNote, null);
  assert.equal(app.followedUpAt, null);
  assert.equal(pipeline(db).byChannel[0].key, "Cold");
});

/* ---------- Metrics ---------- */

test("sample-size rule: under 30 applications there is no rate, only counts", () => {
  assert.deepEqual(readRate(2, 9), { count: 2, of: 9, rate: null });
  assert.equal(readRate(2, MIN_RATE_SAMPLE - 1).rate, null);
  assert.equal(readRate(3, MIN_RATE_SAMPLE).rate, 0.1);
  assert.equal(MIN_RATE_SAMPLE, 30);
});

test("metrics by channel, qualified conversations (recruiter screen or beyond) and applications per interview", () => {
  const db = openDb(":memory:");
  at(db, "submitted");
  at(db, "screen", { channel: "referral", path: ["submitted"] });
  at(db, "interview", { channel: "referral", path: ["submitted", "screen"] });
  at(db, "rejected", { channel: "cold", path: ["submitted", "screen"] });
  at(db, "screen", { channel: "recruiter_inbound" });
  const p = pipeline(db);
  assert.equal(p.tiles.applied, 5);
  assert.equal(p.qualified.total, 4);
  assert.equal(p.qualified.thisWeek, 4, "the moves just happened");
  assert.deepEqual(p.qualified.byChannel, [
    { channel: "cold", count: 1 }, { channel: "referral", count: 2 }, { channel: "recruiter_inbound", count: 1 },
  ]);
  const row = (k: string) => p.byChannel.find((r) => r.key === k)!;
  assert.deepEqual(
    [row("Referral").applied, row("Referral").responses, row("Referral").screens, row("Referral").interviews],
    [2, 2, 2, 1],
  );
  assert.equal(row("Cold").applied, 2);
  assert.equal(row("Cold").responses, 1);
  assert.equal(row("Recruiter inbound").screens, 1);
  assert.equal(p.qualified.rate, null, "5 applications: no rate");
  assert.equal(p.applicationsPerInterview, null, "too few to read");
});

test("applications per interview and the qualified rate appear once there are 30 applications", () => {
  const db = openDb(":memory:");
  for (let i = 0; i < 28; i++) at(db, "submitted");
  at(db, "interview", { path: ["submitted", "screen"] });
  at(db, "screen", { path: ["submitted"] });
  const p = pipeline(db);
  assert.equal(p.tiles.applied, 30);
  assert.equal(p.applicationsPerInterview, 30);
  assert.equal(p.qualified.rate, 2 / 30);
});

test("cohorts group by submission week, count replies as of now, and mark young ones as still maturing", () => {
  const db = openDb(":memory:");
  const now = new Date(2026, 10, 18, 12); // Wed 18 Nov 2026
  const submitted = (y: number, m: number, d: number, stage: Stage = "submitted") => {
    const id = at(db, stage, { path: stage === "submitted" ? [] : ["submitted"] });
    db.prepare("UPDATE applications SET submitted_at = ? WHERE id = ?").run(new Date(y, m, d, 10).toISOString(), id);
    return id;
  };
  submitted(2026, 9, 13);               // week of 12 Oct: ended 30 days ago
  submitted(2026, 9, 14, "screen");     // same cohort, one reply
  submitted(2026, 9, 28);               // week of 26 Oct: ended 16 days ago
  submitted(2026, 10, 3);               // week of 2 Nov: ended 9 days ago
  const p = pipeline(db, { now });
  const by = Object.fromEntries(p.cohorts.map((c) => [c.week, c]));
  assert.equal(by["2026-10-12"].applied, 2);
  assert.equal(by["2026-10-12"].responses, 1);
  assert.equal(by["2026-10-12"].screens, 1);
  assert.equal(by["2026-10-12"].maturing, false, "every application in it is over 21 days old");
  assert.equal(by["2026-10-26"].maturing, true);
  assert.equal(by["2026-11-02"].maturing, true);
  assert.deepEqual(p.cohorts.map((c) => c.week), ["2026-11-02", "2026-10-26", "2026-10-12"], "newest first");
  assert.equal(weekStart(new Date(2026, 9, 14)), "2026-10-12");
});

test("rejection stage: the furthest stage reached before the rejection", () => {
  const db = openDb(":memory:");
  at(db, "rejected", { path: ["submitted"] });
  at(db, "rejected", { path: ["submitted"] });
  at(db, "rejected", { path: ["submitted", "screen"] });
  at(db, "rejected", { path: ["submitted", "screen", "interview"] });
  at(db, "withdrawn", { path: ["submitted", "screen"] });
  assert.deepEqual(pipeline(db).rejectedAfter, { application: 2, screen: 1, interview: 1 });
  assert.equal(getApplication(db, 4)!.maxStageRank, 6, "the data is max_stage_rank, which only goes up");
});

test("inbound recruiter contacts: a hand-entered weekly count, stored in settings", () => {
  const db = openDb(":memory:");
  const now = new Date(2026, 10, 18, 12);
  setInboundContacts(db, "2026-11-16", 3);
  setInboundContacts(db, "2026-11-09", 1);
  setInboundContacts(db, "2026-11-16", 4); // corrected
  const c = inboundContacts(db, now);
  assert.equal(c.thisWeek, 4);
  assert.equal(c.weeks.length, 8);
  assert.equal(c.weeks.at(-2)!.count, 1);
  assert.equal(c.weeks[0].count, null, "not entered");
  assert.equal(c.last4, 5);
  assert.throws(() => setInboundContacts(db, "2026-11-16", -1), /whole number/);
  assert.throws(() => setInboundContacts(db, "yesterday", 1), /week/);
  assert.equal(pipeline(db, { now }).inbound.thisWeek, 4);
});

/* ---------- Company rule ---------- */

const companyBlock = (db: Db, id: number, s = getAppSettings(db)) =>
  approvalBlockers(db, getApplication(db, id)!, s, profile).filter((r) => /active application|within the last/.test(r));

test("company cap: the default allows 2 active applications at a company; the third is blocked", () => {
  const db = openDb(":memory:");
  assert.equal(getAppSettings(db).maxActivePerCompany, 2);
  assert.equal(getAppSettings(db).cooldownDays, 0);
  const one = at(db, "submitted", { company: "Zed" });
  at(db, "interview", { company: "Zed", path: ["submitted", "screen"] });
  const third = draft(db, "Zed");
  const reasons = companyBlock(db, third.id);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /already have 2 active applications at Zed/);
  assert.match(reasons[0], /limit is 2/);
  // Company names match without regard to case or spacing; another company is unaffected.
  insertJob(db, job("lever:ch:zed", { ats: "lever", company: " ZED " }), true, "t");
  assert.equal(companyBlock(db, approveJob(db, "lever:ch:zed", getAppSettings(db)).id).length, 1);
  assert.equal(companyBlock(db, draft(db, "Other").id).length, 0);
  // Only two in a row; one active is fine.
  const settings = saveAppSettings(db, { maxActivePerCompany: 3 });
  assert.equal(companyBlock(db, third.id, settings).length, 0);
  void one;
});

test("company cap: closed, withdrawn, no-response and offer stages don't count; approved, pre-filled, screen do", () => {
  const db = openDb(":memory:");
  for (const s of ["rejected", "withdrawn", "no_response", "offer"] as Stage[]) at(db, s, { company: "Quiet", path: ["submitted"] });
  assert.equal(companyBlock(db, draft(db, "Quiet").id).length, 0, "nothing active");
  at(db, "approved", { company: "Busy" });
  at(db, "prefilled", { company: "Busy" });
  assert.equal(companyBlock(db, draft(db, "Busy").id).length, 1, "approved and pre-filled are active");
});

test("company cap: referral, recruiter, agency and direct skip both rules; cold does not", () => {
  const db = openDb(":memory:");
  const settings = saveAppSettings(db, { maxActivePerCompany: 1, cooldownDays: 30 });
  at(db, "submitted", { company: "Pivot" });
  const cold = draft(db, "Pivot");
  assert.equal(companyBlock(db, cold.id, settings).length, 2, "cap and cooldown both apply to a cold application");
  for (const channel of ["referral", "recruiter_inbound", "agency", "direct"] as Channel[]) {
    setChannel(db, cold.id, channel);
    assert.deepEqual(companyBlock(db, cold.id, settings), [], channel);
  }
  setChannel(db, cold.id, "cold");
  assert.equal(companyBlock(db, cold.id, settings).length, 2);
});

test("cooldown is an optional second rule: off by default, on when set", () => {
  const db = openDb(":memory:");
  at(db, "submitted", { company: "Cool" });
  const next = draft(db, "Cool");
  assert.equal(companyBlock(db, next.id).length, 0);
  const on = saveAppSettings(db, { cooldownDays: 14 });
  const r = companyBlock(db, next.id, on);
  assert.equal(r.length, 1);
  assert.match(r[0], /within the last 14 days/);
});

test("apply anyway needs a typed reason, which is kept in the history; it lifts the rule for that application only", () => {
  const db = openDb(":memory:");
  at(db, "submitted", { company: "Dup" });
  at(db, "submitted", { company: "Dup" });
  const a = draft(db, "Dup");
  const b = draft(db, "Dup");
  assert.equal(companyBlock(db, a.id).length, 1);
  assert.throws(() => overrideCompanyRule(db, a.id, "   "), /reason/);
  assert.throws(() => overrideCompanyRule(db, a.id, "ok"), /reason/);
  assert.equal(companyBlock(db, a.id).length, 1, "still blocked");
  overrideCompanyRule(db, a.id, "Different team, hiring manager asked me to apply");
  assert.deepEqual(companyBlock(db, a.id), []);
  assert.equal(companyBlock(db, b.id).length, 1, "the other application is still limited");
  const after = getApplication(db, a.id)!;
  assert.equal(after.companyOverride, "Different team, hiring manager asked me to apply");
  assert.match(after.notes ?? "", /Applied anyway past the company limit: Different team/);
  const ev = db.prepare("SELECT payload FROM events WHERE type = 'company_rule_overridden'").get() as { payload: string };
  assert.match(ev.payload, /hiring manager asked me/);
});

test("settings: an untouched legacy 30-day cooldown is switched off, a chosen one is kept", () => {
  const db = openDb(":memory:");
  const store = (v: object) => db.prepare("INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(v));
  store({ submitDailyCap: 5, cooldownDays: 30 });
  assert.equal(getAppSettings(db).cooldownDays, 0);
  assert.equal(getAppSettings(db).maxActivePerCompany, 2);
  store({ submitDailyCap: 5, cooldownDays: 45 });
  assert.equal(getAppSettings(db).cooldownDays, 45);
  // Once saved with the new field, 30 is a real choice.
  saveAppSettings(db, { cooldownDays: 30 });
  assert.equal(getAppSettings(db).cooldownDays, 30);
});

/* ---------- Follow-up ---------- */

/** A model that answers every call with one message and remembers what it was asked. */
class FollowUpModel implements JsonModel {
  calls: JsonCall[] = [];
  constructor(public message: string | (() => never)) {}
  async runJson(call: JsonCall): Promise<unknown> {
    this.calls.push(call);
    if (typeof this.message === "function") this.message();
    return { message: this.message };
  }
}

const GOOD = "I applied for the PM role at Acme recently and am still very interested. At MedCo I launched a GenAI assistant for 400 field clinicians, cutting report time 35%, which looks close to your GenAI roadmap. I'd be glad to talk whenever suits you.";

/** A tailored application submitted `daysAgo` days ago. */
async function sent(db: Db, daysAgo: number) {
  const app = draft(db, "Acme");
  await tailorApplication(db, app.id, profile, { model: new FakeJsonModel() });
  setStage(db, app.id, "submitted");
  db.prepare("UPDATE applications SET submitted_at = ? WHERE id = ?").run(new Date(Date.now() - daysAgo * 864e5).toISOString(), app.id);
  return app.id;
}

test("follow-up draft: written from the sent CV, saved with its date, logged and counted against the daily cap", async () => {
  const db = openDb(":memory:");
  const id = await sent(db, 9);
  assert.equal(followUpState(getApplication(db, id)!), "eligible");
  const before = callsToday(db, "claude-code");
  const model = new FollowUpModel(GOOD);
  const { text, app } = await draftFollowUp(db, id, profile, { model });
  assert.equal(text, GOOD);
  assert.equal(app.followupText, GOOD);
  assert.match(app.followedUpAt ?? "", /^\d{4}-\d\d-\d\dT/);
  // The prompt carries the title, the company and the CV results; nothing else about the candidate's claims.
  const prompt = model.calls[0].prompt;
  assert.match(prompt, /Role applied for: PM \d+ at Acme/);
  assert.match(prompt, /Launched a GenAI assistant for 400 field clinicians/);
  assert.match(prompt, /Submitted on: /);
  assert.match(model.calls[0].system, /2 or 3 sentences/);
  // Logged like other calls and counted against the cap.
  assert.equal(callsToday(db, "claude-code"), before + 1);
  const row = db.prepare("SELECT purpose, error FROM llm_calls ORDER BY id DESC LIMIT 1").get() as { purpose: string; error: string | null };
  assert.deepEqual({ ...row }, { purpose: "followup", error: null });
  assert.equal(followUpState(app), "done");
});

test("follow-up draft: a number that is not in the sent CV fails the check and nothing is saved", async () => {
  const db = openDb(":memory:");
  const id = await sent(db, 9);
  const invented = new FollowUpModel(GOOD.replace("cutting report time 35%", "cutting report time 60%"));
  await assert.rejects(draftFollowUp(db, id, profile, { model: invented }), /60/);
  const app = getApplication(db, id)!;
  assert.equal(app.followedUpAt, null, "still eligible");
  assert.equal(app.followupText, null);
  assert.equal(followUpState(app), "eligible");
  // The call happened, so it is logged and counted.
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM llm_calls WHERE purpose = 'followup'").get() as { n: number }).n, 1);
  // A number from the CV is fine; the pure check agrees.
  assert.deepEqual(checkFollowUp(profile, app, GOOD, "PM"), []);
  assert.ok(checkFollowUp(profile, app, "Our team of 500 would love to hear from you again soon.", "PM").some((f) => /500/.test(f.message)));
});

test("follow-up: one per application, only after 7 days with no reply, never for a replied or tailored-less application", async () => {
  const db = openDb(":memory:");
  const young = await sent(db, 3);
  assert.equal(followUpState(getApplication(db, young)!), "too_early");
  await assert.rejects(draftFollowUp(db, young, profile, { model: new FollowUpModel(GOOD) }), /Wait until 7 days/);

  const id = await sent(db, 8);
  const model = new FollowUpModel(GOOD);
  await draftFollowUp(db, id, profile, { model });
  await assert.rejects(draftFollowUp(db, id, profile, { model }), /already followed up/);
  assert.equal(model.calls.length, 1, "the second attempt made no call");

  const replied = await sent(db, 12);
  setStage(db, replied, "screen");
  assert.equal(followUpState(getApplication(db, replied)!), "unavailable");
  await assert.rejects(draftFollowUp(db, replied, profile, { model }), /hasn't had a reply|submitted/);

  const bare = at(db, "submitted", { daysAgo: 10 });
  await assert.rejects(draftFollowUp(db, bare, profile, { model }), /no tailored CV/);
});

test("follow-up respects the daily Claude cap, and a failing model is logged without using up the follow-up", async () => {
  const db = openDb(":memory:");
  const id = await sent(db, 9);
  const used = callsToday(db, "claude-code");
  const model = new FollowUpModel(GOOD);
  await assert.rejects(draftFollowUp(db, id, profile, { model, dailyCap: used }), /daily Claude Code cap/);
  assert.equal(model.calls.length, 0);
  assert.equal(callsToday(db, "claude-code"), used);

  const broken = new FollowUpModel(() => { throw new Error("usage limit"); });
  await assert.rejects(draftFollowUp(db, id, profile, { model: broken }), /usage limit/);
  const row = db.prepare("SELECT error FROM llm_calls WHERE purpose = 'followup'").get() as { error: string };
  assert.match(row.error, /usage limit/);
  assert.equal(getApplication(db, id)!.followedUpAt, null);
  // With room under the cap it works, and the pipeline's waiting list reports it.
  await draftFollowUp(db, id, profile, { model, dailyCap: used + 5 });
  const waiting = pipeline(db).ageing.find((r) => r.applicationId === id)!;
  assert.equal(waiting.followupText, GOOD);
  assert.ok(waiting.followedUpAt);
});
