import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/lib/db";
import { getAppSettings } from "../src/lib/app-settings";
import { insertJob, recordAttempts, scoresFor, setFitScore } from "../src/lib/jobs";
import { freshnessAdjustment, postedAgoText, todaysPicks } from "../src/lib/picks";
import { evidenceBlock, EVIDENCE_MAX_CHARS, buildScoringPrompt, parseScore, SCORE_JSON_SCHEMA, SCORING_SYSTEM } from "../src/lib/engines/prompt";
import { prefilter, skippedTitleHints, titleExcluded } from "../src/lib/prefilter";
import type { Profile } from "../src/lib/types";
import { job, profile } from "./helpers";

const NOW = new Date("2026-11-14T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

/* ---------- Evidence block ---------- */

test("evidence block lists roles most recent first with years, and achievements with their metrics", () => {
  const block = evidenceBlock(profile, { now: NOW }).join("\n");
  assert.ok(block.indexOf("AI Product Manager, MedCo") < block.indexOf("Product Manager, OldCo"));
  assert.match(block, /AI Product Manager, MedCo, 2023-04 to present \(3\.6 yrs\)/);
  assert.match(block, /Product Manager, OldCo, 2020-01 to 2023-03 \(3\.2 yrs\)/);
  assert.match(block, /\(AI Product Manager, MedCo\) Launched a GenAI assistant for 400 field clinicians: cut report time 35%/);
  assert.ok(block.indexOf("GenAI assistant") < block.indexOf("pricing tool"), "recent role's achievements first");
});

test("evidence block prefers achievements with metrics, then recent roles, and respects the cap", () => {
  const many: Profile = {
    ...profile,
    achievements: Array.from({ length: 40 }, (_, i) => ({
      id: `x${i}`, roleId: i % 2 ? "r1" : "r2", text: `Did thing number ${i} ${"very long ".repeat(30)}`, metric: i === 39 ? "saved 9 crore" : undefined,
    })),
  };
  const lines = evidenceBlock(many, { now: NOW, size: "compact" });
  const text = lines.join("\n");
  assert.ok(text.length <= EVIDENCE_MAX_CHARS.compact + 1, `block is ${text.length} chars`);
  assert.match(text, /thing number 39/, "the only achievement with a metric is kept even though it is last");
  assert.ok(lines.filter((l) => l.startsWith("- [")).every((l) => l.length <= 230));
  assert.equal(evidenceBlock({ ...profile, roles: [], achievements: [] }, { now: NOW }).length, 0);
});

test("scoring prompt carries the evidence block and stays far inside the local context budget", () => {
  const big = job("big", { description: "x".repeat(50_000) });
  const prompt = buildScoringPrompt(big, profile, undefined, "compact");
  assert.match(prompt, /## Candidate's experience/);
  assert.match(prompt, /<job_posting>/);
  const tokens = (SCORING_SYSTEM.length + prompt.length) / 3; // pessimistic: 3 chars per token
  assert.ok(tokens < 8192 * 0.75, `~${Math.round(tokens)} tokens against the 8,192 default window`);
});

test("the prompt states the score ceiling and the soft experience band, and keeps the untrusted-posting fence", () => {
  assert.match(SCORING_SYSTEM, /5 needs interviewChance high/);
  assert.match(SCORING_SYSTEM, /low caps the score at 3/);
  assert.match(SCORING_SYSTEM, /untrusted/);
  const india: Profile = { ...profile, mobility: { homeCountry: "IN", targets: [], remoteFromHome: false, answersByCountry: {}, homeMarket: { totalExperienceYears: 7 } } };
  assert.match(buildScoringPrompt(job("j"), india), /bottom of a band is soft/);
  assert.ok((SCORE_JSON_SCHEMA.required as readonly string[]).includes("interviewChance"));
});

/* ---------- Parser ---------- */

test("parser reads interviewChance, tolerates its absence or junk, and enforces the ceiling", () => {
  const base = { score: 4, reasons: ["a"], redFlags: [] };
  assert.deepEqual(parseScore({ ...base, interviewChance: { level: "High", reason: "6 yrs matches 5+" } }).interviewChance, { level: "high", reason: "6 yrs matches 5+" });
  assert.equal(parseScore(base).interviewChance, undefined);
  assert.equal(parseScore(base).score, 4, "no new field: score untouched");
  assert.equal(parseScore({ ...base, interviewChance: "maybe" }).score, 4);
  assert.equal(parseScore({ ...base, interviewChance: 7 }).interviewChance, undefined);
  assert.equal(parseScore({ ...base, interviewChance: "medium" }).interviewChance?.level, "medium");
  assert.equal(parseScore({ ...base, score: 5, interviewChance: { level: "low", reason: "needs 8 yrs" } }).score, 3);
  assert.equal(parseScore({ ...base, score: 5, interviewChance: { level: "medium", reason: "" } }).score, 4);
  assert.equal(parseScore({ ...base, score: 2, interviewChance: { level: "high", reason: "" } }).score, 2);
  assert.equal(parseScore(`\`\`\`json\n${JSON.stringify({ ...base, interviewChance: { level: "high" } })}\n\`\`\``).interviewChance?.level, "high");
});

test("interview chance is stored with the score and read back", () => {
  const db = openDb(":memory:");
  insertJob(db, job("j1"), true, "ok");
  recordAttempts(db, "j1", [
    { engine: "claude-code", model: "m", role: "primary", latencyMs: 5, output: { score: 4, reasons: ["r"], redFlags: [], interviewChance: { level: "high", reason: "fits" } } },
    { engine: "local", model: "m", role: "shadow", latencyMs: 5, output: { score: 3, reasons: [], redFlags: [] } },
  ]);
  const [a, b] = scoresFor(db, "j1");
  assert.deepEqual(a.interviewChance, { level: "high", reason: "fits" });
  assert.equal(b.interviewChance, null);
});

/* ---------- Freshness ---------- */

test("posted-age text", () => {
  assert.equal(postedAgoText(null, NOW), null);
  assert.equal(postedAgoText("garbage", NOW), null);
  assert.equal(postedAgoText(daysAgo(0), NOW), "Posted today");
  assert.equal(postedAgoText(daysAgo(1), NOW), "Posted yesterday");
  assert.equal(postedAgoText(daysAgo(2), NOW), "Posted 2 days ago");
  assert.equal(postedAgoText(daysAgo(21), NOW), "Posted 3 weeks ago");
  assert.equal(postedAgoText(daysAgo(42), NOW), "Posted 6 weeks ago: may be filled");
  assert.equal(postedAgoText(daysAgo(95), NOW), "Posted 3 months ago: may be filled");
  assert.equal(postedAgoText(daysAgo(-3), NOW), "Posted today", "a future date is treated as today");
});

function seed(rows: { id: string; score: number; posted: string | null }[]) {
  const db = openDb(":memory:");
  for (const r of rows) {
    insertJob(db, job(r.id, { postedAt: r.posted }), true, "ok");
    setFitScore(db, r.id, r.score, "claude-code");
  }
  return db;
}
const order = (db: ReturnType<typeof openDb>) => todaysPicks(db, { ...getAppSettings(db), minPickScore: 1, dailyPicks: 50 }, profile, NOW).picks.map((p) => p.job.id);

test("ranking: within a score, fresh postings first, then middle-aged or undated, then stale", () => {
  const db = seed([
    { id: "stale", score: 4, posted: daysAgo(60) },
    { id: "undated", score: 4, posted: null },
    { id: "fresh", score: 4, posted: daysAgo(2) },
    { id: "mid", score: 4, posted: daysAgo(15) },
  ]);
  const o = order(db);
  assert.equal(o[0], "fresh");
  assert.equal(o[3], "stale");
  assert.deepEqual(new Set(o.slice(1, 3)), new Set(["undated", "mid"]));
});

test("ranking: a 5 never drops below a fresh 3 (or 4), however old; undated jobs are neither boosted nor demoted", () => {
  const db = seed([
    { id: "fresh3", score: 3, posted: daysAgo(0) },
    { id: "fresh4", score: 4, posted: daysAgo(1) },
    { id: "stale5", score: 5, posted: daysAgo(400) },
    { id: "undated4", score: 4, posted: null },
  ]);
  const o = order(db);
  assert.equal(o[0], "stale5");
  assert.ok(o.indexOf("stale5") < o.indexOf("fresh3"));
  assert.ok(o.indexOf("fresh4") < o.indexOf("undated4"));
  assert.equal(freshnessAdjustment(null, NOW), 0);
  // The whole spread is under one score point, so no ordering can cross a score level.
  assert.ok(freshnessAdjustment(daysAgo(1), NOW) - freshnessAdjustment(daysAgo(90), NOW) < 1);
});

test("pick items carry the posted-age text and interview chance", () => {
  const db = openDb(":memory:");
  insertJob(db, job("a", { postedAt: daysAgo(2) }), true, "ok");
  recordAttempts(db, "a", [{ engine: "claude-code", model: "m", role: "primary", latencyMs: 1, output: { score: 4, reasons: [], redFlags: [], interviewChance: { level: "high", reason: "fits" } } }]);
  setFitScore(db, "a", 4, "claude-code");
  const p = todaysPicks(db, getAppSettings(db), profile, NOW).picks[0];
  assert.equal(p.postedAgo, "Posted 2 days ago");
  assert.equal(p.interviewChance?.level, "high");
});

/* ---------- Exclude keywords ---------- */

const incl = ["product manager", "product lead"];

test("exclude keywords match whole words", () => {
  assert.equal(titleExcluded("Internal Tools Product Manager", "intern", incl), false);
  assert.equal(titleExcluded("International Product Manager", "intern", incl), false);
  assert.equal(titleExcluded("Product Manager Intern", "intern", incl), true);
  assert.equal(titleExcluded("Product Management Interns", "intern", incl), true);
  assert.equal(titleExcluded("Sales Manager", "sales", incl), true);
});

test("an excluded word that only describes what the product is for does not exclude", () => {
  assert.equal(titleExcluded("Product Manager, Sales Platform", "sales", incl), false);
  assert.equal(titleExcluded("Product Manager - Sales Enablement Tools", "sales", incl), false);
  assert.equal(titleExcluded("Product Manager for Sales Tools", "sales", incl), false);
  assert.equal(titleExcluded("Product Manager (Sales Analytics)", "sales", incl), false);
});

test("the exemption stays conservative", () => {
  assert.equal(titleExcluded("Sales Manager", "sales", incl), true);
  assert.equal(titleExcluded("Sales Product Manager", "sales", incl), true, "in the role part");
  assert.equal(titleExcluded("Product Manager, Sales", "sales", incl), true, "ends the title: it names the job");
  assert.equal(titleExcluded("Product Manager - Intern", "intern", incl), true);
  assert.equal(titleExcluded("Product Manager - Intern Programme", "intern", incl), true, "level words always exclude");
  assert.equal(titleExcluded("Account Executive, Sales Platform", "sales", incl), true, "head is not your role");
  const p: Profile = { ...profile, includeTitleKeywords: incl, excludeTitleKeywords: ["sales"], locations: ["london"] };
  assert.equal(prefilter(job("1", { title: "Product Manager, Sales Platform" }), p).pass, true);
  assert.equal(prefilter(job("2", { title: "Sales Manager" }), p).pass, false);
});

/* ---------- Skipped titles ---------- */

test("skipped-titles report counts only no-keyword drops that look like the target family", () => {
  const db = openDb(":memory:");
  const p: Profile = { ...profile, includeTitleKeywords: ["product manager"], excludeTitleKeywords: ["intern"] };
  const add = (id: string, title: string, reason = "title matches no target keyword") => insertJob(db, job(id, { title }), false, reason);
  for (let i = 0; i < 3; i++) add(`g${i}`, "Group Product Manager");
  add("l1", "Product Lead"); add("l2", "product lead ");
  add("t1", "Technical Program Manager (AI)"); // no shared family word
  add("s1", "Senior Manager, Product");
  add("e1", "Product Designer Intern"); // excluded: not a keyword problem
  add("x1", "Product Manager", "location \"Paris\" is outside your list");
  const r = skippedTitleHints(db, p);
  assert.equal(r.total, 6);
  assert.deepEqual(r.titles[0], { title: "Group Product Manager", count: 3 });
  assert.equal(r.titles[1].count, 2);
  assert.ok(r.titles.some((t) => t.title === "Senior Manager, Product"));
  assert.ok(!r.titles.some((t) => /Technical|Designer/.test(t.title)));
  assert.deepEqual(skippedTitleHints(db, { ...p, includeTitleKeywords: ["manager"] }), { total: 0, titles: [] }, "a purely generic keyword names no family");
});
