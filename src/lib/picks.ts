import type { DatabaseSync } from "node:sqlite";
import type { AppSettings } from "./app-settings";
import { startOfToday } from "./db";
import { decidingScore, listJobs, scoresFor } from "./jobs";
import { homeCountryOf } from "./india";
import { PLACES, placeOf } from "./mobility";
import { matchTrack } from "./tracks";
import type { EvidenceMatch, InterviewChance } from "./engines/types";
import type { JobRow, Profile, Track } from "./types";

export interface PickItem {
  rank: number;
  job: JobRow;
  /** First seen today (as opposed to carried over from an earlier day). */
  isNew: boolean;
  track: Track | null;
  reasons: string[];
  redFlags: string[];
  /** From the engine that decided the score; null for scores made before it existed. */
  interviewChance: InterviewChance | null;
  evidence: EvidenceMatch[];
  /** "Posted 2 days ago" (with ": may be filled" past 30 days); null when the posting has no date. */
  postedAgo: string | null;
}

const DAY_MS = 86_400_000;

/** Whole days since the posting date, never negative; null when there is no usable date. */
export function postingAgeDays(postedAt: string | null | undefined, nowDate = new Date()): number | null {
  if (!postedAt) return null;
  const t = Date.parse(postedAt);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((nowDate.getTime() - t) / DAY_MS));
}

export const FRESH_DAYS = 7;
export const STALE_DAYS = 30;

/**
 * Posting age as a small adjustment to the fit score, used only for ordering (the stored score never changes).
 * Fresh (under 7 days) +0.3: most recruiter attention on Indian portals goes to the first days of a posting.
 * Stale (over 30 days) -0.6: it may be filled, or an always-open requisition. Undated or in between: 0.
 * The two shifts together span 0.9, under one whole score point, so freshness only reorders jobs
 * within a score and can never put a lower score above a higher one: a 5 never ranks below a fresh 3
 * (or even a fresh 4). The raw score stays the main sort; this is the tie-break inside it.
 */
export function freshnessAdjustment(postedAt: string | null | undefined, nowDate = new Date()): number {
  const age = postingAgeDays(postedAt, nowDate);
  if (age === null) return 0;
  if (age < FRESH_DAYS) return 0.3;
  if (age > STALE_DAYS) return -0.6;
  return 0;
}

/** "Posted today", "Posted 2 days ago", "Posted 6 weeks ago: may be filled". Null when there is no date. */
export function postedAgoText(postedAt: string | null | undefined, nowDate = new Date()): string | null {
  const age = postingAgeDays(postedAt, nowDate);
  if (age === null) return null;
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const text = age === 0 ? "today" : age === 1 ? "yesterday" : age < 14 ? `${age} days ago` : age < 60 ? `${unit(Math.floor(age / 7), "week")} ago` : `${unit(Math.floor(age / 30), "month")} ago`;
  return `Posted ${text}${age > STALE_DAYS ? ": may be filled" : ""}`;
}

export interface TodaysPicks {
  picks: PickItem[];
  /** Undecided, open jobs at or above the minimum score, before the daily limit. */
  eligible: number;
  /** Jobs left out because you couldn't legally take them (work-authorization check). */
  excludedIneligible: number;
  /** Gate 2 approvals so far today, and how many the daily cap still allows. */
  approvalsToday: number;
  approvalsLeft: number;
}

/**
 * The jobs most worth your attention today: scored, still open, not yet decided at Gate 1,
 * at or above the minimum score, and not ruled out by the work-authorization check
 * ("risky" jobs, e.g. sponsorship not mentioned, stay in with a badge). Ranked by fit score adjusted for posting age
 * (see freshnessAdjustment), then by where it is (home country, remote, abroad), then jobs first seen today, then the most recently posted. Capped at the daily pick count (default 15).
 */
export function todaysPicks(db: DatabaseSync, settings: AppSettings, profile: Profile, nowDate = new Date()): TodaysPicks {
  const today = startOfToday(nowDate);
  const home = homeCountryOf(profile);
  const scored = listJobs(db, "scored", 1000).filter((j) => (j.fitScore ?? 0) >= settings.minPickScore);
  const eligibleJobs = scored
    .filter((j) => j.eligibility !== "ineligible")
    .sort((a, b) => {
      const byScore = (b.fitScore ?? 0) + freshnessAdjustment(b.postedAt, nowDate) - ((a.fitScore ?? 0) + freshnessAdjustment(a.postedAt, nowDate));
      if (byScore) return byScore;
      const byPlace = PLACES.indexOf(placeOf(a, home)) - PLACES.indexOf(placeOf(b, home));
      if (byPlace) return byPlace;
      const byNew = Number(b.discoveredAt >= today) - Number(a.discoveredAt >= today);
      if (byNew) return byNew;
      return (b.postedAt ?? b.discoveredAt).localeCompare(a.postedAt ?? a.discoveredAt);
    });

  const picks = eligibleJobs.slice(0, settings.dailyPicks).map((job, i) => {
    const decider = decidingScore(scoresFor(db, job.id), job.fitEngine);
    return {
      rank: i + 1,
      job,
      isNew: job.discoveredAt >= today,
      track: matchTrack(profile, job.title),
      reasons: decider?.reasons ?? [],
      redFlags: decider?.redFlags ?? [],
      interviewChance: decider?.interviewChance ?? null,
      evidence: decider?.evidence ?? [],
      postedAgo: postedAgoText(job.postedAt, nowDate),
    };
  });

  const approvalsToday = Number(
    (db.prepare("SELECT COUNT(*) AS n FROM applications WHERE approved_at >= ?").get(today) as { n: number }).n,
  );
  return {
    picks,
    eligible: eligibleJobs.length,
    excludedIneligible: scored.length - eligibleJobs.length,
    approvalsToday,
    approvalsLeft: Math.max(0, settings.submitDailyCap - approvalsToday),
  };
}
