import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./db";
import { countByStatus } from "./jobs";
import { discover, discoverBoards, discoverJobspy, refilterJobs, scorePending, type DiscoverReport, type JobspySearchResult } from "./pipeline";
import { loadCompanies, loadProfile } from "./profile";
import { staleJobs } from "./master-cv";
import { boardsConfigured } from "./sources/boards";
import { jobspyConfigured } from "./sources/jobspy";
import { installJobspy, type InstallDeps } from "./sources/jobspy-env";
import { macNotifier, runMorning, type MorningDeps, type MorningPhase, type MorningRun, type Notifier } from "./morning";

export type RunKind = "morning" | "discover" | "score" | "rescore" | "searches" | "install";
export type RunPhase = "idle" | "discovering" | "boards" | "sponsors" | "scoring" | "ranking" | "searching" | "installing" | "done" | "failed";

export interface RunState {
  kind: RunKind | null;
  phase: RunPhase;
  /** True from start until the run finishes (done or failed). */
  active: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** One plain-words line for the current step or the outcome. */
  message: string;
  scoring: { done: number; total: number; failed: number };
  counts: { newJobs: number; scored: number; failed: number; picks: number | null };
  errors: string[];
  /** Portal searches: what each saved search found so far (kind "searches"). */
  searches: JobspySearchResult[];
  /** Portal searches and the add-on install: how far along (steps done of total, and the step in words). */
  progress: { done: number; total: number };
}

const IDLE: RunState = {
  kind: null, phase: "idle", active: false, startedAt: null, finishedAt: null, message: "",
  scoring: { done: 0, total: 0, failed: 0 }, counts: { newJobs: 0, scored: 0, failed: 0, picks: null }, errors: [], searches: [], progress: { done: 0, total: 0 },
};

interface Holder {
  state: RunState;
}
// Next can load this module more than once (dev, route bundles); the state must be shared between copies.
const g = globalThis as typeof globalThis & { __jobRunState?: Holder };
const holder = (): Holder => (g.__jobRunState ??= { state: structuredClone(IDLE) });

export function getRunState(): RunState {
  return structuredClone(holder().state);
}

/** For tests. */
export function resetRunState(): void {
  holder().state = structuredClone(IDLE);
}

const patch = (p: Partial<RunState>) => Object.assign(holder().state, p);

export const PHASE_LABEL: Record<RunPhase, string> = {
  idle: "Not running",
  discovering: "Looking for new jobs",
  boards: "Reading job boards",
  sponsors: "Syncing sponsor registers",
  scoring: "Scoring jobs",
  ranking: "Ranking today's picks",
  searching: "Searching LinkedIn, Indeed and Naukri",
  installing: "Installing the search add-on",
  done: "Finished",
  failed: "Failed",
};

/** The progress line for a state, e.g. "Scoring jobs: 3 of 8". */
export function describeRun(s: RunState): string {
  if (s.phase === "scoring" && s.active) return `Scoring jobs: ${s.scoring.done} of ${s.scoring.total}`;
  if ((s.phase === "searching" || s.phase === "installing") && s.active) return s.message || PHASE_LABEL[s.phase];
  if (s.phase === "done" || s.phase === "failed") return s.message || PHASE_LABEL[s.phase];
  return PHASE_LABEL[s.phase];
}

export interface RunOptions extends Partial<Omit<MorningDeps, "onPhase" | "onScoreProgress" | "notify">> {
  /** Portal searches: run only these saved searches (positions in config/search.json). */
  searchOnly?: number[];
  /** Portal searches: wait between site calls (default 4 s; tests pass 0). */
  pauseMs?: number;
  /** Add-on install: replaces the real commands (tests). */
  install?: InstallDeps;
  db?: DatabaseSync;
  /** Send the notification when a morning run ends (the scheduler does; a button press doesn't). */
  notify?: boolean;
  /** Replaces the default desktop notifier (tests). */
  notifier?: Notifier;
}

export type StartResult = { started: true; done: Promise<void> } | { started: false; reason: string };

/** Starts a run in the background of this server process. Only one run at a time. */
export function startRun(kind: RunKind, opts: RunOptions = {}): StartResult {
  if (holder().state.active) return { started: false, reason: "A run is already in progress." };
  holder().state = {
    ...structuredClone(IDLE),
    kind,
    active: true,
    phase: "discovering",
    startedAt: new Date().toISOString(),
    message: "",
  };
  if (kind === "score" || kind === "rescore") patch({ phase: "scoring" });
  if (kind === "searches") patch({ phase: "searching", message: "Starting" });
  if (kind === "install") patch({ phase: "installing", message: "Starting" });
  return { started: true, done: execute(kind, opts) };
}

async function execute(kind: RunKind, opts: RunOptions): Promise<void> {
  try {
    if (kind === "install") {
      try {
        const st = await installJobspy({ ...opts.install, onProgress: (m) => patch({ message: m }) });
        patch({ phase: "done", active: false, finishedAt: new Date().toISOString(), message: `Installed python-jobspy ${st.installedVersion}. You can run searches now.` });
      } catch (err) {
        patch({ phase: "failed", active: false, finishedAt: new Date().toISOString(), message: (err as Error).message });
        holder().state.errors.push((err as Error).message);
      }
      return;
    }

    const db = opts.db ?? getDb();
    const profile = opts.profile ?? loadProfile();
    const companies = opts.companies ?? loadCompanies();
    const state = holder().state;

    const beginScoring = () => {
      const waiting = countByStatus(db).new ?? 0;
      patch({ phase: "scoring", scoring: { done: 0, total: Math.min(waiting, opts.scoreLimit ?? 100), failed: 0 } });
    };
    const onScore = (msg: string) => {
      const sc = holder().state.scoring;
      sc.done += 1;
      if (msg.startsWith("failed:")) sc.failed += 1;
    };
    const addDiscovery = (r: DiscoverReport) => {
      state.counts.newJobs += r.newJobs;
      state.errors.push(...r.errors.map((e) => `${e.company}: ${e.error}`));
    };

    if (kind === "morning") {
      const run = await runMorning(db, {
        ...opts,
        profile,
        companies,
        notify: opts.notify ? (opts.notifier ?? macNotifier()) : undefined,
        onPhase: (phase: MorningPhase) => {
          if (phase === "scoring") beginScoring();
          else patch({ phase });
        },
        onScoreProgress: onScore,
      });
      finishMorning(run);
      return;
    }

    if (kind === "searches") {
      const r = await discoverJobspy(db, profile, opts.jobspyRunner, {
        only: opts.searchOnly,
        pauseMs: opts.pauseMs,
        onProgress: (p) => patch({ message: p.message, progress: { done: p.done, total: p.total }, searches: structuredClone(p.searches) }),
      });
      state.searches = r.searches;
      state.progress = { done: state.progress.total, total: state.progress.total };
      state.counts.newJobs = r.newJobs;
      state.errors.push(...r.errors.map((e) => `${e.company}: ${e.error}`));
      const failedAll = r.fetched === 0 && r.errors.length > 0;
      patch({
        phase: failedAll ? "failed" : "done", active: false, finishedAt: new Date().toISOString(),
        message: failedAll
          ? `No results. ${r.errors[0].error}`
          : `Found ${r.fetched} posting${r.fetched === 1 ? "" : "s"}: ${r.newJobs} new, ${r.duplicates} duplicate${r.duplicates === 1 ? "" : "s"}.`,
      });
      return;
    }

    if (kind === "discover") {
      patch({ phase: "discovering" });
      addDiscovery(await discover(db, companies, profile, opts.fetcher));
      if (opts.includeJobspy ?? jobspyConfigured()) addDiscovery(await discoverJobspy(db, profile, opts.jobspyRunner));
      if (opts.includeBoards ?? boardsConfigured()) {
        patch({ phase: "boards" });
        addDiscovery(await discoverBoards(db, profile, undefined, opts.textFetcher));
      }
      patch({
        phase: "done", active: false, finishedAt: new Date().toISOString(),
        message: `Found ${state.counts.newJobs} new job${state.counts.newJobs === 1 ? "" : "s"}.`,
      });
      return;
    }

    if (kind === "score") refilterJobs(db, profile);
    const limit = opts.scoreLimit ?? 100;
    const again = kind === "rescore" ? staleJobs(db, profile).slice(0, limit) : undefined;
    if (again) patch({ scoring: { done: 0, total: again.length, failed: 0 } });
    else beginScoring();
    const r = await scorePending(db, profile, { limit, jobs: again, engines: opts.engines, onProgress: onScore });
    state.counts.scored = r.scored;
    state.counts.failed = r.failed;
    if (r.failed) state.errors.push(`${r.failed} job(s) couldn't be scored; ${again ? "they keep their old score" : "they'll be tried again next time"}`);
    patch({
      phase: "done", active: false, finishedAt: new Date().toISOString(),
      message: `Scored ${r.scored} job${r.scored === 1 ? "" : "s"}${r.failed ? `, ${r.failed} failed` : ""}.`,
    });
  } catch (err) {
    patch({ phase: "failed", active: false, finishedAt: new Date().toISOString(), message: (err as Error).message });
    holder().state.errors.push((err as Error).message);
  }
}

function finishMorning(run: MorningRun): void {
  const s = holder().state;
  if (run.skipped) {
    patch({ phase: "failed", active: false, finishedAt: run.finishedAt, message: `Not started: ${run.skipped}.` });
    return;
  }
  const newJobs = (run.discover?.newJobs ?? 0) + (run.jobspy?.newJobs ?? 0) + (run.boards?.newJobs ?? 0);
  s.counts = { newJobs, scored: run.score?.scored ?? 0, failed: run.score?.failed ?? 0, picks: run.picks?.count ?? null };
  s.errors = run.errors ?? [];
  patch({
    phase: "done", active: false, finishedAt: run.finishedAt,
    message: run.notification ? `${run.notification.title.replace(/^Job Search AI: /, "")}. ${run.notification.body}` : "Finished.",
  });
}
