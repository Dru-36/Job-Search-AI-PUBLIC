import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { z } from "zod";
import { CompaniesSchema, ProfileSchema } from "./profile";
import { PERSONAL_FILES, userPath } from "./paths";
import { sourcesOn } from "./sources/turn-on";
import type { Company, Profile } from "./types";

/**
 * Writing your profile and watch list from the app, and working out how far setup has got.
 * Everything here reads and writes under userRoot() only.
 */

/* ---------- Files ---------- */

/** The CV import's draft, kept until the targeting step makes it a valid profile. */
export const DRAFT_FILE = "profile/profile.draft.json";
/** Which setup steps you chose to skip or have finished (things the profile itself can't say). */
export const SETUP_STATE_FILE = "config/setup.json";

/**
 * Writes JSON so a crash never leaves a half-written file: write a temp file next to the target,
 * then rename over it. The previous version is kept as `<file>.bak` (one generation).
 */
export function writeJsonAtomic(file: string, data: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  if (existsSync(file)) copyFileSync(file, `${file}.bak`);
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

/* ---------- Validation with human messages ---------- */

export interface FieldError {
  /** Dotted path into the object, e.g. "achievements.3.roleId" ("" for the whole thing). Forms match on it. */
  path: string;
  /** Where it is, in words: "Achievement a7 › Role". */
  where: string;
  /** What's wrong, in words. */
  message: string;
}

export type SaveResult<T> = { ok: true; value: T; file: string } | { ok: false; errors: FieldError[] };

const FIELD_LABEL: Record<string, string> = {
  name: "Name",
  contact: "Contact",
  firstName: "First name",
  lastName: "Last name",
  email: "Email",
  phone: "Phone",
  location: "Location",
  linkedin: "LinkedIn",
  website: "Website",
  github: "GitHub",
  headline: "Headline",
  summary: "Summary",
  roles: "Roles",
  company: "Company",
  title: "Job title",
  start: "Start date",
  end: "End date",
  achievements: "Achievements bank",
  roleId: "Role",
  text: "Text",
  metric: "Metric",
  id: "ID",
  skills: "Skills",
  education: "Education",
  school: "School",
  degree: "Degree",
  year: "Year",
  languages: "Languages",
  language: "Language",
  level: "Level",
  standardAnswers: "Standard answers",
  includeTitleKeywords: "Job-title keywords",
  excludeTitleKeywords: "Excluded title keywords",
  locations: "Locations",
  remoteOk: "Remote OK",
  mustHaves: "Must-haves",
  dealbreakers: "Dealbreakers",
  tracks: "CV tracks",
  titleKeywords: "Title keywords",
  leadAchievementIds: "Lead achievements",
  mobility: "Where you can work",
  homeCountry: "Home country",
  targets: "Target countries",
  country: "Country",
  mode: "How",
  priority: "Priority",
  remoteFromHome: "Remote from home",
  answersByCountry: "Answers by country",
};

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** "Role 2 (Acme) › Start date" from ["roles", 1, "start"], using the input to name things. */
export function describePath(p: readonly PropertyKey[], input: unknown): string {
  const parts: string[] = [];
  let node: unknown = input;
  for (let i = 0; i < p.length; i++) {
    const key = p[i];
    const parent = p[i - 1];
    if (typeof key === "number") {
      const item = asObj(asArr(node)[key]);
      if (parent === "roles") parts.push(`Role ${key + 1}${str(item.company) ? ` (${str(item.company)})` : ""}`);
      else if (parent === "achievements") parts.push(`Achievement ${str(item.id) || key + 1}`);
      else if (parent === "tracks") parts.push(`CV track "${str(item.name) || str(item.id) || key + 1}"`);
      else if (parent === "education") parts.push(`Education ${key + 1}`);
      else if (parent === "languages") parts.push(`Language ${key + 1}`);
      else if (parent === "targets") parts.push(`Target country ${key + 1}${str(item.country) ? ` (${str(item.country)})` : ""}`);
      else if (parts.length) parts[parts.length - 1] = `${parts[parts.length - 1]} ${key + 1}`;
      else parts.push(`Item ${key + 1}`);
      node = asArr(node)[key];
      continue;
    }
    const k = String(key);
    // Array containers are named by their items; skip their own label when an index follows.
    if (typeof p[i + 1] !== "number" || ["skills", "includeTitleKeywords", "excludeTitleKeywords", "locations", "mustHaves", "dealbreakers", "titleKeywords", "leadAchievementIds"].includes(k)) {
      parts.push(parent === "standardAnswers" || (p[i - 2] === "answersByCountry") ? `"${k.replace(/_/g, " ")}"` : (FIELD_LABEL[k] ?? k));
    }
    node = asObj(node)[k];
  }
  return parts.join(" › ") || "Profile";
}

function zodMessage(issue: z.core.$ZodIssue): string {
  const i = issue as z.core.$ZodIssue & { input?: unknown; minimum?: number | bigint; maximum?: number | bigint; origin?: string; exact?: boolean; values?: unknown[] };
  switch (i.code) {
    case "invalid_type":
      return i.input === undefined ? "is required" : `should be ${i.expected === "string" ? "text" : i.expected}`;
    case "too_small":
      if (i.origin === "array") return Number(i.minimum) === 1 ? "needs at least one entry" : `needs at least ${i.minimum} entries`;
      if (i.origin === "string") return i.exact ? `must be exactly ${i.minimum} characters` : "can't be empty";
      return `must be at least ${i.minimum}`;
    case "too_big":
      if (i.origin === "string") return i.exact ? `must be exactly ${i.maximum} characters` : `must be at most ${i.maximum} characters`;
      return `must be at most ${i.maximum}`;
    case "invalid_value":
      return `must be one of: ${(i.values ?? []).join(", ")}`;
    default:
      return i.message;
  }
}

/** Turns zod issues into field errors. Custom whole-object issues are dropped: crossChecks() words them better. */
export function humanizeIssues(issues: readonly z.core.$ZodIssue[], input: unknown): FieldError[] {
  return issues
    .filter((i) => !(i.code === "custom" && i.path.length === 0))
    .map((i) => {
      const where = describePath(i.path, input);
      let message = zodMessage(i);
      const last = i.path[i.path.length - 1];
      if ((last === "homeCountry" || last === "country") && (i.code === "too_small" || i.code === "too_big")) {
        message = "must be a two-letter country code, such as IN or SG";
      }
      return { path: i.path.map(String).join("."), where, message };
    });
}

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The rules zod can't word well: references between roles, achievements and tracks; dates; empty text. */
export function crossChecks(input: unknown, opts: { draft?: boolean } = {}): FieldError[] {
  const p = asObj(input);
  const errors: FieldError[] = [];
  const add = (pathParts: (string | number)[], message: string, where?: string) =>
    errors.push({ path: pathParts.join("."), where: where ?? describePath(pathParts, input), message });

  if (!str(p.name).trim()) add(["name"], "Your name is required");

  const roles = asArr(p.roles).map(asObj);
  const roleIds = new Set<string>();
  roles.forEach((r, i) => {
    const id = str(r.id);
    if (!id) add(["roles", i, "id"], "is missing an ID");
    else if (roleIds.has(id)) add(["roles", i, "id"], `uses the ID "${id}" twice`);
    roleIds.add(id);
    if (!str(r.company).trim()) add(["roles", i, "company"], "Company can't be empty", `Role ${i + 1}`);
    if (!str(r.title).trim()) add(["roles", i, "title"], "Job title can't be empty", `Role ${i + 1}${str(r.company) ? ` (${str(r.company)})` : ""}`);
    if (typeof r.start === "string" && !YM.test(r.start)) add(["roles", i, "start"], "must be year and month, like 2023-04");
    if (typeof r.end === "string" && r.end !== "" && !YM.test(r.end)) add(["roles", i, "end"], "must be year and month, like 2023-04, or empty if you still work there");
    if (typeof r.start === "string" && typeof r.end === "string" && YM.test(r.start) && YM.test(r.end) && r.end < r.start) {
      add(["roles", i, "end"], "is before the start date");
    }
  });

  const achievements = asArr(p.achievements).map(asObj);
  const achIds = new Set<string>();
  achievements.forEach((a, i) => {
    const id = str(a.id);
    if (!id) add(["achievements", i, "id"], "is missing an ID");
    else if (achIds.has(id)) add(["achievements", i, "id"], `uses the ID "${id}" twice`);
    achIds.add(id);
    if (!str(a.text).trim()) add(["achievements", i, "text"], `Achievement ${id || i + 1} has no text`, `Achievement ${id || i + 1}`);
    const roleId = str(a.roleId);
    if (roleId && !roleIds.has(roleId)) {
      add(["achievements", i, "roleId"], `Achievement ${id || i + 1} points to a role that doesn't exist`, `Achievement ${id || i + 1}`);
    }
  });

  const trackIds = new Set<string>();
  asArr(p.tracks).map(asObj).forEach((t, i) => {
    const id = str(t.id);
    const label = `CV track "${str(t.name) || id || i + 1}"`;
    if (!id) add(["tracks", i, "id"], "is missing an ID", label);
    else if (trackIds.has(id)) add(["tracks", i, "id"], `uses the ID "${id}" twice`, label);
    trackIds.add(id);
    if (!str(t.name).trim()) add(["tracks", i, "name"], "needs a name", label);
    asArr(t.leadAchievementIds).forEach((aid, j) => {
      if (!achIds.has(str(aid))) add(["tracks", i, "leadAchievementIds", j], `leads with achievement ${str(aid)}, which isn't in the bank`, label);
    });
  });

  if (!opts.draft && asArr(p.includeTitleKeywords).filter((k) => str(k).trim()).length === 0) {
    add(["includeTitleKeywords"], "Add at least one job-title keyword, such as \"product manager\"", "Job-title keywords");
  }

  const mobility = p.mobility === undefined ? null : asObj(p.mobility);
  if (mobility) {
    const seen = new Set<string>();
    asArr(mobility.targets).map(asObj).forEach((t, i) => {
      const c = str(t.country).toUpperCase();
      if (c && c === str(mobility.homeCountry).toUpperCase()) add(["mobility", "targets", i, "country"], "is your home country; you don't need it as a target");
      else if (c && seen.has(c)) add(["mobility", "targets", i, "country"], `${c} is listed twice`);
      seen.add(c);
    });
  }
  return errors;
}

/** Drops blank list entries and trims text, so a form's empty rows never fail validation. */
export function tidyProfile(input: unknown): unknown {
  const p = { ...asObj(input) };
  const list = (v: unknown) => asArr(v).map((s) => str(s).trim()).filter(Boolean);
  for (const k of ["skills", "includeTitleKeywords", "excludeTitleKeywords", "locations", "mustHaves", "dealbreakers"]) {
    if (k in p) p[k] = list(p[k]);
  }
  if (Array.isArray(p.tracks)) {
    p.tracks = p.tracks.map((t) => ({ ...asObj(t), titleKeywords: list(asObj(t).titleKeywords), skills: list(asObj(t).skills) }));
  }
  if (Array.isArray(p.roles)) {
    p.roles = p.roles.map((r) => {
      const role = { ...asObj(r) };
      if (role.end === "" || role.end === undefined) role.end = null;
      if (role.location === "") delete role.location;
      return role;
    });
  }
  if (Array.isArray(p.achievements)) {
    p.achievements = p.achievements.map((a) => {
      const ach = { ...asObj(a) };
      if (!str(ach.roleId)) delete ach.roleId;
      if (!str(ach.metric).trim()) delete ach.metric;
      return ach;
    });
  }
  if (Array.isArray(p.education)) {
    p.education = p.education.map(asObj).filter((e) => str(e.school).trim() || str(e.degree).trim()).map((e) => {
      const ed = { ...e };
      if (!str(ed.year).trim()) delete ed.year;
      return ed;
    });
  }
  if (Array.isArray(p.languages)) {
    p.languages = p.languages.map(asObj).filter((l) => str(l.language).trim() || str(l.level).trim());
  }
  if (p.standardAnswers && typeof p.standardAnswers === "object") {
    p.standardAnswers = Object.fromEntries(Object.entries(asObj(p.standardAnswers)).filter(([k, v]) => k.trim() && typeof v === "string" && v.trim()));
  }
  if (p.contact && typeof p.contact === "object") {
    const c = { ...asObj(p.contact) };
    for (const k of ["linkedin", "website", "github"]) if (!str(c[k]).trim()) delete c[k];
    p.contact = c;
  }
  if (p.mobility && typeof p.mobility === "object") {
    const m = { ...asObj(p.mobility) };
    m.answersByCountry = Object.fromEntries(
      Object.entries(asObj(m.answersByCountry))
        // An empty answer would override the standard one with nothing, so it's dropped; except
        // cv_work_rights, where an empty string deliberately hides the CV's work-rights line.
        .map(([country, answers]) => [
          country,
          Object.fromEntries(Object.entries(asObj(answers)).filter(([k, v]) => typeof v === "string" && (v.trim() !== "" || k === "cv_work_rights"))),
        ])
        .filter(([, answers]) => Object.keys(answers as Obj).length > 0),
    );
    p.mobility = m;
  }
  return p;
}

/**
 * Validates a profile and words every problem for a person. `draft: true` allows an empty
 * job-title keyword list (the CV import's draft, before the targeting step).
 */
export function validateProfile(input: unknown, opts: { draft?: boolean } = {}): { ok: true; value: Profile } | { ok: false; errors: FieldError[] } {
  const tidy = tidyProfile(input);
  const errors = crossChecks(tidy, opts);
  const candidate = opts.draft && asArr(asObj(tidy).includeTitleKeywords).length === 0 ? { ...asObj(tidy), includeTitleKeywords: ["(draft)"] } : tidy;
  const parsed = ProfileSchema.safeParse(candidate);
  if (!parsed.success) {
    const seen = new Set(errors.map((e) => e.path));
    for (const e of humanizeIssues(parsed.error.issues, tidy)) if (!seen.has(e.path)) errors.push(e);
  }
  if (errors.length || !parsed.success) return { ok: false, errors };
  const value = parsed.data as Profile;
  if (candidate !== tidy) value.includeTitleKeywords = [];
  return { ok: true, value };
}

/** Saves profile/profile.json under userRoot(): validated, atomic, previous version kept as .bak. */
export function saveProfile(profile: unknown): SaveResult<Profile> {
  const v = validateProfile(profile);
  if (!v.ok) return v;
  const file = userPath(PERSONAL_FILES.profile);
  writeJsonAtomic(file, v.value);
  return { ok: true, value: v.value, file };
}

export function validateCompanies(input: unknown): { ok: true; value: Company[] } | { ok: false; errors: FieldError[] } {
  const list = asArr(input).map((c) => {
    const o = asObj(c);
    const country = str(o.country).trim();
    return { name: str(o.name).trim(), ats: o.ats, board: str(o.board).trim(), ...(country ? { country } : {}) };
  });
  const errors: FieldError[] = [];
  const seen = new Set<string>();
  list.forEach((c, i) => {
    const label = `Company ${i + 1}${c.name ? ` (${c.name})` : ""}`;
    if (!c.name) errors.push({ path: `${i}.name`, where: label, message: "needs a name" });
    if (!c.board) errors.push({ path: `${i}.board`, where: label, message: "needs a board name or token" });
    const key = `${String(c.ats)}:${c.board.toLowerCase()}`;
    if (c.board && seen.has(key)) errors.push({ path: `${i}.board`, where: label, message: "is already on your watch list" });
    seen.add(key);
  });
  const parsed = CompaniesSchema.safeParse(list);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const [i, field] = issue.path;
      const label = `Company ${Number(i) + 1}${list[Number(i)]?.name ? ` (${list[Number(i)].name})` : ""}`;
      const path = issue.path.map(String).join(".");
      if (!errors.some((e) => e.path === path)) {
        errors.push({ path, where: field ? `${label} › ${field === "ats" ? "Job system" : String(field)}` : label, message: field === "ats" ? "must be Greenhouse, Lever, Ashby, Workday or SmartRecruiters" : zodMessage(issue) });
      }
    }
  }
  if (errors.length || !parsed.success) return { ok: false, errors };
  return { ok: true, value: parsed.data };
}

/** Saves config/companies.json under userRoot(): validated, atomic, previous version kept as .bak. */
export function saveCompanies(companies: unknown): SaveResult<Company[]> {
  const v = validateCompanies(companies);
  if (!v.ok) return v;
  const file = userPath(PERSONAL_FILES.companies);
  writeJsonAtomic(file, v.value);
  return { ok: true, value: v.value, file };
}

/* ---------- Reading your own files (never the examples) ---------- */

export type OwnFile<T> = { exists: false } | { exists: true; value: T } | { exists: true; error: string; raw?: unknown };

/** Your profile.json, if it exists. Unlike loadProfile(), never falls back to the example. */
export function readOwnProfile(): OwnFile<Profile> {
  const file = userPath(PERSONAL_FILES.profile);
  if (!existsSync(file)) return { exists: false };
  let raw: unknown;
  try {
    raw = readJson(file);
  } catch (err) {
    return { exists: true, error: `profile.json isn't valid JSON (${(err as Error).message})` };
  }
  const parsed = ProfileSchema.safeParse(raw);
  if (!parsed.success) {
    const errs = [...crossChecks(raw), ...humanizeIssues(parsed.error.issues, raw)];
    return { exists: true, error: errs.map((e) => `${e.where}: ${e.message}`).join("; ") || parsed.error.message, raw };
  }
  return { exists: true, value: parsed.data as Profile };
}

/** Your companies.json, if it exists. Unlike loadCompanies(), never falls back to the example. */
export function readOwnCompanies(): OwnFile<Company[]> {
  const file = userPath(PERSONAL_FILES.companies);
  if (!existsSync(file)) return { exists: false };
  try {
    return { exists: true, value: CompaniesSchema.parse(readJson(file)) };
  } catch (err) {
    return { exists: true, error: (err as Error).message };
  }
}

/* ---------- The CV import draft ---------- */

export interface ProfileDraft {
  /** True once you've reviewed contact, roles and the achievements bank. */
  confirmed: boolean;
  /** Where it came from: an imported CV (file name) or typed by hand. */
  source: string;
  createdAt: string;
  profile: Profile;
  /** What the import wants you to check (unclear dates, removed metrics…). */
  warnings?: string[];
}

export function loadDraft(): ProfileDraft | null {
  const file = userPath(DRAFT_FILE);
  if (!existsSync(file)) return null;
  try {
    return readJson(file) as ProfileDraft;
  } catch {
    return null;
  }
}

export function saveDraft(draft: ProfileDraft): void {
  writeJsonAtomic(userPath(DRAFT_FILE), draft);
}

export function deleteDraft(): void {
  const file = userPath(DRAFT_FILE);
  rmSync(file, { force: true });
  rmSync(`${file}.bak`, { force: true });
}

/** An empty profile for typing everything by hand. Valid as a draft. */
export function blankProfile(): Profile {
  return {
    name: "",
    contact: { firstName: "", lastName: "", email: "", phone: "", location: "" },
    headline: "",
    summary: "",
    roles: [],
    achievements: [],
    skills: [],
    education: [],
    languages: [],
    standardAnswers: {},
    includeTitleKeywords: [],
    excludeTitleKeywords: [],
    locations: [],
    remoteOk: true,
    mustHaves: [],
    dealbreakers: [],
    tracks: [],
  };
}

/* ---------- Setup state ---------- */

export interface SetupState {
  /** You chose not to set up working abroad. */
  mobilitySkipped?: boolean;
  /** You've been through the standard answers step. */
  answersDone?: boolean;
  /** You've been through the watch-list step (even if you added no company). */
  companiesDone?: boolean;
  /** You've been through the "where to look" step (even if you switched nothing on). */
  sourcesDone?: boolean;
}

export function loadSetupState(): SetupState {
  const file = userPath(SETUP_STATE_FILE);
  if (!existsSync(file)) return {};
  try {
    return asObj(readJson(file)) as SetupState;
  } catch {
    return {};
  }
}

export function updateSetupState(patch: Partial<SetupState>): SetupState {
  const next = { ...loadSetupState(), ...patch };
  writeJsonAtomic(userPath(SETUP_STATE_FILE), next);
  return next;
}

/* ---------- Placeholders ---------- */

const PLACEHOLDERS = [/replace with/i, /^your name$/i, /you@example\.com/i, /^your (current|previous) company$/i, /^your university$/i, /^your degree$/i, /your-handle/i];

/** Every place the profile still holds an example placeholder, in words. Empty = none. */
export function findPlaceholders(profile: unknown): string[] {
  const found: string[] = [];
  const walk = (node: unknown, p: (string | number)[]) => {
    if (typeof node === "string") {
      if (PLACEHOLDERS.some((re) => re.test(node.trim()))) found.push(describePath(p, profile));
    } else if (Array.isArray(node)) node.forEach((v, i) => walk(v, [...p, i]));
    else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) walk(v, [...p, k]);
  };
  walk(profile, []);
  return found;
}

/* ---------- Setup status ---------- */

export type SetupStepId = "profile" | "achievements" | "targeting" | "mobility" | "answers" | "companies" | "sources" | "claude";

export interface SetupStep {
  id: SetupStepId;
  label: string;
  done: boolean;
  /** Whether setup counts as complete without it. */
  required: boolean;
  /** One line: what's there, or what's missing. */
  detail: string;
  /** Where to fix it. */
  href: string;
}

export interface SetupStatus {
  /** Every required step is done. Other pages show a "finish setup" prompt while this is false. */
  complete: boolean;
  steps: SetupStep[];
  /** The first required step that isn't done, if any. */
  next: SetupStep | null;
  profile: { exists: boolean; error: string | null; placeholders: string[] };
  /** A CV import or hand-typed draft is waiting for review or targeting. */
  draft: { exists: boolean; confirmed: boolean };
  companies: number;
  state: SetupState;
}

export interface ClaudeCheck {
  ok: boolean;
  detail: string;
}

let claudeCache: { at: number; result: ClaudeCheck } | null = null;
let inflight: Promise<ClaudeCheck> | null = null;

/** Is the Claude Code CLI reachable? Cached for 5 minutes when it is, 30 seconds when it isn't. */
export async function checkClaude(): Promise<ClaudeCheck> {
  const ttl = claudeCache?.result.ok ? 300_000 : 30_000;
  if (claudeCache && Date.now() - claudeCache.at < ttl) return claudeCache.result;
  inflight ??= (async () => {
    try {
      const { ClaudeCodeEngine } = await import("./engines/claude-code");
      const result = await new ClaudeCodeEngine().health();
      claudeCache = { at: Date.now(), result };
      return result;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** The last Claude check if it is still fresh, without running one. */
export function peekClaude(): ClaudeCheck | null {
  if (!claudeCache) return null;
  const ttl = claudeCache.result.ok ? 300_000 : 30_000;
  return Date.now() - claudeCache.at < ttl ? claudeCache.result : null;
}

export interface SetupStatusOptions {
  /**
   * How to check Claude: a function (tests pass a fake), true for the real CLI check (default),
   * "cached" to use the last result if it is fresh and otherwise start a check in the background without waiting for it
   * (the step reads "not checked" and doesn't block completion until a result exists), or false to skip it.
   * Pages that render on every navigation (the sidebar, Today) use "cached" so they never wait on the CLI.
   */
  claude?: boolean | "cached" | (() => Promise<ClaudeCheck>);
}

/**
 * Which setup steps are done, read fresh from the files under userRoot() every call.
 * Required: profile (exists, valid, no placeholders), achievements (at least one with text),
 * targeting (title keywords), mobility (set or skipped), companies (at least one), Claude.
 * Optional: standard answers.
 */
export async function getSetupStatus(opts: SetupStatusOptions = {}): Promise<SetupStatus> {
  const own = readOwnProfile();
  const profile = own.exists && "value" in own ? own.value : null;
  const error = own.exists && "error" in own ? own.error : null;
  const placeholders = profile ? findPlaceholders(profile) : [];
  const draft = loadDraft();
  const state = loadSetupState();
  const companiesFile = readOwnCompanies();
  const companies = companiesFile.exists && "value" in companiesFile ? companiesFile.value.length : 0;

  const realProfile = Boolean(profile) && placeholders.length === 0;
  const achievementsWithText = profile ? profile.achievements.filter((a) => a.text.trim() && !findPlaceholders(a.text).length).length : 0;
  const keywords = profile?.includeTitleKeywords.filter((k) => k.trim()).length ?? 0;

  const check = opts.claude ?? true;
  let claude: ClaudeCheck | null;
  if (check === false) claude = null;
  else if (check === "cached") {
    claude = peekClaude();
    if (!claude) void checkClaude().catch(() => {}); // warm the cache for the next page load
  } else claude = await (typeof check === "function" ? check() : checkClaude()).catch((err) => ({ ok: false, detail: String(err) }));

  const on = sourcesOn();
  const answersSet = profile ? ["work_authorization", "notice_period"].filter((k) => profile.standardAnswers[k]?.trim()).length : 0;

  const steps: SetupStep[] = [
    {
      id: "profile",
      label: "Your profile",
      required: true,
      done: realProfile,
      detail: error
        ? `Your profile has a problem: ${error}`
        : !own.exists
          ? draft ? "A draft is waiting for you to finish it" : "Not created yet: import your CV or type it in"
          : placeholders.length
            ? `Still has example text in ${placeholders.length} place${placeholders.length === 1 ? "" : "s"} (${placeholders.slice(0, 3).join("; ")})`
            : `${profile!.name}, ${profile!.roles.length} role${profile!.roles.length === 1 ? "" : "s"}`,
      href: own.exists ? "/profile" : "/setup",
    },
    {
      id: "achievements",
      label: "Achievements bank",
      required: true,
      done: realProfile && achievementsWithText > 0,
      detail: achievementsWithText ? `${achievementsWithText} achievement${achievementsWithText === 1 ? "" : "s"}` : "No achievements yet: tailoring can only use facts from this bank",
      href: own.exists ? "/profile?tab=experience" : "/setup",
    },
    {
      id: "targeting",
      label: "What you're looking for",
      required: true,
      done: realProfile && keywords > 0,
      detail: keywords ? `Titles with: ${profile!.includeTitleKeywords.slice(0, 4).join(", ")}${keywords > 4 ? "…" : ""}` : "No job-title keywords yet",
      href: own.exists ? "/profile?tab=targeting" : "/setup?step=targeting",
    },
    {
      id: "mobility",
      label: "Where you can work",
      required: true,
      done: Boolean(profile?.mobility) || Boolean(state.mobilitySkipped),
      detail: profile?.mobility
        ? `Home ${profile.mobility.homeCountry}${profile.mobility.targets.length ? `; targets ${profile.mobility.targets.map((t) => t.country).join(", ")}` : ""}`
        : state.mobilitySkipped ? "Skipped: no work-authorization check" : "Not decided yet",
      href: own.exists ? "/profile?tab=mobility" : "/setup?step=mobility",
    },
    {
      id: "answers",
      label: "Standard answers",
      required: false,
      done: Boolean(state.answersDone) || answersSet === 2,
      detail: profile ? `${Object.keys(profile.standardAnswers).length} answer${Object.keys(profile.standardAnswers).length === 1 ? "" : "s"}` : "Not yet",
      href: own.exists ? "/profile?tab=answers" : "/setup?step=answers",
    },
    {
      id: "companies",
      label: "Companies to watch",
      required: true,
      done: companies > 0,
      detail: companiesFile.exists && "error" in companiesFile ? `companies.json has a problem: ${companiesFile.error}` : companies ? `${companies} compan${companies === 1 ? "y" : "ies"}` : "None yet",
      href: "/companies",
    },
    {
      id: "sources",
      label: "Where to look for jobs",
      required: true,
      done: Boolean(state.sourcesDone) || on.searches + on.boards > 0,
      detail: on.searches + on.boards > 0
        ? `${on.searches} search${on.searches === 1 ? "" : "es"} on LinkedIn, Indeed and Naukri; ${on.boards} job board${on.boards === 1 ? "" : "s"}`
        : state.sourcesDone ? "Only the companies you watch" : "Only the companies you watch so far: LinkedIn, Indeed, Naukri and the remote job boards are off",
      href: "/setup?step=sources",
    },
    {
      id: "claude",
      label: "Claude Code",
      required: claude !== null,
      done: claude?.ok ?? false,
      detail: claude ? (claude.ok ? claude.detail : `Not reachable: ${claude.detail}`) : "Not checked",
      href: "/engines",
    },
  ];

  const next = steps.find((s) => s.required && !s.done) ?? null;
  return {
    complete: next === null,
    steps,
    next,
    profile: { exists: own.exists, error, placeholders },
    draft: { exists: Boolean(draft), confirmed: Boolean(draft?.confirmed) },
    companies,
    state,
  };
}
