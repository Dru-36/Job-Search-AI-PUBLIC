import type { DatabaseSync } from "node:sqlite";
import { logEvent } from "./db";
import { ClaudeCodeEngine } from "./engines/claude-code";
import { LocalOllamaEngine } from "./engines/local-ollama";
import { ScoringRouter } from "./engines/router";
import type { EngineId, ScoringEngine } from "./engines/types";
import { ADDED_BY_YOU, applicationsOnClosedJobs, callsToday, describeStoredJob, getJob, insertJob, listJobs, recentFeedback, recordAttempts, setFitScore, syncBoard, wakeSnoozed } from "./jobs";
import { prefilter } from "./prefilter";
import { getRouting } from "./settings";
import { defaultFetcher, fetchCompanyBoard, postingStillOpen, type BoardOptions, type Fetcher } from "./sources";
import { pause } from "./sources/http";
import { fetchJobspy, fetchSearchSite, isEnabled, isPortalDuplicate, jobspyConfigured, loadSearches, mapJobspyRows, SITE_LABEL, siteOf } from "./sources/jobspy";
import type { CommandRunner } from "./engines/claude-code";
import type { Company, JobRow, Profile, RawJob } from "./types";
import { cvHash } from "./master-cv";
import { homeCountryOf } from "./india";
import { evaluateEligibility, placeGuess } from "./mobility";
import { withSponsorEvidence } from "./sponsors";
import { BOARD_INFO, defaultTextFetcher, fetchBoard, loadBoards, type BoardConfig, type TextFetcher } from "./sources/boards";

export function defaultEngines(): Record<EngineId, ScoringEngine> {
  return { "claude-code": new ClaudeCodeEngine(), local: new LocalOllamaEngine() };
}

export interface DiscoverReport {
  fetched: number;
  newJobs: number;
  passedPrefilter: number;
  /** Postings that disappeared from their board since the last run. */
  closed: number;
  /** Closed postings that came back. */
  reopened: number;
  /** Applications in progress whose posting is now closed. */
  closedApplications: { applicationId: number; company: string; title: string; stage: string; closedAt: string }[];
  errors: { company: string; error: string }[];
}

/** Postings checked one by one per board and run when a read wasn't complete (see discover). */
const VERIFY_PER_BOARD = 10;

/** Open postings under a board that its latest (incomplete) read didn't list and that passed the pre-filter. */
function unlistedOpenJobs(db: DatabaseSync, prefix: string, listed: Set<string>): { id: string; url: string }[] {
  const rows = db
    .prepare(
      `SELECT id, url FROM jobs WHERE substr(id, 1, length(?)) = ? AND closed_at IS NULL AND prefilter_pass = 1
       ORDER BY discovered_at DESC`,
    )
    .all(prefix, prefix) as { id: string; url: string }[];
  return rows.filter((r) => !listed.has(r.id));
}

/**
 * Runs the title and location rules again over stored jobs that no model has scored, so a change to your profile
 * reaches jobs found before it: ones that fit now join the queue, and waiting ones that no longer fit leave it.
 * Jobs you added yourself and anything scored or decided stay as they are.
 */
export function refilterJobs(db: DatabaseSync, profile: Profile): { opened: number; dropped: number } {
  const out = { opened: 0, dropped: 0 };
  const jobs = listJobs(db, ["new", "filtered_out"], 100_000).filter((j) => j.prefilterReason !== ADDED_BY_YOU);
  const set = db.prepare("UPDATE jobs SET prefilter_pass = ?, prefilter_reason = ?, status = ? WHERE id = ?");
  db.exec("BEGIN");
  try {
    for (const job of jobs) {
      const v = prefilter(job, profile);
      // Stored from a listing without its description: the next read of that board fetches it, then lets it in.
      if (v.pass && !job.description && (job.ats === "workday" || job.ats === "smartrecruiters")) continue;
      if (v.pass === job.prefilterPass && v.reason === job.prefilterReason) continue;
      set.run(v.pass ? 1 : 0, v.reason, v.pass ? "new" : "filtered_out", job.id);
      if (v.pass && !job.prefilterPass) out.opened += 1;
      if (!v.pass && job.prefilterPass) out.dropped += 1;
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  if (out.opened || out.dropped) logEvent(db, "refilter", out);
  return out;
}

/**
 * Waiting jobs in the order they should be scored, since a run (and the daily cap) may not reach them all: ones you
 * added, then your home country, remote, not stated and abroad; the newest postings first within each.
 */
export function scoringOrder(jobs: JobRow[], profile: Profile): JobRow[] {
  const home = homeCountryOf(profile);
  const rank = (j: JobRow) => (j.prefilterReason === ADDED_BY_YOU ? -1 : placeGuess(j.location, home));
  const when = (j: JobRow) => Date.parse(j.postedAt ?? "") || Date.parse(j.discoveredAt) || 0;
  return jobs.map((j) => ({ j, rank: rank(j), when: when(j) })).sort((a, b) => a.rank - b.rank || b.when - a.when).map((x) => x.j);
}

export async function discover(
  db: DatabaseSync,
  companies: Company[],
  profile: Profile,
  fetcher: Fetcher = defaultFetcher,
  opts: Pick<BoardOptions, "delayMs" | "maxPages" | "maxDetails"> = {},
): Promise<DiscoverReport> {
  const report: DiscoverReport = { fetched: 0, newJobs: 0, passedPrefilter: 0, closed: 0, reopened: 0, closedApplications: [], errors: [] };
  // Sources that need a request per description (Workday, SmartRecruiters) only describe postings
  // that are new and pass the pre-filter on their listed title and location.
  const describe = (job: RawJob) => !getJob(db, job.id)?.description && prefilter(job, profile).pass;
  refilterJobs(db, profile);
  for (const company of companies) {
    let read;
    try {
      read = await fetchCompanyBoard(company, fetcher, { ...opts, describe });
    } catch (err) {
      // A failed fetch says nothing about which postings are open: close nothing for this board.
      report.errors.push({ company: company.name, error: (err as Error).message });
      continue;
    }
    const jobs = read.jobs;
    report.fetched += jobs.length;
    for (const job of jobs) {
      const verdict = prefilter(job, profile);
      if (insertJob(db, job, verdict.pass, verdict.reason)) {
        report.newJobs += 1;
        if (verdict.pass) report.passedPrefilter += 1;
      } else if (verdict.pass && describeStoredJob(db, job, verdict.reason)) {
        report.passedPrefilter += 1;
      }
    }
    const prefix = `${company.ats}:${company.board}:`;
    // A read filtered by country or capped by pages isn't the whole board: a posting missing from it
    // closes only when the source confirms it's gone (checked for the few that passed the pre-filter).
    const gone: string[] = [];
    if (!read.complete) {
      for (const job of unlistedOpenJobs(db, prefix, read.listedIds).slice(0, VERIFY_PER_BOARD)) {
        await pause(opts.delayMs ?? 300);
        if ((await postingStillOpen(company, job, fetcher)) === false) gone.push(job.id);
      }
    }
    const sync = syncBoard(db, prefix, read.listedIds, { complete: read.complete, gone });
    report.closed += sync.closed.length;
    report.reopened += sync.reopened.length;
  }
  report.closedApplications = applicationsOnClosedJobs(db);
  logEvent(db, "discover", report);
  return report;
}

/** What one saved search did in a run. */
export interface JobspySearchResult {
  index: number;
  term: string;
  location: string;
  /** Postings the sites returned (with a title, company and link). */
  found: number;
  /** Stored as new jobs. */
  newJobs: number;
  /** Skipped: the same company, title and city is already stored from another source or portal. */
  duplicates: number;
  /** Skipped: this exact posting was already stored. */
  known: number;
  /** New, but dropped by the pre-filter (wrong title or place); kept out of scoring. */
  filteredOut: number;
  /** New jobs that carry a full description (200+ characters). */
  fullDescriptions: number;
  /** One line per site that failed. */
  errors: string[];
  bySite: Record<string, { found: number; newJobs: number; duplicates: number; filteredOut: number; error: string | null }>;
}

export interface JobspyReport extends DiscoverReport {
  duplicates: number;
  searches: JobspySearchResult[];
}

export interface JobspyRunOptions {
  /** Called before each site call and after each search, for live progress. */
  onProgress?: (p: { message: string; done: number; total: number; searches: JobspySearchResult[] }) => void;
  /** Wait between site calls so portals aren't hit in a burst. Default 4 s. */
  pauseMs?: number;
  /** Which saved searches to run (by position in the file). Default: every enabled one. */
  only?: number[];
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Portal discovery (LinkedIn, Indeed, Naukri) through the JobSpy sidecar, from config/search.json under
 * userRoot(). Disabled searches are skipped; each site of each search runs on its own, so one site failing
 * (a LinkedIn rate limit) is recorded for that search and the rest carry on. Same pre-filter as every
 * source; a posting already stored from any source with the same company, title and city is a duplicate.
 */
export async function discoverJobspy(
  db: DatabaseSync, profile: Profile, runner?: CommandRunner, opts: JobspyRunOptions = {},
): Promise<JobspyReport> {
  // JobSpy results are search hits, not a full board, so a missing job doesn't mean it closed.
  const report: JobspyReport = { fetched: 0, newJobs: 0, passedPrefilter: 0, closed: 0, reopened: 0, closedApplications: [], errors: [], duplicates: 0, searches: [] };
  const take = (job: RawJob, res: JobspySearchResult, site: string) => {
    const bs = (res.bySite[site] ??= { found: 0, newJobs: 0, duplicates: 0, filteredOut: 0, error: null });
    res.found += 1;
    bs.found += 1;
    report.fetched += 1;
    if (isPortalDuplicate(db, job)) {
      res.duplicates += 1;
      bs.duplicates += 1;
      report.duplicates += 1;
      return;
    }
    const verdict = prefilter(job, profile);
    if (!insertJob(db, job, verdict.pass, verdict.reason)) {
      res.known += 1;
      return;
    }
    res.newJobs += 1;
    bs.newJobs += 1;
    report.newJobs += 1;
    if (job.description.length >= 200) res.fullDescriptions += 1;
    if (verdict.pass) report.passedPrefilter += 1;
    else {
      res.filteredOut += 1;
      bs.filteredOut += 1;
    }
  };

  try {
    if (!jobspyConfigured()) {
      // No saved searches: let the sidecar run whatever it finds (or say why it can't).
      for (const job of await fetchJobspy(runner)) take(job, (report.searches[0] ??= emptyResult(0, "", "")), job.ats);
    } else {
      const all = loadSearches();
      const todo = all.map((s, i) => ({ s, i })).filter(({ s, i }) => isEnabled(s) && (!opts.only || opts.only.includes(i)));
      const total = todo.reduce((n, { s }) => n + s.sites.length, 0);
      let done = 0;
      let first = true;
      for (const { s, i } of todo) {
        const res = emptyResult(i, s.term, s.location);
        report.searches.push(res);
        for (const site of s.sites) {
          opts.onProgress?.({ message: `${SITE_LABEL[site] ?? site}: "${s.term}"${s.location ? ` in ${s.location}` : ""}`, done, total, searches: report.searches });
          if (!first && (opts.pauseMs ?? 4000) > 0) await sleep(opts.pauseMs ?? 4000);
          first = false;
          const got = await fetchSearchSite(i, site, runner);
          const bs = (res.bySite[site] ??= { found: 0, newJobs: 0, duplicates: 0, filteredOut: 0, error: null });
          if (got.error) {
            bs.error = got.error;
            res.errors.push(`${SITE_LABEL[site] ?? site}: ${got.error}`);
            report.errors.push({ company: `${SITE_LABEL[site] ?? site} search "${s.term}"${s.location ? ` in ${s.location}` : ""}`, error: got.error });
          }
          for (const job of mapJobspyRows(got.rows)) take(job, res, siteOf(job.ats));
          done += 1;
        }
        opts.onProgress?.({ message: `Finished "${s.term}"`, done, total, searches: report.searches });
      }
    }
  } catch (err) {
    report.errors.push({ company: "JobSpy", error: (err as Error).message });
  }
  logEvent(db, "discover_jobspy", report);
  return report;
}

function emptyResult(index: number, term: string, location: string): JobspySearchResult {
  return { index, term, location, found: 0, newJobs: 0, duplicates: 0, known: 0, filteredOut: 0, fullDescriptions: 0, errors: [], bySite: {} };
}

export interface BoardReport extends DiscoverReport {
  /** Postings already found on another source (same company and title), skipped. */
  duplicates: number;
}

/** The same job listed on another source, still open: same company and title, ignoring case. */
function isDuplicate(db: DatabaseSync, job: { id: string; company: string; title: string }): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM jobs WHERE lower(trim(company)) = lower(trim(?)) AND lower(trim(title)) = lower(trim(?)) AND id != ? AND closed_at IS NULL LIMIT 1")
      .get(job.company, job.title, job.id),
  );
}

/**
 * Discovery from job boards (config/boards.json): remote boards and country portals. Like JobSpy
 * these are search results, so a missing posting isn't treated as closed. Boards overlap with each
 * other and with the watch list, so a job already found elsewhere is skipped.
 */
export async function discoverBoards(
  db: DatabaseSync, profile: Profile, boards: BoardConfig[] = loadBoards(), fetchText: TextFetcher = defaultTextFetcher,
): Promise<BoardReport> {
  const report: BoardReport = { fetched: 0, newJobs: 0, passedPrefilter: 0, closed: 0, reopened: 0, closedApplications: [], errors: [], duplicates: 0 };
  for (const board of boards) {
    let jobs;
    try {
      jobs = await fetchBoard(board, fetchText);
    } catch (err) {
      report.errors.push({ company: BOARD_INFO[board.source].label, error: (err as Error).message });
      continue;
    }
    report.fetched += jobs.length;
    for (const job of jobs) {
      if (isDuplicate(db, job)) {
        report.duplicates += 1;
        continue;
      }
      const verdict = prefilter(job, profile);
      if (insertJob(db, job, verdict.pass, verdict.reason)) {
        report.newJobs += 1;
        if (verdict.pass) report.passedPrefilter += 1;
      }
    }
  }
  logEvent(db, "discover_boards", report);
  return report;
}

export interface ScoreReport {
  scored: number;
  failed: number;
  byEngine: Record<string, number>;
  /** Set when the run gave up early because no engine was working. */
  stopped?: string;
}

/** After this many jobs in a row that no engine could even look at, the rest would only waste the daily cap. */
const MAX_BLOCKED = 3;

/** Scores jobs that passed the pre-filter, one at a time, through the configured route. `jobs` re-scores those instead. */
export async function scorePending(
  db: DatabaseSync,
  profile: Profile,
  opts: { limit?: number; jobs?: JobRow[]; engines?: Record<EngineId, ScoringEngine>; onProgress?: (msg: string) => void } = {},
): Promise<ScoreReport> {
  const router = new ScoringRouter({
    engines: opts.engines ?? defaultEngines(),
    config: getRouting(db),
    usedToday: (engine) => callsToday(db, engine),
  });
  wakeSnoozed(db);
  const pending = opts.jobs?.slice(0, opts.limit) ?? scoringOrder(listJobs(db, "new", 100_000), profile).slice(0, opts.limit ?? 50);
  const cv = cvHash(profile);
  const feedback = recentFeedback(db);
  const report: ScoreReport = { scored: 0, failed: 0, byEngine: {} };
  let blocked = 0;
  for (const job of pending) {
    const routed = await router.score(job, profile, feedback);
    recordAttempts(db, job.id, routed.attempts);
    if (routed.final) {
      const workAuth = routed.final.workAuth ?? null;
      const eligibility = withSponsorEvidence(db, evaluateEligibility(workAuth, profile.mobility), workAuth, job.company);
      setFitScore(db, job.id, routed.final.score, routed.final.engine, workAuth, eligibility, cv);
      report.scored += 1;
      blocked = 0;
      report.byEngine[routed.final.engine] = (report.byEngine[routed.final.engine] ?? 0) + 1;
      opts.onProgress?.(`${routed.final.score}/5 via ${routed.final.engine}: ${job.company} - ${job.title}`);
    } else {
      report.failed += 1;
      opts.onProgress?.(`failed: ${job.company} - ${job.title} (${routed.attempts.map((a) => a.error).join("; ")})`);
      blocked = routed.attempts.every((a) => a.blocked) ? blocked + 1 : 0;
      if (blocked >= MAX_BLOCKED) {
        report.stopped = routed.attempts[0]?.error ?? "no engine is available";
        opts.onProgress?.(`stopped early: ${report.stopped}`);
        break;
      }
    }
  }
  logEvent(db, "score_run", report);
  return report;
}
