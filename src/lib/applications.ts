import { existsSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { dataDir, logEvent, now, startOfToday } from "./db";
import type { AppSettings } from "./app-settings";
import { claudeCheck, hasBlockingFlags, ruleCheck, type ClaimFlag } from "./claims";
import { renderCvHtml, renderCvPdf, type CvOptions } from "./cv";
import { conventionFlags, conventionFor, workRightsLine } from "./conventions";
import type { JsonModel } from "./engines/claude-code";
import { asChannel, skipsCompanyRules, type Channel } from "./channels";
import { assertClaudeBudget, loggedCall } from "./claude-calls";
import { decide, getJob } from "./jobs";
import { keywordReport, type KeywordReport } from "./keywords";
import { factKeys, factsChanged } from "./master-cv";
import { normalizeCompany } from "./sponsors";
import { defaultFetcher, fetchGreenhouseQuestions, type Fetcher } from "./sources";
import { tailor, type Answer, type FormQuestion, type TailoredCv } from "./tailor";
import { ANSWER_ALIASES, fillableStandardAnswers, GENERAL_ANSWER_KEYS, INDIA_ANSWER_KEYS, withTrackAnswers } from "./india";
import { AUTO_SUBMIT_SOURCES, type JobRow, type Profile } from "./types";
import { chooseTitle, matchTrack, trackById } from "./tracks";
import { answersFor, countryName, placementLine, profileFor, type WorkMode } from "./mobility";

export const STAGES = [
  "drafting", "review", "approved", "prefilled", "submitted", "screen", "interview", "offer",
  "needs_input", "failed", "rejected", "no_response", "withdrawn",
] as const;
export type Stage = (typeof STAGES)[number];

/** Furthest point in the funnel each stage represents. Side stages (rejected, failed, ...) don't move it. */
const RANK: Partial<Record<Stage, number>> = {
  drafting: 0, review: 1, approved: 2, prefilled: 3, submitted: 4, screen: 5, interview: 6, offer: 7,
};

export const STAGE_LABEL: Record<Stage, string> = {
  drafting: "Drafting",
  review: "Gate 2: your review",
  approved: "Queued for the extension",
  prefilled: "Pre-filled: you submit",
  submitted: "Submitted",
  screen: "Recruiter screen",
  interview: "Interview",
  offer: "Offer",
  needs_input: "Needs your input",
  failed: "Extension failed",
  rejected: "Rejected",
  no_response: "No response",
  withdrawn: "Withdrawn",
};

/** Stages you can set by hand in the tracker or with /status. */
export const MANUAL_STAGES: Stage[] = ["submitted", "screen", "interview", "offer", "rejected", "no_response", "withdrawn"];

/** Stages that count as "active" for the per-company limit: approved up to an interview, not yet closed or offered. */
export const ACTIVE_STAGES: Stage[] = ["approved", "prefilled", "submitted", "screen", "interview"];

/** Stages where the draft may be tailored or edited (matches the editable stages on the application page). */
export const EDITABLE_STAGES: Stage[] = ["drafting", "review", "needs_input"];
/** Stages Gate 2 approval may start from. Anything later would queue an application that was already sent. */
export const APPROVABLE_STAGES: Stage[] = ["review", "needs_input"];

function assertEditable(app: Application, action: string): void {
  if (!EDITABLE_STAGES.includes(app.stage)) {
    throw new Error(`Can't ${action} at the "${STAGE_LABEL[app.stage]}" stage. Send it back to review first.`);
  }
}

/** The parts of a draft the claim check and the extension read. Changed = the last check no longer applies. */
const draftKey = (a: Application) => JSON.stringify([a.tailored, a.answers, a.coverNote]);

/** Stages that mean the employer replied (a rejection is a reply too). */
const RESPONSE_STAGES: Stage[] = ["screen", "interview", "offer", "rejected"];

export interface Application {
  id: number;
  jobId: string;
  stage: Stage;
  tailored: TailoredCv | null;
  coverNote: string;
  questions: FormQuestion[];
  answers: Answer[];
  flags: ClaimFlag[];
  checkStatus: "pending" | "passed" | "flagged" | "stale";
  /** Fingerprints of the profile facts the last claim check read. */
  checkedFacts: string[] | null;
  keywords: KeywordReport | null;
  dryRun: boolean;
  /** CV track used for tailoring; null = master CV. */
  trackId: string | null;
  maxStageRank: number;
  submission: Record<string, unknown> | null;
  notes: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  submittedAt: string | null;
  /** Where the job would put you (copied from the job at Gate 1), for per-country answers. */
  country: string | null;
  workMode: WorkMode | null;
  /** First employer reply after submission. */
  firstResponseAt: string | null;
  /** How it came about: cold, referral, recruiter_inbound, agency or direct. */
  channel: Channel;
  channelNote: string | null;
  /** Typed reason for "apply anyway" past the per-company limits; null = no override. */
  companyOverride: string | null;
  /** The follow-up message drafted for you to send, and when it was drafted. */
  followupText: string | null;
  followedUpAt: string | null;
}

type Row = Record<string, unknown>;
const json = <T>(v: unknown, fallback: T): T => (typeof v === "string" && v ? (JSON.parse(v) as T) : fallback);

function toApp(r: Row): Application {
  return {
    id: Number(r.id),
    jobId: r.job_id as string,
    stage: r.stage as Stage,
    tailored: json<TailoredCv | null>(r.tailored, null),
    coverNote: (r.cover_note as string) ?? "",
    questions: json<FormQuestion[]>(r.questions, []),
    answers: json<Answer[]>(r.answers, []),
    flags: json<ClaimFlag[]>(r.flags, []),
    checkStatus: r.check_status as Application["checkStatus"],
    checkedFacts: json<string[] | null>(r.checked_facts, null),
    keywords: json<KeywordReport | null>(r.keywords, null),
    dryRun: r.dry_run === 1,
    trackId: (r.track_id as string) ?? null,
    maxStageRank: Number(r.max_stage_rank),
    submission: json<Record<string, unknown> | null>(r.submission, null),
    notes: (r.notes as string) ?? null,
    error: (r.error as string) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    approvedAt: (r.approved_at as string) ?? null,
    submittedAt: (r.submitted_at as string) ?? null,
    country: (r.country as string) ?? null,
    workMode: ((r.work_mode as string) ?? null) as WorkMode | null,
    firstResponseAt: (r.first_response_at as string) ?? null,
    channel: asChannel(r.channel),
    channelNote: (r.channel_note as string) ?? null,
    companyOverride: (r.company_override as string) ?? null,
    followupText: (r.followup_text as string) ?? null,
    followedUpAt: (r.followed_up_at as string) ?? null,
  };
}

export function getApplication(db: DatabaseSync, id: number): Application | null {
  const r = db.prepare("SELECT * FROM applications WHERE id = ?").get(id) as Row | undefined;
  return r ? toApp(r) : null;
}

export function getApplicationByJob(db: DatabaseSync, jobId: string): Application | null {
  const r = db.prepare("SELECT * FROM applications WHERE job_id = ?").get(jobId) as Row | undefined;
  return r ? toApp(r) : null;
}

export interface ApplicationWithJob extends Application {
  job: JobRow;
}

export function listApplications(db: DatabaseSync, stages?: Stage[]): ApplicationWithJob[] {
  const where = stages?.length ? `WHERE stage IN (${stages.map(() => "?").join(",")})` : "";
  const rows = db.prepare(`SELECT * FROM applications ${where} ORDER BY updated_at DESC`).all(...(stages ?? [])) as Row[];
  return rows.map(toApp).map((a) => ({ ...a, job: getJob(db, a.jobId)! }));
}

function update(db: DatabaseSync, id: number, fields: Record<string, unknown>): void {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE applications SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(
    ...keys.map((k) => fields[k] as string | number | null),
    now(),
    id,
  );
}

export function setStage(db: DatabaseSync, id: number, stage: Stage, note?: string): Application {
  const app = getApplication(db, id);
  if (!app) throw new Error(`No application ${id}`);
  const rank = Math.max(app.maxStageRank, RANK[stage] ?? 0);
  const fields: Record<string, unknown> = { stage, max_stage_rank: rank };
  if (stage === "submitted" && !app.submittedAt) fields.submitted_at = now();
  if (RESPONSE_STAGES.includes(stage) && app.submittedAt && !app.firstResponseAt) fields.first_response_at = now();
  if (note) fields.notes = [app.notes, `${now().slice(0, 10)}: ${note}`].filter(Boolean).join("\n");
  update(db, id, fields);
  logEvent(db, "stage_changed", { applicationId: id, from: app.stage, to: stage, note });
  return getApplication(db, id)!;
}

/**
 * Gate 1 approval: marks the job approved and opens a draft application for it. With a profile,
 * the job's title picks its CV track (the best keyword match; none = master CV).
 */
export function approveJob(
  db: DatabaseSync, jobId: string, settings: AppSettings, profile?: Profile, channel: Channel = "cold", channelNote?: string,
): Application {
  decide(db, jobId, "approved");
  const job = getJob(db, jobId);
  const track = profile && job ? matchTrack(profile, job.title) : null;
  db.prepare(
    `INSERT OR IGNORE INTO applications (job_id, stage, dry_run, track_id, country, work_mode, channel, channel_note, created_at, updated_at)
     VALUES (?, 'drafting', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(jobId, settings.dryRunDefault ? 1 : 0, track?.id ?? null, job?.jobCountry ?? null, job?.workMode ?? null, asChannel(channel), channelNote?.trim() || null, now(), now());
  return getApplicationByJob(db, jobId)!;
}

/** Switch the CV track for an application. Takes effect on the next tailoring run. */
export function setTrack(db: DatabaseSync, id: number, trackId: string | null): Application {
  update(db, id, { track_id: trackId });
  logEvent(db, "track_changed", { applicationId: id, trackId });
  return getApplication(db, id)!;
}

export interface TailorDeps {
  model: JsonModel;
  fetcher?: Fetcher;
  dailyCap?: number;
}

/** Tailors the CV, cover note and answers on Claude, then runs both claim checks. Lands in Gate 2. */
export async function tailorApplication(db: DatabaseSync, id: number, profile: Profile, deps: TailorDeps): Promise<Application> {
  const app = getApplication(db, id);
  if (!app) throw new Error(`No application ${id}`);
  assertEditable(app, "re-tailor it");
  const job = getJob(db, app.jobId)!;
  if (job.closedAt) {
    update(db, id, { error: `The posting was taken down on ${job.closedAt.slice(0, 10)}, so it wasn't tailored.` });
    return getApplication(db, id)!;
  }
  assertClaudeBudget(db, 2, deps.dailyCap);

  let questions = app.questions;
  if (job.ats === "greenhouse" && !app.submission) {
    try {
      const fetched = await fetchGreenhouseQuestions(job.id, deps.fetcher ?? defaultFetcher);
      questions = mergeQuestions(questions, fetched);
    } catch (err) {
      logEvent(db, "questions_fetch_failed", { applicationId: id, error: (err as Error).message });
    }
  }

  const tailorModel = process.env.CLAUDE_TAILOR_MODEL ?? "opus";
  // A track that was removed from the profile falls back to the master CV.
  const track = trackById(profile, app.trackId);
  // Standard answers for this destination (e.g. the sponsorship answer differs for Singapore and remote),
  // with your reason-for-change variant for this CV track.
  const dest = withTrackAnswers(profileFor(profile, app.country, app.workMode), app.trackId);
  const placement = placementLine(app.country, app.workMode, profile.mobility?.homeCountry);
  try {
    const convention = conventionFor(app.country, app.workMode);
    const result = await loggedCall(db, tailorModel, "tailor", () => tailor(deps.model, job, dest, questions, tailorModel, track, placement, convention));
    update(db, id, {
      tailored: JSON.stringify(result.cv),
      cover_note: result.coverNote,
      questions: JSON.stringify(questions),
      answers: JSON.stringify(result.answers),
      // The old check was about the old text, even if the new one never gets to run.
      flags: "[]",
      check_status: "stale",
      error: null,
    });
  } catch (err) {
    update(db, id, { error: `Tailoring failed: ${(err as Error).message}` });
    logEvent(db, "tailor_failed", { applicationId: id, error: (err as Error).message });
    return getApplication(db, id)!;
  }
  await checkApplication(db, id, profile, deps);
  logEvent(db, "tailored", { applicationId: id });
  return setStage(db, id, "review");
}

/** Rule check plus Claude check. Any error flag blocks Approve at Gate 2. */
export async function checkApplication(db: DatabaseSync, id: number, profile: Profile, deps: TailorDeps): Promise<Application> {
  const app = getApplication(db, id)!;
  if (!app.tailored) throw new Error("Nothing to check yet: tailor first.");
  const job = getJob(db, app.jobId)!;
  const facts = factKeys(profile);
  profile = withTrackAnswers(profileFor(profile, app.country, app.workMode), app.trackId);
  // The posting (title, company, text): what the outreach message and cover note may say about the employer.
  const posting = `${job.title} at ${job.company}\n${job.description}`;
  const flags = ruleCheck(profile, app.tailored, app.answers, app.coverNote, posting);
  flags.push(...conventionFlags(profile, app.tailored, app.answers, app.coverNote, conventionFor(app.country, app.workMode)));
  const checkModel = process.env.CLAUDE_CHECK_MODEL ?? "sonnet";
  try {
    assertClaudeBudget(db, 1, deps.dailyCap);
    flags.push(...(await loggedCall(db, checkModel, "check", () => claudeCheck(deps.model, profile, app.tailored!, app.answers, checkModel, app.coverNote, posting))));
  } catch (err) {
    flags.push({
      id: "claude-check-missing",
      target: "check",
      severity: "error",
      message: `Claude's claim check didn't run (${(err as Error).message}). Re-check before approving.`,
      source: "claude",
    });
  }
  // The draft may have been edited (or re-tailored) while Claude was checking: then this result is
  // about old text, and the draft must stay "stale" until it is checked again.
  const current = getApplication(db, id)!;
  if (draftKey(current) !== draftKey(app)) {
    logEvent(db, "check_discarded", { applicationId: id, reason: "draft changed during the check" });
    return current;
  }
  update(db, id, {
    flags: JSON.stringify(flags),
    check_status: hasBlockingFlags(flags) ? "flagged" : "passed",
    checked_facts: JSON.stringify(facts),
    keywords: JSON.stringify(keywordReport(job.description, app.tailored)),
  });
  logEvent(db, "checked", { applicationId: id, errors: flags.filter((f) => f.severity === "error").length });
  return getApplication(db, id)!;
}

export interface DraftEdits {
  headline?: string;
  summary?: string;
  skills?: string[];
  coverNote?: string;
  /** Keyed "<roleId>:<index>". An empty string deletes the bullet. */
  bullets?: Record<string, string>;
  /** Keyed by answer index. */
  answers?: Record<number, string>;
  /** "Selected impact" lines, keyed by index. An empty string deletes the line. */
  impact?: Record<number, string>;
  /** Title to show per role, keyed by roleId: the company title or your market title, nothing else. */
  titles?: Record<string, string>;
  outreachMessage?: string;
  outreachFollowUp?: string;
}

/**
 * Your edits at Gate 2. Any edit invalidates the last check, so Approve waits for a re-check.
 * With the profile, a title edit is held to the role's two allowed titles (anything else becomes the
 * company title); without it the title is stored as sent, and the rule check and renderer still hold it.
 */
export function saveEdits(db: DatabaseSync, id: number, edits: DraftEdits, profile?: Profile): Application {
  const app = getApplication(db, id);
  if (!app?.tailored) throw new Error("Nothing to edit yet.");
  assertEditable(app, "edit it");
  const cv: TailoredCv = structuredClone(app.tailored);
  if (edits.headline !== undefined) cv.headline = edits.headline;
  if (edits.summary !== undefined) cv.summary = edits.summary;
  if (edits.skills) cv.skills = edits.skills;
  for (const [key, text] of Object.entries(edits.bullets ?? {})) {
    const [roleId, idx] = key.split(":");
    const role = cv.roles.find((r) => r.roleId === roleId);
    if (role?.bullets[Number(idx)]) role.bullets[Number(idx)].text = text;
  }
  for (const role of cv.roles) role.bullets = role.bullets.filter((b) => b.text.trim() !== "");
  if (cv.impact && edits.impact) {
    for (const [idx, text] of Object.entries(edits.impact)) if (cv.impact[Number(idx)]) cv.impact[Number(idx)].text = text;
    cv.impact = cv.impact.filter((b) => b.text.trim() !== "");
  }
  for (const [roleId, title] of Object.entries(edits.titles ?? {})) {
    const role = cv.roles.find((r) => r.roleId === roleId);
    const real = profile?.roles.find((r) => r.id === roleId);
    if (role) role.title = real ? chooseTitle(real, title) : title;
  }
  if (cv.outreach) {
    if (edits.outreachMessage !== undefined) cv.outreach.message = edits.outreachMessage;
    if (edits.outreachFollowUp !== undefined) cv.outreach.followUp = edits.outreachFollowUp;
  }
  const answers = app.answers.map((a, i) => (edits.answers?.[i] !== undefined ? { ...a, answer: edits.answers[i] } : a));
  const changed =
    JSON.stringify(cv) !== JSON.stringify(app.tailored) ||
    JSON.stringify(answers) !== JSON.stringify(app.answers) ||
    (edits.coverNote !== undefined && edits.coverNote !== app.coverNote);
  if (!changed) return app;
  update(db, id, {
    tailored: JSON.stringify(cv),
    answers: JSON.stringify(answers),
    cover_note: edits.coverNote ?? app.coverNote,
    check_status: "stale",
  });
  logEvent(db, "draft_edited", { applicationId: id });
  return getApplication(db, id)!;
}

/**
 * The per-company rules: at most `maxActivePerCompany` active applications at one employer, and (optionally)
 * a cooldown after the last submission there. A referral, recruiter, agency or direct channel skips both, and so
 * does a typed "apply anyway" override.
 */
export function companyRuleBlockers(db: DatabaseSync, app: Application, settings: AppSettings): string[] {
  if (skipsCompanyRules(app.channel) || app.companyOverride) return [];
  const reasons: string[] = [];
  const job = getJob(db, app.jobId)!;
  // "Acme", "Acme Inc." and "ACME Pvt Ltd" are one employer.
  const key = (name: string) => normalizeCompany(name) || name.trim().toLowerCase();
  const others = (
    db
      .prepare("SELECT j.title, j.company, a.stage, a.submitted_at AS submittedAt FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id != ?")
      .all(app.id) as { title: string; company: string; stage: Stage; submittedAt: string | null }[]
  ).filter((o) => key(o.company) === key(job.company));
  const active = others.filter((o) => ACTIVE_STAGES.includes(o.stage));
  if (settings.maxActivePerCompany > 0 && active.length >= settings.maxActivePerCompany) {
    reasons.push(
      `You already have ${active.length} active application${active.length > 1 ? "s" : ""} at ${job.company} (${active.map((a) => a.title).join("; ")}); the limit is ${settings.maxActivePerCompany}. A referral or a recruiter conversation lifts it, or you can apply anyway with a reason.`,
    );
  }
  if (settings.cooldownDays > 0) {
    const since = new Date(Date.now() - settings.cooldownDays * 864e5).toISOString();
    const recent = others.find((o) => o.submittedAt !== null && o.submittedAt >= since);
    if (recent) reasons.push(`You applied to ${job.company} (${recent.title}) within the last ${settings.cooldownDays} days.`);
  }
  return reasons;
}

/** Reasons Approve is blocked right now. Empty means the application can go to the extension. */
export function approvalBlockers(db: DatabaseSync, app: Application, settings: AppSettings, profile: Profile): string[] {
  const reasons: string[] = [];
  const posting = getJob(db, app.jobId)!;
  if (posting.closedAt) reasons.push(`The posting was taken down on ${posting.closedAt.slice(0, 10)}: it's no longer accepting applications.`);
  if (!app.tailored) reasons.push("Not tailored yet.");
  if (app.checkStatus === "stale" || app.checkStatus === "pending") reasons.push("Run the claim check on the current text.");
  else if (factsChanged(app.checkedFacts, profile)) reasons.push("Your master CV changed after this draft was checked. Re-tailor it, or run the claim check again.");
  const errors = app.flags.filter((f) => f.severity === "error");
  if (errors.length) reasons.push(`${errors.length} flagged claim${errors.length > 1 ? "s" : ""} to fix.`);
  const approvedToday = Number(
    (db.prepare("SELECT COUNT(*) AS n FROM applications WHERE approved_at >= ? AND id != ?").get(startOfToday(), app.id) as { n: number }).n,
  );
  if (approvedToday >= settings.submitDailyCap) reasons.push(`Daily cap reached: ${settings.submitDailyCap} applications today.`);
  reasons.push(...companyRuleBlockers(db, app, settings));
  return reasons;
}

export function cvPdfPath(id: number): string {
  return path.join(/*turbopackIgnore: true*/ dataDir(), "cv", `application-${id}.pdf`);
}

export type PdfRenderer = (html: string, outFile: string) => Promise<string>;

/** Gate 2 approval: renders the final PDF and queues the application for the extension. */
export async function approveForSubmit(
  db: DatabaseSync, id: number, profile: Profile, settings: AppSettings, render: PdfRenderer = renderCvPdf,
): Promise<{ ok: boolean; reasons: string[]; app: Application }> {
  const app = getApplication(db, id);
  if (!app) throw new Error(`No application ${id}`);
  if (!APPROVABLE_STAGES.includes(app.stage)) {
    return { ok: false, reasons: [`It is already at the "${STAGE_LABEL[app.stage]}" stage.`], app };
  }
  const reasons = approvalBlockers(db, app, settings, profile);
  if (reasons.length) return { ok: false, reasons, app };
  await render(renderCvHtml(profile, app.tailored!, cvOptions(profile, app)), cvPdfPath(id));
  // Rendering takes seconds: an edit, re-tailor or second approval in that time wins, and this one stops.
  const after = getApplication(db, id)!;
  if (after.stage !== app.stage || draftKey(after) !== draftKey(app) || after.checkStatus !== app.checkStatus) {
    return { ok: false, reasons: ["The draft changed while the PDF was being made. Review it and approve again."], app: after };
  }
  update(db, id, { approved_at: now(), error: null });
  logEvent(db, "gate2_approved", { applicationId: id, dryRun: app.dryRun });
  return { ok: true, reasons: [], app: setStage(db, id, "approved") };
}

/**
 * Marks applications still "Submitted" after `days` with no reply as "No response". If a reply
 * comes later (via /status or by hand), moving the stage forward still works and still counts.
 */
export function markNoResponse(db: DatabaseSync, days: number, nowDate = new Date()): number[] {
  const cutoff = new Date(nowDate.getTime() - days * 864e5).toISOString();
  const ids = (
    db.prepare("SELECT id FROM applications WHERE stage = 'submitted' AND submitted_at IS NOT NULL AND submitted_at < ?").all(cutoff) as { id: number }[]
  ).map((r) => Number(r.id));
  for (const id of ids) setStage(db, id, "no_response", `No reply after ${days} days`);
  return ids;
}

/** Location note, destination conventions and work-rights line for an application's CV. */
export function cvOptions(profile: Profile, app: Pick<Application, "country" | "workMode">): CvOptions {
  return {
    locationNote: relocationNote(app),
    convention: conventionFor(app.country, app.workMode),
    workRights: workRightsLine(profile, app.country, app.workMode),
  };
}

/** "relocating to Singapore" for relocation roles, so the CV's location line isn't misleading. */
export function relocationNote(app: Pick<Application, "country" | "workMode">): string | undefined {
  return app.workMode === "relocate_sponsored" || app.workMode === "relocate_own_visa" ? `relocating to ${countryName(app.country)}` : undefined;
}

export function setDryRun(db: DatabaseSync, id: number, dryRun: boolean): void {
  update(db, id, { dry_run: dryRun ? 1 : 0 });
}

export function sendBackToReview(db: DatabaseSync, id: number, note: string): Application {
  update(db, id, { approved_at: null });
  return setStage(db, id, "review", note);
}

/** Queued applications whose facts you have since corrected go back to review: their PDF still has the old text. */
export function recallOutdated(db: DatabaseSync, profile: Profile): number[] {
  const ids = listApplications(db, ["approved"]).filter((a) => factsChanged(a.checkedFacts, profile)).map((a) => a.id);
  for (const id of ids) sendBackToReview(db, id, "Your master CV changed after you approved this. Re-tailor or re-check it, then approve again.");
  return ids;
}

export function mergeQuestions(existing: FormQuestion[], incoming: FormQuestion[]): FormQuestion[] {
  const key = (q: FormQuestion) => q.label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const out = [...existing];
  for (const q of incoming) if (!out.some((e) => key(e) === key(q))) out.push(q);
  return out;
}

/** Stages where the application hasn't gone out yet, so you can still send it yourself. */
export const UNSENT_STAGES: Stage[] = ["drafting", "review", "needs_input", "approved", "prefilled", "failed"];

/** You applied on the site yourself: no draft or approval needed, and the extension leaves it alone from here. */
export function markApplied(db: DatabaseSync, id: number): Application {
  const app = getApplication(db, id);
  if (!app) throw new Error(`No application ${id}`);
  if (!UNSENT_STAGES.includes(app.stage)) throw new Error(`It is already at the "${STAGE_LABEL[app.stage]}" stage.`);
  update(db, id, { error: null });
  return setStage(db, id, "submitted", "You applied on the site yourself.");
}

/** The approved PDF, while the draft it was made from still stands. */
export function approvedCvFile(app: Application): string | null {
  const file = cvPdfPath(app.id);
  return app.approvedAt && existsSync(file) ? file : null;
}

/** Everything a form asks for, ready to copy when you apply on the site yourself. */
export function applyKit(profile: Profile, app: Application): { contact: { label: string; value: string }[]; answers: { label: string; value: string }[] } {
  const c = profile.contact;
  const contact = [
    { label: "Name", value: `${c.firstName} ${c.lastName}`.trim() }, { label: "Email", value: c.email }, { label: "Phone", value: c.phone },
    { label: "Location", value: c.location }, { label: "LinkedIn", value: c.linkedin ?? "" }, { label: "Website", value: c.website ?? "" }, { label: "GitHub", value: c.github ?? "" },
  ].filter((x) => x.value);
  const names = new Map([...INDIA_ANSWER_KEYS, ...GENERAL_ANSWER_KEYS].map((k) => [k.key, k.label]));
  const own = app.answers.filter((a) => a.answer.trim()).map((a) => ({ label: a.question, value: a.answer }));
  const asked = new Set(own.map((a) => a.label.toLowerCase()));
  const standard = Object.entries(answersFor(withTrackAnswers(profile, app.trackId), app.country, app.workMode))
    .map(([k, value]) => ({ label: names.get(k) ?? k.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase()), value }))
    .filter((a) => a.value.trim() && !asked.has(a.label.toLowerCase()));
  return { contact, answers: [...own, ...standard] };
}

/** What the extension needs to fill one form. Profile fields are filled by label; answers by question text. */
export interface QueueItem {
  applicationId: number;
  url: string;
  source: JobRow["ats"];
  company: string;
  title: string;
  /** True only on Greenhouse, Lever and Ashby, and only outside dry-run mode. */
  autoSubmit: boolean;
  dryRun: boolean;
  cvPath: string;
  fields: Record<string, string>;
  /** `aliases` (optional, standard answers only): other phrasings of the question, from ANSWER_ALIASES. */
  answers: { question: string; answer: string; aliases?: string[] }[];
  coverNote: string;
}

export function extensionQueue(db: DatabaseSync, profile: Profile): QueueItem[] {
  const c = profile.contact;
  const fields: Record<string, string> = {
    firstName: c.firstName,
    lastName: c.lastName,
    fullName: `${c.firstName} ${c.lastName}`,
    email: c.email,
    phone: c.phone,
    location: c.location,
    linkedin: c.linkedin ?? "",
    website: c.website ?? "",
    github: c.github ?? "",
  };
  // A posting that closed after approval is skipped: the form would be gone or reject the application.
  return listApplications(db, ["approved"]).filter((a) => !a.job.closedAt).map((a) => ({
    applicationId: a.id,
    url: a.job.url,
    source: a.job.ats,
    company: a.job.company,
    title: a.job.title,
    autoSubmit: !a.dryRun && AUTO_SUBMIT_SOURCES.includes(a.job.ats),
    dryRun: a.dryRun,
    cvPath: `/api/extension/cv/${a.id}`,
    fields,
    answers: [
      ...a.answers.filter((x) => x.answer.trim()).map((x) => ({ question: x.question, answer: x.answer })),
      ...Object.entries(fillableStandardAnswers(profile, answersFor(withTrackAnswers(profile, a.trackId), a.country, a.workMode))).map(([k, v]) => ({ question: k.replace(/_/g, " "), answer: v, ...(ANSWER_ALIASES[k] ? { aliases: ANSWER_ALIASES[k] } : {}) })),
    ],
    coverNote: a.coverNote,
  }));
}

export interface ExtensionResult {
  outcome: "submitted" | "prefilled" | "needs_input" | "failed";
  unknownFields?: { label: string; required: boolean }[];
  message?: string;
  confirmation?: string;
  finalUrl?: string;
}

/** The extension reports back after each form. Unknown required fields send the application back to Gate 2. */
export function recordExtensionResult(db: DatabaseSync, id: number, result: ExtensionResult): Application {
  const app = getApplication(db, id);
  if (!app) throw new Error(`No application ${id}`);
  if (app.stage !== "approved") throw new Error(`Application ${id} isn't queued (stage: ${app.stage}).`);
  // All or nothing: a crash halfway must not leave a submitted application in the queue.
  db.exec("BEGIN");
  try {
    const out = applyExtensionResult(db, app, result);
    db.exec("COMMIT");
    return out;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function applyExtensionResult(db: DatabaseSync, app: Application, result: ExtensionResult): Application {
  const { id } = app;
  update(db, id, { submission: JSON.stringify({ ...result, at: now() }) });
  logEvent(db, "extension_result", { applicationId: id, ...result });
  switch (result.outcome) {
    case "submitted":
      return setStage(db, id, "submitted", result.confirmation ? `Confirmation: ${result.confirmation}` : undefined);
    case "prefilled":
      return setStage(db, id, "prefilled", "Form filled; waiting for you to click Submit.");
    case "failed":
      update(db, id, { error: result.message ?? "Extension failed" });
      return setStage(db, id, "failed", result.message);
    case "needs_input": {
      const incoming = (result.unknownFields ?? []).map((f) => ({ label: f.label, required: f.required }));
      const questions = mergeQuestions(app.questions, incoming);
      const answers = [
        ...app.answers,
        ...questions
          .filter((q) => !app.answers.some((a) => a.question.toLowerCase() === q.label.toLowerCase()))
          .map((q) => ({ question: q.label, answer: "", sourceIds: [], required: q.required })),
      ];
      update(db, id, {
        questions: JSON.stringify(questions),
        answers: JSON.stringify(answers),
        check_status: "stale",
        approved_at: null,
      });
      return setStage(db, id, "needs_input", `The form asked ${incoming.length} question(s) without an answer.`);
    }
  }
}
