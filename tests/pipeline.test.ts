import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/lib/db";
import { discover, scorePending } from "../src/lib/pipeline";
import { prefilter } from "../src/lib/prefilter";
import { fetchCompanyJobs, htmlToText } from "../src/lib/sources";
import { applyPreset, getRouting, saveRouting } from "../src/lib/settings";
import { callsToday, decide, getJob, insertJob, listJobs, scoresFor } from "../src/lib/jobs";
import { agreement } from "../src/lib/metrics";
import { FakeEngine, job, profile } from "./helpers";

const greenhouse = {
  jobs: [
    { id: 1, title: "Senior Product Manager, Claude", absolute_url: "https://x/1", location: { name: "London" }, content: "&lt;p&gt;Own &amp;amp; ship&lt;/p&gt;", updated_at: "2026-11-01T00:00:00Z" },
    { id: 2, title: "Product Manager Intern", absolute_url: "https://x/2", location: { name: "London" }, content: "" },
    { id: 3, title: "Software Engineer", absolute_url: "https://x/3", location: { name: "Remote" }, content: "" },
  ],
};
const lever = [{ id: "abc", text: "Product Manager, AI Agents", hostedUrl: "https://x/abc", categories: { location: "Remote - EMEA" }, descriptionPlain: "Agents", createdAt: 1761955200000 }];
const ashby = { jobs: [
  { id: "z1", title: "Group Product Manager", location: "New York", jobUrl: "https://x/z1", descriptionPlain: "NY", isListed: true },
  { id: "z2", title: "Product Manager (hidden)", location: "London", jobUrl: "https://x/z2", isListed: false },
] };

const fetcher = async (url: string) => {
  if (url.includes("/boards/missing/")) throw new Error("404 Not Found");
  if (url.includes("greenhouse")) return greenhouse;
  if (url.includes("lever")) return lever;
  if (url.includes("ashby")) return ashby;
  throw new Error("404");
};
const companies = [
  { name: "GH Co", ats: "greenhouse" as const, board: "gh" },
  { name: "Lever Co", ats: "lever" as const, board: "lv" },
  { name: "Ashby Co", ats: "ashby" as const, board: "ab" },
  { name: "Broken Co", ats: "greenhouse" as const, board: "missing" },
];

test("htmlToText unescapes Greenhouse content", () => {
  assert.equal(htmlToText("&lt;p&gt;Own &amp;amp; ship&lt;/p&gt;"), "Own & ship");
});

test("sources map each ATS into the common shape and skip unlisted Ashby jobs", async () => {
  const gh = await fetchCompanyJobs(companies[0], fetcher);
  assert.equal(gh[0].id, "greenhouse:gh:1");
  assert.equal(gh[0].description, "Own & ship");
  const lv = await fetchCompanyJobs(companies[1], fetcher);
  assert.equal(lv[0].location, "Remote - EMEA");
  assert.equal(lv[0].postedAt, new Date(1761955200000).toISOString());
  const ab = await fetchCompanyJobs(companies[2], fetcher);
  assert.deepEqual(ab.map((j) => j.id), ["ashby:ab:z1"]);
});

test("prefilter: exclusions, title match, location and remote rules", () => {
  assert.equal(prefilter(job("a", { title: "Product Manager Intern" }), profile).pass, false);
  assert.equal(prefilter(job("b", { title: "Software Engineer" }), profile).pass, false);
  assert.equal(prefilter(job("c", { location: "New York" }), profile).pass, false);
  assert.equal(prefilter(job("d", { location: "Remote - EMEA" }), profile).pass, true);
  assert.equal(prefilter(job("e", { location: "London, UK" }), profile).pass, true);
});

test("discover stores everything once, filters, and reports source errors without stopping", async () => {
  const db = openDb(":memory:");
  const first = await discover(db, companies, profile, fetcher);
  assert.equal(first.fetched, 5);
  assert.equal(first.newJobs, 5);
  assert.equal(first.passedPrefilter, 2); // Claude PM (London) + AI Agents (Remote)
  assert.equal(first.errors.length, 1);
  const again = await discover(db, companies, profile, fetcher);
  assert.equal(again.newJobs, 0);
  assert.equal(listJobs(db, "filtered_out").length, 3);
});

test("routing defaults to Scenario B and switches presets", () => {
  const db = openDb(":memory:");
  assert.equal(getRouting(db).scoring.primary, "claude-code");
  applyPreset(db, "C");
  assert.deepEqual(getRouting(db).scoring, { primary: "local", fallback: "claude-code", shadow: "none" });
  assert.throws(() => saveRouting(db, { ...getRouting(db), limits: { claudeCodeDailyMax: -1 } }));
});

test("end to end on C-trial: Claude decides, local shadows, agreement is measured", async () => {
  const db = openDb(":memory:");
  await discover(db, companies, profile, fetcher);
  applyPreset(db, "C-trial");
  const claude = new FakeEngine("claude-code", () => 5);
  const local = new FakeEngine("local", () => 2);
  const report = await scorePending(db, profile, { engines: { "claude-code": claude, local } });
  assert.equal(report.scored, 2);
  assert.deepEqual(report.byEngine, { "claude-code": 2 });

  const scored = listJobs(db, "scored");
  assert.ok(scored.every((j) => j.fitScore === 5 && j.fitEngine === "claude-code"));
  assert.equal(scoresFor(db, scored[0].id).length, 2);
  assert.equal(callsToday(db, "claude-code"), 2);

  decide(db, scored[0].id, "approved");
  decide(db, scored[1].id, "rejected", "too junior");
  assert.equal(getJob(db, scored[1].id)?.rejectReason, "too junior");

  const a = agreement(db);
  assert.equal(a.pairs, 2);
  assert.equal(a.localWouldHide, 2);
  assert.equal(a.approvedButLocalLow, 1);
});

test("scorePending leaves a job pending when every engine fails, so it retries next run", async () => {
  const db = openDb(":memory:");
  await discover(db, companies, profile, fetcher);
  const down = new FakeEngine("claude-code", {}, "unavailable");
  const report = await scorePending(db, profile, { engines: { "claude-code": down, local: new FakeEngine("local", {}) } });
  assert.equal(report.failed, 2);
  assert.equal(listJobs(db, "new").length, 2);
});

test("JobSpy sidecar output maps to LinkedIn/Indeed jobs and goes through the same pre-filter", async () => {
  const { discoverJobspy } = await import("../src/lib/pipeline");
  const db = openDb(":memory:");
  const rows = [
    { site: "linkedin", id: "li-1", title: "Senior Product Manager, GenAI", company: "Zeta", location: "Remote", job_url: "https://www.linkedin.com/jobs/view/1", description: "LLM", date_posted: "2026-11-01" },
    { site: "indeed", id: null, title: "Product Manager Intern", company: "Eta", location: "London", job_url: "https://in.indeed.com/viewjob?jk=2", description: "", date_posted: null },
    { site: "glassdoor", id: "g", title: "x", company: null, location: null, job_url: null, description: null, date_posted: null },
  ];
  const runner = async () => ({ code: 0, stderr: "", stdout: JSON.stringify(rows) });
  const r = await discoverJobspy(db, profile, runner);
  assert.equal(r.fetched, 2);
  assert.equal(r.passedPrefilter, 1);
  assert.equal(getJob(db, "linkedin:jobspy:li-1")?.ats, "linkedin");
  assert.equal(listJobs(db, "filtered_out")[0].ats, "indeed");

  const missing = await discoverJobspy(db, profile, async () => ({ code: 2, stdout: "", stderr: '{"error": "python-jobspy is not installed"}' }));
  assert.match(missing.errors[0].error, /python-jobspy is not installed/);
});

test("scoring passes your recent Gate 1 decisions to the engine", async () => {
  const db = openDb(":memory:");
  await discover(db, companies, profile, fetcher);
  const [first] = listJobs(db, "new");
  decide(db, first.id, "rejected", "too junior");
  const engine = new FakeEngine("claude-code", () => 4);
  await scorePending(db, profile, { engines: { "claude-code": engine, local: new FakeEngine("local", {}) } });
  assert.equal(engine.feedbackSeen[0]?.rejected[0].reason, "too junior");
});

test("closed postings: removed from the board → closed and hidden; back on the board → reopened", async () => {
  const db = openDb(":memory:");
  await discover(db, companies, profile, fetcher);
  assert.equal(listJobs(db, "new").length, 2);

  // Greenhouse job 1 disappears from the board.
  const without1 = async (url: string) => {
    if (url.includes("/boards/gh/")) return { jobs: greenhouse.jobs.filter((j) => j.id !== 1) };
    return fetcher(url);
  };
  const second = await discover(db, companies, profile, without1);
  assert.equal(second.closed, 1);
  assert.ok(getJob(db, "greenhouse:gh:1")?.closedAt);
  assert.deepEqual(listJobs(db, "new").map((j) => j.id), ["lever:lv:abc"], "closed jobs are never scored");
  assert.equal(listJobs(db, "new", 200, { includeClosed: true }).length, 2);

  // It comes back.
  const third = await discover(db, companies, profile, fetcher);
  assert.equal(third.reopened, 1);
  assert.equal(getJob(db, "greenhouse:gh:1")?.closedAt, null);
});

test("a failed fetch never closes a board's postings", async () => {
  const db = openDb(":memory:");
  await discover(db, companies, profile, fetcher);
  const ghDown = async (url: string) => {
    if (url.includes("/boards/gh/")) throw new Error("503 Service Unavailable");
    return fetcher(url);
  };
  const r = await discover(db, companies, profile, ghDown);
  assert.equal(r.closed, 0);
  assert.equal(getJob(db, "greenhouse:gh:1")?.closedAt, null);
});

test("board prefixes don't bleed: closing one board leaves a similarly named board alone", async () => {
  const db = openDb(":memory:");
  const { syncBoard } = await import("../src/lib/jobs");
  insertJob(db, job("greenhouse:acme:1"), true, "t");
  insertJob(db, job("greenhouse:acme2:1"), true, "t");
  const r = syncBoard(db, "greenhouse:acme:", new Set());
  assert.deepEqual(r.closed, ["greenhouse:acme:1"]);
  assert.equal(getJob(db, "greenhouse:acme2:1")?.closedAt, null);
});
