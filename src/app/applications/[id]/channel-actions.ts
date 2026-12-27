"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { overrideCompanyRule, setChannel, isChannel } from "@/lib/channels";
import { setStage } from "@/lib/applications";

const back = (id: number, msg: string): never => redirect(`/applications/${id}?msg=${encodeURIComponent(msg)}`);

function readChannel(form: FormData) {
  const channel = String(form.get("channel") ?? "cold");
  if (!isChannel(channel)) throw new Error("Unknown channel.");
  return { channel, note: String(form.get("channelNote") ?? "").trim() || null };
}

/** Saves how this application came about (and who referred you, say). */
export async function setChannelAction(form: FormData) {
  const id = Number(form.get("appId"));
  try {
    const { channel, note } = readChannel(form);
    setChannel(getDb(), id, channel, note);
  } catch (err) {
    return back(id, (err as Error).message);
  }
  revalidatePath("/applications");
  revalidatePath(`/applications/${id}`);
  back(id, "Channel saved.");
}

/** Marks an application as submitted by hand, recording the channel at the same time. */
export async function markSubmittedAction(form: FormData) {
  const id = Number(form.get("appId"));
  try {
    const { channel, note } = readChannel(form);
    const db = getDb();
    setChannel(db, id, channel, note);
    setStage(db, id, "submitted", String(form.get("note") ?? "").trim() || undefined);
  } catch (err) {
    return back(id, (err as Error).message);
  }
  revalidatePath("/applications");
  revalidatePath("/insights");
  revalidatePath(`/applications/${id}`);
  back(id, "Marked as submitted.");
}

/** "Apply anyway": lifts the per-company limits for this application, with a typed reason kept in its history. */
export async function overrideCompanyRuleAction(form: FormData) {
  const id = Number(form.get("appId"));
  try {
    overrideCompanyRule(getDb(), id, String(form.get("reason") ?? ""));
  } catch (err) {
    return back(id, (err as Error).message);
  }
  revalidatePath(`/applications/${id}`);
  back(id, "Company limit lifted for this application. You can approve it now.");
}
