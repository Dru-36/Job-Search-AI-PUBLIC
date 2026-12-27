import type { DatabaseSync } from "node:sqlite";
import { asChannel, CHANNELS, CHANNEL_SHORT, type Channel } from "./channels";

export interface EngineStats {
  engine: string;
  calls: number;
  errors: number;
  avgLatencyMs: number;
}

export interface Agreement {
  /** Jobs scored successfully by both engines. */
  pairs: number;
  exact: number;
  withinOne: number;
  meanAbsDiff: number | null;
  /** Claude rated it at or above the threshold, the local model below: jobs C would hide from you. */
  localWouldHide: number;
  /** Jobs you approved at Gate 1 that the local model scored below the threshold. */
  approvedButLocalLow: number;
  approvedWithLocalScore: number;
  threshold: number;
}

export function engineStats(db: DatabaseSync): EngineStats[] {
  const rows = db
    .prepare(
      `SELECT engine, COUNT(*) AS calls, SUM(error IS NOT NULL) AS errors, AVG(latency_ms) AS avg
       FROM scores GROUP BY engine ORDER BY engine`,
    )
    .all() as { engine: string; calls: number; errors: number; avg: number }[];
  return rows.map((r) => ({
    engine: r.engine,
    calls: Number(r.calls),
    errors: Number(r.errors),
    avgLatencyMs: Math.round(Number(r.avg)),
  }));
}

/** The test for Scenario C: does the local model agree with Claude, and with you? */
// Bare columns beside MAX(id) come from that row (SQLite), so a re-scored job counts with its latest score.
export function agreement(db: DatabaseSync, threshold = 4): Agreement {
  const pairs = db
    .prepare(
      `SELECT c.job_id, c.score AS claude, l.score AS local, j.status
       FROM (SELECT job_id, score, MAX(id) FROM scores WHERE engine = 'claude-code' AND score IS NOT NULL GROUP BY job_id) c
       JOIN (SELECT job_id, score, MAX(id) FROM scores WHERE engine = 'local' AND score IS NOT NULL GROUP BY job_id) l
         ON l.job_id = c.job_id
       JOIN jobs j ON j.id = c.job_id`,
    )
    .all() as { claude: number; local: number; status: string }[];

  const approvedLocal = db
    .prepare(
      `SELECT s.score AS local, MAX(s.id) FROM scores s JOIN jobs j ON j.id = s.job_id
       WHERE s.engine = 'local' AND s.score IS NOT NULL AND j.status = 'approved' GROUP BY s.job_id`,
    )
    .all() as { local: number }[];

  const diffs = pairs.map((p) => Math.abs(p.claude - p.local));
  return {
    pairs: pairs.length,
    exact: diffs.filter((d) => d === 0).length,
    withinOne: diffs.filter((d) => d <= 1).length,
    meanAbsDiff: diffs.length ? Number((diffs.reduce((a, b) => a + b, 0) / diffs.length).toFixed(2)) : null,
    localWouldHide: pairs.filter((p) => p.claude >= threshold && p.local < threshold).length,
    approvedButLocalLow: approvedLocal.filter((r) => Number(r.local) < threshold).length,
    approvedWithLocalScore: approvedLocal.length,
    threshold,
  };
}

/** A rate computed on fewer applications than this is not shown as a percentage: it only swings with luck. */
export const MIN_RATE_SAMPLE = 30;
/** Overall rates start to mean something at about this many applications (and 30+ in each group compared). */
export const READABLE_OVERALL = 100;
/** Replies take 1 to 4 weeks, so a cohort younger than this is still filling in. */
export const MATURE_AFTER_DAYS = 21;

export interface RateReading {
  count: number;
  of: number;
  /** null when `of` is under MIN_RATE_SAMPLE: show the counts and "too few to read", never a bare percentage. */
  rate: number | null;
}

export function readRate(count: number, of: number): RateReading {
  return { count, of, rate: of >= MIN_RATE_SAMPLE ? count / of : null };
}

export interface Insights {
  funnel: { label: string; count: number }[];
  gate1ApprovalRate: number | null;
  /** Applications that reached an interview, over applications submitted. */
  interviewRate: number | null;
  submitted: number;
  interviews: number;
  approvalByScore: { score: number; approved: number; decided: number }[];
  topRejectReasons: { reason: string; count: number }[];
  editsPerApplication: number | null;
  claudeCallsByPurpose: { purpose: string; calls: number }[];
}

const n = (db: DatabaseSync, sql: string, ...args: (string | number)[]) =>
  Number((db.prepare(sql).get(...args) as { n: number }).n);

export function insights(db: DatabaseSync): Insights {
  const discovered = n(db, "SELECT COUNT(*) AS n FROM jobs");
  const passed = n(db, "SELECT COUNT(*) AS n FROM jobs WHERE prefilter_pass = 1");
  const scored = n(db, "SELECT COUNT(*) AS n FROM jobs WHERE fit_score IS NOT NULL");
  const approved = n(db, "SELECT COUNT(*) AS n FROM jobs WHERE status = 'approved'");
  const rejected = n(db, "SELECT COUNT(*) AS n FROM jobs WHERE status = 'rejected'");
  const tailored = n(db, "SELECT COUNT(*) AS n FROM applications WHERE tailored IS NOT NULL");
  const submitted = n(db, "SELECT COUNT(*) AS n FROM applications WHERE max_stage_rank >= 4");
  const screens = n(db, "SELECT COUNT(*) AS n FROM applications WHERE max_stage_rank >= 5");
  const interviews = n(db, "SELECT COUNT(*) AS n FROM applications WHERE max_stage_rank >= 6");
  const offers = n(db, "SELECT COUNT(*) AS n FROM applications WHERE max_stage_rank >= 7");

  const byScore = db
    .prepare(
      `SELECT fit_score AS score, SUM(status = 'approved') AS approved, COUNT(*) AS decided
       FROM jobs WHERE fit_score IS NOT NULL AND status IN ('approved', 'rejected') GROUP BY fit_score ORDER BY fit_score DESC`,
    )
    .all() as { score: number; approved: number; decided: number }[];
  const reasons = db
    .prepare(
      `SELECT LOWER(TRIM(reject_reason)) AS reason, COUNT(*) AS count FROM jobs
       WHERE status = 'rejected' AND reject_reason IS NOT NULL AND TRIM(reject_reason) != ''
       GROUP BY 1 ORDER BY count DESC LIMIT 8`,
    )
    .all() as { reason: string; count: number }[];
  const edits = n(db, "SELECT COUNT(*) AS n FROM events WHERE type = 'draft_edited'");
  const purposes = db
    .prepare("SELECT purpose, COUNT(*) AS calls FROM llm_calls WHERE engine = 'claude-code' GROUP BY purpose ORDER BY calls DESC")
    .all() as { purpose: string; calls: number }[];

  return {
    funnel: [
      { label: "Discovered", count: discovered },
      { label: "Passed pre-filter", count: passed },
      { label: "Scored", count: scored },
      { label: "Approved at Gate 1", count: approved },
      { label: "Tailored", count: tailored },
      { label: "Submitted", count: submitted },
      { label: "Recruiter screen", count: screens },
      { label: "Interview", count: interviews },
      { label: "Offer", count: offers },
    ],
    gate1ApprovalRate: approved + rejected ? approved / (approved + rejected) : null,
    interviewRate: submitted ? interviews / submitted : null,
    submitted,
    interviews,
    approvalByScore: byScore.map((r) => ({ score: Number(r.score), approved: Number(r.approved), decided: Number(r.decided) })),
    topRejectReasons: reasons.map((r) => ({ reason: r.reason, count: Number(r.count) })),
    editsPerApplication: tailored ? Number((edits / tailored).toFixed(1)) : null,
    claudeCallsByPurpose: purposes.map((p) => ({ purpose: p.purpose, calls: Number(p.calls) })),
  };
}

/* ---------- Pipeline dashboard ---------- */

export interface PipelineTiles {
  applied: number;
  active: number;
  responses: number;
  interviews: number;
  offers: number;
  rejected: number;
  noResponse: number;
  withdrawn: number;
}

export interface ChannelCount {
  channel: Channel;
  count: number;
}

export interface CohortRow {
  /** Monday of the submission week, YYYY-MM-DD (local time). */
  week: string;
  applied: number;
  /** Replies as of now, from applications submitted that week. */
  responses: number;
  screens: number;
  interviews: number;
  /** Some of the cohort was submitted less than MATURE_AFTER_DAYS ago, so replies are still arriving. */
  maturing: boolean;
}

export interface InboundWeek {
  week: string;
  count: number | null;
}

export interface WeekRow {
  /** Monday of the week, YYYY-MM-DD (local time). */
  week: string;
  applied: number;
  responses: number;
  interviews: number;
}

export interface BreakdownRow {
  key: string;
  applied: number;
  responses: number;
  interviews: number;
  offers: number;
  /** Reached the recruiter screen or beyond: the first real win. */
  screens: number;
}

export interface AgeingRow {
  applicationId: number;
  company: string;
  title: string;
  submittedAt: string;
  daysWaiting: number;
  channel: Channel;
  /** When a follow-up was drafted; null = none yet (one is offered). */
  followedUpAt: string | null;
  followupText: string | null;
}

export interface Pipeline {
  tiles: PipelineTiles;
  responseRate: number | null;
  interviewRate: number | null;
  offerRate: number | null;
  /** Qualified conversations: applications that reached a recruiter screen or beyond. */
  qualified: { thisWeek: number; total: number; byChannel: ChannelCount[]; rate: number | null };
  /** Applied divided by interviews; null until there is an interview and at least MIN_RATE_SAMPLE applications. */
  applicationsPerInterview: number | null;
  medianDaysToResponse: number | null;
  /** Where rejected applications stopped: the furthest stage reached before the rejection. */
  rejectedAfter: { application: number; screen: number; interview: number };
  cohorts: CohortRow[];
  byChannel: BreakdownRow[];
  /** Recruiters who contacted you first, entered by hand each week (newest week last). */
  inbound: { thisWeek: number | null; weeks: InboundWeek[]; last4: number };
  weeks: WeekRow[];
  byCountry: BreakdownRow[];
  byTrack: BreakdownRow[];
  bySource: BreakdownRow[];
  byScore: BreakdownRow[];
  ageing: AgeingRow[];
}

const DAY = 864e5;

/** Monday 00:00 local time of the week containing d, as YYYY-MM-DD. */
export function weekStart(d: Date): string {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

interface AppFact {
  id: number;
  stage: string;
  rank: number;
  submittedAt: string | null;
  firstResponseAt: string | null;
  country: string | null;
  workMode: string | null;
  trackId: string | null;
  channel: Channel;
  followedUpAt: string | null;
  followupText: string | null;
  createdAt: string;
  source: string;
  score: number | null;
  company: string;
  title: string;
}

function facts(db: DatabaseSync): AppFact[] {
  return (
    db
      .prepare(
        `SELECT a.id, a.stage, a.max_stage_rank AS rank, a.submitted_at AS submittedAt, a.first_response_at AS firstResponseAt,
                a.country, a.work_mode AS workMode, a.track_id AS trackId, a.channel, a.followed_up_at AS followedUpAt, a.followup_text AS followupText,
                a.created_at AS createdAt, j.ats AS source, j.fit_score AS score, j.company, j.title
         FROM applications a JOIN jobs j ON j.id = a.job_id`,
      )
      .all() as unknown as AppFact[]
  ).map((r) => ({ ...r, channel: asChannel(r.channel), id: Number(r.id), rank: Number(r.rank), score: r.score === null ? null : Number(r.score) }));
}

const responded = (f: AppFact) => f.firstResponseAt !== null || f.rank >= 5;

function breakdown(apps: AppFact[], keyOf: (f: AppFact) => string): BreakdownRow[] {
  const map = new Map<string, BreakdownRow>();
  for (const f of apps) {
    const key = keyOf(f);
    const row = map.get(key) ?? { key, applied: 0, responses: 0, interviews: 0, offers: 0, screens: 0 };
    row.applied += 1;
    if (f.rank >= 5) row.screens += 1;
    if (responded(f)) row.responses += 1;
    if (f.rank >= 6) row.interviews += 1;
    if (f.rank >= 7) row.offers += 1;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => b.applied - a.applied);
}

/**
 * Everything on the Pipeline dashboard. "Applied" means submitted (by the extension or by you);
 * a response is any employer reply after that, including a rejection.
 */
export function pipeline(
  db: DatabaseSync,
  opts: { now?: Date; weeks?: number; ageingDays?: number; trackName?: (id: string | null) => string; countryName?: (code: string | null, mode: string | null) => string } = {},
): Pipeline {
  const nowDate = opts.now ?? new Date();
  const all = facts(db);
  const applied = all.filter((f) => f.rank >= 4);
  const tiles: PipelineTiles = {
    applied: applied.length,
    active: all.filter((f) => ["submitted", "screen", "interview"].includes(f.stage)).length,
    responses: applied.filter(responded).length,
    interviews: applied.filter((f) => f.rank >= 6).length,
    offers: applied.filter((f) => f.rank >= 7).length,
    rejected: applied.filter((f) => f.stage === "rejected").length,
    noResponse: all.filter((f) => f.stage === "no_response").length,
    withdrawn: all.filter((f) => f.stage === "withdrawn").length,
  };
  const rate = (n: number) => (tiles.applied ? n / tiles.applied : null);

  const waits = applied
    .filter((f) => f.submittedAt && f.firstResponseAt)
    .map((f) => (Date.parse(f.firstResponseAt!) - Date.parse(f.submittedAt!)) / DAY)
    .sort((a, b) => a - b);
  const median = waits.length ? Number(waits[Math.floor((waits.length - 1) / 2)].toFixed(1)) : null;

  // Weekly trend: submissions and first responses by their dates; interviews by the first move to "interview".
  const n = opts.weeks ?? 12;
  const weekKeys: string[] = [];
  for (let i = n - 1; i >= 0; i--) weekKeys.push(weekStart(new Date(nowDate.getTime() - i * 7 * DAY)));
  const weeks = new Map(weekKeys.map((w) => [w, { week: w, applied: 0, responses: 0, interviews: 0 }]));
  for (const f of applied) {
    if (f.submittedAt) { const w = weeks.get(weekStart(new Date(f.submittedAt))); if (w) w.applied += 1; }
    if (f.firstResponseAt) { const w = weeks.get(weekStart(new Date(f.firstResponseAt))); if (w) w.responses += 1; }
  }
  const seen = new Set<number>();
  // When each application first reached a recruiter screen or beyond (for "qualified conversations this week").
  const firstQualified = new Map<number, string>();
  const moves = db.prepare("SELECT payload, created_at FROM events WHERE type = 'stage_changed' ORDER BY id").all() as { payload: string; created_at: string }[];
  for (const m of moves) {
    const p = JSON.parse(m.payload) as { applicationId: number; to: string };
    if (["screen", "interview", "offer"].includes(p.to) && !firstQualified.has(p.applicationId)) firstQualified.set(p.applicationId, m.created_at);
    if (p.to === "interview" && !seen.has(p.applicationId)) {
      seen.add(p.applicationId);
      const w = weeks.get(weekStart(new Date(m.created_at)));
      if (w) w.interviews += 1;
    }
  }
  const qualifiedApps = applied.filter((f) => f.rank >= 5);
  const thisWeek = weekStart(nowDate);
  const qualifiedAt = (f: AppFact) => firstQualified.get(f.id) ?? f.firstResponseAt ?? f.submittedAt ?? f.createdAt;
  const qualified = {
    thisWeek: qualifiedApps.filter((f) => weekStart(new Date(qualifiedAt(f))) === thisWeek).length,
    total: qualifiedApps.length,
    byChannel: CHANNELS.map((channel) => ({ channel, count: qualifiedApps.filter((f) => f.channel === channel).length })).filter((c) => c.count > 0),
    rate: readRate(qualifiedApps.length, applied.length).rate,
  };

  // Cohorts: applications grouped by the week they were submitted, with replies counted as of now.
  const cohortMap = new Map<string, CohortRow>();
  for (const f of applied) {
    const when = f.submittedAt ?? f.createdAt;
    const week = weekStart(new Date(when));
    const row = cohortMap.get(week) ?? { week, applied: 0, responses: 0, screens: 0, interviews: 0, maturing: false };
    row.applied += 1;
    if (responded(f)) row.responses += 1;
    if (f.rank >= 5) row.screens += 1;
    if (f.rank >= 6) row.interviews += 1;
    cohortMap.set(week, row);
  }
  for (const row of cohortMap.values()) {
    const [y, m, d] = row.week.split("-").map(Number);
    const weekEnd = new Date(y, m - 1, d + 7).getTime();
    row.maturing = nowDate.getTime() - weekEnd < MATURE_AFTER_DAYS * DAY;
  }
  const cohorts = [...cohortMap.values()].filter((c) => weeks.has(c.week)).sort((a, b) => b.week.localeCompare(a.week));

  const rejectedAfter = { application: 0, screen: 0, interview: 0 };
  for (const f of all) {
    if (f.stage !== "rejected") continue;
    // max_stage_rank only ever goes up, so it is the furthest point reached before the rejection.
    if (f.rank >= 6) rejectedAfter.interview += 1;
    else if (f.rank === 5) rejectedAfter.screen += 1;
    else rejectedAfter.application += 1;
  }

  const ageingDays = opts.ageingDays ?? 7;
  const ageing = all
    .filter((f) => f.stage === "submitted" && f.submittedAt)
    .map((f) => ({ applicationId: f.id, company: f.company, title: f.title, submittedAt: f.submittedAt!, daysWaiting: Math.floor((nowDate.getTime() - Date.parse(f.submittedAt!)) / DAY), channel: f.channel, followedUpAt: f.followedUpAt, followupText: f.followupText }))
    .filter((r) => r.daysWaiting >= ageingDays)
    .sort((a, b) => b.daysWaiting - a.daysWaiting);

  const trackName = opts.trackName ?? ((id) => id ?? "Master CV");
  const countryLabel = opts.countryName ?? ((c, m) => (m === "remote_from_home" ? "Remote from home" : (c ?? "Not checked")));
  return {
    tiles,
    responseRate: rate(tiles.responses),
    interviewRate: rate(tiles.interviews),
    offerRate: rate(tiles.offers),
    qualified,
    applicationsPerInterview: tiles.interviews && tiles.applied >= MIN_RATE_SAMPLE ? Number((tiles.applied / tiles.interviews).toFixed(1)) : null,
    medianDaysToResponse: median,
    rejectedAfter,
    cohorts,
    byChannel: breakdown(applied, (f) => CHANNEL_SHORT[f.channel]),
    inbound: inboundContacts(db, nowDate),
    weeks: [...weeks.values()],
    byCountry: breakdown(applied, (f) => countryLabel(f.country, f.workMode)),
    byTrack: breakdown(applied, (f) => trackName(f.trackId)),
    bySource: breakdown(applied, (f) => f.source),
    byScore: breakdown(applied, (f) => (f.score ? `${f.score}/5` : "Unscored")).sort((a, b) => b.key.localeCompare(a.key)),
    ageing,
  };
}

/* ---------- Recruiters who contacted you first ---------- */

const INBOUND_KEY = "inbound_contacts";

function readInbound(db: DatabaseSync): Record<string, number> {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(INBOUND_KEY) as { value: string } | undefined;
  try {
    const v = row ? (JSON.parse(row.value) as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(v).filter(([, n]) => Number.isInteger(n) && (n as number) >= 0)) as Record<string, number>;
  } catch {
    return {};
  }
}

/** Stores the number of recruiters who contacted you in the week starting `week` (a Monday). */
export function setInboundContacts(db: DatabaseSync, week: string, count: number): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) throw new Error("Bad week.");
  if (!Number.isInteger(count) || count < 0 || count > 999) throw new Error("Enter a whole number from 0 to 999.");
  const next = { ...readInbound(db), [week]: count };
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(INBOUND_KEY, JSON.stringify(next));
}

/** The last 8 weeks of the hand-entered count (null = not entered), oldest first. */
export function inboundContacts(db: DatabaseSync, nowDate = new Date()): Pipeline["inbound"] {
  const stored = readInbound(db);
  const weeks: InboundWeek[] = [];
  for (let i = 7; i >= 0; i--) {
    const week = weekStart(new Date(nowDate.getTime() - i * 7 * DAY));
    weeks.push({ week, count: week in stored ? stored[week] : null });
  }
  return { thisWeek: weeks.at(-1)!.count, weeks, last4: weeks.slice(-4).reduce((a, w) => a + (w.count ?? 0), 0) };
}
