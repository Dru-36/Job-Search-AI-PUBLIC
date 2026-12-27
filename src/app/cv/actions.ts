"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { getJob } from "@/lib/jobs";
import { addPoint, removePoint, updatePoint } from "@/lib/master-cv";
import { scorePending } from "@/lib/pipeline";
import { loadProfile } from "@/lib/profile";
import { readOwnProfile, saveProfile } from "@/lib/profile-store";
import { splitList } from "@/lib/text";
import type { Profile } from "@/lib/types";
import { mergeSections, type SectionId } from "../profile/sections";

/** Each action reads the CV from disk, changes one thing and saves, so an old page can't undo newer edits. */
function change(section: SectionId, done: string, edit: (p: Profile) => Partial<Profile>): never {
  let msg = done;
  try {
    const own = readOwnProfile();
    if (!own.exists) throw new Error("There's no master CV yet. Start with the Setup guide.");
    if ("error" in own) throw new Error(`Your saved profile can't be read, so nothing was changed: ${own.error}`);
    const { merged, notices } = mergeSections(own.value, [section], edit(own.value));
    const r = saveProfile(merged);
    if (!r.ok) throw new Error(r.errors.map((e) => `${e.where}: ${e.message}`).join("; "));
    msg = [done, ...notices].join(" ");
  } catch (err) {
    msg = `Not saved. ${(err as Error).message}`;
  }
  revalidatePath("/cv");
  revalidatePath("/profile");
  redirect(`/cv?msg=${encodeURIComponent(msg)}`);
}

const field = (form: FormData, k: string) => String(form.get(k) ?? "");
const point = (form: FormData) => ({ text: field(form, "text"), metric: field(form, "metric"), roleId: field(form, "roleId") });

export async function addPointAction(form: FormData) {
  change("experience", "Point added.", (p) => ({ achievements: addPoint(p, point(form)) }));
}

export async function updatePointAction(form: FormData) {
  change("experience", "Point saved.", (p) => ({ achievements: updatePoint(p, field(form, "id"), point(form)) }));
}

export async function removePointAction(form: FormData) {
  change("experience", "Point removed.", (p) => ({ achievements: removePoint(p, field(form, "id")) }));
}

export async function saveSkillsAction(form: FormData) {
  change("skills", "Skills saved.", () => ({ skills: splitList(field(form, "skills")) }));
}

/** Scores one undecided job again, against the master CV as it is now. */
export async function rescoreJobAction(form: FormData) {
  const db = getDb();
  const job = getJob(db, field(form, "id"));
  let msg = "Only a job you haven't decided on can be scored again.";
  if (job && (job.status === "scored" || job.status === "new")) {
    const r = await scorePending(db, loadProfile(), { jobs: [job] });
    msg = r.scored ? "Scored against your current master CV." : "Couldn't score it, so the earlier score stays. The reason is in the attempts below.";
  }
  revalidatePath("/today");
  revalidatePath("/shortlist");
  redirect(`/jobs/${encodeURIComponent(field(form, "id"))}?msg=${encodeURIComponent(msg)}`);
}
