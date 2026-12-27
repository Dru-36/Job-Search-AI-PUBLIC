"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { ClaudeCvReader, cvKind, importCv, MAX_CV_BYTES, type CvSource } from "@/lib/cv-import";
import {
  blankProfile, deleteDraft, findPlaceholders, loadDraft, readOwnProfile, saveDraft, saveProfile, updateSetupState, validateProfile,
} from "@/lib/profile-store";
import { turnOnSources } from "@/lib/sources/turn-on";
import type { Profile } from "@/lib/types";
import { mergeSections, type SaveSectionsResult, type SectionId } from "../profile/sections";

export interface ImportResult {
  ok: boolean;
  error: string | null;
}

/** Drafts a profile from an uploaded CV or pasted text with Claude (30–120 s). The draft is saved for review, never as your profile. */
export async function importCvAction(form: FormData): Promise<ImportResult> {
  const file = form.get("file");
  const pasted = String(form.get("text") ?? "").trim();
  let src: CvSource;
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_CV_BYTES) return { ok: false, error: "That file is over 10 MB. Export a smaller PDF, or paste the text." };
    if (!cvKind(file.name)) return { ok: false, error: "Upload a PDF, Word (.docx) or text file, or paste the text." };
    src = { kind: "file", name: file.name, data: Buffer.from(await file.arrayBuffer()) };
  } else if (pasted) {
    src = { kind: "text", text: pasted };
  } else {
    return { ok: false, error: "Choose a file or paste your CV first." };
  }
  try {
    const reader = new ClaudeCvReader();
    const r = await importCv(src, { model: reader, fileModel: reader, db: getDb(), existing: realProfile() ?? undefined });
    saveDraft({
      confirmed: false,
      source: src.kind === "file" ? src.name : "pasted text",
      createdAt: new Date().toISOString(),
      profile: r.profile,
      warnings: r.warnings,
    });
  } catch (err) {
    const msg = (err as Error).message;
    const hint = /not found|ENOENT|unavailable|log ?in|auth/i.test(msg)
      ? " Check that Claude Code is installed and logged in (the Engines page shows it), or type your profile in by hand."
      : " You can try again, paste the text instead, or type your profile in by hand.";
    return { ok: false, error: `Claude couldn't draft your profile: ${msg}.${hint}` };
  }
  revalidatePath("/setup");
  return { ok: true, error: null };
}

/** Skips the import: an empty draft to fill in by hand. */
export async function startBlankAction(): Promise<void> {
  const own = readOwnProfile();
  // An existing profile (even the copied example) is a better start than nothing.
  const start = own.exists && "value" in own && findPlaceholders(own.value).length === 0 ? own.value : blankProfile();
  saveDraft({ confirmed: false, source: "typed by hand", createdAt: new Date().toISOString(), profile: start });
  revalidatePath("/setup");
}

function realProfile(): Profile | null {
  const own = readOwnProfile();
  return own.exists && "value" in own && findPlaceholders(own.value).length === 0 ? own.value : null;
}

/**
 * Saves wizard steps. While there's a draft (no real profile yet), the review step saves the draft
 * and the targeting step turns it into profile/profile.json. Once the profile exists, steps save it directly.
 */
export async function saveSetupSectionsAction(sections: SectionId[], patch: Partial<Profile>): Promise<SaveSectionsResult> {
  const draft = loadDraft();
  const real = realProfile();
  const fail = (r: { errors: SaveSectionsResult["errors"] }) => ({ ok: false, errors: r.errors, profile: null, notices: [], message: null });

  let saved: Profile;
  let notices: string[] = [];
  if (draft && !real) {
    const { merged, notices: n } = mergeSections(draft.profile, sections, patch);
    notices = n;
    if (sections.includes("targeting")) {
      const r = saveProfile(merged);
      if (!r.ok) return fail(r);
      deleteDraft();
      saved = r.value;
    } else {
      const v = validateProfile(merged, { draft: true });
      if (!v.ok) return fail(v);
      saveDraft({ ...draft, confirmed: true, profile: v.value });
      saved = v.value;
    }
  } else if (real) {
    const { merged, notices: n } = mergeSections(real, sections, patch);
    notices = n;
    const r = saveProfile(merged);
    if (!r.ok) return fail(r);
    // A re-import (draft over a real profile) is finished once its review is saved.
    if (draft) deleteDraft();
    saved = r.value;
  } else {
    return { ok: false, errors: [], profile: null, notices: [], message: "Start by importing your CV or choosing to type it in." };
  }

  if (sections.includes("mobility") && saved.mobility) updateSetupState({ mobilitySkipped: false });
  if (sections.includes("answers")) updateSetupState({ answersDone: true });
  revalidatePath("/setup");
  revalidatePath("/profile");
  return { ok: true, errors: [], profile: saved, notices, message: "Saved." };
}

export async function skipMobilityAction(): Promise<void> {
  updateSetupState({ mobilitySkipped: true });
  revalidatePath("/setup");
}

/** The "where to look" step: `on` adds the searches and boards your profile calls for; otherwise only the watch list is read. */
export async function finishSourcesAction(on: boolean): Promise<{ error: string | null }> {
  try {
    const real = realProfile();
    if (on) {
      if (!real) throw new Error("Finish your profile first: it decides where to look");
      turnOnSources(real);
    }
  } catch (err) {
    return { error: (err as Error).message };
  }
  updateSetupState({ sourcesDone: true });
  revalidatePath("/setup");
  return { error: null };
}

export async function finishCompaniesAction(): Promise<void> {
  updateSetupState({ companiesDone: true });
  revalidatePath("/setup");
}
