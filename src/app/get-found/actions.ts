"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { ClaudeCodeEngine } from "@/lib/engines/claude-code";
import { generateProfilePack, recordProfileUpdate, setChecklistItem, SITES, type Site } from "@/lib/profile-pack";
import { loadProfile } from "@/lib/profile";

function back(msg: string, hash = ""): never {
  redirect(`/get-found?msg=${encodeURIComponent(msg)}${hash}`);
}

/** One Claude call, 30 to 90 seconds. */
export async function generatePackAction() {
  let msg: string;
  try {
    const p = await generateProfilePack(getDb(), loadProfile(), { model: new ClaudeCodeEngine() });
    msg = p.flags.some((f) => f.severity === "error") ? "Generated, but the checks flagged some lines: they are marked below." : "Generated. Copy each block into your profile.";
  } catch (err) {
    msg = `Couldn't generate it: ${(err as Error).message}`;
  }
  revalidatePath("/get-found");
  back(msg, "#pack");
}

export async function checklistAction(form: FormData) {
  setChecklistItem(getDb(), String(form.get("key")), form.get("done") === "1");
  revalidatePath("/get-found");
  back("Saved.", "#checklist");
}

export async function updatedAction(form: FormData) {
  const site = String(form.get("site")) as Site;
  let msg = "Recorded.";
  try {
    if (!SITES.includes(site)) throw new Error("Unknown site");
    recordProfileUpdate(getDb(), site, String(form.get("date") || "") || undefined);
  } catch (err) {
    msg = (err as Error).message;
  }
  revalidatePath("/get-found");
  revalidatePath("/today");
  back(msg, "#freshness");
}
