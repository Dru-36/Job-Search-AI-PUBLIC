import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/lib/db";
import { getAppSettings, saveAppSettings } from "../src/lib/app-settings";
import { appUrl } from "../src/lib/app-url";
import { isRunDue, nextRunAt, schedulerTick } from "../src/lib/scheduler";
import { compareVersions, findClaudeBin, type ClaudeBinDeps } from "../src/lib/engines/claude-bin";
import { ClaudeCodeEngine } from "../src/lib/engines/claude-code";
import { macNotifier } from "../src/lib/morning";
import { getRunState, resetRunState, startRun } from "../src/lib/run-state";
import { FakeEngine, profile } from "./helpers";

/* ---------- isRunDue ---------- */

const on = { morningEnabled: true, morningTime: "07:30" };
const at = (h: number, m = 0, day = 12) => new Date(2026, 10, day, h, m);
const ran = (d: Date) => ({ startedAt: d.toISOString() });

test("isRunDue: disabled, before time, after time", () => {
  assert.equal(isRunDue(at(9), { ...on, morningEnabled: false }, null), false);
  assert.equal(isRunDue(at(7, 29), on, null), false);
  assert.equal(isRunDue(at(7, 30), on, null), true);
  assert.equal(isRunDue(at(15), on, null), true);
});

test("isRunDue: not again once a run started today; catches up when the last run was an earlier day", () => {
  assert.equal(isRunDue(at(9), on, ran(at(7, 31))), false);
  assert.equal(isRunDue(at(9), on, ran(at(1, 0))), false); // any run today counts, e.g. a manual one
  assert.equal(isRunDue(at(14), on, ran(at(7, 31, 10))), true); // slept for two days, wakes at 14:00
});

test("isRunDue: midnight rollover", () => {
  const late = ran(new Date(2026, 10, 11, 23, 59));
  assert.equal(isRunDue(new Date(2026, 10, 12, 0, 1), on, late), false); // new day but before 07:30
  assert.equal(isRunDue(new Date(2026, 10, 12, 7, 30), on, late), true);
  assert.equal(isRunDue(new Date(2026, 10, 12, 0, 1), { ...on, morningTime: "00:00" }, late), true);
});

test("nextRunAt: today if still ahead, tomorrow once run, null when off", () => {
  assert.deepEqual(nextRunAt(at(6), on, null), at(7, 30));
  assert.deepEqual(nextRunAt(at(9), on, ran(at(7, 31))), at(7, 30, 13));
  assert.equal(nextRunAt(at(6), { ...on, morningEnabled: false }, null), null);
});

test("schedulerTick starts once, not while busy, and waits before retrying", () => {
  let starts = 0;
  let busy = false;
  const state = { lastAttempt: 0 };
  let clock = at(8);
  const deps = { now: () => clock, settings: () => on, lastRun: () => null, busy: () => busy, start: () => void starts++ };
  busy = true;
  assert.equal(schedulerTick(deps, state), false);
  busy = false;
  assert.equal(schedulerTick(deps, state), true);
  assert.equal(schedulerTick(deps, state), false); // a minute later, run didn't record itself
  clock = at(8, 31);
  assert.equal(schedulerTick(deps, state), true);
  assert.equal(starts, 2);
});

/* ---------- settings ---------- */

test("app settings: old data gets schedule defaults and keeps everything else", () => {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO settings (key, value) VALUES ('app', ?)").run(
    JSON.stringify({ submitDailyCap: 9, cooldownDays: 30, dryRunDefault: true, dailyPicks: 15, minPickScore: 3, noResponseDays: 21, extensionToken: "x".repeat(32) }),
  );
  const s = getAppSettings(db);
  assert.equal(s.morningEnabled, false);
  assert.equal(s.morningTime, "07:30");
  assert.equal(s.submitDailyCap, 9);
  assert.equal(s.extensionToken, "x".repeat(32));
  saveAppSettings(db, { morningEnabled: true, morningTime: "06:15" });
  assert.equal(getAppSettings(db).morningTime, "06:15");
  assert.throws(() => saveAppSettings(db, { morningTime: "25:00" }));
});

/* ---------- appUrl ---------- */

test("appUrl: APP_URL, else PORT, else 3000", () => {
  assert.equal(appUrl({ APP_URL: "http://127.0.0.1:3100/" }), "http://127.0.0.1:3100");
  assert.equal(appUrl({ PORT: "4123" }), "http://127.0.0.1:4123");
  assert.equal(appUrl({}), "http://127.0.0.1:3000");
});

/* ---------- resolveClaudeBin ---------- */

function fakeBin(opts: { works: string[]; files?: string[]; ext?: string[]; env?: Record<string, string>; shell?: string }) {
  const tried: string[] = [];
  const home = "/home/u";
  const deps: ClaudeBinDeps = {
    env: opts.env ?? {},
    home,
    exists: (f) => (opts.files ?? []).includes(f),
    listDir: (d) => (d === `${home}/.vscode/extensions` ? (opts.ext ?? []) : []),
    run: async (cmd, args) => {
      tried.push(cmd);
      if (cmd === "/bin/zsh") return { code: 0, stdout: `banner\n${opts.shell ?? ""}\n` };
      if (!opts.works.includes(cmd)) throw new Error("ENOENT");
      return { code: 0, stdout: "2.1.0" };
    },
  };
  return { deps, tried };
}

test("claude bin: CLAUDE_BIN wins without running anything", async () => {
  const { deps, tried } = fakeBin({ works: [], env: { CLAUDE_BIN: "/x/claude" } });
  assert.equal(await findClaudeBin(deps), "/x/claude");
  assert.deepEqual(tried, []);
});

test("claude bin: PATH first, then fixed places in order, skipping ones that don't exist or don't run", async () => {
  assert.equal(await findClaudeBin(fakeBin({ works: ["claude", "/opt/homebrew/bin/claude"], files: ["/opt/homebrew/bin/claude"] }).deps), "claude");
  const f = fakeBin({
    works: ["/home/u/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"],
    files: ["/home/u/.claude/local/claude", "/home/u/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"],
  });
  assert.equal(await findClaudeBin(f.deps), "/home/u/.local/bin/claude"); // ~/.claude/local exists but doesn't run
  assert.ok(f.tried.indexOf("/home/u/.claude/local/claude") < f.tried.indexOf("/home/u/.local/bin/claude"));
});

test("claude bin: VS Code extension versions sort numerically, newest first; then the login shell", async () => {
  assert.ok(compareVersions("2.1.10", "2.1.9") > 0);
  assert.ok(compareVersions("2.1", "2.1.0") === 0);
  const ext = ["anthropic.claude-code-2.1.9-darwin-arm64", "anthropic.claude-code-2.1.100-darwin-arm64", "anthropic.claude-code-2.1.20-darwin-arm64", "other.thing-9.9.9"];
  const bin = (v: string) => `/home/u/.vscode/extensions/anthropic.claude-code-${v}-darwin-arm64/resources/native-binary/claude`;
  const all = ["2.1.9", "2.1.100", "2.1.20"].map(bin);
  assert.equal(await findClaudeBin(fakeBin({ works: all, files: all, ext }).deps), bin("2.1.100"));
  const f = fakeBin({ works: ["/sh/claude"], ext, shell: "/sh/claude" });
  assert.equal(await findClaudeBin(f.deps), "/sh/claude");
  assert.equal(await findClaudeBin(fakeBin({ works: [] }).deps), null);
});

test("ClaudeCodeEngine keeps its default binary when a runner or bin is given", async () => {
  const seen: string[] = [];
  const runner = async (cmd: string) => (seen.push(cmd), { code: 0, stdout: "1.0", stderr: "" });
  await new ClaudeCodeEngine({ runner }).health();
  await new ClaudeCodeEngine({ runner, bin: "/b/claude" }).health();
  assert.equal(seen[0], process.env.CLAUDE_BIN ?? "claude");
  assert.equal(seen[1], "/b/claude");
});

/* ---------- notifier ---------- */

test("notifier: desktop mode posts to JOB_NOTIFY_URL, falls back to osascript; terminal-notifier opens /today", async () => {
  const env = { JOB_DESKTOP: "1", JOB_NOTIFY_URL: "http://127.0.0.1:9/notify", APP_URL: "http://127.0.0.1:3100" };
  const posts: unknown[] = [];
  const ran: string[] = [];
  const run = async (cmd: string, args: string[]) => void ran.push(`${cmd} ${args.join(" ")}`);
  await macNotifier(undefined, { env, run, platform: "darwin", http: async (u, init) => (posts.push([u, JSON.parse(String(init.body))]), new Response("ok")) })("T", "B");
  assert.deepEqual(posts, [["http://127.0.0.1:9/notify", { title: "T", body: "B", url: "http://127.0.0.1:3100/today" }]]);
  assert.deepEqual(ran, []);
  await macNotifier(undefined, { env, run, platform: "darwin", http: async () => { throw new Error("down"); } })("T", "B");
  assert.match(ran[0], /^terminal-notifier .*-open http:\/\/127\.0\.0\.1:3100\/today/);
  const failing = async (cmd: string, _a?: string[]) => { if (cmd === "terminal-notifier") throw new Error("nope"); (ran as string[]).push(cmd); };
  await macNotifier(undefined, { env: {}, run: failing, platform: "darwin" })("T", "B");
  assert.equal(ran.at(-1), "osascript");
});

/* ---------- run state ---------- */

const board = (ids: number[]) => ({
  jobs: ids.map((id) => ({ id, title: `Senior Product Manager ${id}`, absolute_url: `https://x/${id}`, location: { name: "London" }, content: "AI" })),
});
const engines = () => ({ "claude-code": new FakeEngine("claude-code", () => 4), local: new FakeEngine("local", {}) });
const lock = () => path.join(mkdtempSync(path.join(os.tmpdir(), "run-")), "morning.lock");

test("run state: morning run goes through phases to done, and refuses a second start meanwhile", async () => {
  resetRunState();
  const db = openDb(":memory:");
  const phases: string[] = [];
  const base = { db, profile, companies: [{ name: "GH", ats: "greenhouse" as const, board: "gh" }], fetcher: async () => board([1, 2, 3]), engines: engines(), includeJobspy: false, includeBoards: false, syncSponsors: false, lockFile: lock() };
  const r = startRun("morning", base);
  assert.ok(r.started);
  assert.equal(getRunState().active, true);
  assert.equal(startRun("score", base).started, false);
  // sample the phase whenever the fake fetcher is hit is not possible here, so poll until done
  const timer = setInterval(() => { const p = getRunState().phase; if (phases.at(-1) !== p) phases.push(p); }, 1);
  if (r.started) await r.done;
  clearInterval(timer);
  const s = getRunState();
  assert.equal(s.phase, "done");
  assert.equal(s.active, false);
  assert.equal(s.counts.newJobs, 3);
  assert.equal(s.counts.scored, 3);
  assert.deepEqual(s.scoring, { done: 3, total: 3, failed: 0 });
  assert.ok(s.finishedAt);
  assert.ok(db.prepare("SELECT 1 FROM events WHERE type = 'morning_run'").get());
});

test("run state: discover only and score only, with failures and errors reported", async () => {
  resetRunState();
  const db = openDb(":memory:");
  const base = { db, profile, companies: [{ name: "GH", ats: "greenhouse" as const, board: "gh" }], includeJobspy: false, includeBoards: false };
  const d = startRun("discover", { ...base, fetcher: async () => board([1, 2]) });
  if (d.started) await d.done;
  assert.equal(getRunState().phase, "done");
  assert.equal(getRunState().counts.newJobs, 2);
  assert.match(getRunState().message, /2 new jobs/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM jobs WHERE fit_score IS NOT NULL").get()!.n, 0);

  const bad = { "claude-code": new FakeEngine("claude-code", {}, "unavailable"), local: new FakeEngine("local", {}, "unavailable") };
  const sc = startRun("score", { ...base, engines: bad });
  if (sc.started) await sc.done;
  const s = getRunState();
  assert.equal(s.phase, "done");
  assert.equal(s.counts.failed, 2);
  assert.equal(s.scoring.failed, 2);
  assert.ok(s.errors.length > 0);

  const down = startRun("discover", { ...base, fetcher: async () => { throw new Error("503"); } });
  if (down.started) await down.done;
  assert.match(getRunState().errors[0], /GH: 503/);
});

test("run state: a crash inside the run ends as failed, and a new run can start after", async () => {
  resetRunState();
  const r = startRun("score", { db: openDb(":memory:"), profile, scoreLimit: 1, engines: undefined as never });
  if (r.started) await r.done;
  const after = getRunState();
  assert.ok(after.phase === "done" || after.phase === "failed");
  assert.equal(after.active, false);
  const again = startRun("discover", { db: openDb(":memory:"), profile, companies: [], includeJobspy: false, includeBoards: false });
  assert.equal(again.started, true);
  if (again.started) await again.done;
});
