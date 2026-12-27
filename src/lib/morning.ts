import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getAppSettings } from "./app-settings";
import { appUrl } from "./app-url";
import { dailyBackup } from "./backup";
import { dataDir, logEvent, now } from "./db";
import type { CommandRunner } from "./engines/claude-code";
import type { EngineId, ScoringEngine } from "./engines/types";
import { todaysPicks } from "./picks";
import { markNoResponse } from "./applications";
import { discover, discoverBoards, discoverJobspy, scorePending, type BoardReport, type DiscoverReport, type ScoreReport } from "./pipeline";
import { boardsConfigured, type TextFetcher } from "./sources/boards";
import { defaultBinaryFetcher, reevaluateEligibility, staleRegisters, syncRegister, type BinaryFetcher, type SyncResult } from "./sponsors";
import type { Fetcher } from "./sources";
import { jobspyConfigured } from "./sources/jobspy";
import type { Company, Profile } from "./types";

export interface MorningRun {
  startedAt: string;
  finishedAt: string;
  /** Set when the run didn't happen, e.g. "another run is in progress". */
  skipped?: string;
  discover?: DiscoverReport;
  jobspy?: DiscoverReport;
  boards?: BoardReport;
  /** Sponsor registers refreshed this run (weekly), and how many jobs' eligibility changed as a result. */
  sponsors?: { synced: SyncResult[]; reevaluated: number };
  score?: ScoreReport;
  /** Applications marked "No response" this run. */
  markedNoResponse?: number;
  picks?: { count: number; newToday: number; eligible: number; top: { title: string; company: string; score: number | null }[] };
  errors?: string[];
  notification?: { title: string; body: string };
}

/** Where a run is, for live progress. Purely informational: nothing in the run depends on it. */
export type MorningPhase = "discovering" | "boards" | "sponsors" | "scoring" | "ranking";

export type Notifier = (title: string, body: string) => Promise<void>;

export interface MorningDeps {
  profile: Profile;
  companies: Company[];
  fetcher?: Fetcher;
  engines?: Record<EngineId, ScoringEngine>;
  jobspyRunner?: CommandRunner;
  /** Run JobSpy too (default: when config/search.json exists). */
  includeJobspy?: boolean;
  /** Read the job boards too (default: when config/boards.json exists). */
  includeBoards?: boolean;
  textFetcher?: TextFetcher;
  /** Refresh sponsor registers older than a week for countries where you need sponsorship (default true). */
  syncSponsors?: boolean;
  binaryFetcher?: BinaryFetcher;
  /** Most jobs to score in this run (default 100; the daily Claude Code cap still applies). */
  scoreLimit?: number;
  notify?: Notifier;
  /** Called as each step starts (for the live progress shown in the app). */
  onPhase?: (phase: MorningPhase) => void;
  /** Called after each job is scored or fails, with a one-line description. */
  onScoreProgress?: (message: string) => void;
  lockFile?: string;
  clock?: () => Date;
}

const LOCK_STALE_MS = 2 * 60 * 60 * 1000;

/** Whether the process that wrote a lock ("<pid> <time>") is still running. Unknown = assume it is. */
function holderAlive(file: string): boolean {
  let pid: number;
  try {
    pid = Number(readFileSync(file, "utf8").trim().split(/\s+/)[0]);
  } catch {
    return false; // gone already
  }
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * One file per data folder, created atomically (`wx`), so the app and the CLI can't both start a run.
 * A lock is left behind when the app is quit or crashes mid-run; it is taken over when the process
 * that wrote it is no longer running, or (if that can't be told) when it is older than 2 hours.
 */
export function takeLock(file: string): boolean {
  mkdirSync(path.dirname(file), { recursive: true });
  const write = () => {
    try {
      writeFileSync(file, `${process.pid} ${new Date().toISOString()}`, { flag: "wx" });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw err;
    }
  };
  if (write()) return true;
  let fresh = false;
  try {
    fresh = Date.now() - statSync(file).mtimeMs < LOCK_STALE_MS;
  } catch {
    // removed in the meantime
  }
  if (fresh && holderAlive(file)) return false;
  rmSync(file, { force: true });
  return write();
}

export function morningMessage(run: MorningRun): { title: string; body: string } {
  const p = run.picks;
  if (!p || p.count === 0) {
    return { title: "Job Search AI: no picks today", body: `${run.discover?.newJobs ?? 0} new postings, none scored high enough.` };
  }
  const fives = p.top.filter((t) => t.score === 5).length;
  const top = p.top[0];
  return {
    title: `Job Search AI: ${p.count} picks today`,
    body: `${p.newToday} new${fives ? `, ${fives} of the top 3 at 5/5` : ""}. Top: ${top.title} at ${top.company} (${top.score}/5)`,
  };
}

/**
 * The scheduled morning run: discover from the watch list (and JobSpy if configured), score the
 * new jobs through the active route, rank Today's picks, record the run, and notify.
 */
export async function runMorning(db: DatabaseSync, deps: MorningDeps): Promise<MorningRun> {
  const clock = deps.clock ?? (() => new Date());
  const startedAt = clock().toISOString();
  const lock = deps.lockFile ?? path.join(/*turbopackIgnore: true*/ dataDir(), "morning.lock");
  if (!takeLock(lock)) {
    const run: MorningRun = { startedAt, finishedAt: now(), skipped: "another run is in progress" };
    logEvent(db, "morning_run", run);
    return run;
  }
  const run: MorningRun = { startedAt, finishedAt: startedAt, errors: [] };
  try {
    try {
      dailyBackup(db);
    } catch (err) {
      run.errors!.push(`backup: ${(err as Error).message}`);
    }
    deps.onPhase?.("discovering");
    run.discover = await discover(db, deps.companies, deps.profile, deps.fetcher);
    run.errors!.push(...run.discover.errors.map((e) => `${e.company}: ${e.error}`));
    if (deps.includeJobspy ?? jobspyConfigured()) {
      run.jobspy = await discoverJobspy(db, deps.profile, deps.jobspyRunner);
      run.errors!.push(...run.jobspy.errors.map((e) => `${e.company}: ${e.error}`));
    }
    if (deps.includeBoards ?? boardsConfigured()) {
      deps.onPhase?.("boards");
      run.boards = await discoverBoards(db, deps.profile, undefined, deps.textFetcher);
      run.errors!.push(...run.boards.errors.map((e) => `${e.company}: ${e.error}`));
    }
    if (deps.syncSponsors ?? true) {
      deps.onPhase?.("sponsors");
      const synced: SyncResult[] = [];
      for (const register of staleRegisters(db, deps.profile.mobility, 7, clock())) {
        try {
          const r = await syncRegister(db, register, deps.binaryFetcher ?? defaultBinaryFetcher);
          synced.push(r);
          if (r.refused) run.errors!.push(`sponsor register ${register.id}: ${r.refused}`);
        } catch (err) {
          run.errors!.push(`sponsor register ${register.id}: ${(err as Error).message}`);
        }
      }
      if (synced.length) run.sponsors = { synced, reevaluated: reevaluateEligibility(db, deps.profile).changed };
    }
    deps.onPhase?.("scoring");
    run.score = await scorePending(db, deps.profile, { limit: deps.scoreLimit ?? 100, engines: deps.engines, onProgress: deps.onScoreProgress });
    if (run.score.failed) run.errors!.push(`${run.score.failed} job(s) couldn't be scored; they'll be retried next run${run.score.stopped ? `. Scoring stopped early: ${run.score.stopped}` : ""}`);
    deps.onPhase?.("ranking");
    const settings = getAppSettings(db);
    run.markedNoResponse = markNoResponse(db, settings.noResponseDays, clock()).length;
    const picks = todaysPicks(db, settings, deps.profile, clock());
    run.picks = {
      count: picks.picks.length,
      newToday: picks.picks.filter((p) => p.isNew).length,
      eligible: picks.eligible,
      top: picks.picks.slice(0, 3).map((p) => ({ title: p.job.title, company: p.job.company, score: p.job.fitScore })),
    };
  } catch (err) {
    run.errors!.push((err as Error).message);
  } finally {
    rmSync(lock, { force: true });
  }
  run.finishedAt = now();
  run.notification = morningMessage(run);
  logEvent(db, "morning_run", run);
  if (deps.notify) {
    try {
      await deps.notify(run.notification.title, run.notification.body);
    } catch {
      // a failed notification never fails the run
    }
  }
  return run;
}

/** The latest morning run. With `startedOnly`, runs that were skipped because another was in progress are ignored. */
export function lastMorningRun(db: DatabaseSync, opts: { startedOnly?: boolean } = {}): MorningRun | null {
  const rows = db.prepare("SELECT payload FROM events WHERE type = 'morning_run' ORDER BY id DESC LIMIT 20").all() as { payload: string }[];
  for (const row of rows) {
    const run = JSON.parse(row.payload) as MorningRun;
    if (!opts.startedOnly || !run.skipped) return run;
  }
  return null;
}

const run = (cmd: string, args: string[]) =>
  new Promise<void>((resolve, reject) => execFile(cmd, args, (err) => (err ? reject(err) : resolve())));

export interface NotifierDeps {
  run?: (cmd: string, args: string[]) => Promise<void>;
  http?: (url: string, init: RequestInit) => Promise<Response>;
  env?: Record<string, string | undefined>;
  platform?: string;
}

/**
 * Desktop notification. With terminal-notifier installed (brew install terminal-notifier), clicking
 * it opens Today's picks; otherwise a plain notification via AppleScript. Inside the desktop app
 * (JOB_DESKTOP=1) the notification is sent to JOB_NOTIFY_URL for the app shell to show natively,
 * and falls back to the above if that isn't set or doesn't answer. Does nothing off macOS unless
 * the desktop shell takes it.
 */
export const macNotifier = (url?: string, deps: NotifierDeps = {}): Notifier => async (title, body) => {
  const env = deps.env ?? process.env;
  const exec = deps.run ?? run;
  const openUrl = url ?? `${appUrl(env)}/today`;
  if (env.JOB_DESKTOP === "1" && env.JOB_NOTIFY_URL) {
    try {
      const res = await (deps.http ?? fetch)(env.JOB_NOTIFY_URL, {
        method: "POST",
        headers: { "content-type": "application/json", "x-notify-token": env.JOB_NOTIFY_TOKEN ?? "" },
        body: JSON.stringify({ title, body, url: openUrl }),
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) return;
    } catch {
      // fall through to the system notification
    }
  }
  if ((deps.platform ?? process.platform) !== "darwin") return;
  try {
    await exec("terminal-notifier", ["-title", title, "-message", body, "-open", openUrl, "-group", "job-search-ai"]);
  } catch {
    const q = (s: string) => JSON.stringify(s); // AppleScript string literal
    await exec("osascript", ["-e", `display notification ${q(body)} with title ${q(title)}`]);
  }
};
