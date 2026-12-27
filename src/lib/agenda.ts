import type { DatabaseSync } from "node:sqlite";
import { listApplications, type ApplicationWithJob, type Stage } from "./applications";
import type { AppSettings } from "./app-settings";
import { startOfToday } from "./db";
import { followUpState } from "./followup";
import { daysBetween, dueFollowUps, isoDate } from "./network";
import { profileFreshness } from "./profile-pack";

/** One thing on the Today page that is waiting for you. `when` says how urgent it is in words; `tone` only repeats it. */
export interface AgendaItem {
  id: string;
  tone: "bad" | "warn" | "accent";
  when: string;
  title: string;
  next: string;
  href: string;
  action: string;
  /** Days it has waited (or is overdue), for sorting. */
  days: number;
}

const DAY = 864e5;
const RANK = { bad: 0, warn: 1, accent: 2 } as const;

/** Whole calendar days since an ISO time, on this computer's clock. */
const daysSince = (iso: string, now: Date) =>
  Math.max(0, Math.round((Date.parse(startOfToday(now)) - Date.parse(startOfToday(new Date(iso)))) / DAY));

/** "today", "since yesterday", "9 days", "5 weeks" */
export function waited(days: number): string {
  if (days < 1) return "today";
  if (days === 1) return "since yesterday";
  return days < 14 ? `${days} days` : `${Math.floor(days / 7)} weeks`;
}

function forApplication(a: ApplicationWithJob, now: Date): Omit<AgendaItem, "id" | "title" | "href" | "days"> | null {
  const days = daysSince(a.updatedAt, now);
  const waiting = days < 1 ? "New today" : `Waiting ${waited(days)}`;
  if (a.job.closedAt) return { tone: "bad", when: "Posting closed", next: "The job was taken down. Check it, then withdraw.", action: "Check it" };
  switch (a.stage) {
    case "prefilled":
      return { tone: "warn", when: waiting, next: "The form is filled in. Read it and press Submit yourself.", action: "Finish it" };
    case "failed":
      return { tone: "warn", when: waiting, next: "The browser extension couldn't finish the form.", action: "See why" };
    case "needs_input":
      return { tone: "warn", when: waiting, next: "The form asks something your answers don't cover.", action: "Answer it" };
    case "review": {
      const fix = a.flags.filter((f) => f.severity === "error").length;
      return fix
        ? { tone: "accent", when: waiting, next: `The CV is written. ${fix === 1 ? "1 claim needs" : `${fix} claims need`} fixing before you approve it.`, action: "Fix it" }
        : { tone: "accent", when: waiting, next: "The CV is written. Read it and approve it.", action: "Review it" };
    }
    case "drafting":
      return { tone: "accent", when: waiting, next: "You approved the job. The CV still has to be tailored.", action: "Tailor it" };
    default:
      return null;
  }
}

const WAITING_ON_YOU: Stage[] = ["prefilled", "failed", "needs_input", "review", "drafting"];

/** Everything waiting for you, most urgent first: overdue and closed, then blocked, then ready; the longest wait first within each. */
export function agenda(db: DatabaseSync, settings: Pick<AppSettings, "noResponseDays">, now = new Date()): AgendaItem[] {
  const today = isoDate(now);
  const items: AgendaItem[] = [];

  for (const a of listApplications(db, WAITING_ON_YOU)) {
    const it = forApplication(a, now);
    if (it) items.push({ ...it, id: `app-${a.id}`, title: `${a.job.title} at ${a.job.company}`, href: `/applications/${a.id}`, days: daysSince(a.updatedAt, now) });
  }

  for (const a of listApplications(db, ["submitted"])) {
    if (!a.submittedAt || a.job.closedAt || followUpState(a, now) !== "eligible") continue;
    const days = daysSince(a.submittedAt, now);
    const left = settings.noResponseDays - days;
    items.push({
      id: `follow-${a.id}`, days, title: `${a.job.title} at ${a.job.company}`, href: `/applications/${a.id}`, action: "Follow up",
      ...(left <= 3
        ? { tone: "warn" as const, when: "Last chance", next: `No reply in ${days} days. It is marked No response ${left <= 0 ? "at the next check" : left === 1 ? "tomorrow" : `in ${left} days`}.` }
        : { tone: "accent" as const, when: `No reply for ${days} days`, next: "One short follow-up is normal by now." }),
    });
  }

  for (const r of dueFollowUps(db, today)) {
    const late = r.followUpOn ? Math.max(0, daysBetween(r.followUpOn, today)) : 0;
    items.push({
      id: `ask-${r.id}`, tone: late > 0 ? "bad" : "warn", when: late > 0 ? `Overdue by ${late} day${late === 1 ? "" : "s"}` : "Due today",
      title: `${r.contactName} at ${r.company}`, next: "You asked for an introduction and haven't heard back.", href: "/network", action: "Nudge them", days: late,
    });
  }

  for (const s of profileFreshness(db, today).sites) {
    if (!s.overdue || !s.dueOn) continue;
    const late = Math.max(1, daysBetween(s.dueOn, today));
    items.push({
      id: `site-${s.site}`, tone: "warn", when: `Overdue by ${late} day${late === 1 ? "" : "s"}`, title: `Your ${s.label} profile`,
      next: `Last updated ${s.daysSince} days ago. Recruiters see recently updated profiles first.`, href: "/get-found", action: "Refresh it", days: late,
    });
  }

  return items.sort((x, y) => RANK[x.tone] - RANK[y.tone] || y.days - x.days);
}
