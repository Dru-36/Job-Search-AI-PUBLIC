"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { saveAppSettings } from "@/lib/app-settings";

/** The guardrails form, including the per-company limit (the older action in app/actions.ts doesn't know it). */
export async function saveGuardrailsAction(form: FormData) {
  try {
    saveAppSettings(getDb(), {
      submitDailyCap: Number(form.get("submitDailyCap")),
      maxActivePerCompany: Number(form.get("maxActivePerCompany")),
      cooldownDays: Number(form.get("cooldownDays")),
      dryRunDefault: form.get("dryRunDefault") === "on",
      dailyPicks: Number(form.get("dailyPicks")),
      minPickScore: Number(form.get("minPickScore")),
      noResponseDays: Number(form.get("noResponseDays")),
    });
  } catch {
    return redirect(`/settings?msg=${encodeURIComponent("Those numbers aren't valid. Check the limits and try again.")}`);
  }
  revalidatePath("/settings");
  redirect(`/settings?msg=${encodeURIComponent("Settings saved.")}`);
}
