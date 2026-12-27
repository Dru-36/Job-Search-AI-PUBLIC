import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { logEvent } from "./db";

const AppSettingsSchema = z.object({
  /** Most Gate 2 approvals per day (applications committed to being sent). */
  submitDailyCap: z.number().int().min(0).max(50),
  /** Most applications that can be active (approved up to interview) at one company at once. */
  maxActivePerCompany: z.number().int().min(1).max(20),
  /** Optional second rule: days to wait after submitting to a company before applying there again. 0 = off. */
  cooldownDays: z.number().int().min(0).max(365),
  /** New applications start in dry-run mode: the extension fills but never clicks Submit. */
  dryRunDefault: z.boolean(),
  /** How many jobs Today's picks shows each morning. */
  dailyPicks: z.number().int().min(5).max(50),
  /** Lowest fit score that can appear in Today's picks. */
  minPickScore: z.number().int().min(1).max(5),
  /** Days after submission with no reply before an application is marked "No response". */
  noResponseDays: z.number().int().min(7).max(90),
  /** Run the morning check automatically, from inside the app. */
  morningEnabled: z.boolean(),
  /** Local time of day for the morning run, "HH:MM" (24-hour). */
  morningTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** Shared secret the Chrome extension sends with every request. */
  extensionToken: z.string().min(16),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

const KEY = "app";
const DEFAULTS: Omit<AppSettings, "extensionToken"> = {
  submitDailyCap: 5,
  maxActivePerCompany: 2,
  cooldownDays: 0,
  dryRunDefault: true,
  dailyPicks: 15,
  minPickScore: 3,
  noResponseDays: 21,
  morningEnabled: false,
  morningTime: "07:30",
};

/**
 * Reads settings field by field: a missing or invalid field (e.g. one added in a newer version)
 * gets its default, and everything valid is kept. In particular the extension token survives
 * upgrades, so the extension never gets disconnected by a settings change.
 */
export function getAppSettings(db: DatabaseSync): AppSettings {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY) as { value: string } | undefined;
  let stored: Record<string, unknown> = {};
  try {
    stored = row ? (JSON.parse(row.value) as Record<string, unknown>) : {};
  } catch {
    stored = {};
  }
  const shape = AppSettingsSchema.shape;
  const pick = <K extends keyof AppSettings>(key: K, fallback: () => AppSettings[K]): AppSettings[K] => {
    const ok = shape[key].safeParse(stored[key]);
    return ok.success ? (ok.data as AppSettings[K]) : fallback();
  };
  // Before the per-company cap existed, 30 was the default of a flat cooldown. An untouched 30 is switched off;
  // a cooldown someone chose themselves (any other value) is kept as the optional second rule.
  const legacyCooldown = !("maxActivePerCompany" in stored) && stored.cooldownDays === 30;
  const settings: AppSettings = {
    submitDailyCap: pick("submitDailyCap", () => DEFAULTS.submitDailyCap),
    maxActivePerCompany: pick("maxActivePerCompany", () => DEFAULTS.maxActivePerCompany),
    cooldownDays: legacyCooldown ? DEFAULTS.cooldownDays : pick("cooldownDays", () => DEFAULTS.cooldownDays),
    dryRunDefault: pick("dryRunDefault", () => DEFAULTS.dryRunDefault),
    dailyPicks: pick("dailyPicks", () => DEFAULTS.dailyPicks),
    minPickScore: pick("minPickScore", () => DEFAULTS.minPickScore),
    noResponseDays: pick("noResponseDays", () => DEFAULTS.noResponseDays),
    morningEnabled: pick("morningEnabled", () => DEFAULTS.morningEnabled),
    morningTime: pick("morningTime", () => DEFAULTS.morningTime),
    extensionToken: pick("extensionToken", () => randomBytes(24).toString("hex")),
  };
  if (JSON.stringify(settings) !== (row?.value ?? "")) write(db, settings);
  return settings;
}

function write(db: DatabaseSync, value: AppSettings) {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(KEY, JSON.stringify(value));
}

export function saveAppSettings(db: DatabaseSync, patch: Partial<Omit<AppSettings, "extensionToken">>): AppSettings {
  const next = AppSettingsSchema.parse({ ...getAppSettings(db), ...patch });
  write(db, next);
  logEvent(db, "settings_changed", { ...next, extensionToken: "[hidden]" });
  return next;
}

export function rotateExtensionToken(db: DatabaseSync): AppSettings {
  const next = { ...getAppSettings(db), extensionToken: randomBytes(24).toString("hex") };
  write(db, next);
  logEvent(db, "extension_token_rotated", {});
  return next;
}
