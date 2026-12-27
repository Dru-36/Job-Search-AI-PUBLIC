import type { Feedback, Profile, RawJob } from "../types";
import type { WorkAuth } from "../mobility";

/** "claude-code" = Scenario B (Claude via the Claude Code CLI on your Pro plan). "local" = Scenario C (open model on your laptop). */
export type EngineId = "claude-code" | "local";

export type InterviewLevel = "low" | "medium" | "high";

/** How well the candidate's actual experience matches the posting's stated requirements. */
export interface InterviewChance {
  level: InterviewLevel;
  /** One short sentence naming the requirement and the matching or missing evidence. */
  reason: string;
}

/** One requirement from the posting, checked against the master CV. */
export interface EvidenceMatch {
  requirement: string;
  match: "strong" | "partial" | "none";
  /** Points on the master CV that support it. Empty when a role's dates or a listed skill is the support, or nothing is. */
  achievementIds: string[];
}

export interface ScoreOutput {
  /** 1 = poor fit, 5 = apply now. */
  score: number;
  reasons: string[];
  redFlags: string[];
  /** Absent for answers from before this existed, or from a model that omitted it. */
  interviewChance?: InterviewChance;
  /** The posting's core requirements against the master CV. Absent for older answers or a model that omitted it. */
  evidence?: EvidenceMatch[];
  /** Where the job can be done, sponsorship and relocation, as read from the description. */
  workAuth?: WorkAuth;
}

export interface EngineHealth {
  ok: boolean;
  detail: string;
}

export interface ScoringEngine {
  id: EngineId;
  label: string;
  model: string;
  health(): Promise<EngineHealth>;
  score(job: RawJob, profile: Profile, feedback?: Feedback): Promise<ScoreOutput>;
}

export class EngineError extends Error {
  constructor(
    public engine: EngineId,
    message: string,
    /** "unavailable" = could not run at all (fallback is safe); "bad_output" = ran but returned junk. */
    public kind: "unavailable" | "bad_output" | "budget",
  ) {
    super(`[${engine}] ${message}`);
  }
}
