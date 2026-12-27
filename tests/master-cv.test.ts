import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDb } from "../src/lib/db";
import { buildScoringPrompt, evidenceBlock, EVIDENCE_MAX_CHARS, parseScore, SCORE_JSON_SCHEMA } from "../src/lib/engines/prompt";
import { decide, decidingScore, getJob, insertJob, scoresFor } from "../src/lib/jobs";
import { addPoint, cvHash, cvUsage, factKeys, factsChanged, removePoint, staleJobs, updatePoint } from "../src/lib/master-cv";
import { agreement } from "../src/lib/metrics";
import { scorePending } from "../src/lib/pipeline";
import { saveProfile } from "../src/lib/profile-store";
import type { Profile } from "../src/lib/types";
import type { ScoreOutput } from "../src/lib/engines/types";
import { FakeEngine, job, profile } from "./helpers";

const base = { score: 4, reasons: ["r"], redFlags: [] };

test("Claude gets every point on the CV with its ID, plus skills and education", () => {
  const big: Profile = { ...profile, achievements: Array.from({ length: 40 }, (_, i) => ({ id: `a${i + 1}`, roleId: "r2", text: `Result number ${i + 1} for a customer team in the region` })) };
  const prompt = buildScoringPrompt(job("j"), big);
  for (const a of big.achievements) assert.ok(prompt.includes(`[${a.id}] `), a.id);
  assert.match(prompt, /Skills they list: LLM evaluation, Product strategy, Experimentation/);
  assert.match(prompt, /Education: B\.Tech, IIT/);
});

test("when the CV doesn't fit, the points closest to the posting are kept", () => {
  const filler = Array.from({ length: 60 }, (_, i) => ({ id: `f${i}`, roleId: "r1", text: `Ran quarterly planning and reporting for a large region, round ${i}`, metric: `${i}% better` }));
  const cv: Profile = { ...profile, achievements: [...filler, { id: "pay", roleId: "r2", text: "Launched UPI payments and merchant settlement" }] };
  const block = (posting: string) => evidenceBlock(cv, { posting, size: "compact" }).join("\n");
  assert.match(block("Own merchant settlements and UPI payment flows"), /\[pay\]/);
  assert.doesNotMatch(block("Own warehouse robotics"), /\[pay\]/);
  assert.ok(block("UPI").length <= EVIDENCE_MAX_CHARS.compact + 1);
});

test("requirement matches: unknown IDs, odd shapes and support for 'none' are dropped", () => {
  const evidence = [
    { requirement: "GenAI product", match: "Strong", achievementIds: ["[a1]", "a99"] },
    { requirement: "8+ years", match: "none", achievementIds: ["a2"] },
    { requirement: "", match: "strong", achievementIds: [] },
    { requirement: "x", match: "maybe" },
  ];
  assert.deepEqual(parseScore({ ...base, evidence }, profile).evidence, [
    { requirement: "GenAI product", match: "strong", achievementIds: ["a1"] },
    { requirement: "8+ years", match: "none", achievementIds: [] },
  ]);
  for (const bad of [undefined, "junk", {}, []]) assert.equal(parseScore({ ...base, evidence: bad }).evidence, undefined);
  assert.ok((SCORE_JSON_SCHEMA.required as readonly string[]).includes("evidence"));
});

class CvEngine extends FakeEngine {
  constructor(private reply: () => Partial<ScoreOutput>) { super("claude-code", {}); }
  async score() { return { ...base, ...this.reply() }; }
}

test("editing the CV marks scores as out of date; re-scoring replaces them and uses the latest evidence", async () => {
  const db = openDb(":memory:");
  insertJob(db, job("j1"), true, "ok");
  insertJob(db, job("j2"), true, "ok");
  let reply: Partial<ScoreOutput> = { score: 3, evidence: [{ requirement: "UPI payments", match: "none", achievementIds: [] }] };
  const engines = { "claude-code": new CvEngine(() => reply), local: new FakeEngine("local", {}) };
  await scorePending(db, profile, { engines });
  assert.equal(staleJobs(db, profile).length, 0);
  assert.equal(cvUsage(db).gaps.length, 2);

  const edited: Profile = { ...profile, achievements: addPoint(profile, { text: "Launched UPI payments", roleId: "r1" }) };
  const newPoint = edited.achievements.at(-1)!.id;
  assert.notEqual(cvHash(edited), cvHash(profile));
  assert.equal(cvHash({ ...profile, dealbreakers: ["x"] }), cvHash(profile), "targeting isn't the CV");
  assert.deepEqual(staleJobs(db, edited).map((j) => j.id).sort(), ["j1", "j2"]);

  decide(db, "j2", "rejected");
  reply = { score: 5, evidence: [{ requirement: "UPI payments", match: "strong", achievementIds: [newPoint] }] };
  await scorePending(db, edited, { engines, jobs: staleJobs(db, edited) });
  assert.equal(getJob(db, "j1")!.fitScore, 5);
  assert.equal(getJob(db, "j2")!.fitScore, 3, "a decided job is left alone");
  assert.equal(staleJobs(db, edited).length, 0);
  assert.equal(decidingScore(scoresFor(db, "j1"), "claude-code")!.score, 5);
  assert.equal(cvUsage(db).used.get(newPoint), 1);
  assert.equal(cvUsage(db).gaps.length, 0);
});

test("a failed re-score keeps the old score", async () => {
  const db = openDb(":memory:");
  insertJob(db, job("j1"), true, "ok");
  await scorePending(db, profile, { engines: { "claude-code": new FakeEngine("claude-code", { j1: 4 }), local: new FakeEngine("local", {}) } });
  const down = { "claude-code": new FakeEngine("claude-code", {}, "unavailable"), local: new FakeEngine("local", {}, "unavailable") };
  const r = await scorePending(db, profile, { engines: down, jobs: [getJob(db, "j1")!] });
  assert.equal(r.failed, 1);
  assert.equal(getJob(db, "j1")!.fitScore, 4);
  assert.equal(getJob(db, "j1")!.status, "scored");
});

test("engine comparison uses each engine's latest score", () => {
  const db = openDb(":memory:");
  insertJob(db, job("j1"), true, "ok");
  const add = db.prepare("INSERT INTO scores (job_id, engine, model, role, score, latency_ms, created_at) VALUES ('j1', ?, 'm', 'primary', ?, 1, 'x')");
  for (const [e, s] of [["claude-code", 5], ["local", 5], ["claude-code", 2], ["local", 2]] as const) add.run(e, s);
  assert.equal(agreement(db).localWouldHide, 0);
  add.run("claude-code", 4);
  assert.equal(agreement(db).localWouldHide, 1);
});

test("points: add, edit, remove; a removed point's ID is never reused", () => {
  const added = addPoint(profile, { text: "  Grew  usage ", metric: " 2x ", roleId: "r1" });
  const { id, ...rest } = added.at(-1)!;
  assert.match(id, /^a[a-z0-9]{6}$/);
  assert.deepEqual(rest, { text: "Grew usage", metric: "2x", roleId: "r1" });
  assert.notEqual(addPoint({ ...profile, achievements: [] }, { text: "x" })[0].id, "a1");
  assert.throws(() => addPoint(profile, { text: "  " }), /Write the point/);
  assert.deepEqual(updatePoint(profile, "a1", { text: "New" }).find((a) => a.id === "a1"), { id: "a1", text: "New" });
  assert.throws(() => updatePoint(profile, "gone", { text: "x" }), /no longer/);
  assert.deepEqual(removePoint(profile, "a2").map((a) => a.id), ["a1", "a3"]);
});

test("the profile form can't overwrite a point added elsewhere after it was opened", async () => {
  const { pickFields } = await import("../src/app/profile/sections");
  const home = mkdtempSync(path.join(tmpdir(), "cv-"));
  process.env.JOB_HOME = home;
  try {
    const opened = saveProfile(profile);
    assert.ok(opened.ok);
    saveProfile({ ...profile, achievements: addPoint(profile, { text: "Added later" }) });
    const disk = JSON.parse(readFileSync(path.join(home, "profile/profile.json"), "utf8")) as Profile;
    assert.notEqual(JSON.stringify(pickFields(opened.value, ["experience"])), JSON.stringify(pickFields(disk, ["experience"])));
    assert.equal(JSON.stringify(pickFields(opened.value, ["skills", "mobility"])), JSON.stringify(pickFields(disk, ["skills", "mobility"])));
  } finally {
    delete process.env.JOB_HOME;
  }
});

test("correcting or removing a fact makes a check out of date; adding one doesn't", () => {
  const checked = factKeys(profile);
  assert.equal(factsChanged(checked, profile), false);
  assert.equal(factsChanged(checked, { ...profile, achievements: addPoint(profile, { text: "New" }), skills: [...profile.skills, "SQL"] }), false);
  assert.equal(factsChanged(checked, { ...profile, dealbreakers: ["x"] }), false);
  assert.equal(factsChanged(checked, { ...profile, achievements: updatePoint(profile, "a1", { text: "Now 13%" }) }), true);
  assert.equal(factsChanged(checked, { ...profile, achievements: removePoint(profile, "a3") }), true);
  assert.equal(factsChanged(null, profile), true);
});
