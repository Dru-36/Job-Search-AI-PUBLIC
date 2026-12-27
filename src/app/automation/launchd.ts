import { execFile } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** The one launchd job the old shell script installed for the morning run. Nothing else is ever touched. */
export const MORNING_LABEL = "com.jobsearchai.morning";

export function morningPlistPath(home = os.homedir()): string {
  return path.join(home, "Library", "LaunchAgents", `${MORNING_LABEL}.plist`);
}

export function hasMorningLaunchAgent(home = os.homedir()): boolean {
  return process.platform === "darwin" && existsSync(morningPlistPath(home));
}

/** Unloads the old morning schedule and deletes its plist. Returns an error message, or null on success. */
export async function removeMorningLaunchAgent(home = os.homedir()): Promise<string | null> {
  const plist = morningPlistPath(home);
  const uid = process.getuid?.() ?? 501;
  await new Promise<void>((resolve) =>
    // Not loaded (or already gone) is fine: the goal is just that it isn't there afterwards.
    execFile("launchctl", ["bootout", `gui/${uid}/${MORNING_LABEL}`], () => resolve()),
  );
  try {
    rmSync(plist, { force: true });
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}
