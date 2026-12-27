import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/lib/db";
import { getJob, insertJob, listJobs } from "../src/lib/jobs";
import { runMorning } from "../src/lib/morning";
import { discoverJobspy } from "../src/lib/pipeline";
import { userPath } from "../src/lib/paths";
import { getRunState, resetRunState, startRun } from "../src/lib/run-state";
import {
  cityKey, formatSalary, isPortalDuplicate, loadSearches, mapJobspyRows, portalDetails, saveSearches, type JobspyRow,
} from "../src/lib/sources/jobspy";
import {
  installJobspy, jobspyStatus, JOBSPY_VERSION, managedPython, parseJobspyVersion, parsePythonVersion, pythonCandidates, resolvePython,
} from "../src/lib/sources/jobspy-env";
import { planJobspySearches } from "../src/lib/sources/plan";
import { AUTO_SUBMIT_SOURCES } from "../src/lib/types";
import { profile as base } from "./helpers";
import type { CommandRunner } from "../src/lib/engines/claude-code";
import type { Mobility } from "../src/lib/mobility";

const profile = { ...base, locations: ["bengaluru", "pune"], includeTitleKeywords: ["product manager"] };

async function withHome<T>(fn: (home: string) => T | Promise<T>): Promise<T> {
  const prev = process.env.JOB_HOME;
  const prevPy = process.env.PYTHON_BIN;
  const home = mkdtempSync(path.join(os.tmpdir(), "job-searches-"));
  process.env.JOB_HOME = home;
  delete process.env.PYTHON_BIN;
  try {
    return await fn(home);
  } finally {
    if (prev === undefined) delete process.env.JOB_HOME;
    else process.env.JOB_HOME = prev;
    if (prevPy !== undefined) process.env.PYTHON_BIN = prevPy;
  }
}

const row = (over: Partial<JobspyRow>): JobspyRow => ({
  site: "linkedin", id: null, title: "Product Manager", company: "Acme", location: "Bengaluru, Karnataka, India",
  job_url: "https://example.com/1", description: "A".repeat(300), date_posted: "2026-11-12", ...over,
});

/** A sidecar that answers each (search index, site) call from a table; "fail" makes that call error. */
function fakeSidecar(table: Record<string, JobspyRow[] | { error: string } | "crash">): { runner: CommandRunner; calls: string[] } {
  const calls: string[] = [];
  const runner: CommandRunner = async (_cmd, args) => {
    const only = args[args.indexOf("--only") + 1];
    const site = args[args.indexOf("--site") + 1];
    calls.push(`${only}:${site}`);
    const hit = table[`${only}:${site}`] ?? [];
    if (hit === "crash") return { code: 1, stdout: "", stderr: "Traceback...\nValueError: boom" };
    if (!Array.isArray(hit)) return { code: 0, stdout: JSON.stringify({ rows: [], error: hit.error, warnings: [] }), stderr: "" };
    return { code: 0, stdout: JSON.stringify({ rows: hit, error: null, warnings: [] }), stderr: "" };
  };
  return { runner, calls };
}

const writeSearches = (searches: unknown[]) => saveSearches(searches as never);

/* ---------- Row mapping ---------- */

test("rows map to the right source for every site, and portal jobs stay fill-only", () => {
  const jobs = mapJobspyRows([
    row({ site: "linkedin", id: "li-1" }),
    row({ site: "indeed", id: "in-1", job_url: "https://in.indeed.com/viewjob?jk=1" }),
    row({ site: "naukri", id: "nk-9", job_url: "https://www.naukri.com/job-listings-9" }),
    row({ site: "glassdoor", id: "gd-1", job_url: "https://www.glassdoor.co.in/j/1" }),
    row({ site: "google", id: null, job_url: "https://g.co/jobs/1" }),
    row({ site: "ziprecruiter", id: "z", job_url: "https://z/1" }),
    row({ site: "linkedin", title: null }),
    row({ site: "linkedin", company: null }),
  ]);
  assert.deepEqual(jobs.map((j) => j.ats), ["linkedin", "indeed", "naukri", "glassdoor", "google", "other"]);
  assert.equal(jobs[2].id, "naukri:jobspy:nk-9");
  assert.match(jobs[4].id, /^google:jobspy:[0-9a-f]{16}$/, "no site id: a hash of the link");
  for (const j of jobs) assert.equal(AUTO_SUBMIT_SOURCES.includes(j.ats), false, `${j.ats} must never auto-submit`);
});

test("Naukri fields are kept as one structured line at the top of the description", () => {
  const [j] = mapJobspyRows([row({
    site: "naukri", id: "nk-1", description: "Own the roadmap for the lending app.", min_amount: 2000000, max_amount: 3500000, currency: "INR",
    interval: "yearly", experience_range: "5-9 Yrs", skills: ["Product Management", "SQL", "Analytics"], company_rating: 4.1, company_reviews_count: 2310,
    work_from_home_type: "Hybrid", job_type: "fulltime", company_industry: "Fintech",
  })]);
  const [first, , body] = j.description.split("\n");
  assert.equal(first, "Portal details: Salary: ₹20–35 LPA | Experience: 5-9 Yrs | Type: fulltime | Work mode: Hybrid | Skills: Product Management, SQL, Analytics | Company rating: 4.1/5 (2,310 reviews) | Industry: Fintech");
  assert.equal(body, "Own the roadmap for the lending app.");
  assert.equal(j.postedAt, "2026-11-12");
  assert.equal(portalDetails(row({})), null, "nothing to say: no line");
  assert.equal(mapJobspyRows([row({ description: null })])[0].description, "");
});

test("salary text: rupee yearly pay reads as LPA, other pay as plain amounts", () => {
  assert.equal(formatSalary({ min_amount: 1500000, max_amount: 1500000, currency: "INR", interval: "yearly" }), "₹15 LPA");
  assert.equal(formatSalary({ min_amount: 90000, max_amount: 120000, currency: "USD", interval: "yearly" }), "USD 90,000–120,000 per year");
  assert.equal(formatSalary({ min_amount: 40000, max_amount: 40000, currency: "INR", interval: "monthly" }), "INR 40,000 per month");
  assert.equal(formatSalary({ min_amount: null, max_amount: null, currency: null, interval: null }), null);
});

/* ---------- Duplicates ---------- */

test("the same job on LinkedIn, Indeed and Naukri is one job; the same title in two cities is two", () => {
  const db = openDb(":memory:");
  const first = mapJobspyRows([row({ site: "linkedin", id: "a", company: "Razorpay Pvt Ltd", location: "Bengaluru, Karnataka, India" })])[0];
  insertJob(db, first, true, "ok");
  const naukri = mapJobspyRows([row({ site: "naukri", id: "b", company: "Razorpay", location: "Bangalore", job_url: "https://n/b" })])[0];
  const indeed = mapJobspyRows([row({ site: "indeed", id: "c", company: "RAZORPAY", title: "product manager", location: "India", job_url: "https://i/c" })])[0];
  const pune = mapJobspyRows([row({ site: "indeed", id: "d", company: "Razorpay", location: "Pune, Maharashtra", job_url: "https://i/d" })])[0];
  const other = mapJobspyRows([row({ site: "naukri", id: "e", company: "Razorpay", title: "Senior Product Manager", location: "Bengaluru", job_url: "https://n/e" })])[0];
  assert.equal(isPortalDuplicate(db, naukri), true, "Bangalore = Bengaluru, Pvt Ltd ignored");
  assert.equal(isPortalDuplicate(db, indeed), true, "a bare 'India' doesn't make it a different job");
  assert.equal(isPortalDuplicate(db, pune), false, "another city is another opening");
  assert.equal(isPortalDuplicate(db, other), false, "another title");
  assert.equal(isPortalDuplicate(db, first), false, "a job is not its own duplicate");
  assert.equal(cityKey("Hybrid - Pune, Bengaluru"), "pune");
  assert.equal(cityKey("Remote"), "");
});

test("discoverJobspy counts found, new, duplicates and filtered out per search", async () => {
  await withHome(async () => {
    const db = openDb(":memory:");
    writeSearches([{ term: "product manager", location: "Bengaluru", sites: ["linkedin", "indeed", "naukri"], results: 10, hoursOld: 72 }]);
    const { runner, calls } = fakeSidecar({
      "0:linkedin": [row({ site: "linkedin", id: "li1", company: "Zeta", location: "Bengaluru" }), row({ site: "linkedin", id: "li2", company: "Zeta", title: "Product Manager Intern", job_url: "https://l/2" })],
      "0:indeed": [row({ site: "indeed", id: "in1", company: "Zeta Pvt Ltd", location: "Bengaluru, KA", job_url: "https://i/1" })],
      "0:naukri": [row({ site: "naukri", id: "nk1", company: "Zeta", location: "Bangalore", job_url: "https://n/1" }), row({ site: "naukri", id: "nk2", company: "Kiwi", location: "Pune", job_url: "https://n/2" })],
    });
    const r = await discoverJobspy(db, profile, runner, { pauseMs: 0 });
    assert.deepEqual(calls, ["0:linkedin", "0:indeed", "0:naukri"]);
    const s = r.searches[0];
    assert.equal(s.found, 5);
    assert.equal(s.newJobs, 3, "LinkedIn x2 and Kiwi on Naukri");
    assert.equal(s.duplicates, 2, "Zeta on Indeed and Naukri");
    assert.equal(s.filteredOut, 1, "the intern title");
    assert.equal(s.fullDescriptions, 3);
    assert.equal(r.duplicates, 2);
    assert.equal(r.newJobs, 3);
    assert.equal(r.passedPrefilter, 2);
    assert.equal(s.bySite.indeed.duplicates, 1);
    assert.equal(getJob(db, "naukri:jobspy:nk2")?.ats, "naukri");
    assert.equal(listJobs(db, "new").length, 2);

    const again = await discoverJobspy(db, profile, runner, { pauseMs: 0 });
    assert.equal(again.newJobs, 0, "a second run adds nothing");
    assert.equal(again.searches[0].known, 3, "the same postings are recognised, not duplicated");
  });
});

/* ---------- Disabled searches and failing sites ---------- */

test("disabled searches are skipped; one failing site doesn't lose the others", async () => {
  await withHome(async () => {
    const db = openDb(":memory:");
    writeSearches([
      { term: "product manager", location: "Pune", sites: ["linkedin", "naukri"], results: 5, hoursOld: 24, enabled: false },
      { term: "product manager", location: "Mumbai", sites: ["linkedin", "indeed", "naukri"], results: 5, hoursOld: 24 },
    ]);
    const { runner, calls } = fakeSidecar({
      "1:linkedin": { error: "429 Too Many Requests" },
      "1:indeed": "crash",
      "1:naukri": [row({ site: "naukri", id: "n1", company: "Cred", location: "Mumbai", job_url: "https://n/1" })],
    });
    const r = await discoverJobspy(db, profile, runner, { pauseMs: 0 });
    assert.deepEqual(calls, ["1:linkedin", "1:indeed", "1:naukri"], "search 0 is disabled and never runs");
    assert.equal(r.searches.length, 1);
    assert.equal(r.searches[0].newJobs, 1);
    assert.equal(r.errors.length, 2);
    assert.match(r.errors[0].error, /429/);
    assert.match(r.errors[0].company, /LinkedIn/);
    assert.match(r.errors[1].error, /boom/);
    assert.deepEqual(r.searches[0].errors.map((e) => e.split(":")[0]), ["LinkedIn", "Indeed"]);
  });
});

test("a missing add-on stops the run with one clear error", async () => {
  await withHome(async () => {
    const db = openDb(":memory:");
    writeSearches([{ term: "pm", location: "Pune", sites: ["linkedin", "naukri"], results: 5, hoursOld: 24 }]);
    const calls: string[] = [];
    const runner: CommandRunner = async (_c, a) => (calls.push(a.join(" ")), { code: 2, stdout: "", stderr: '{"error": "python-jobspy is not installed. Open Job searches in the app and press Install."}' });
    const r = await discoverJobspy(db, profile, runner, { pauseMs: 0 });
    assert.equal(calls.length, 1, "no point trying the second site");
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0].error, /not installed/);
  });
});

test("the morning run reads the search file from the data folder and skips disabled searches", async () => {
  await withHome(async (home) => {
    const db = openDb(":memory:");
    writeSearches([
      { term: "off", location: "Pune", sites: ["linkedin"], results: 5, hoursOld: 24, enabled: false },
      { term: "product manager", location: "Pune", sites: ["naukri"], results: 5, hoursOld: 24 },
    ]);
    const { runner, calls } = fakeSidecar({ "1:naukri": [row({ site: "naukri", id: "m1", company: "Swiggy", location: "Pune", job_url: "https://n/m1" })] });
    const run = await runMorning(db, {
      profile, companies: [], lockFile: path.join(home, "morning.lock"), includeJobspy: true, includeBoards: false, jobspyRunner: runner,
      engines: { "claude-code": { id: "claude-code", label: "x", health: async () => ({ ok: false, detail: "off" }), score: async () => { throw new Error("no"); } } as never, local: {} as never },
    });
    assert.deepEqual(calls, ["1:naukri"]);
    assert.equal(run.jobspy?.newJobs, 1);
  });
});

test("a portal search run reports per-search results through the shared run state", async () => {
  await withHome(async () => {
    resetRunState();
    const db = openDb(":memory:");
    writeSearches([{ term: "product manager", location: "Pune", sites: ["naukri", "indeed"], results: 5, hoursOld: 24 }]);
    const { runner } = fakeSidecar({ "0:naukri": [row({ site: "naukri", id: "r1", company: "Zoho", location: "Pune", job_url: "https://n/r1" })], "0:indeed": { error: "blocked" } });
    const started = startRun("searches", { db, profile, companies: [], jobspyRunner: runner, pauseMs: 0 });
    assert.equal(started.started, true);
    assert.equal(startRun("searches", { db }).started, false, "one run at a time");
    if (started.started) await started.done;
    const s = getRunState();
    assert.equal(s.kind, "searches");
    assert.equal(s.phase, "done");
    assert.equal(s.searches[0].newJobs, 1);
    assert.equal(s.searches[0].bySite.indeed.error, "blocked");
    assert.match(s.message, /Found 1 posting: 1 new, 0 duplicates/);
    resetRunState();
  });
});

/* ---------- The search file ---------- */

test("the search file round-trips, keeps other keys, and reads the committed example", async () => {
  await withHome(async (home) => {
    assert.deepEqual(loadSearches(), [], "no file: no searches");
    mkdirSync(path.join(home, "config"), { recursive: true });
    copyFileSync(path.join(process.cwd(), "config/search.example.json"), userPath("config/search.json"));
    const example = loadSearches();
    assert.equal(example.length, 2);
    assert.equal(example[0].countryIndeed, "India");
    assert.equal(example[0].enabled, undefined, "no 'enabled' in the old format means on");
    assert.deepEqual(example[1].sites, ["linkedin"]);

    writeFileSync(userPath("config/search.json"), JSON.stringify({ note: "mine", searches: [{ term: " pm ", sites: ["Naukri", "naukri"], results: 500, hoursOld: 0, extra: 1 }, { nothing: true }] }));
    const [s] = loadSearches();
    assert.deepEqual({ term: s.term, sites: s.sites, results: s.results, hoursOld: s.hoursOld }, { term: "pm", sites: ["naukri"], results: 100, hoursOld: 1 });
    saveSearches([{ ...s, enabled: false }]);
    const saved = JSON.parse(readFileSync(userPath("config/search.json"), "utf8"));
    assert.equal(saved.note, "mine", "other keys survive");
    assert.equal(saved.searches[0].extra, 1, "and so do other fields");
    assert.equal(saved.searches[0].enabled, false);
    assert.equal(existsSync(userPath("config/search.json.bak")), true, "the old file is kept as .bak");
    assert.equal(loadSearches()[0].enabled, false);
  });
});

/* ---------- Python ---------- */

const exists = (...files: string[]) => (f: string) => files.includes(f);

test("Python resolution order: PYTHON_BIN, then the managed venv, then system Pythons (GUI apps have no PATH)", async () => {
  await withHome(async () => {
    const venv = managedPython();
    assert.ok(venv.startsWith(userPath("python")), "the venv lives in the data folder");
    const all = exists(venv, "/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3");
    assert.equal(resolvePython({ env: { PYTHON_BIN: "/custom/py" }, exists: all, list: () => [] }), "/custom/py");
    assert.equal(resolvePython({ env: {}, exists: all, list: () => [] }), venv);
    assert.equal(resolvePython({ env: {}, exists: exists("/usr/local/bin/python3", "/usr/bin/python3", "/opt/homebrew/bin/python3"), list: () => [] }), "/opt/homebrew/bin/python3");
    assert.equal(resolvePython({ env: {}, exists: exists("/usr/bin/python3"), list: () => [] }), "/usr/bin/python3");
    assert.equal(resolvePython({ env: {}, exists: () => false, list: () => [] }), "python3");
    const fw = "/Library/Frameworks/Python.framework/Versions";
    const c = pythonCandidates({
      env: {}, home: "/Users/x", exists: (f) => f.includes("Python.framework") || f.includes("/.local/share/uv/") || f === "/usr/bin/python3",
      list: (d) => (d === fw ? ["3.12", "3.13", "Current"] : d.endsWith("/uv/python") ? ["cpython-3.12.4-macos-aarch64-none"] : []),
    });
    assert.deepEqual(c.slice(0, 3), [`${fw}/3.13/bin/python3`, `${fw}/3.12/bin/python3`, `${fw}/Current/bin/python3`]);
    assert.equal(c.at(-1), "python3");
    assert.ok(c.indexOf("/usr/bin/python3") > c.findIndex((x) => x.includes("/uv/")), "Apple's old Python is the last resort");
  });
});

test("version parsing", () => {
  assert.deepEqual(parsePythonVersion("3.12.4\n"), [3, 12, 4]);
  assert.equal(parsePythonVersion("Python 3.9"), null);
  assert.equal(parseJobspyVersion("1.4.1\n"), "1.4.1");
  assert.equal(parseJobspyVersion("Traceback"), null);
});

/** A fake Mac: which Python is where, and whether python-jobspy is installed in it. */
function fakePython(installed: Record<string, string | null>, versions: Record<string, string>): { runner: CommandRunner; log: string[][] } {
  const log: string[][] = [];
  const runner: CommandRunner = async (cmd, args) => {
    log.push([cmd, ...args]);
    if (!(cmd in versions)) throw new Error(`spawn ${cmd} ENOENT`);
    if (args[0] === "-c" && args[1].includes("version_info")) return { code: 0, stdout: `${versions[cmd]}\n`, stderr: "" };
    if (args[0] === "-c" && args[1].includes("python-jobspy")) {
      const v = installed[cmd];
      return v ? { code: 0, stdout: `${v}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "PackageNotFoundError" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  return { runner, log };
}

test("status: not installed, installed, wrong version, Python too old, no Python", async () => {
  await withHome(async () => {
    const probe = (...files: string[]) => ({ env: {}, exists: exists(...files), list: () => [] as string[] });
    const venv = managedPython();
    const ready = await jobspyStatus({ ...fakePython({ [venv]: JOBSPY_VERSION }, { [venv]: "3.12.1" }), probe: probe(venv) });
    assert.equal(ready.ready, true);
    assert.equal(ready.venvPresent, true);
    assert.equal(ready.installedVersion, JOBSPY_VERSION);
    assert.match(ready.summary, /Installed/);

    const none = await jobspyStatus({ ...fakePython({ "/opt/homebrew/bin/python3": null }, { "/opt/homebrew/bin/python3": "3.13.0" }), probe: probe("/opt/homebrew/bin/python3") });
    assert.equal(none.ready, false);
    assert.equal(none.canInstall, true);
    assert.equal(none.venvPresent, false);

    const old = await jobspyStatus({ ...fakePython({}, { "/usr/bin/python3": "3.9.6" }), probe: probe("/usr/bin/python3") });
    assert.equal(old.pythonRecent, false);
    assert.equal(old.canInstall, false, "3.9 can't install it");
    assert.match(old.summary, /too old/);

    const mismatch = await jobspyStatus({ ...fakePython({ [venv]: "1.1.80" }, { [venv]: "3.12.1" }), probe: probe(venv) });
    assert.equal(mismatch.versionMismatch, true);
    assert.equal(mismatch.ready, true, "an older copy still runs");

    const missing = await jobspyStatus({ ...fakePython({}, {}), probe: probe() });
    assert.equal(missing.pythonFound, false);
    assert.equal(missing.canInstall, false);
  });
});

test("install builds the venv in the data folder and pins the version; no Python 3.10+ gives a clear message", async () => {
  await withHome(async () => {
    const venv = managedPython();
    const py = "/opt/homebrew/bin/python3";
    const installed: Record<string, string | null> = { [venv]: null };
    const fake = fakePython(installed, { [py]: "3.12.2", [venv]: "3.12.2" });
    const run: CommandRunner = async (cmd, args, stdin, t) => {
      if (args.includes("pip") && args.includes("install")) installed[venv] = JOBSPY_VERSION;
      return fake.runner(cmd, args, stdin, t);
    };
    const said: string[] = [];
    const st = await installJobspy({ runner: run, probe: { env: {}, exists: exists(py, venv), list: () => [] }, onProgress: (m) => said.push(m), removeDir: () => {} });
    assert.equal(st.installedVersion, JOBSPY_VERSION);
    const mk = fake.log.find((l) => l.includes("venv"))!;
    assert.deepEqual(mk, [py, "-m", "venv", userPath("python")]);
    const pip = fake.log.find((l) => l.includes("pip"))!;
    assert.ok(pip.includes(`python-jobspy==${JOBSPY_VERSION}`), "pinned exactly");
    assert.equal(pip[0], venv, "pip runs inside the venv");
    assert.ok(said.length >= 4);

    await assert.rejects(
      installJobspy({ ...fakePython({}, { "/usr/bin/python3": "3.9.6", python3: "3.9.6" }), probe: { env: {}, exists: exists("/usr/bin/python3"), list: () => [] }, removeDir: () => {} }),
      /python\.org.*Found Python 3\.9\.6/s,
    );

    const failPip: CommandRunner = async (cmd, args, stdin, t) =>
      args.includes("pip") ? { code: 1, stdout: "", stderr: "WARNING\nERROR: Could not connect: Temporary failure in name resolution" } : fake.runner(cmd, args, stdin, t);
    await assert.rejects(installJobspy({ runner: failPip, probe: { env: {}, exists: exists(py), list: () => [] }, removeDir: () => {} }), /Check that this Mac is online/);
  });
});

/* ---------- Planning ---------- */

test("planning is India-first: home country before targets, Naukri whenever the home country is India", () => {
  const mobility: Mobility = {
    homeCountry: "IN", remoteFromHome: true, answersByCountry: {},
    targets: [{ country: "NL", mode: "relocate_sponsored", priority: 2 }, { country: "SG", mode: "relocate_sponsored", priority: 1 }],
  };
  const plan = planJobspySearches({ ...profile, mobility });
  assert.deepEqual(plan.map((s) => s.location), ["Bengaluru", "Pune", "Singapore", "Netherlands", "Remote"]);
  assert.deepEqual(plan[0].sites, ["linkedin", "indeed", "naukri"]);
  assert.equal(plan[0].countryIndeed, "India");
  assert.deepEqual(plan[2].sites, ["linkedin", "indeed"], "no Naukri outside India");
  assert.deepEqual(plan.at(-1)?.sites, ["linkedin", "naukri"]);

  const noCities = planJobspySearches({ ...profile, locations: ["london"], mobility: { ...mobility, remoteFromHome: false } });
  assert.deepEqual(noCities.map((s) => s.location), ["India", "Singapore", "Netherlands"]);

  const none = planJobspySearches({ ...profile, mobility: undefined });
  assert.equal(none[0].location, "Bengaluru", "no mobility profile: India is home");
  assert.ok(none[0].sites.includes("naukri"));

  const away = planJobspySearches({ ...profile, mobility: { ...mobility, homeCountry: "DE", targets: [] } });
  assert.equal(away[0].sites.includes("naukri"), false);
  assert.deepEqual(away.at(-1)?.sites, ["linkedin"]);
});
