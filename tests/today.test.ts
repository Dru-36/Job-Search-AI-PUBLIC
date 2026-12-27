import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/lib/db";
import { getAppSettings, saveAppSettings } from "../src/lib/app-settings";
import { approveJob, approveForSubmit, getApplication, setTrack, tailorApplication } from "../src/lib/applications";
import { decide, insertJob, setFitScore } from "../src/lib/jobs";
import { todaysPicks } from "../src/lib/picks";
import { lastMorningRun, morningMessage, runMorning } from "../src/lib/morning";
import { ProfileSchema } from "../src/lib/profile";
import { baseCv, matchTrack } from "../src/lib/tracks";
import { buildTailorPrompt } from "../src/lib/tailor";
import { buildScoringPrompt } from "../src/lib/engines/prompt";
import { FakeEngine, FakeJsonModel, job, profile } from "./helpers";

/* ---------- Tracks ---------- */

test("matchTrack picks the track with the most keyword hits, or null for the master CV", () => {
  assert.equal(matchTrack(profile, "Principal PM, AI Agents Platform")?.id, "platform");
  assert.equal(matchTrack(profile, "Product Manager, HealthTech Clinic Analytics")?.id, "healthtech");
  assert.equal(matchTrack(profile, "Senior Product Manager, Payments"), null);
});

test("baseCv puts a track's lead achievements first, uses its headline and skills; master CV uses the profile", () => {
  const platform = baseCv(profile, profile.tracks[0]);
  assert.equal(platform.headline, "AI platform PM");
  assert.deepEqual(platform.roles[0].bullets.map((b) => b.achievementIds[0]), ["a2", "a1"]);
  assert.deepEqual(platform.skills, ["LLM evaluation", "Experimentation"]);
  assert.match(platform.roles[0].bullets[1].text, /400 field clinicians: cut report time 35%/);
  const master = baseCv(profile, null);
  assert.equal(master.headline, profile.headline);
  assert.deepEqual(master.roles[0].bullets.map((b) => b.achievementIds[0]), ["a1", "a2"]);
  assert.deepEqual(master.skills, profile.skills);
});

test("profile validation: tracks are optional, IDs must be unique, lead achievements must exist", () => {
  const { tracks: _t, ...noTracks } = profile;
  assert.deepEqual(ProfileSchema.parse(noTracks).tracks, []);
  const bad = { ...profile, tracks: [{ ...profile.tracks[0], leadAchievementIds: ["a99"] }, profile.tracks[0]] };
  const r = ProfileSchema.safeParse(bad);
  assert.equal(r.success, false);
  const msgs = r.success ? "" : r.error.issues.map((i) => i.message).join("; ");
  assert.match(msgs, /unknown achievement "a99"/);
  assert.match(msgs, /duplicate track id "platform"/);
});

test("tailoring and scoring prompts carry the track", async () => {
  const p = buildTailorPrompt(job("j"), profile, [], profile.tracks[1]);
  assert.match(p, /## CV track for this job: HealthTech PM/);
  assert.match(p, /Lead with these achievements where they fit the job: a1/);
  assert.match(buildScoringPrompt(job("j"), profile), /Role types the candidate targets: AI platform PM; HealthTech PM/);

  const db = openDb(":memory:");
  insertJob(db, job("lever:t:1", { ats: "lever", title: "Senior PM, LLM Platform" }), true, "t");
  const app = approveJob(db, "lever:t:1", getAppSettings(db), profile);
  assert.equal(app.trackId, "platform", "Gate 1 approval picks the track from the title");
  const model = new FakeJsonModel();
  await tailorApplication(db, app.id, profile, { model });
  assert.match(model.calls[0].prompt, /CV track for this job: AI platform PM/);

  setTrack(db, app.id, null);
  const model2 = new FakeJsonModel();
  await tailorApplication(db, app.id, profile, { model: model2 });
  assert.doesNotMatch(model2.calls[0].prompt, /CV track for this job/, "master CV after switching");
  assert.equal(getApplication(db, app.id)?.trackId, null);
});

/* ---------- Settings migration ---------- */

test("settings: new fields get defaults and the extension token survives an upgrade", () => {
  const db = openDb(":memory:");
  const oldToken = "a".repeat(48);
  db.prepare("INSERT INTO settings (key, value) VALUES ('app', ?)").run(
    JSON.stringify({ submitDailyCap: 4, cooldownDays: 10, dryRunDefault: false, extensionToken: oldToken }),
  );
  const s = getAppSettings(db);
  assert.equal(s.extensionToken, oldToken);
  assert.equal(s.submitDailyCap, 4);
  assert.equal(s.dailyPicks, 15);
  assert.equal(s.minPickScore, 3);
  assert.equal(s.maxActivePerCompany, 2, "the per-company cap is new: it gets its default");
  assert.equal(s.cooldownDays, 10, "a cooldown someone chose is kept, as the optional second rule");
  // An invalid field falls back alone; the rest is kept.
  db.prepare("UPDATE settings SET value = ? WHERE key = 'app'").run(JSON.stringify({ ...s, cooldownDays: -5 }));
  const s2 = getAppSettings(db);
  assert.equal(s2.cooldownDays, 0, "the cooldown is off by default now");
  assert.equal(s2.extensionToken, oldToken);
});

/* ---------- Today's picks ---------- */

function seed(db: ReturnType<typeof openDb>, n: number, score: (i: number) => number, discoveredAt?: string) {
  for (let i = 0; i < n; i++) {
    const id = `lever:p:${i}`;
    insertJob(db, job(id, { ats: "lever", title: `PM ${i}`, company: `Co ${i}` }), true, "t");
    if (discoveredAt) db.prepare("UPDATE jobs SET discovered_at = ? WHERE id = ?").run(discoveredAt, id);
    setFitScore(db, id, score(i), "claude-code");
  }
}

test("picks: best first, capped at the daily count, minimum score respected", () => {
  const db = openDb(":memory:");
  seed(db, 30, (i) => (i % 5) + 1); // scores 1..5, six of each
  const s = saveAppSettings(db, { dailyPicks: 10, minPickScore: 3 });
  const t = todaysPicks(db, s, profile);
  assert.equal(t.picks.length, 10);
  assert.equal(t.eligible, 18); // six each of 3, 4, 5
  assert.deepEqual(t.picks.map((p) => p.job.fitScore), [5, 5, 5, 5, 5, 5, 4, 4, 4, 4]);
  assert.deepEqual(t.picks.map((p) => p.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("picks: today's postings rank above carried-over ones at the same score; decided and closed jobs drop out", () => {
  const db = openDb(":memory:");
  seed(db, 3, () => 4, "2020-01-01T00:00:00.000Z"); // old
  insertJob(db, job("lever:new:1", { ats: "lever", title: "Fresh PM" }), true, "t");
  setFitScore(db, "lever:new:1", 4, "claude-code");
  const s = getAppSettings(db);
  let t = todaysPicks(db, s, profile);
  assert.equal(t.picks[0].job.id, "lever:new:1");
  assert.equal(t.picks[0].isNew, true);
  assert.equal(t.picks[1].isNew, false);

  decide(db, "lever:p:0", "rejected", "no");
  db.prepare("UPDATE jobs SET closed_at = ? WHERE id = 'lever:p:1'").run(new Date().toISOString());
  t = todaysPicks(db, s, profile);
  assert.deepEqual(t.picks.map((p) => p.job.id).sort(), ["lever:new:1", "lever:p:2"]);
});

test("picks report approvals left against the daily cap", async () => {
  const db = openDb(":memory:");
  const s = saveAppSettings(db, { submitDailyCap: 2 });
  insertJob(db, job("lever:a:1", { ats: "lever" }), true, "t");
  const app = approveJob(db, "lever:a:1", s, profile);
  await tailorApplication(db, app.id, profile, { model: new FakeJsonModel() });
  await approveForSubmit(db, app.id, profile, s, async (_h, o) => o);
  const t = todaysPicks(db, s, profile);
  assert.equal(t.approvalsToday, 1);
  assert.equal(t.approvalsLeft, 1);
});

/* ---------- Morning run ---------- */

const board = (ids: number[]) => ({
  jobs: ids.map((id) => ({ id, title: `Senior Product Manager ${id}`, absolute_url: `https://x/${id}`, location: { name: "London" }, content: "AI" })),
});

test("morning run: discovers, scores, ranks picks, records the run and notifies", async () => {
  const db = openDb(":memory:");
  const dir = mkdtempSync(path.join(os.tmpdir(), "morning-"));
  const notes: string[] = [];
  const run = await runMorning(db, {
    profile,
    companies: [{ name: "GH", ats: "greenhouse", board: "gh" }],
    fetcher: async () => board([1, 2, 3]),
    engines: { "claude-code": new FakeEngine("claude-code", (id) => (id.endsWith("1") ? 5 : 3)), local: new FakeEngine("local", {}) },
    includeJobspy: false,
    lockFile: path.join(dir, "morning.lock"),
    notify: async (title, body) => void notes.push(`${title} | ${body}`),
  });
  assert.equal(run.discover?.newJobs, 3);
  assert.equal(run.score?.scored, 3);
  assert.equal(run.picks?.count, 3);
  assert.equal(run.picks?.newToday, 3);
  assert.equal(run.picks?.top[0].score, 5);
  assert.deepEqual(notes, ["Job Search AI: 3 picks today | 3 new, 1 of the top 3 at 5/5. Top: Senior Product Manager 1 at GH (5/5)"]);
  assert.equal(existsSync(path.join(dir, "morning.lock")), false, "lock released");
  assert.equal(lastMorningRun(db)?.picks?.count, 3);
});

test("morning run: skips while another run holds the lock; a failing source is reported, not fatal", async () => {
  const db = openDb(":memory:");
  const dir = mkdtempSync(path.join(os.tmpdir(), "morning-"));
  const lockFile = path.join(dir, "morning.lock");
  writeFileSync(lockFile, `${process.pid} now`); // held by a running process
  const skipped = await runMorning(db, { profile, companies: [], lockFile, includeJobspy: false });
  assert.equal(skipped.skipped, "another run is in progress");

  const lockFile2 = path.join(dir, "other.lock");
  const run = await runMorning(db, {
    profile,
    companies: [{ name: "Down Co", ats: "lever", board: "down" }],
    fetcher: async () => { throw new Error("503"); },
    engines: { "claude-code": new FakeEngine("claude-code", {}), local: new FakeEngine("local", {}) },
    includeJobspy: false,
    lockFile: lockFile2,
  });
  assert.match(run.errors?.[0] ?? "", /Down Co: 503/);
  assert.equal(morningMessage(run).title, "Job Search AI: no picks today");
});
