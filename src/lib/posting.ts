import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { guessName } from "./ats-detect";
import { countryLabel, htmlToText, placesText } from "./sources";
import { MAX_PAGE_BYTES, readJson, readText } from "./sources/http";

/**
 * Reads one job posting from its link, so adding a job you found means pasting a link instead of retyping it.
 * Greenhouse, Lever and SmartRecruiters answer through their public APIs; other pages (LinkedIn, Ashby, many careers
 * sites) usually carry the job as structured data for search engines. Whatever can't be read is left for you to type.
 */

export interface Posting {
  title: string;
  company: string;
  location: string;
  description: string;
  postedAt: string | null;
}

export type PageFetcher = (url: string) => Promise<Response>;

/** Addresses on this computer or your home network: a link must never make the app read those. */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "").replace(/^::ffff:(?=\d+\.)/, "");
  if (isIP(v) === 4) {
    const [a, b] = v.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  // Public IPv6 is 2000::/3; loopback, link-local, private and mapped addresses are all outside it.
  return !/^[23][0-9a-f]{3}:/.test(v);
}

async function assertPublic(url: URL): Promise<void> {
  if (!/^https?:$/.test(url.protocol)) throw new Error("only web links can be read");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (addresses.some(isPrivateAddress)) throw new Error("that link points to this computer or your own network");
}

/** Follows redirects itself, so every hop is checked. */
export const fetchPublic: PageFetcher = async (link) => {
  let url = new URL(link);
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "user-agent": "Mozilla/5.0 (personal job search)", accept: "text/html,application/json;q=0.9,*/*;q=0.5" },
      signal: AbortSignal.timeout(12_000),
    });
    const to = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!to) {
      if (!res.ok) throw new Error(`the site answered ${res.status}`);
      return res;
    }
    await res.body?.cancel().catch(() => {});
    url = new URL(to, url);
  }
  throw new Error("the link redirects too many times");
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v ? [v] : []);
const isoOrNull = (v: unknown): string | null => {
  const t = typeof v === "number" ? v : Date.parse(str(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/** The job as structured data (schema.org JobPosting) in a page; null when there is none. */
export function fromStructuredData(html: string): Posting | null {
  for (const m of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]);
    } catch {
      continue;
    }
    const nodes = list(data).flatMap((d) => [d, ...list(obj(d)["@graph"])]).map(obj);
    const job = nodes.find((n) => list(n["@type"]).includes("JobPosting"));
    if (!job) continue;
    const org = job.hiringOrganization;
    const places = list(job.jobLocation).map((l) => {
      const a = obj(obj(l).address);
      const country = countryLabel(str(a.addressCountry) || str(obj(a.addressCountry).name));
      return { place: [...new Set([str(a.addressLocality), str(a.addressRegion), country].filter(Boolean))].join(", ") };
    });
    const from = list(job.applicantLocationRequirements).map((l) => ({ place: str(obj(l).name) }));
    const remote = str(job.jobLocationType).toUpperCase() === "TELECOMMUTE";
    return {
      title: htmlToText(str(job.title)),
      company: htmlToText(typeof org === "string" ? org : str(obj(org).name)),
      location: placesText(remote && from.length ? from : places, remote),
      description: htmlToText(str(job.description)),
      postedAt: isoOrNull(job.datePosted),
    };
  }
  return null;
}

const meta = (html: string, name: string): string => {
  const tag = html.match(new RegExp(`<meta\\b[^>]*(?:property|name)=["']${name}["'][^>]*>`, "i"))?.[0] ?? "";
  return htmlToText(tag.match(/content="([^"]*)"/i)?.[1] ?? tag.match(/content='([^']*)'/i)?.[1] ?? "");
};

/** Reads the posting behind a link. Fields it can't find come back empty; throws when the page can't be read at all. */
export async function readPosting(link: string, get: PageFetcher = fetchPublic): Promise<Posting> {
  const url = new URL(link);
  const host = url.hostname.toLowerCase();
  const segs = url.pathname.split("/").filter(Boolean);
  const json = async (u: string) => obj(await readJson(await get(u)));
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  const enc = encodeURIComponent;

  if (on("greenhouse.io")) {
    const at = segs.indexOf("jobs");
    const board = url.searchParams.get("for") ?? (at > 0 ? segs[at - 1] : "");
    const id = url.searchParams.get("token") ?? segs[at + 1] ?? "";
    if (board && /^\d+$/.test(id)) {
      const j = await json(`https://boards-api.greenhouse.io/v1/boards/${enc(board)}/jobs/${id}`);
      return { title: str(j.title), company: str(j.company_name) || guessName(board), location: str(obj(j.location).name), description: htmlToText(str(j.content)), postedAt: isoOrNull(j.first_published ?? j.updated_at) };
    }
  }
  if (on("lever.co") && segs[0] && segs[1]) {
    const api = host.includes(".eu.") ? "api.eu.lever.co" : "api.lever.co";
    const j = await json(`https://${api}/v0/postings/${enc(segs[0])}/${enc(segs[1])}?mode=json`);
    const c = obj(j.categories);
    const lists = list(j.lists).map(obj).map((l) => `${str(l.text)}\n${htmlToText(str(l.content))}`);
    return {
      title: str(j.text), company: guessName(segs[0]),
      location: placesText([{ place: str(c.location), country: str(j.country) }, ...list(c.allLocations).map((p) => ({ place: str(p) }))], j.workplaceType === "remote"),
      description: [str(j.descriptionPlain), ...lists, str(j.additionalPlain)].filter(Boolean).join("\n\n"), postedAt: isoOrNull(j.createdAt),
    };
  }
  if (on("smartrecruiters.com") && segs[0] && /^\d+/.test(segs[1] ?? "")) {
    const j = await json(`https://api.smartrecruiters.com/v1/companies/${enc(segs[0])}/postings/${segs[1].match(/^\d+/)![0]}`);
    const l = obj(j.location);
    const parts = Object.values(obj(obj(j.jobAd).sections)).map(obj).map((s) => [str(s.title), htmlToText(str(s.text))].filter(Boolean).join("\n"));
    return {
      title: str(j.name), company: str(obj(j.company).name) || guessName(segs[0]),
      location: placesText([{ place: str(l.fullLocation) || [str(l.city), countryLabel(str(l.country))].filter(Boolean).join(", ") }], l.remote === true),
      description: parts.join("\n\n"), postedAt: isoOrNull(j.releasedDate),
    };
  }

  const html = await readText(await get(link), MAX_PAGE_BYTES);
  return fromStructuredData(html) ?? {
    title: meta(html, "og:title") || htmlToText(html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? ""),
    company: meta(html, "og:site_name"), location: "", description: "", postedAt: null,
  };
}
