import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/lib/db";
import { getAppSettings, saveAppSettings } from "../src/lib/app-settings";
import {
  approveForSubmit, approveJob, extensionQueue, getApplication, markNoResponse, recordExtensionResult, setStage, tailorApplication,
} from "../src/lib/applications";
import { insertJob, setFitScore, getJob } from "../src/lib/jobs";
import { answersFor, evaluateEligibility, regionCovers, type Mobility, type WorkAuth } from "../src/lib/mobility";
import { pipeline, weekStart } from "../src/lib/metrics";
import { todaysPicks } from "../src/lib/picks";
import { prefilter } from "../src/lib/prefilter";
import { parseScore, buildScoringPrompt } from "../src/lib/engines/prompt";
import { scorePending } from "../src/lib/pipeline";
import { renderCvHtml } from "../src/lib/cv";
import { FakeEngine, FakeJsonModel, goodTailor, job, profile as base } from "./helpers";
import type { Profile, RawJob } from "../src/lib/types";
import type { ScoreOutput } from "../src/lib/engines/types";

const mobility: Mobility = {
  homeCountry: "IN",
  remoteFromHome: true,
  targets: [
    { country: "SG", mode: "relocate_sponsored", priority: 1 },
    { country: "NL", mode: "relocate_sponsored", priority: 2 },
    { country: "AU", mode: "relocate_own_visa", priority: 3 },
  ],
  answersByCountry: {
    remote: { sponsorship: "No sponsorship needed: remote from India." },
    SG: { sponsorship: "Yes, I need Employment Pass sponsorship." },
  },
};
const profile: Profile = { ...base, mobility };
const wa = (over: Partial<WorkAuth>): WorkAuth => ({
  arrangement: "onsite", countries: [], regions: [], sponsorship: "not_mentioned", relocationSupport: "not_mentioned", ...over,
});

/* ---------- Eligibility rules ---------- */

test("no mobility profile: nothing is checked or filtered", () => {
  assert.equal(evaluateEligibility(wa({ countries: ["US"] }), undefined).status, "unchecked");
});

test("remote: allowed from home → eligible; restricted elsewhere → ineligible; unstated → risky", () => {
  assert.deepEqual(evaluateEligibility(wa({ arrangement: "remote", regions: ["worldwide"] }), mobility), {
    status: "eligible", country: "IN", mode: "remote_from_home", reason: "Remote, open to people in India",
  });
  assert.equal(evaluateEligibility(wa({ arrangement: "remote", regions: ["APAC"] }), mobility).status, "eligible");
  const us = evaluateEligibility(wa({ arrangement: "remote", countries: ["US"] }), mobility);
  assert.equal(us.status, "ineligible");
  assert.match(us.reason, /only for people based in United States/);
  assert.equal(evaluateEligibility(wa({ arrangement: "remote", regions: ["EU"] }), mobility).status, "ineligible");
  assert.equal(evaluateEligibility(wa({ arrangement: "remote" }), mobility).status, "risky");
  assert.equal(evaluateEligibility(wa({ arrangement: "remote", regions: ["worldwide"] }), { ...mobility, remoteFromHome: false }).status, "ineligible");
});

test("remote limited to a country where you have your own visa → eligible as relocation", () => {
  const r = evaluateEligibility(wa({ arrangement: "remote", countries: ["AU"] }), mobility);
  assert.equal(r.status, "eligible");
  assert.equal(r.mode, "relocate_own_visa");
});

test("on-site in a sponsored target: offered → eligible, refused → ineligible, unstated → risky", () => {
  assert.equal(evaluateEligibility(wa({ countries: ["SG"], sponsorship: "offered" }), mobility).status, "eligible");
  const no = evaluateEligibility(wa({ countries: ["SG"], sponsorship: "not_offered" }), mobility);
  assert.equal(no.status, "ineligible");
  assert.match(no.reason, /doesn't sponsor visas/);
  const maybe = evaluateEligibility(wa({ countries: ["NL"], arrangement: "hybrid" }), mobility);
  assert.deepEqual([maybe.status, maybe.country, maybe.mode], ["risky", "NL", "relocate_sponsored"]);
});

test("named countries beat regions: 'Singapore, our APAC hub' is Singapore, not India (real Claude output)", () => {
  const real = wa({ arrangement: "onsite", countries: ["SG"], regions: ["APAC"], sponsorship: "offered", relocationSupport: "yes" });
  const r = evaluateEligibility(real, mobility);
  assert.deepEqual([r.status, r.country, r.mode], ["eligible", "SG", "relocate_sponsored"]);
  const remote = evaluateEligibility(wa({ arrangement: "remote", countries: ["US"], regions: ["worldwide"] }), mobility);
  assert.equal(remote.status, "ineligible", "a named country restricts a remote role even if a region is also mentioned");
});

test("on-site at home → eligible; outside targets → ineligible; EU-wide picks your best EU target", () => {
  assert.equal(evaluateEligibility(wa({ countries: ["IN"] }), mobility).mode, "home");
  assert.equal(evaluateEligibility(wa({ countries: ["US"], sponsorship: "offered" }), mobility).status, "ineligible");
  const eu = evaluateEligibility(wa({ regions: ["EU"], sponsorship: "offered" }), mobility);
  assert.deepEqual([eu.status, eu.country], ["eligible", "NL"]);
  assert.ok(regionCovers("EMEA", "DE") && !regionCovers("EMEA", "IN") && regionCovers("APAC", "IN"));
});

/* ---------- Scoring output, prompt, pre-filter ---------- */

test("scorer output: workAuth parsed and country codes normalised; malformed workAuth is dropped, not fatal", () => {
  const ok = parseScore({ score: 4, reasons: [], redFlags: [], workAuth: { arrangement: "remote", countries: ["sg", "USA", " nl "], regions: [], sponsorship: "offered", relocationSupport: "yes" } });
  assert.deepEqual(ok.workAuth?.countries, ["SG", "NL"]);
  const bad = parseScore({ score: 3, reasons: [], redFlags: [], workAuth: { arrangement: "on the moon" } });
  assert.equal(bad.workAuth, undefined);
  assert.equal(bad.score, 3);
});

test("scoring prompt states your mobility; pre-filter accepts target-country cities", () => {
  assert.match(buildScoringPrompt(job("j"), profile), /Mobility: lives in India; open to remote roles .* Would relocate to: Singapore \(relocate, visa sponsored\), Netherlands/);
  assert.equal(prefilter(job("a", { location: "Amsterdam, Netherlands" }), base).pass, false, "without mobility, Amsterdam isn't in the list");
  assert.equal(prefilter(job("a", { location: "Amsterdam, Netherlands" }), profile).pass, true);
  assert.equal(prefilter(job("b", { location: "Sydney NSW" }), profile).pass, true);
  assert.equal(prefilter(job("c", { location: "Austin, TX" }), profile).pass, false);
});

/* ---------- Through the pipeline ---------- */

class WorkAuthEngine extends FakeEngine {
  constructor(private byId: Record<string, WorkAuth>) { super("claude-code", () => 4); }
  async score(j: RawJob, p: Profile): Promise<ScoreOutput> {
    const out = await super.score(j, p);
    return { ...out, workAuth: this.byId[j.id] };
  }
}

test("scoring stores eligibility; Today's picks leaves out ineligible jobs and keeps risky ones", async () => {
  const db = openDb(":memory:");
  const ids = { sg: "lever:x:sg", us: "lever:x:us", nl: "lever:x:nl" };
  for (const id of Object.values(ids)) insertJob(db, job(id, { ats: "lever" }), true, "t");
  const engine = new WorkAuthEngine({
    [ids.sg]: wa({ countries: ["SG"], sponsorship: "offered" }),
    [ids.us]: wa({ arrangement: "remote", countries: ["US"] }),
    [ids.nl]: wa({ countries: ["NL"] }),
  });
  await scorePending(db, profile, { engines: { "claude-code": engine, local: new FakeEngine("local", {}) } });
  assert.equal(getJob(db, ids.sg)?.eligibility, "eligible");
  assert.equal(getJob(db, ids.sg)?.workMode, "relocate_sponsored");
  assert.equal(getJob(db, ids.us)?.eligibility, "ineligible");
  assert.equal(getJob(db, ids.nl)?.eligibility, "risky");

  const t = todaysPicks(db, getAppSettings(db), profile);
  assert.deepEqual(t.picks.map((p) => p.job.id).sort(), [ids.nl, ids.sg].sort());
  assert.equal(t.excludedIneligible, 1);
});

test("per-destination answers reach tailoring, the extension and the CV", async () => {
  assert.equal(answersFor(profile, "SG", "relocate_sponsored").sponsorship, "Yes, I need Employment Pass sponsorship.");
  assert.equal(answersFor(profile, "IN", "remote_from_home").sponsorship, "No sponsorship needed: remote from India.");
  assert.equal(answersFor(profile, "NL", "relocate_sponsored").notice_period, "60 days", "falls back to standard answers");

  const db = openDb(":memory:");
  insertJob(db, job("lever:s:1", { ats: "lever", company: "SG Co" }), true, "t");
  setFitScore(db, "lever:s:1", 5, "claude-code", wa({ countries: ["SG"], sponsorship: "offered" }), evaluateEligibility(wa({ countries: ["SG"], sponsorship: "offered" }), mobility));
  const settings = getAppSettings(db);
  const app = approveJob(db, "lever:s:1", settings, profile);
  assert.deepEqual([app.country, app.workMode], ["SG", "relocate_sponsored"]);

  const model = new FakeJsonModel();
  await tailorApplication(db, app.id, profile, { model });
  assert.match(model.calls[0].prompt, /relocate and needs visa sponsorship/);
  assert.match(model.calls[0].prompt, /\[standard:sponsorship\] Yes, I need Employment Pass sponsorship\./);

  let html = "";
  await approveForSubmit(db, app.id, profile, settings, async (h, o) => ((html = h), o));
  assert.match(html, /Mumbai \(relocating to Singapore\)/);
  const [item] = extensionQueue(db, profile);
  assert.ok(item.answers.some((a) => a.question === "sponsorship" && /Employment Pass/.test(a.answer)));
  assert.doesNotMatch(renderCvHtml(profile, goodTailor), /relocating/);
});

/* ---------- Pipeline dashboard ---------- */

async function submitted(db: ReturnType<typeof openDb>, id: string, company: string, extra: Partial<RawJob> = {}) {
  insertJob(db, job(id, { ats: "lever", company, ...extra }), true, "t");
  setFitScore(db, id, 4, "claude-code");
  const settings = saveAppSettings(db, { submitDailyCap: 50, cooldownDays: 0 });
  const app = approveJob(db, id, settings, profile);
  await tailorApplication(db, app.id, profile, { model: new FakeJsonModel() });
  await approveForSubmit(db, app.id, profile, settings, async (_h, o) => o);
  recordExtensionResult(db, app.id, { outcome: "submitted" });
  return app.id;
}

test("pipeline: tiles, rates, first-response tracking, breakdowns and ageing", async () => {
  const db = openDb(":memory:");
  const a = await submitted(db, "lever:p:1", "A");
  const b = await submitted(db, "lever:p:2", "B");
  const c = await submitted(db, "lever:p:3", "C");
  const d = await submitted(db, "lever:p:4", "D");
  setStage(db, a, "screen");
  setStage(db, a, "interview");
  setStage(db, b, "rejected");
  setStage(db, d, "withdrawn");
  assert.ok(getApplication(db, a)?.firstResponseAt, "first reply recorded");
  const firstA = getApplication(db, a)!.firstResponseAt;
  setStage(db, a, "offer");
  assert.equal(getApplication(db, a)?.firstResponseAt, firstA, "first reply never overwritten");

  // C has been waiting 10 days.
  db.prepare("UPDATE applications SET submitted_at = ? WHERE id = ?").run(new Date(Date.now() - 10 * 864e5).toISOString(), c);
  const p = pipeline(db);
  assert.deepEqual(p.tiles, { applied: 4, active: 1, responses: 2, interviews: 1, offers: 1, rejected: 1, noResponse: 0, withdrawn: 1 });
  assert.equal(p.responseRate, 0.5);
  assert.equal(p.interviewRate, 0.25);
  assert.deepEqual(p.ageing.map((r) => [r.applicationId, r.daysWaiting]), [[c, 10]]);
  assert.equal(p.byTrack[0].applied, 4);
  assert.equal(p.weeks.length, 12);
  assert.equal(p.weeks.at(-1)?.applied, 3, "C was moved to an earlier week");
  assert.equal(p.weeks.at(-1)?.interviews, 1);
});

test("no response: marked after the configured days, and a late reply still counts", async () => {
  const db = openDb(":memory:");
  const id = await submitted(db, "lever:g:1", "Ghost Co");
  db.prepare("UPDATE applications SET submitted_at = ? WHERE id = ?").run(new Date(Date.now() - 25 * 864e5).toISOString(), id);
  assert.deepEqual(markNoResponse(db, 21), [id]);
  assert.equal(getApplication(db, id)?.stage, "no_response");
  assert.equal(pipeline(db).tiles.noResponse, 1);
  assert.deepEqual(markNoResponse(db, 21), [], "only once");
  setStage(db, id, "screen");
  const p = pipeline(db);
  assert.equal(p.tiles.responses, 1);
  assert.equal(p.tiles.noResponse, 0);
});

test("weekStart returns the local Monday", () => {
  assert.equal(weekStart(new Date(2026, 10, 4)), "2026-11-02"); // Wed 4 Nov 2026 → Mon 2 Nov
  assert.equal(weekStart(new Date(2026, 10, 8)), "2026-11-02"); // Sunday → same week
  assert.equal(weekStart(new Date(2026, 10, 9)), "2026-11-09");
});
