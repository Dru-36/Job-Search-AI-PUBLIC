"use server";

import { revalidatePath } from "next/cache";
import { readOwnProfile, saveProfile } from "@/lib/profile-store";
import type { Profile } from "@/lib/types";
import { mergeSections, pickFields, SECTION_FIELDS, type SaveSectionsResult, type SectionId } from "./sections";

/**
 * Saves only the given sections of profile/profile.json; the rest of the file is left as it is on disk.
 * `before` is what the form was opened with: if the file has changed since, nothing is overwritten.
 */
export async function saveProfileSectionsAction(sections: SectionId[], patch: Partial<Profile>, before?: Partial<Profile>): Promise<SaveSectionsResult> {
  const valid = sections.filter((s): s is SectionId => s in SECTION_FIELDS);
  const own = readOwnProfile();
  if (!own.exists) return { ok: false, errors: [], profile: null, notices: [], message: "There's no profile yet. Start with Setup." };
  if ("error" in own) {
    return { ok: false, errors: [], profile: null, notices: [], message: `Your saved profile can't be read, so nothing was saved: ${own.error}` };
  }
  if (before && JSON.stringify(pickFields(before, valid)) !== JSON.stringify(pickFields(own.value, valid))) {
    return { ok: false, errors: [], profile: null, notices: [], message: "Not saved: this section was changed somewhere else after you opened it (the Master CV page, or another window). Copy your edits, reload the page and add them again." };
  }
  const { merged, notices } = mergeSections(own.value, valid, patch);
  const r = saveProfile(merged);
  if (!r.ok) return { ok: false, errors: r.errors, profile: null, notices: [], message: null };
  revalidatePath("/profile");
  revalidatePath("/setup");
  revalidatePath("/cv");
  return { ok: true, errors: [], profile: r.value, notices, message: "Saved." };
}
