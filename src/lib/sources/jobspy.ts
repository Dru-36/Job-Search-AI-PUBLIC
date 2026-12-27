import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { spawnRunner, type CommandRunner } from "../engines/claude-code";
import type { JobSource, RawJob } from "../types";
import { appPath, userPath, userRoot } from "../paths";
import { writeJsonAtomic } from "../profile-store";
import { oldPythonMessage, resolvePython, SIDECAR_SCRIPT } from "./jobspy-env";
import type { JobspySearch } from "./plan";

/**
 * Portal search (LinkedIn, Indeed, Naukri; Glassdoor and Google when named in the file) through the
 * JobSpy sidecar. These jobs are fill-only: the app never auto-submits on them.
 */

export const JOBSPY_CONFIG = "config/search.json";

/** The sites the Job searches page offers. Glassdoor and Google work when written into the file by hand. */
export const PORTAL_SITES = [
  { id: "linkedin", label: "LinkedIn" },
  { id: "indeed", label: "Indeed" },
  { id: "naukri", label: "Naukri" },
] as const;

const KNOWN_SITES: Record<string, JobSource> = {
  linkedin: "linkedin", indeed: "indeed", naukri: "naukri", glassdoor: "glassdoor", google: "google",
};

export const SITE_LABEL: Record<string, string> = {
  linkedin: "LinkedIn", indeed: "Indeed", naukri: "Naukri", glassdoor: "Glassdoor", google: "Google Jobs", other: "Job portal",
};

/** Locations the Job searches page offers; any text works in the file. */
export const INDIA_LOCATIONS = ["India", "Bengaluru", "Mumbai", "Delhi NCR", "Hyderabad", "Pune", "Chennai", "Gurugram", "Noida", "Kolkata", "Ahmedabad", "Remote"] as const;

export interface JobspyRow {
  site: string | null;
  id: string | null;
  title: string | null;
  company: string | null;
  location: string | null;
  job_url: string | null;
  description: string | null;
  date_posted: string | null;
  /** The fields below are what Naukri, Indeed and LinkedIn return for India; all optional (older sidecars omit them). */
  min_amount?: number | null;
  max_amount?: number | null;
  currency?: string | null;
  interval?: string | null;
  experience_range?: string | null;
  skills?: string[] | string | null;
  company_rating?: number | null;
  company_reviews_count?: number | null;
  job_level?: string | null;
  job_function?: string | null;
  job_type?: string | null;
  is_remote?: boolean | null;
  work_from_home_type?: string | null;
  company_industry?: string | null;
  vacancy_count?: number | null;
}

/* ---------- The search file ---------- */

export function jobspyConfigured(root = userRoot()): boolean {
  return existsSync(path.join(/*turbopackIgnore: true*/ root, JOBSPY_CONFIG));
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const int = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Cleans one entry of the file. Returns null for something that isn't a search (no term). Extra fields are kept. */
export function normalizeSearch(raw: unknown): JobspySearch | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const term = str(r.term);
  if (!term) return null;
  const sites = Array.isArray(r.sites) ? [...new Set(r.sites.filter((s): s is string => typeof s === "string").map((s) => s.trim().toLowerCase()).filter(Boolean))] : [];
  return {
    ...(r as object),
    term,
    location: str(r.location) ?? "",
    sites: sites.length ? sites : ["linkedin", "indeed"],
    results: int(r.results, 20, 1, 100),
    hoursOld: int(r.hoursOld, 72, 1, 24 * 90),
    ...(str(r.countryIndeed) ? { countryIndeed: str(r.countryIndeed) } : {}),
    ...(r.enabled === false ? { enabled: false } : {}),
  } as JobspySearch;
}

function readRaw(root: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(/*turbopackIgnore: true*/ root, JOBSPY_CONFIG), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Every search in config/search.json (disabled ones included), in file order. Missing or unreadable file = none. */
export function loadSearches(root = userRoot()): JobspySearch[] {
  const list = readRaw(root).searches;
  return Array.isArray(list) ? list.map(normalizeSearch).filter((s): s is JobspySearch => s !== null) : [];
}

/** Writes the searches back, atomically, keeping any other top-level keys the file has. */
export function saveSearches(searches: JobspySearch[], root = userRoot()): void {
  const file = path.join(/*turbopackIgnore: true*/ root, JOBSPY_CONFIG);
  if (existsSync(file)) {
    try {
      JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      throw new Error(`Your saved searches file (${JOBSPY_CONFIG}) can't be read: ${(err as Error).message}`);
    }
  }
  writeJsonAtomic(file, { ...readRaw(root), searches: searches.map((s) => normalizeSearch(s)).filter((s) => s !== null) });
}

export const isEnabled = (s: JobspySearch) => s.enabled !== false;

/* ---------- Mapping rows ---------- */

export function siteOf(site: string | null | undefined): JobSource {
  return KNOWN_SITES[(site ?? "").toLowerCase()] ?? "other";
}

const fmtNum = (n: number, locale = "en-US") => n.toLocaleString(locale);

/** "₹15–25 LPA" for yearly rupee pay (how Indian jobs are quoted); otherwise "USD 90,000–120,000 per year". */
export function formatSalary(r: Pick<JobspyRow, "min_amount" | "max_amount" | "currency" | "interval">): string | null {
  const lo = r.min_amount ?? null;
  const hi = r.max_amount ?? null;
  if (lo === null && hi === null) return null;
  const cur = (r.currency ?? "").toUpperCase();
  const interval = (r.interval ?? "").toLowerCase();
  if (cur === "INR" && interval === "yearly") {
    const lpa = (n: number) => String(Math.round((n / 100000) * 10) / 10);
    return lo !== null && hi !== null && lo !== hi ? `₹${lpa(lo)}–${lpa(hi)} LPA` : `₹${lpa((lo ?? hi)!)} LPA`;
  }
  const loc = cur === "INR" ? "en-IN" : "en-US";
  const money = lo !== null && hi !== null && lo !== hi ? `${fmtNum(lo, loc)}–${fmtNum(hi, loc)}` : fmtNum((lo ?? hi)!, loc);
  const per: Record<string, string> = { yearly: "year", monthly: "month", weekly: "week", daily: "day", hourly: "hour" };
  return `${cur ? `${cur} ` : ""}${money}${per[interval] ? ` per ${per[interval]}` : ""}`;
}

/** The one structured line the scorer sees at the top of a portal job's description. Null when there is nothing to say. */
export function portalDetails(r: JobspyRow): string | null {
  const parts: string[] = [];
  const salary = formatSalary(r);
  if (salary) parts.push(`Salary: ${salary}`);
  if (r.experience_range) parts.push(`Experience: ${r.experience_range}`);
  if (r.job_level) parts.push(`Level: ${r.job_level}`);
  if (r.job_type) parts.push(`Type: ${r.job_type}`);
  if (r.work_from_home_type) parts.push(`Work mode: ${r.work_from_home_type}`);
  else if (r.is_remote) parts.push("Work mode: Remote");
  const skills = Array.isArray(r.skills) ? r.skills : typeof r.skills === "string" ? r.skills.split(",") : [];
  const list = skills.map((s) => s.trim()).filter(Boolean).slice(0, 15);
  if (list.length) parts.push(`Skills: ${list.join(", ")}`);
  if (r.company_rating) parts.push(`Company rating: ${r.company_rating}/5${r.company_reviews_count ? ` (${fmtNum(r.company_reviews_count)} reviews)` : ""}`);
  if (r.company_industry) parts.push(`Industry: ${r.company_industry}`);
  if (r.job_function) parts.push(`Function: ${r.job_function}`);
  return parts.length ? `Portal details: ${parts.join(" | ")}` : null;
}

export function mapJobspyRows(rows: JobspyRow[]): RawJob[] {
  return rows
    .filter((r) => r.title && r.company && r.job_url)
    .map((r) => {
      const site = siteOf(r.site);
      const ext = r.id ?? createHash("sha1").update(r.job_url!).digest("hex").slice(0, 16);
      const details = portalDetails(r);
      const body = (r.description ?? "").trim();
      return {
        id: `${site}:jobspy:${ext}`,
        company: r.company!,
        ats: site,
        title: r.title!,
        location: r.location ?? "",
        url: r.job_url!,
        description: details ? (body ? `${details}\n\n${body}` : details) : body,
        postedAt: r.date_posted,
      };
    });
}

/* ---------- Duplicates across portals ---------- */

const CITY_ALIAS: Record<string, string> = {
  bangalore: "bengaluru", gurgaon: "gurugram", bombay: "mumbai", madras: "chennai", calcutta: "kolkata",
  "new delhi": "delhi", "delhi ncr": "delhi", "ncr": "delhi", "greater noida": "noida",
};
const COMPANY_NOISE = /\b(private|pvt|limited|ltd|llp|inc|incorporated|llc|corp|corporation|technologies|technology|india|software|solutions)\b\.?/g;

export const normCompany = (c: string) => c.toLowerCase().replace(/[.,()]/g, " ").replace(COMPANY_NOISE, " ").replace(/\s+/g, " ").trim();
export const normTitle = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

/** The city of a location ("Bengaluru, Karnataka, India" -> "bengaluru"); "" when it names no city (India, Remote, empty). */
export function cityKey(location: string): string {
  const first = location.toLowerCase().replace(/\b(hybrid|remote|onsite|on-site|work from home|wfh)\b/g, " ").split(/[,/|;-]/).map((s) => s.trim()).find(Boolean) ?? "";
  const city = CITY_ALIAS[first] ?? first;
  return city === "india" || city === "anywhere" ? "" : city;
}

/**
 * The same job already stored from another source (or another portal): same company and title, still open,
 * and the same city (a missing city on either side counts as a match, so "India" and "Remote" don't hide it
 * but two different cities never merge).
 */
export function isPortalDuplicate(db: DatabaseSync, job: Pick<RawJob, "id" | "company" | "title" | "location">): boolean {
  const rows = db
    .prepare("SELECT company, location FROM jobs WHERE lower(trim(title)) = ? AND id != ? AND closed_at IS NULL")
    .all(normTitle(job.title), job.id) as { company: string; location: string }[];
  const company = normCompany(job.company);
  const city = cityKey(job.location);
  return rows.some((r) => {
    if (normCompany(r.company) !== company) return false;
    const other = cityKey(r.location ?? "");
    return !city || !other || city === other;
  });
}

/* ---------- Running the sidecar ---------- */

const SITE_TIMEOUT_MS = 420_000;

/** The sidecar's one-line error (it prints JSON on stderr), or the last line of whatever it said. */
function sidecarMessage(stderr: string, fallback: string): string {
  const line = stderr.trim().split("\n").pop() ?? "";
  try {
    const j = JSON.parse(line) as { error?: string };
    if (j.error) return j.error;
  } catch {
    /* plain text */
  }
  return line || fallback;
}

/** Thrown when the add-on itself is missing or broken: no search can run, so don't try the rest. */
export class SidecarUnavailable extends Error {}

export interface SiteFetch {
  rows: JobspyRow[];
  /** What the site reported (rate limit, block, timeout); rows may still hold part of a result. */
  error: string | null;
  warnings: string[];
}

/** One search on one site, through the sidecar. The search is identified by its position in config/search.json. */
export async function fetchSearchSite(
  index: number, site: string, runner: CommandRunner = spawnRunner, python = resolvePython(),
): Promise<SiteFetch> {
  let res;
  try {
    res = await runner(python, [appPath(SIDECAR_SCRIPT), userPath(JOBSPY_CONFIG), "--only", String(index), "--site", site], "", SITE_TIMEOUT_MS);
  } catch (err) {
    const msg = (err as Error).message;
    if (/ENOENT/.test(msg)) throw new SidecarUnavailable("Python was not found. Open Job searches and press Install.");
    return { rows: [], error: msg, warnings: [] };
  }
  // A Python older than 3.10 can't hold the add-on; say that, not the generic "not installed". (Probed with the real runner, not the injected one.)
  if (res.code !== 0) {
    const old = await oldPythonMessage(python).catch(() => null);
    if (old) throw new SidecarUnavailable(old);
  }
  if (res.code === 2) throw new SidecarUnavailable(sidecarMessage(res.stderr, "python-jobspy is not installed."));
  if (res.code !== 0) return { rows: [], error: sidecarMessage(res.stderr, `the search exited with ${res.code}`), warnings: [] };
  try {
    const out = JSON.parse(res.stdout) as { rows?: JobspyRow[]; error?: string | null; warnings?: string[] };
    return { rows: out.rows ?? [], error: out.error ?? null, warnings: out.warnings ?? [] };
  } catch {
    return { rows: [], error: "The search returned something unreadable.", warnings: [] };
  }
}

/** Runs every search in the file in one go (older entry point; the CLI and tests use it). Throws when the sidecar fails. */
export async function fetchJobspy(runner: CommandRunner = spawnRunner, python = resolvePython()): Promise<RawJob[]> {
  const res = await runner(python, [appPath(SIDECAR_SCRIPT), userPath(JOBSPY_CONFIG)], "", 600_000);
  if (res.code !== 0) throw new Error(sidecarMessage(res.stderr, `jobspy exited with ${res.code}`));
  return mapJobspyRows(JSON.parse(res.stdout) as JobspyRow[]);
}
