/*
 * Profile pack: text for the user to paste into their own Naukri and LinkedIn profiles, a checklist of what
 * Indian recruiters filter on, and how fresh each profile is. Nothing here logs in to or edits any site.
 *
 *   generateProfilePack(db, profile, deps)   one Claude call; facts only, checked, stored
 *   latestPack(db)                           the last stored pack and its date
 *   CHECKLIST, checklistState, setChecklistItem
 *   recordProfileUpdate(db, site, date?)     "I updated my Naukri / LinkedIn profile today"
 *   profileFreshness(db, today?)             days since each update and whether a reminder is due (for the Today page)
 */
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { now as nowIso } from "./db";
import type { JsonModel } from "./engines/claude-code";
import { makeFlag, numbersIn, ruleCheck, type ClaimFlag } from "./claims";
import { assertClaudeBudget, loggedCall } from "./claude-calls";
import { addDays, daysBetween, isoDate } from "./network";
import type { Profile } from "./types";

/* ---------- The pack ---------- */

export interface PackLine { text: string; sourceIds: string[] }
export interface ProfilePack {
  createdAt: string;
  model: string;
  /** LinkedIn headline options. */
  headlines: PackLine[];
  /** LinkedIn About / Naukri profile summary. */
  about: PackLine;
  /** Ordered for recruiter search: the first ones carry the most weight. */
  skills: string[];
  /** Naukri "Resume headline". */
  resumeHeadline: PackLine;
  /** Naukri "Key skills". */
  keySkills: string[];
  /** Bullets for the current role. */
  roleId: string;
  roleLabel: string;
  roleBullets: PackLine[];
  flags: ClaimFlag[];
  /** Skills the model suggested that are not in the profile's skills list (dropped by the code). Absent in packs stored before this existed. */
  droppedSkills?: string[];
}

/** Lower-case letters and digits, keeping + and # so "C++" and "C#" stay distinct from "C". */
export function skillKey(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, "");
}

/**
 * The model only selects and orders skills. Keeps those that match the profile's own list (case- and
 * punctuation-insensitive, returned in the profile's spelling, no duplicates) and reports the rest.
 */
export function filterSkills(profile: Profile, suggested: string[]): { kept: string[]; dropped: string[] } {
  const own = new Map<string, string>();
  for (const s of profile.skills) { const k = skillKey(s); if (k && !own.has(k)) own.set(k, s.trim()); }
  const kept: string[] = [], dropped: string[] = [], seen = new Set<string>();
  for (const raw of suggested) {
    const k = skillKey(raw);
    if (!k) continue;
    const mine = own.get(k);
    if (mine) { if (!seen.has(k)) { seen.add(k); kept.push(mine); } }
    else if (!dropped.some((d) => skillKey(d) === k)) dropped.push(raw.trim());
  }
  return { kept, dropped };
}

export const LIMITS = { linkedinHeadline: 220, naukriHeadline: 250, about: 2600, keySkills: 25 } as const;

const Line = z.object({ text: z.string(), achievementIds: z.array(z.string()) });
const PackSchema = z.object({
  headlines: z.array(Line).min(1),
  about: Line,
  skills: z.array(z.string()).min(1),
  resumeHeadline: Line,
  keySkills: z.array(z.string()).optional(),
  roleBullets: z.array(Line),
});

const lineSchema = { type: "object", properties: { text: { type: "string" }, achievementIds: { type: "array", items: { type: "string" } } }, required: ["text", "achievementIds"], additionalProperties: false } as const;
export const PACK_JSON_SCHEMA = {
  type: "object",
  properties: {
    headlines: { type: "array", items: lineSchema },
    about: lineSchema,
    skills: { type: "array", items: { type: "string" } },
    resumeHeadline: lineSchema,
    roleBullets: { type: "array", items: lineSchema },
  },
  required: ["headlines", "about", "skills", "resumeHeadline", "roleBullets"],
  additionalProperties: false,
} as const;

export const PACK_SYSTEM = [
  "You write profile text a job-seeker in India will paste into their own Naukri and LinkedIn profiles so recruiters find them in search.",
  "Use only facts in the profile you are given. Never invent or compute a number, tool, scope, seniority, team size or outcome; copy figures exactly as written in the achievements. Do not write a number of years of experience.",
  "Every line cites the achievement ids it draws on. For facts that come from the profile's own headline, roles or skills rather than an achievement, cite \"profile:headline\", \"profile:roles\" or \"profile:skills\".",
  "Recruiters search by job title, skills and city: put the target job titles and the strongest skills early, in plain words, no buzzwords or taglines.",
  "Produce: 3 LinkedIn headline options (under 220 characters each, different angles); an About summary of 120 to 200 words in first person, no filler; a skills list: choose and order up to 20 items from the profile's SKILLS list, strongest and most searched first, spelled exactly as in SKILLS (the app discards anything that isn't in SKILLS, even a synonym, so do not add any); a Naukri resume headline (under 250 characters); and 3 to 5 bullets for the current role, each from one or two achievements.",
  "Reply with JSON only, matching the schema.",
].join("\n");

/** The role shown as current: the one with no end date, else the first listed. */
export function currentRole(profile: Profile) {
  return profile.roles.find((r) => !r.end) ?? profile.roles[0] ?? null;
}

function buildPackPrompt(profile: Profile, role: ReturnType<typeof currentRole>): string {
  const home = profile.mobility?.homeMarket;
  return [
    `NAME: ${profile.name}`,
    `PROFILE HEADLINE: ${profile.headline}`,
    `PROFILE SUMMARY: ${profile.summary}`,
    `TARGET TITLES (keywords): ${profile.includeTitleKeywords.join(", ")}`,
    profile.tracks.length ? `TRACKS: ${profile.tracks.map((t) => `${t.name} [${t.titleKeywords.join(", ")}]`).join("; ")}` : "",
    `PREFERRED LOCATIONS: ${profile.locations.join(", ") || "(none given)"}`,
    home?.totalExperienceYears !== undefined ? `TOTAL EXPERIENCE (years, you may state it): ${home.totalExperienceYears}` : "",
    "",
    "ROLES:",
    ...profile.roles.map((r) => `- ${r.id}: ${r.title} at ${r.company}, ${r.start} to ${r.end ?? "present"}`),
    "",
    "ACHIEVEMENTS (cite by id):",
    ...profile.achievements.map((a) => `- ${a.id}${a.roleId ? ` (role ${a.roleId})` : ""}: ${a.text}${a.metric ? ` (${a.metric})` : ""}`),
    "",
    `SKILLS: ${profile.skills.join(", ")}`,
    "",
    `CURRENT ROLE for the bullets: ${role ? `${role.id}: ${role.title} at ${role.company}` : "(none)"}`,
  ].filter((l) => l !== "").join("\n");
}

/** Text of the sources a line cites, for number checks. "profile:" cites allow anything in the profile. */
function sourceText(profile: Profile, ids: string[]): string {
  return ids.map((id) => {
    if (id.startsWith("profile:")) return JSON.stringify({ headline: profile.headline, roles: profile.roles, skills: profile.skills, summary: profile.summary, mobility: profile.mobility });
    const a = profile.achievements.find((x) => x.id === id);
    return a ? `${a.text} ${a.metric ?? ""}` : "";
  }).join(" ");
}

function checkLine(profile: Profile, target: string, line: PackLine, flags: ClaimFlag[]): void {
  const flag = (sev: ClaimFlag["severity"], msg: string) => flags.push(makeFlag(target, sev, msg, "rule"));
  const known = (id: string) => /^profile:(headline|roles|skills|summary)$/.test(id) || profile.achievements.some((a) => a.id === id);
  if (line.sourceIds.length === 0) flag("error", "It doesn't cite where it comes from.");
  const unknown = line.sourceIds.filter((id) => !known(id));
  if (unknown.length) flag("error", `It cites ${unknown.join(", ")}, which isn't in your profile.`);
  const allowed = new Set(numbersIn(sourceText(profile, line.sourceIds)));
  for (const n of numbersIn(line.text)) if (!allowed.has(n)) flag("error", `"${n}" isn't in the achievements it cites.`);
}

/** Free, deterministic checks on a whole pack: every line cited, no number outside its sources, skills only from the profile, site length limits. */
export function checkPack(profile: Profile, p: Omit<ProfilePack, "flags">): ClaimFlag[] {
  const flags: ClaimFlag[] = [];
  p.headlines.forEach((h, i) => {
    checkLine(profile, `headline:${i}`, h, flags);
    if (h.text.length > LIMITS.linkedinHeadline) flags.push(makeFlag(`headline:${i}`, "error", `${h.text.length} characters; LinkedIn headlines stop at ${LIMITS.linkedinHeadline}.`, "rule"));
  });
  checkLine(profile, "about", p.about, flags);
  if (p.about.text.length > LIMITS.about) flags.push(makeFlag("about", "error", `${p.about.text.length} characters; LinkedIn's About stops at ${LIMITS.about}.`, "rule"));
  checkLine(profile, "resumeHeadline", p.resumeHeadline, flags);
  if (p.resumeHeadline.text.length > LIMITS.naukriHeadline) flags.push(makeFlag("resumeHeadline", "error", `${p.resumeHeadline.text.length} characters; Naukri's resume headline stops at ${LIMITS.naukriHeadline}.`, "rule"));

  // Bullets: the existing rule check (cited achievements exist, numbers match them).
  const roleFlags = ruleCheck(
    profile,
    { headline: "", summary: "", roles: [{ roleId: p.roleId, bullets: p.roleBullets.map((b) => ({ text: b.text, achievementIds: b.sourceIds })) }], skills: [] },
    [], "",
  );
  for (const f of roleFlags) {
    const m = /^bullet:[^:]+:(\d+)$/.exec(f.target);
    if (m) flags.push({ ...f, target: `bullet:${m[1]}` });
  }

  // Skills: only from the profile's skills list. (generateProfilePack already drops the others; this guards stored or hand-built packs.)
  const have = new Set(profile.skills.map(skillKey));
  const supported = (s: string) => have.has(skillKey(s));
  for (const [target, list] of [["skills", p.skills], ["keySkills", p.keySkills]] as const) {
    const bad = list.filter((s) => !supported(s));
    if (bad.length) flags.push(makeFlag(target, "error", `Not in your skills list: ${bad.join(", ")}.`, "rule"));
  }
  if (p.keySkills.length > LIMITS.keySkills) flags.push(makeFlag("keySkills", "warning", `${p.keySkills.length} key skills; Naukri works best with about 20.`, "rule"));
  return flags;
}

export function packHasErrors(flags: ClaimFlag[], target?: string): boolean {
  return flags.some((f) => f.severity === "error" && (target === undefined || f.target === target || f.target.startsWith(`${target}:`)));
}

export interface PackDeps { model: JsonModel; dailyCap?: number; modelName?: string }

/** One Claude call for the whole pack. Counted against the daily cap, logged, checked, stored. */
export async function generateProfilePack(db: DatabaseSync, profile: Profile, deps: PackDeps): Promise<ProfilePack> {
  if (profile.achievements.length === 0) throw new Error("Add achievements to your profile first: the pack can only use facts from them.");
  assertClaudeBudget(db, 1, deps.dailyCap);
  const role = currentRole(profile);
  const modelName = deps.modelName ?? process.env.CLAUDE_PACK_MODEL ?? "sonnet";
  const parsed = await loggedCall(db, modelName, "profile_pack", async () =>
    PackSchema.parse(await deps.model.runJson({ system: PACK_SYSTEM, prompt: buildPackPrompt(profile, role), schema: PACK_JSON_SCHEMA, model: modelName, timeoutMs: 300_000 })));
  const line = (l: z.infer<typeof Line>): PackLine => ({ text: l.text.trim(), sourceIds: l.achievementIds });
  const skills = filterSkills(profile, parsed.skills);
  for (const d of filterSkills(profile, parsed.keySkills ?? []).dropped) if (!skills.dropped.some((x) => skillKey(x) === skillKey(d))) skills.dropped.push(d);
  const body: Omit<ProfilePack, "flags"> = {
    createdAt: nowIso(),
    model: modelName,
    headlines: parsed.headlines.map(line),
    about: line(parsed.about),
    skills: skills.kept,
    resumeHeadline: line(parsed.resumeHeadline),
    keySkills: skills.kept.slice(0, 20),
    roleId: role?.id ?? "",
    roleLabel: role ? `${role.title} at ${role.company}` : "",
    roleBullets: parsed.roleBullets.map(line),
  };
  const flags = checkPack(profile, body);
  if (skills.kept.length === 0) {
    for (const t of ["skills", "keySkills"]) flags.push(makeFlag(t, "error", "None of the suggested skills are in your profile's skills list, so there is nothing to show. Add your skills to your profile, then regenerate.", "rule"));
  }
  const pack: ProfilePack = { ...body, flags, ...(skills.dropped.length ? { droppedSkills: skills.dropped } : {}) };
  db.prepare("INSERT INTO profile_packs (pack, model, created_at) VALUES (?, ?, ?)").run(JSON.stringify(pack), modelName, pack.createdAt);
  return pack;
}

export function latestPack(db: DatabaseSync): ProfilePack | null {
  const r = db.prepare("SELECT pack FROM profile_packs ORDER BY id DESC LIMIT 1").get() as { pack: string } | undefined;
  return r ? (JSON.parse(r.pack) as ProfilePack) : null;
}

/* ---------- Checklist ---------- */

export interface ChecklistItem { key: string; label: string; where: string; why: string }

/** What Indian recruiters filter on. Search tools on Naukri and LinkedIn Recruiter let them narrow a pool by these fields before reading anyone. */
export const CHECKLIST: ChecklistItem[] = [
  { key: "notice", label: "Notice period is set", where: "Naukri and LinkedIn", why: "Recruiters in India filter by notice period first: a company that needs someone in 30 days never sees a profile with it blank or showing 90 days. State the real figure, and mention if it's negotiable." },
  { key: "ctc", label: "Current and expected CTC are filled in", where: "Naukri", why: "Salary band is a search filter. A blank field drops you out of every search with a band, and a band far from the role's budget gets you filtered out before a human reads anything." },
  { key: "locations", label: "Preferred locations are listed", where: "Naukri and LinkedIn", why: "Recruiters search by city. Add every city you'd accept, not just where you live, or you won't appear for roles in the others." },
  { key: "experience", label: "Total experience matches your CV", where: "Naukri", why: "Experience in years is a hard filter (for example 8 to 12). If it's missing or off, you fall outside the range a recruiter typed." },
  { key: "open_to_work", label: "\"Open to work\" is on, visible to recruiters only", where: "LinkedIn", why: "The recruiters-only setting tells recruiters who search that you're reachable, without a public green banner your current employer's colleagues can see." },
  { key: "photo", label: "Profile photo added", where: "Naukri and LinkedIn", why: "Recruiters skip photo-less profiles in a long list, and LinkedIn ranks complete profiles higher in its search." },
  { key: "title", label: "Current title matches the roles you want", where: "Naukri and LinkedIn", why: "Recruiters search by job title. If your title says \"Manager\" and the role is \"Product Manager\", you won't match the search. Use the standard market title (you can add your internal title in brackets)." },
  { key: "resume", label: "Latest resume uploaded", where: "Naukri", why: "Naukri searches the resume text itself, and recruiters download it. An old file means old keywords." },
];

export function checklistState(db: DatabaseSync): { item: ChecklistItem; doneOn: string | null }[] {
  const rows = db.prepare("SELECT key, done_on FROM profile_checklist").all() as { key: string; done_on: string }[];
  const done = new Map(rows.map((r) => [r.key, r.done_on]));
  return CHECKLIST.map((item) => ({ item, doneOn: done.get(item.key) ?? null }));
}

export function setChecklistItem(db: DatabaseSync, key: string, done: boolean, today: string = isoDate()): void {
  if (!CHECKLIST.some((c) => c.key === key)) throw new Error(`Unknown checklist item "${key}"`);
  if (done) db.prepare("INSERT INTO profile_checklist (key, done_on) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET done_on = excluded.done_on").run(key, today);
  else db.prepare("DELETE FROM profile_checklist WHERE key = ?").run(key);
}

/* ---------- Freshness ---------- */

export const SITES = ["naukri", "linkedin"] as const;
export type Site = (typeof SITES)[number];
export const SITE_LABEL: Record<Site, string> = { naukri: "Naukri", linkedin: "LinkedIn" };
/** A genuine update every 2 to 4 weeks is what counts, so the reminder starts after 28 days. */
export const STALE_AFTER_DAYS = 28;

export function recordProfileUpdate(db: DatabaseSync, site: Site, date: string = isoDate()): void {
  if (!SITES.includes(site)) throw new Error(`Unknown site "${site}"`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Use a date like 2026-12-01.");
  if (date > isoDate(new Date(Date.now() + 86_400_000))) throw new Error("That date is in the future.");
  db.prepare("INSERT INTO profile_updates (site, updated_on, created_at) VALUES (?, ?, ?)").run(site, date, nowIso());
}

export interface SiteFreshness {
  site: Site;
  label: string;
  /** YYYY-MM-DD of the latest recorded update; null if none is recorded. */
  lastUpdated: string | null;
  daysSince: number | null;
  /** True once more than 28 days have passed since a recorded update. */
  overdue: boolean;
  /** The date the next update is due (28 days after the last). */
  dueOn: string | null;
}
export interface Freshness {
  sites: SiteFreshness[];
  anyOverdue: boolean;
  /** One line for a nudge on the Today page; null when nothing is overdue. */
  message: string | null;
}

export function profileFreshness(db: DatabaseSync, today: string = isoDate()): Freshness {
  const sites = SITES.map((site): SiteFreshness => {
    const r = db.prepare("SELECT MAX(updated_on) AS d FROM profile_updates WHERE site = ?").get(site) as { d: string | null };
    const daysSince = r.d ? Math.max(0, daysBetween(r.d, today)) : null;
    return { site, label: SITE_LABEL[site], lastUpdated: r.d, daysSince, overdue: daysSince !== null && daysSince > STALE_AFTER_DAYS, dueOn: r.d ? addDays(r.d, STALE_AFTER_DAYS) : null };
  });
  const over = sites.filter((s) => s.overdue);
  return {
    sites,
    anyOverdue: over.length > 0,
    message: over.length
      ? `${over.map((s) => `${s.label} (${s.daysSince} days)`).join(" and ")}: no profile update in over four weeks. A genuine update and a login keep you showing up in recruiter searches.`
      : null,
  };
}
