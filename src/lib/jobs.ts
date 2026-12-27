import type { DatabaseSync } from "node:sqlite";
import { logEvent, now, startOfToday } from "./db";
import type { Feedback, JobRow, JobStatus, RawJob } from "./types";
import type { Attempt } from "./engines/router";
import type { EngineId, EvidenceMatch, InterviewChance } from "./engines/types";
import type { EligibilityResult, WorkAuth, WorkMode, Eligibility } from "./mobility";

type Row = Record<string, unknown>;

function toJob(r: Row): JobRow {
  return {
    id: r.id as string,
    company: r.company as string,
    ats: r.ats as JobRow["ats"],
    title: r.title as string,
    location: r.location as string,
    url: r.url as string,
    description: r.description as string,
    postedAt: (r.posted_at as string) ?? null,
    ...(r.restrictions ? { restrictions: JSON.parse(r.restrictions as string) as string[] } : {}),
    discoveredAt: r.discovered_at as string,
    prefilterPass: r.prefilter_pass === 1,
    prefilterReason: (r.prefilter_reason as string) ?? null,
    fitScore: (r.fit_score as number) ?? null,
    fitEngine: (r.fit_engine as string) ?? null,
    cvHash: (r.cv_hash as string) ?? null,
    status: r.status as JobStatus,
    decidedAt: (r.decided_at as string) ?? null,
    rejectReason: (r.reject_reason as string) ?? null,
    closedAt: (r.closed_at as string) ?? null,
    workAuth: r.work_auth ? (JSON.parse(r.work_auth as string) as WorkAuth) : null,
    eligibility: ((r.eligibility as string) ?? "unchecked") as Eligibility,
    eligibilityReason: (r.eligibility_reason as string) ?? null,
    jobCountry: (r.job_country as string) ?? null,
    workMode: ((r.work_mode as string) ?? null) as WorkMode | null,
  };
}

/** Inserts a newly seen job. Returns false when it was already known. */
export function insertJob(db: DatabaseSync, job: RawJob, pass: boolean, reason: string): boolean {
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO jobs (id, company, ats, title, location, url, description, posted_at, discovered_at,
         prefilter_pass, prefilter_reason, status, restrictions)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(job.id, job.company, job.ats, job.title, job.location, job.url, job.description, job.postedAt, now(),
      pass ? 1 : 0, reason, pass ? "new" : "filtered_out", job.restrictions?.length ? JSON.stringify(job.restrictions) : null);
  return Number(res.changes) > 0;
}

/**
 * Fills in the description of a stored job that has none (Workday and SmartRecruiters listings are stored without one
 * when the title didn't match) and, if it was filtered out, puts it in line for scoring. For postings that pass now.
 */
export function describeStoredJob(db: DatabaseSync, job: RawJob, reason: string): boolean {
  if (!job.description) return false;
  return Number(
    db.prepare(
      `UPDATE jobs SET description = ?, prefilter_pass = 1, prefilter_reason = ?, status = CASE WHEN status = 'filtered_out' THEN 'new' ELSE status END
       WHERE id = ? AND description = ''`,
    ).run(job.description, reason, job.id).changes,
  ) > 0;
}

export function getJob(db: DatabaseSync, id: string): JobRow | null {
  const r = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as Row | undefined;
  return r ? toJob(r) : null;
}

/** Jobs by status. Closed postings are left out unless asked for: they can't be scored or applied to. */
export function listJobs(db: DatabaseSync, status: JobStatus | JobStatus[], limit = 200, opts: { includeClosed?: boolean } = {}): JobRow[] {
  const list = Array.isArray(status) ? status : [status];
  const marks = list.map(() => "?").join(",");
  return (
    db
      .prepare(
        `SELECT * FROM jobs WHERE status IN (${marks}) ${opts.includeClosed ? "" : "AND closed_at IS NULL"}
         ORDER BY fit_score IS NULL, fit_score DESC, discovered_at DESC LIMIT ?`,
      )
      .all(...list, limit) as Row[]
  ).map(toJob);
}

/** Job counts by status. Closed postings that never reached a decision are counted as "closed". */
export function countByStatus(db: DatabaseSync): Record<string, number> {
  const rows = db
    .prepare(
      `SELECT CASE WHEN closed_at IS NOT NULL AND status IN ('new', 'scored', 'snoozed') THEN 'closed' ELSE status END AS status,
              COUNT(*) AS n
       FROM jobs GROUP BY 1`,
    )
    .all() as { status: string; n: number }[];
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}

export interface BoardSync {
  /** Job IDs that were open and are no longer on the board. */
  closed: string[];
  /** Job IDs that had been closed and are back on the board. */
  reopened: string[];
}

/**
 * Compares one board's current postings with what's stored under its ID prefix
 * ("greenhouse:anthropic:"). Missing postings are marked closed; returning ones reopen.
 * Only call this after a successful fetch: a failed fetch must never close anything.
 *
 * `complete: false` is for a read that wasn't the whole board (filtered by country, or pages capped):
 * a posting missing from it may simply be outside what was read, so it closes only when it's in `gone`
 * (the source confirmed it's down). Returning postings still reopen.
 */
export function syncBoard(
  db: DatabaseSync, prefix: string, currentIds: Set<string>, opts: { complete?: boolean; gone?: Iterable<string> } = {},
): BoardSync {
  const known = db
    .prepare("SELECT id, closed_at FROM jobs WHERE substr(id, 1, length(?)) = ?")
    .all(prefix, prefix) as { id: string; closed_at: string | null }[];
  const gone = new Set(opts.gone ?? []);
  const mayClose = (id: string) => opts.complete !== false || gone.has(id);
  const closed = known.filter((j) => j.closed_at === null && !currentIds.has(j.id) && mayClose(j.id)).map((j) => j.id);
  const reopened = known.filter((j) => j.closed_at !== null && currentIds.has(j.id)).map((j) => j.id);
  const close = db.prepare("UPDATE jobs SET closed_at = ? WHERE id = ?");
  const reopen = db.prepare("UPDATE jobs SET closed_at = NULL WHERE id = ?");
  const at = now();
  for (const id of closed) close.run(at, id);
  for (const id of reopened) reopen.run(id);
  return { closed, reopened };
}

/** Applications still in progress for jobs whose postings are closed: these need your attention. */
export function applicationsOnClosedJobs(db: DatabaseSync): { applicationId: number; company: string; title: string; stage: string; closedAt: string }[] {
  const rows = db
    .prepare(
      `SELECT a.id AS applicationId, j.company, j.title, a.stage, j.closed_at AS closedAt
       FROM applications a JOIN jobs j ON j.id = a.job_id
       WHERE j.closed_at IS NOT NULL AND a.stage IN ('drafting', 'review', 'needs_input', 'approved', 'prefilled', 'failed')
       ORDER BY j.closed_at DESC`,
    )
    .all() as { applicationId: number; company: string; title: string; stage: string; closedAt: string }[];
  return rows.map((r) => ({ ...r, applicationId: Number(r.applicationId) }));
}

export function recordAttempts(db: DatabaseSync, jobId: string, attempts: Attempt[]): void {
  const stmt = db.prepare(
    `INSERT INTO scores (job_id, engine, model, role, score, reasons, red_flags, latency_ms, error, created_at, interview_chance, evidence)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const a of attempts) {
    stmt.run(jobId, a.engine, a.model, a.role, a.output?.score ?? null,
      a.output ? JSON.stringify(a.output.reasons) : null,
      a.output ? JSON.stringify(a.output.redFlags) : null,
      a.latencyMs, a.error ?? null, now(), a.output?.interviewChance ? JSON.stringify(a.output.interviewChance) : null,
      a.output?.evidence ? JSON.stringify(a.output.evidence) : null);
    // Budget-blocked attempts never reached the engine, so they don't count as calls.
    if (!a.error?.includes(BUDGET_MARKER)) recordLlmCall(db, a.engine, a.model, "score", a.latencyMs, a.error ?? null);
  }
}

export const BUDGET_MARKER = "daily Claude Code cap";

/** What a model call was for; every purpose counts against the daily Claude cap. */
export type LlmPurpose = "score" | "tailor" | "check" | "import" | "followup" | "referral" | "profile_pack";
export function recordLlmCall(
  db: DatabaseSync, engine: EngineId, model: string, purpose: LlmPurpose, latencyMs: number, error: string | null,
): void {
  db.prepare("INSERT INTO llm_calls (engine, model, purpose, latency_ms, error, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    engine, model, purpose, latencyMs, error, now(),
  );
}

/** Sets the score of a job you haven't decided on. Re-scoring replaces the old score only here, so a failed attempt keeps it. */
export function setFitScore(
  db: DatabaseSync, jobId: string, score: number, engine: EngineId,
  workAuth?: WorkAuth | null, eligibility?: EligibilityResult, cvHash: string | null = null,
): void {
  db.prepare(
    `UPDATE jobs SET fit_score = ?, fit_engine = ?, status = 'scored', work_auth = ?, eligibility = ?, eligibility_reason = ?,
       job_country = ?, work_mode = ?, cv_hash = ? WHERE id = ? AND status IN ('new', 'scored')`,
  ).run(
    score, engine, workAuth ? JSON.stringify(workAuth) : null, eligibility?.status ?? "unchecked", eligibility?.reason ?? null,
    eligibility?.country ?? null, eligibility?.mode ?? null, cvHash, jobId,
  );
}

export interface ScoreRecord {
  engine: EngineId;
  model: string;
  role: string;
  score: number | null;
  reasons: string[];
  redFlags: string[];
  interviewChance: InterviewChance | null;
  evidence: EvidenceMatch[];
  latencyMs: number;
  error: string | null;
  createdAt: string;
}

export function scoresFor(db: DatabaseSync, jobId: string): ScoreRecord[] {
  const rows = db.prepare("SELECT * FROM scores WHERE job_id = ? ORDER BY id").all(jobId) as Row[];
  return rows.map((r) => ({
    engine: r.engine as EngineId,
    model: r.model as string,
    role: r.role as string,
    score: (r.score as number) ?? null,
    reasons: r.reasons ? JSON.parse(r.reasons as string) : [],
    redFlags: r.red_flags ? JSON.parse(r.red_flags as string) : [],
    interviewChance: r.interview_chance ? (JSON.parse(r.interview_chance as string) as InterviewChance) : null,
    evidence: r.evidence ? (JSON.parse(r.evidence as string) as EvidenceMatch[]) : [],
    latencyMs: Number(r.latency_ms),
    error: (r.error as string) ?? null,
    createdAt: r.created_at as string,
  }));
}

/** The attempt behind the job's current score: the latest one by the engine that decided it. */
export function decidingScore(attempts: ScoreRecord[], fitEngine: string | null): ScoreRecord | undefined {
  return attempts.filter((a) => a.engine === fitEngine && a.score !== null).at(-1);
}

/** Model calls made today by an engine, across scoring, tailoring and claim checks. */
export function callsToday(db: DatabaseSync, engine: EngineId, nowDate = new Date()): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM llm_calls WHERE engine = ? AND created_at >= ?")
    .get(engine, startOfToday(nowDate)) as { n: number };
  return Number(row.n);
}

/** Recent Gate 1 decisions for the learning loop: what you approved and why you rejected. */
export function recentFeedback(db: DatabaseSync, approved = 5, rejected = 8): Feedback {
  const a = db
    .prepare("SELECT title, company FROM jobs WHERE status = 'approved' ORDER BY decided_at DESC LIMIT ?")
    .all(approved) as { title: string; company: string }[];
  const r = db
    .prepare(
      `SELECT title, company, reject_reason AS reason FROM jobs
       WHERE status = 'rejected' AND reject_reason IS NOT NULL AND reject_reason != ''
       ORDER BY decided_at DESC LIMIT ?`,
    )
    .all(rejected) as { title: string; company: string; reason: string }[];
  return {
    approved: a.map((x) => ({ title: x.title, company: x.company })),
    rejected: r.map((x) => ({ title: x.title, company: x.company, reason: x.reason })),
  };
}

/** The pre-filter reason of jobs you added yourself: your rules never drop them. */
export const ADDED_BY_YOU = "added by you";

/** Adds a job you found yourself (any site). It skips the pre-filter and goes straight to scoring. */
export function importJob(db: DatabaseSync, job: RawJob): boolean {
  return insertJob(db, job, true, ADDED_BY_YOU);
}

/** You added a job the rules had filtered out: your choice wins, so it goes on to scoring. Returns whether it changed. */
export function rescueJob(db: DatabaseSync, id: string, description = ""): boolean {
  return db
    .prepare("UPDATE jobs SET status = 'new', prefilter_pass = 1, prefilter_reason = ?, description = CASE WHEN trim(COALESCE(description, '')) = '' THEN ? ELSE description END WHERE id = ? AND status = 'filtered_out'")
    .run(ADDED_BY_YOU, description, id).changes > 0;
}

export const SNOOZE_DAYS = 7;

/** Snoozed jobs come back to the shortlist after a week. */
export function wakeSnoozed(db: DatabaseSync, nowDate = new Date()): number {
  const cutoff = new Date(nowDate.getTime() - SNOOZE_DAYS * 864e5).toISOString();
  return Number(
    db.prepare("UPDATE jobs SET status = CASE WHEN fit_score IS NULL THEN 'new' ELSE 'scored' END, decided_at = NULL WHERE status = 'snoozed' AND decided_at < ?").run(cutoff).changes,
  );
}

export type Decision = "approved" | "rejected" | "snoozed";

/** Gate 1: your call on a scored job. */
export function decide(db: DatabaseSync, jobId: string, decision: Decision, reason?: string): void {
  db.prepare("UPDATE jobs SET status = ?, decided_at = ?, reject_reason = ? WHERE id = ?").run(
    decision, now(), decision === "rejected" ? (reason ?? null) : null, jobId,
  );
  logEvent(db, "gate1_decision", { jobId, decision, reason });
}
