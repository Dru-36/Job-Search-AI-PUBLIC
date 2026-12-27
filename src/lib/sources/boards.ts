import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { BoardSource, RawJob } from "../types";
import { htmlToText } from "./index";
import { userRoot } from "../paths";
import { writeJsonAtomic } from "../profile-store";

/**
 * Job boards with public feeds that cover roles abroad and remote roles open to other countries.
 * All are fill-only (you click Submit): their apply links go to each employer's own site.
 *
 * Formats were written from each board's published docs and public examples, and couldn't be
 * fetched from the build environment. Run `npm run cli -- sources check` once on your Mac:
 * it fetches every configured board and reports any field that came back empty.
 */

export const BOARDS_CONFIG = "config/boards.json";

/** Downloads a URL as text. Injected in tests. */
export type TextFetcher = (url: string) => Promise<string>;

export const defaultTextFetcher: TextFetcher = async (url) => {
  const res = await fetch(url, {
    headers: { "user-agent": "job-search-ai (personal job search)", accept: "application/json, application/rss+xml, text/xml, */*" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return res.text();
};

export const BoardConfigSchema = z.object({
  source: z.enum(["remotive", "himalayas", "remoteok", "weworkremotely", "arbeitnow", "mycareersfuture"]),
  /** Search words, where the board supports search (Remotive, Himalayas, MyCareersFuture). */
  search: z.string().optional(),
  /** Only jobs open to people living in this country, as a two-letter code, where the board can filter by it (Himalayas). */
  country: z.string().regex(/^[A-Za-z]{2}$/).optional(),
  /** Remotive category slug, e.g. "product". We Work Remotely category, e.g. "remote-product-jobs". */
  category: z.string().optional(),
  /** Pages to read, where the board pages its results (Himalayas, Arbeitnow, MyCareersFuture). */
  pages: z.number().int().min(1).max(10).default(1),
  /** Results per page where the board takes a limit. */
  limit: z.number().int().min(1).max(100).default(50),
  enabled: z.boolean().default(true),
});
export type BoardConfig = z.infer<typeof BoardConfigSchema>;

const FileSchema = z.object({ boards: z.array(BoardConfigSchema) });

export function boardsConfigured(root = userRoot()): boolean {
  return existsSync(path.join(/*turbopackIgnore: true*/ root, BOARDS_CONFIG));
}

/** Every board in the file, paused ones included, in file order. Throws when the file can't be read. */
export function loadAllBoards(root = userRoot()): BoardConfig[] {
  const file = path.join(/*turbopackIgnore: true*/ root, BOARDS_CONFIG);
  if (!existsSync(file)) return [];
  return FileSchema.parse(JSON.parse(readFileSync(file, "utf8"))).boards;
}

/** The boards that are switched on: what the morning check reads. */
export function loadBoards(root = userRoot()): BoardConfig[] {
  return loadAllBoards(root).filter((b) => b.enabled);
}

export function saveBoards(boards: BoardConfig[], root = userRoot()): void {
  writeJsonAtomic(path.join(/*turbopackIgnore: true*/ root, BOARDS_CONFIG), FileSchema.parse({ boards }));
}

export interface BoardInfo {
  source: BoardSource;
  label: string;
  /** What it's good for, shown in `sources check` and the docs. */
  covers: string;
  /** Where the feed is documented. */
  docs: string;
  /** Hosts to allow if your network blocks outbound requests. */
  hosts: string[];
}

export const BOARD_INFO: Record<BoardSource, BoardInfo> = {
  remotive: { source: "remotive", label: "Remotive", covers: "Remote jobs worldwide; each says where candidates must be based", docs: "https://github.com/remotive-com/remote-jobs-api", hosts: ["remotive.com"] },
  himalayas: { source: "himalayas", label: "Himalayas", covers: "Remote jobs with country restrictions and time zones", docs: "https://himalayas.app/jobs/api", hosts: ["himalayas.app"] },
  remoteok: { source: "remoteok", label: "Remote OK", covers: "Remote jobs, mostly tech; latest ~100", docs: "https://remoteok.com/api", hosts: ["remoteok.com"] },
  weworkremotely: { source: "weworkremotely", label: "We Work Remotely", covers: "Remote jobs by category (RSS), with a region per job", docs: "https://weworkremotely.com/remote-job-rss-feed", hosts: ["weworkremotely.com"] },
  arbeitnow: { source: "arbeitnow", label: "Arbeitnow", covers: "Jobs in Germany (many English-speaking, some with visa sponsorship)", docs: "https://www.arbeitnow.com/blog/job-board-api", hosts: ["www.arbeitnow.com"] },
  mycareersfuture: { source: "mycareersfuture", label: "MyCareersFuture", covers: "Singapore's government job portal; most SG employers post here", docs: "https://www.mycareersfuture.gov.sg", hosts: ["api.mycareersfuture.gov.sg"] },
};

/* ---------- Small helpers for loosely typed feeds ---------- */

type Obj = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const first = (...vals: unknown[]): string => vals.map(str).find((s) => s.trim() !== "")?.trim() ?? "";

/** Unix seconds, unix milliseconds, or a date string → ISO, or null. */
function isoDate(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : /^\d+$/.test(str(v)) ? Number(v) : NaN;
  const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(str(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** "USA, Canada / Mexico" → ["USA", "Canada", "Mexico"]. */
const splitPlaces = (s: string) => s.split(/,|\/|;|\||\bor\b/).map((x) => x.trim()).filter(Boolean);

/** Location text for a remote job, so the pre-filter treats it as remote: "Remote (Europe)". */
const remoteLocation = (restrictions: string[]) => `Remote (${restrictions.join(", ") || "location not stated"})`;

const enc = encodeURIComponent;

/* ---------- Adapters ---------- */

type Adapter = (cfg: BoardConfig, fetchText: TextFetcher) => Promise<RawJob[]>;

const remotive: Adapter = async (cfg, fetchText) => {
  const q = [cfg.search && `search=${enc(cfg.search)}`, cfg.category && `category=${enc(cfg.category)}`, `limit=${cfg.limit}`].filter(Boolean).join("&");
  const data = obj(JSON.parse(await fetchText(`https://remotive.com/api/remote-jobs?${q}`)));
  return (Array.isArray(data.jobs) ? data.jobs : []).map((raw) => {
    const j = obj(raw);
    const restrictions = splitPlaces(str(j.candidate_required_location));
    return {
      id: `remotive:board:${str(j.id)}`,
      company: str(j.company_name),
      ats: "remotive" as const,
      title: str(j.title),
      location: remoteLocation(restrictions),
      url: str(j.url),
      description: htmlToText(str(j.description)),
      postedAt: isoDate(j.publication_date),
      restrictions,
    };
  });
};

const himalayas: Adapter = async (cfg, fetchText) => {
  const out: RawJob[] = [];
  const perPage = Math.min(cfg.limit, 20); // the browse feed returns at most 20 per request
  for (let page = 0; page < cfg.pages; page++) {
    const url = cfg.search
      ? `https://himalayas.app/jobs/api/search?q=${enc(cfg.search)}${cfg.country ? `&country=${enc(cfg.country.toUpperCase())}` : ""}&page=${page + 1}`
      : `https://himalayas.app/jobs/api?limit=${perPage}&offset=${page * perPage}`;
    const data = obj(JSON.parse(await fetchText(url)));
    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
    for (const raw of jobs) {
      const j = obj(raw);
      // Restrictions come as names ("India") or objects ({ name, alpha2 }); empty means worldwide.
      const list = Array.isArray(j.locationRestrictions) ? j.locationRestrictions : [];
      const named = list.map((r) => (typeof r === "string" ? r : first(obj(r).name, obj(r).alpha2))).filter(Boolean);
      const restrictions = named.length ? named : ["Worldwide"];
      const link = first(j.applicationLink, j.url, j.guid);
      out.push({
        id: `himalayas:board:${first(j.guid, j.id, link)}`,
        company: first(j.companyName, obj(j.company).name),
        ats: "himalayas",
        title: str(j.title),
        location: remoteLocation(restrictions),
        url: link,
        description: htmlToText(first(j.description, j.excerpt)),
        postedAt: isoDate(j.pubDate ?? j.publishedDate),
        restrictions,
      });
    }
    if (jobs.length === 0) break;
  }
  return out;
};

const remoteok: Adapter = async (_cfg, fetchText) => {
  const data = JSON.parse(await fetchText("https://remoteok.com/api"));
  // The first element is the feed's legal notice, not a job.
  return (Array.isArray(data) ? data : [])
    .map(obj)
    .filter((j) => j.id && j.position)
    .map((j) => {
      const restrictions = splitPlaces(str(j.location));
      return {
        id: `remoteok:board:${str(j.id)}`,
        company: str(j.company),
        ats: "remoteok" as const,
        title: str(j.position),
        location: remoteLocation(restrictions),
        url: first(j.apply_url, j.url),
        description: htmlToText(str(j.description)),
        postedAt: isoDate(j.date ?? j.epoch),
        restrictions,
      };
    });
};

/** The text inside one RSS tag, with CDATA unwrapped. */
const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1").trim() : "";
};

const weworkremotely: Adapter = async (cfg, fetchText) => {
  const xml = await fetchText(`https://weworkremotely.com/categories/${enc(cfg.category ?? "remote-product-jobs")}.rss`);
  return (xml.match(/<item>[\s\S]*?<\/item>/gi) ?? []).map((item) => {
    // Titles are "Company: Job title".
    const full = htmlToText(tag(item, "title"));
    const colon = full.indexOf(": ");
    const restrictions = splitPlaces(htmlToText(tag(item, "region")));
    const link = tag(item, "link") || tag(item, "guid");
    return {
      id: `weworkremotely:board:${link.split("/").filter(Boolean).pop() ?? link}`,
      company: colon > 0 ? full.slice(0, colon) : "",
      ats: "weworkremotely" as const,
      title: colon > 0 ? full.slice(colon + 2) : full,
      location: remoteLocation(restrictions),
      url: link,
      description: htmlToText(tag(item, "description")),
      postedAt: isoDate(tag(item, "pubDate")),
      restrictions,
    };
  });
};

const arbeitnow: Adapter = async (cfg, fetchText) => {
  const out: RawJob[] = [];
  for (let page = 1; page <= cfg.pages; page++) {
    const data = obj(JSON.parse(await fetchText(`https://www.arbeitnow.com/api/job-board-api?page=${page}`)));
    const jobs = Array.isArray(data.data) ? data.data : [];
    for (const raw of jobs) {
      const j = obj(raw);
      const place = str(j.location);
      out.push({
        id: `arbeitnow:board:${first(j.slug, j.url)}`,
        company: str(j.company_name),
        ats: "arbeitnow",
        title: str(j.title),
        // Remote roles here are usually remote within Germany; the scorer reads the description to be sure.
        location: j.remote === true ? `Remote, ${place || "Germany"}` : place,
        url: str(j.url),
        description: htmlToText(str(j.description)),
        postedAt: isoDate(j.created_at),
      });
    }
    if (jobs.length === 0 || !obj(data.links).next) break;
  }
  return out;
};

const mycareersfuture: Adapter = async (cfg, fetchText) => {
  const out: RawJob[] = [];
  for (let page = 0; page < cfg.pages; page++) {
    const url = `https://api.mycareersfuture.gov.sg/v2/jobs?search=${enc(cfg.search ?? "product manager")}&limit=${cfg.limit}&page=${page}`;
    const data = obj(JSON.parse(await fetchText(url)));
    const results = Array.isArray(data.results) ? data.results : [];
    for (const raw of results) {
      const j = obj(raw);
      const meta = obj(j.metadata);
      const uuid = str(j.uuid);
      out.push({
        id: `mycareersfuture:board:${uuid}`,
        company: first(obj(j.postedCompany).name, obj(j.hiringCompany).name),
        ats: "mycareersfuture",
        title: str(j.title),
        location: "Singapore",
        url: first(meta.jobDetailsUrl, uuid && `https://www.mycareersfuture.gov.sg/job/${uuid}`),
        description: htmlToText(str(j.description)),
        postedAt: isoDate(meta.newPostingDate ?? meta.originalPostingDate ?? meta.createdAt),
      });
    }
    if (results.length < cfg.limit) break;
  }
  return out;
};

export const ADAPTERS: Record<BoardSource, Adapter> = { remotive, himalayas, remoteok, weworkremotely, arbeitnow, mycareersfuture };

/** Fetches one board and keeps only complete postings (title, company and a link). */
export async function fetchBoard(cfg: BoardConfig, fetchText: TextFetcher = defaultTextFetcher): Promise<RawJob[]> {
  const jobs = await ADAPTERS[cfg.source](cfg, fetchText);
  return jobs.filter((j) => j.title && j.company && /^https?:\/\//.test(j.url));
}

/** Fields that came back empty, for `sources check`: a sign the feed changed shape. */
export function missingFields(jobs: RawJob[]): Record<string, number> {
  const fields: (keyof RawJob)[] = ["title", "company", "url", "location", "description", "postedAt"];
  return Object.fromEntries(fields.map((f) => [f, jobs.filter((j) => !j[f]).length]).filter(([, n]) => (n as number) > 0));
}
