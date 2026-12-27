import { getAppSettings, type AppSettings } from "./app-settings";
import { getDb } from "./db";
import { lastMorningRun } from "./morning";
import { getRunState, startRun } from "./run-state";

type Schedule = Pick<AppSettings, "morningEnabled" | "morningTime">;

const sameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function scheduledAt(day: Date, time: string): Date {
  const [h, m] = time.split(":").map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
}

/**
 * Whether the morning run should start now: scheduled on, local time at or past the scheduled time,
 * and no morning run has started today. Because it only asks "has it run today", a Mac that was
 * asleep or off at 07:30 catches up as soon as the app is running again.
 */
export function isRunDue(now: Date, settings: Schedule, lastRun: { startedAt: string } | null): boolean {
  if (!settings.morningEnabled) return false;
  if (now < scheduledAt(now, settings.morningTime)) return false;
  return !(lastRun && sameLocalDay(new Date(lastRun.startedAt), now));
}

/** When the next scheduled run happens (now, if it is due already); null when the schedule is off. */
export function nextRunAt(now: Date, settings: Schedule, lastRun: { startedAt: string } | null): Date | null {
  if (!settings.morningEnabled) return null;
  if (isRunDue(now, settings, lastRun)) return now;
  const today = scheduledAt(now, settings.morningTime);
  if (now < today) return today;
  return scheduledAt(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12), settings.morningTime);
}

export interface TickDeps {
  now: () => Date;
  settings: () => Schedule;
  lastRun: () => { startedAt: string } | null;
  busy: () => boolean;
  start: () => void;
}

const RETRY_AFTER_MS = 30 * 60 * 1000;
const g = globalThis as typeof globalThis & { __jobScheduler?: { timer: NodeJS.Timeout; lastAttempt: number } };

/**
 * One scheduler check. Returns true if it started a run. A run that fails before it can record
 * itself isn't retried every minute: attempts are at least 30 minutes apart. The lock inside
 * runMorning stays the last defence against two runs at once.
 */
export function schedulerTick(deps: TickDeps, state: { lastAttempt: number } = g.__jobScheduler ?? { lastAttempt: 0 }): boolean {
  const now = deps.now();
  if (deps.busy() || now.getTime() - state.lastAttempt < RETRY_AFTER_MS) return false;
  if (!isRunDue(now, deps.settings(), deps.lastRun())) return false;
  state.lastAttempt = now.getTime();
  deps.start();
  return true;
}

const realDeps = (): TickDeps => {
  const db = getDb();
  return {
    now: () => new Date(),
    settings: () => getAppSettings(db),
    lastRun: () => lastMorningRun(db, { startedOnly: true }),
    busy: () => getRunState().active,
    start: () => {
      const r = startRun("morning", { notify: true });
      if (r.started) r.done.catch(() => {});
    },
  };
};

/** Checks once a minute (and shortly after start-up, for catch-up). Safe to call many times. */
export function startScheduler(): void {
  if (process.env.JOB_SCHEDULER === "0" || g.__jobScheduler) return;
  const state = { timer: undefined as unknown as NodeJS.Timeout, lastAttempt: 0 };
  const tick = () => {
    try {
      schedulerTick(realDeps(), state);
    } catch (err) {
      console.error("scheduler:", (err as Error).message);
    }
  };
  state.timer = setInterval(tick, 60_000);
  state.timer.unref();
  setTimeout(tick, 15_000).unref();
  g.__jobScheduler = state;
}
