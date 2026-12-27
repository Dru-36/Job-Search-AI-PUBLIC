"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { saveAppSettings } from "@/lib/app-settings";
import { getDb } from "@/lib/db";
import { macNotifier } from "@/lib/morning";
import { removeMorningLaunchAgent } from "./launchd";

const back = (msg: string) => {
  revalidatePath("/automation");
  redirect(`/automation?msg=${encodeURIComponent(msg)}`);
};

export async function saveScheduleAction(form: FormData) {
  const time = String(form.get("time") ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return back("Pick a time like 07:30.");
  const enabled = form.get("enabled") === "on";
  saveAppSettings(getDb(), { morningEnabled: enabled, morningTime: time });
  back(enabled ? `Morning check will run every day at ${time}.` : "Automatic morning check is off.");
}

export async function sendTestNotificationAction() {
  try {
    await macNotifier()("Job Search AI", "Test notification. If you can read this, notifications work.");
  } catch (err) {
    return back(`The notification could not be sent: ${(err as Error).message}`);
  }
  back("Test notification sent. If nothing appeared, allow notifications for this app in System Settings > Notifications.");
}

export async function removeLaunchAgentAction() {
  const err = await removeMorningLaunchAgent();
  back(err ? `Could not remove the old schedule: ${err}` : "The old launchd schedule is removed. The in-app schedule is now the only one.");
}
