import type { DatabaseSync } from "node:sqlite";
import { callsToday, recordLlmCall, type LlmPurpose } from "./jobs";
import { getRouting } from "./settings";

/** Throws when `needed` more calls would pass the daily Claude cap that every feature shares. */
export function assertClaudeBudget(db: DatabaseSync, needed: number, cap?: number, nowDate = new Date()): void {
  const limit = cap ?? getRouting(db).limits.claudeCodeDailyMax;
  if (callsToday(db, "claude-code", nowDate) + needed > limit) {
    throw new Error(`The daily Claude Code cap (${limit}) would be exceeded. Raise it on the Engines page or try tomorrow.`);
  }
}

/** Runs one Claude call and records it, failed or not, so it counts towards the cap. */
export async function loggedCall<T>(db: DatabaseSync, model: string, purpose: LlmPurpose, fn: () => Promise<T>): Promise<T> {
  const t = Date.now();
  const log = (error: string | null) => recordLlmCall(db, "claude-code", model, purpose, Date.now() - t, error);
  try {
    const out = await fn();
    log(null);
    return out;
  } catch (err) {
    log((err as Error).message);
    throw err;
  }
}
