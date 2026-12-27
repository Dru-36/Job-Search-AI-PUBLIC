"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { loadProfile } from "@/lib/profile";
import { ClaudeCodeEngine } from "@/lib/engines/claude-code";
import { draftFollowUp } from "@/lib/followup";
import { setInboundContacts, weekStart } from "@/lib/metrics";

/** Only the pages that offer these forms (and one application page) are valid places to return to. */
const RETURN_TO = ["/insights", "/applications"];

function back(to: string, msg: string): never {
  const path = RETURN_TO.includes(to) || /^\/applications\/\d+$/.test(to) ? to : "/insights";
  return redirect(`${path}?msg=${encodeURIComponent(msg)}`);
}

function isRedirect(err: unknown): boolean {
  return typeof err === "object" && err !== null && "digest" in err && String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");
}

/** Drafts the one follow-up for an application. The text is saved on the application; nothing is sent. */
export async function draftFollowUpAction(form: FormData) {
  const id = Number(form.get("appId"));
  const to = String(form.get("returnTo") ?? "/insights");
  try {
    await draftFollowUp(getDb(), id, loadProfile(), { model: new ClaudeCodeEngine() });
    revalidatePath("/insights");
    revalidatePath("/applications");
    revalidatePath(`/applications/${id}`);
  } catch (err) {
    if (isRedirect(err)) throw err;
    return back(to, (err as Error).message);
  }
  back(to, "Follow-up drafted. Copy it from the list and send it yourself: the app never sends anything.");
}

/** The hand-entered count of recruiters who contacted you this week. */
export async function saveInboundContactsAction(form: FormData) {
  const week = String(form.get("week") ?? weekStart(new Date()));
  const raw = String(form.get("count") ?? "").trim();
  try {
    if (raw === "") throw new Error("Enter a number (0 is fine).");
    setInboundContacts(getDb(), week, Number(raw));
  } catch (err) {
    return back("/insights", (err as Error).message);
  }
  revalidatePath("/insights");
  back("/insights", "Saved.");
}
