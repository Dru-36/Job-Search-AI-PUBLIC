import type { Eligibility, Mobility, WorkAuth, WorkMode } from "./mobility";

/** ATS systems with a public job API that the discovery step can poll (the watch list). */
export type Ats = "greenhouse" | "lever" | "ashby" | "workday" | "smartrecruiters";

/** Job boards polled for roles abroad and remote roles (see src/lib/sources/boards.ts). All fill-only. */
export type BoardSource = "remotive" | "himalayas" | "remoteok" | "weworkremotely" | "arbeitnow" | "mycareersfuture";

/** Every source a job can come from. Only the three ATSs support auto-submit. */
export type JobSource = Ats | BoardSource | "workday" | "linkedin" | "indeed" | "naukri" | "glassdoor" | "google" | "other";

export const AUTO_SUBMIT_SOURCES: JobSource[] = ["greenhouse", "lever", "ashby"];

export interface Company {
  name: string;
  ats: Ats;
  /**
   * Board token (Greenhouse), company slug (Lever), job-board name (Ashby), company ID (SmartRecruiters),
   * or "<tenant>.<wdN>/<site>" for Workday (from https://<tenant>.<wdN>.myworkdayjobs.com/<site>).
   */
  board: string;
  /** Workday and SmartRecruiters only: read only postings in this country (ISO code, e.g. "IN"). */
  country?: string;
}

/** A posting as fetched from a source, before it is stored. */
export interface RawJob {
  id: string; // `${source}:${board}:${externalId}`
  company: string;
  ats: JobSource;
  title: string;
  location: string;
  url: string;
  description: string;
  postedAt: string | null;
  /**
   * Where candidates must be based, when a board states it as a field ("USA only", "Europe",
   * "Worldwide"). Used by the pre-filter, and kept so the job can be checked again when your profile changes.
   */
  restrictions?: string[];
}

export type JobStatus = "new" | "filtered_out" | "scored" | "approved" | "rejected" | "snoozed";

export interface JobRow extends RawJob {
  discoveredAt: string;
  prefilterPass: boolean;
  prefilterReason: string | null;
  fitScore: number | null;
  fitEngine: string | null;
  /** Version of the master CV the score was worked out from (see cvHash). Null = before versions were kept. */
  cvHash: string | null;
  status: JobStatus;
  decidedAt: string | null;
  rejectReason: string | null;
  /** When the posting disappeared from its board (watch-list sources only); null while open. */
  closedAt: string | null;
  /** What the scorer read about where the job can be done, sponsorship and relocation. */
  workAuth: WorkAuth | null;
  /** Whether you could legally take it, given your mobility profile. */
  eligibility: Eligibility;
  eligibilityReason: string | null;
  /** The country the job would put you in, and how. */
  jobCountry: string | null;
  workMode: WorkMode | null;
}

export interface Achievement {
  id: string;
  /** The role this happened in, so tailoring can place the bullet. */
  roleId?: string;
  text: string;
  metric?: string;
}

export interface Role {
  id: string;
  company: string;
  title: string;
  start: string;
  end: string | null;
  location?: string;
  /**
   * The title as the market reads it ("Product Manager (AI/ML)" for "Manager, Digital Products"),
   * entered by you. Same job, same level. Tailoring may show it instead of `title`, never anything
   * else, and the CV then names the company title next to it (see renderCvHtml).
   */
  marketTitle?: string;
}

/**
 * A role-specific CV built from the master achievements bank: which achievements lead,
 * how you introduce yourself, and which skills come first. Never a separate source of facts.
 */
export interface Track {
  id: string;
  /** e.g. "AI platform PM", "HealthTech domain PM". */
  name: string;
  /** A job goes to the track whose keywords best match its title. */
  titleKeywords: string[];
  headline: string;
  summary: string;
  /** Achievement IDs to lead with, in order. Every ID must exist in the bank. */
  leadAchievementIds: string[];
  /** Skills in the order this track should show them. Empty = the profile's skills. */
  skills: string[];
}

export interface Profile {
  name: string;
  contact: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    location: string;
    linkedin?: string;
    website?: string;
    github?: string;
  };
  headline: string;
  /** Short professional summary the scorer judges fit against. */
  summary: string;
  roles: Role[];
  /** Achievements bank: the only facts tailoring may use. */
  achievements: Achievement[];
  skills: string[];
  education: { school: string; degree: string; year?: string }[];
  /** Languages with a level ("C1", "native"). Shown on the CV; expected in the Netherlands and Germany. */
  languages?: { language: string; level: string }[];
  /** Reusable answers to common form questions, keyed by topic (work_authorization, notice_period, ...). */
  standardAnswers: Record<string, string>;
  /** Title must contain at least one of these (case-insensitive). */
  includeTitleKeywords: string[];
  /** Title must contain none of these. */
  excludeTitleKeywords: string[];
  /** Location must contain one of these, unless remote is allowed and the posting is remote. */
  locations: string[];
  remoteOk: boolean;
  /** Hard requirements and dealbreakers, in plain words, for the scorer. */
  mustHaves: string[];
  dealbreakers: string[];
  /** Role-specific CV variants. Empty = one master CV for every job. */
  tracks: Track[];
  /** Where you could work: home country, target countries and how. Absent = no work-authorization check. */
  mobility?: Mobility;
  /** How the CV is laid out. All optional; absent = today's layout. */
  cvSettings?: CvSettings;
  /** How screening answers are used on forms. All optional. */
  answerSettings?: AnswerSettings;
}

export interface CvSettings {
  /** "after_experience" (default) or "top": directly under the name, headline and contact block. */
  educationPlacement?: "after_experience" | "top";
  /** Show your own notice period in the contact line. Off by default. Never generated. */
  noticeOnCv?: boolean;
}

export interface AnswerSettings {
  /**
   * Fill expected CTC / salary only where the form makes the question required. Optional fields are
   * left for you, so one fixed number isn't sent everywhere.
   */
  expectedCtcOnlyWhenRequired?: boolean;
  /**
   * Up to three of your own "reason for change" answers, each optionally tied to a CV track. The one
   * tied to the application's track wins, then an untied one, then standardAnswers.reason_for_change.
   */
  reasonForChange?: { text: string; trackId?: string }[];
}

/** Recent Gate 1 decisions, fed back into scoring (the learning loop). */
export interface Feedback {
  approved: { title: string; company: string }[];
  rejected: { title: string; company: string; reason: string }[];
}
