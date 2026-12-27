"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { asChannel } from "@/lib/channels";
import { decide, importJob, rescueJob, type Decision } from "@/lib/jobs";
import { discoverBoards } from "@/lib/pipeline";
import { importRegister, reevaluateEligibility, REGISTERS, syncRegister } from "@/lib/sponsors";
import { loadCompanies, loadProfile, usingExampleProfile } from "@/lib/profile";
import { BOARD_INFO, loadAllBoards, saveBoards } from "@/lib/sources/boards";
import { turnOnSources } from "@/lib/sources/turn-on";
import { applyPreset, getRouting, saveRouting } from "@/lib/settings";
import { PRESETS, type PresetId } from "@/lib/engines/router";
import type { EngineId } from "@/lib/engines/types";
import { ClaudeCodeEngine } from "@/lib/engines/claude-code";
import { getAppSettings, rotateExtensionToken } from "@/lib/app-settings";
import {
  approveForSubmit, approveJob, checkApplication, MANUAL_STAGES, markApplied, saveEdits, sendBackToReview, setDryRun, setStage, setTrack,
  tailorApplication, type DraftEdits, type Stage,
} from "@/lib/applications";
import { splitList } from "@/lib/text";
import type { JobSource } from "@/lib/types";
import { sourceFromUrl } from "@/lib/ats-detect";

const back = (path: string, msg: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`);

export async function decideAction(form: FormData) {
  const id = String(form.get("id"));
  const decision = String(form.get("decision")) as Decision;
  const applied = form.get("decision") === "applied";
  if (!applied && !["approved", "rejected", "snoozed"].includes(decision)) throw new Error("bad decision");
  const reason = String(form.get("reason") ?? "").trim() || undefined;
  const db = getDb();
  const channel = asChannel(form.get("channel"));
  const channelNote = String(form.get("channelNote") ?? "").trim().slice(0, 200) || undefined;
  if (decision === "approved") approveJob(db, id, getAppSettings(db), loadProfile(), channel, channelNote);
  else if (applied) markApplied(db, approveJob(db, id, getAppSettings(db), loadProfile(), channel, channelNote).id);
  else decide(db, id, decision, reason);
  revalidatePath("/shortlist");
  revalidatePath("/today");
  revalidatePath("/applications");
  revalidatePath("/");
  revalidatePath(`/jobs/${encodeURIComponent(id)}`);
}

export async function applyPresetAction(form: FormData) {
  const preset = String(form.get("preset")) as PresetId;
  if (!(preset in PRESETS)) throw new Error("unknown preset");
  applyPreset(getDb(), preset);
  revalidatePath("/engines");
  revalidatePath("/");
}

export async function saveRoutingAction(form: FormData) {
  const db = getDb();
  const current = getRouting(db);
  const pick = (k: string) => String(form.get(k));
  saveRouting(db, {
    ...current,
    scoring: {
      primary: pick("primary") as EngineId,
      fallback: pick("fallback") as EngineId | "none",
      shadow: pick("shadow") as EngineId | "none",
    },
    limits: { claudeCodeDailyMax: Number(pick("cap")) },
  });
  revalidatePath("/engines");
  revalidatePath("/");
}

/* ---------- Gate 2 ---------- */

const appPath = (id: number) => `/applications/${id}`;

export async function tailorAction(form: FormData) {
  const id = Number(form.get("appId"));
  const db = getDb();
  try {
    const app = await tailorApplication(db, id, loadProfile(), { model: new ClaudeCodeEngine() });
    revalidatePath("/applications");
    back(appPath(id), app.error ? app.error : "Tailored and checked. Review it below.");
  } catch (err) {
    if (isRedirect(err)) throw err;
    back(appPath(id), (err as Error).message);
  }
}

function readEdits(form: FormData): DraftEdits {
  const edits: DraftEdits = { bullets: {}, answers: {}, impact: {}, titles: {} };
  for (const [key, raw] of form.entries()) {
    const value = String(raw).replace(/\r\n/g, "\n"); // forms send CRLF; drafts are stored with LF
    if (key === "headline") edits.headline = value.trim();
    else if (key === "summary") edits.summary = value.trim();
    else if (key === "coverNote") edits.coverNote = value.trim();
    else if (key === "skills") edits.skills = splitList(value);
    else if (key.startsWith("bullet:")) edits.bullets![key.slice(7)] = value.trim();
    else if (key.startsWith("answer:")) edits.answers![Number(key.slice(7))] = value.trim();
    else if (key.startsWith("impact:")) edits.impact![Number(key.slice(7))] = value.trim();
    else if (key.startsWith("title:")) edits.titles![key.slice(6)] = value.trim();
    else if (key === "outreachMessage") edits.outreachMessage = value.trim();
    else if (key === "outreachFollowUp") edits.outreachFollowUp = value.trim();
  }
  return edits;
}

export async function saveEditsAction(form: FormData) {
  const id = Number(form.get("appId"));
  try {
    saveEdits(getDb(), id, readEdits(form), loadProfile());
  } catch (err) {
    return back(appPath(id), (err as Error).message);
  }
  revalidatePath(appPath(id));
  back(appPath(id), "Saved. Run the claim check before approving.");
}

export async function saveAndCheckAction(form: FormData) {
  const id = Number(form.get("appId"));
  const db = getDb();
  try {
    saveEdits(db, id, readEdits(form), loadProfile());
    const app = await checkApplication(db, id, loadProfile(), { model: new ClaudeCodeEngine() });
    revalidatePath(appPath(id));
    const errors = app.flags.filter((f) => f.severity === "error").length;
    back(appPath(id), app.checkStatus === "stale" ? "The draft changed during the check: re-check it." : errors ? `${errors} claim(s) still need fixing.` : "Check passed.");
  } catch (err) {
    if (isRedirect(err)) throw err;
    back(appPath(id), (err as Error).message);
  }
}

export async function approveSubmitAction(form: FormData) {
  const id = Number(form.get("appId"));
  const db = getDb();
  const res = await approveForSubmit(db, id, loadProfile(), getAppSettings(db));
  revalidatePath("/applications");
  back(appPath(id), res.ok ? "Approved. The extension will pick it up on its next poll." : `Not yet: ${res.reasons.join(" ")}`);
}

export async function setTrackAction(form: FormData) {
  const id = Number(form.get("appId"));
  const trackId = String(form.get("trackId") ?? "");
  const profile = loadProfile();
  if (trackId && !profile.tracks.some((t) => t.id === trackId)) throw new Error("unknown track");
  setTrack(getDb(), id, trackId || null);
  revalidatePath(appPath(id));
  back(appPath(id), "CV track changed. Re-tailor to apply it.");
}

export async function dryRunAction(form: FormData) {
  const id = Number(form.get("appId"));
  setDryRun(getDb(), id, form.get("dryRun") === "on");
  revalidatePath(appPath(id));
}

export async function sendBackAction(form: FormData) {
  const id = Number(form.get("appId"));
  sendBackToReview(getDb(), id, String(form.get("note") || "Sent back to review"));
  revalidatePath("/applications");
  back(appPath(id), "Back in review.");
}

export async function setStageAction(form: FormData) {
  const id = Number(form.get("appId"));
  const stage = String(form.get("stage")) as Stage;
  if (!MANUAL_STAGES.includes(stage)) throw new Error("stage can't be set by hand");
  setStage(getDb(), id, stage, String(form.get("note") ?? "").trim() || undefined);
  revalidatePath("/applications");
  revalidatePath(appPath(id));
}

export async function markAppliedAction(form: FormData) {
  const id = Number(form.get("appId"));
  let msg = "Marked as submitted. You'll be reminded to follow up if there's no reply.";
  try {
    markApplied(getDb(), id);
  } catch (err) {
    msg = (err as Error).message;
  }
  revalidatePath("/applications");
  revalidatePath("/today");
  back(appPath(id), msg);
}

/* ---------- Add a job, settings ---------- */

export async function importJobAction(form: FormData) {
  const url = String(form.get("url")).trim();
  const title = String(form.get("title")).trim();
  const company = String(form.get("company")).trim();
  if (!url || !title || !company) back("/jobs/new", "URL, title and company are required.");
  let source: JobSource;
  try {
    source = sourceFromUrl(url);
  } catch {
    return back("/jobs/new", "That URL doesn't look valid.");
  }
  const id = `${source}:manual:${createHash("sha256").update(url).digest("hex").slice(0, 24)}`;
  const db = getDb();
  // The same posting may already be here from a board or a search.
  const known = db.prepare("SELECT id FROM jobs WHERE id = ? OR url = ? LIMIT 1").get(id, url) as { id: string } | undefined;
  if (known) {
    const rescued = rescueJob(db, known.id, String(form.get("description") ?? "").trim());
    if (rescued) revalidatePath("/");
    return back(`/jobs/${encodeURIComponent(known.id)}`, rescued ? "Your rules had filtered this job out. It's back in, ready to score." : "You already have this job.");
  }
  const posted = Date.parse(String(form.get("postedAt") ?? ""));
  importJob(db, {
    id, company, title, url, ats: source,
    location: String(form.get("location") ?? "").trim(),
    description: String(form.get("description") ?? "").trim(),
    postedAt: Number.isFinite(posted) ? new Date(posted).toISOString() : null,
  });
  revalidatePath("/");
  back(`/jobs/${encodeURIComponent(id)}`, "Added. Score it to see how well it fits, or decide now.");
}

export async function rotateTokenAction() {
  rotateExtensionToken(getDb());
  revalidatePath("/settings");
  back("/settings", "New token created. Paste it into the extension.");
}

function isRedirect(err: unknown): boolean {
  return typeof err === "object" && err !== null && "digest" in err && String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");
}

/* ---------- Sources: sponsor registers and job boards ---------- */

export async function syncSponsorsAction(form: FormData) {
  const id = String(form.get("register"));
  const register = REGISTERS[id];
  if (!register) throw new Error("unknown register");
  const db = getDb();
  let msg: string;
  try {
    const r = await syncRegister(db, register);
    const re = reevaluateEligibility(db, loadProfile());
    msg = r.refused ? `Kept the old list: ${r.refused}.` : `${register.id}: ${r.count} employers. ${re.changed} job(s) changed eligibility.`;
  } catch (err) {
    msg = `Couldn't download it (${(err as Error).message}). Download the file from the register's page and upload it below.`;
  }
  revalidatePath("/sources");
  back("/sources", msg);
}

export async function importSponsorsAction(form: FormData) {
  const id = String(form.get("register"));
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return back("/sources", "Choose a file first.");
  const db = getDb();
  let msg: string;
  try {
    const r = importRegister(db, id, Buffer.from(await file.arrayBuffer()), file.name, { force: form.get("force") === "on" });
    const re = reevaluateEligibility(db, loadProfile());
    msg = r.refused ? `Kept the old list: ${r.refused}.` : `${id}: ${r.count} employers from ${file.name}. ${re.changed} job(s) changed eligibility.`;
  } catch (err) {
    msg = `Couldn't read ${file.name}: ${(err as Error).message}`;
  }
  revalidatePath("/sources");
  back("/sources", msg);
}

/** Adds the searches and boards your profile calls for. */
export async function turnOnSourcesAction() {
  let msg: string;
  try {
    if (usingExampleProfile()) throw new Error("Set up your profile first: it decides where to look");
    const add = turnOnSources(loadProfile());
    msg = add.searches.length + add.boards.length === 0
      ? "Everything your profile calls for is already in your lists."
      : `Added ${add.searches.length} search${add.searches.length === 1 ? "" : "es"} and ${add.boards.length} job board${add.boards.length === 1 ? "" : "s"}. The next check reads them.`;
  } catch (err) {
    msg = `Nothing was added. ${(err as Error).message}.`;
  }
  revalidatePath("/sources");
  revalidatePath("/searches");
  back("/sources", msg);
}

export async function toggleBoardAction(form: FormData) {
  let msg: string;
  try {
    const boards = loadAllBoards();
    const board = boards[Number(form.get("index"))];
    if (!board || board.source !== form.get("source")) throw new Error("That list has changed. Try again");
    board.enabled = !board.enabled;
    saveBoards(boards);
    msg = `${BOARD_INFO[board.source].label} is ${board.enabled ? "on" : "paused"}.`;
  } catch (err) {
    msg = `Not changed. ${(err as Error).message}.`;
  }
  revalidatePath("/sources");
  back("/sources", msg);
}

export async function runBoardsAction() {
  const r = await discoverBoards(getDb(), loadProfile());
  revalidatePath("/");
  revalidatePath("/sources");
  back("/sources", `Boards: ${r.fetched} postings, ${r.newJobs} new, ${r.passedPrefilter} passed the pre-filter, ${r.duplicates} already found elsewhere${r.errors.length ? `; errors: ${r.errors.map((e) => `${e.company} (${e.error})`).join(", ")}` : ""}.`);
}
