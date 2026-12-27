import type { Company, RawJob } from "../types";
import { htmlToText, isNotFound, pause, type BoardFetch, type BoardOptions, type Fetcher } from "./http";

/*
 * SmartRecruiters' public Posting API. Checked live (Nov 2026, BoschGroup, ServiceNow, NielsenIQ):
 *
 *   GET https://api.smartrecruiters.com/v1/companies/<id>/postings?limit=100&offset=N[&country=in]
 *     -> { offset, limit, totalFound, content: [{ id, name, releasedDate, location: { city, region, country,
 *          remote, fullLocation }, ... }] }   (limit is capped at 100; the company ID is case-insensitive)
 *        An unknown company ID answers 200 with totalFound 0, the same as a company with no openings.
 *   GET https://api.smartrecruiters.com/v1/companies/<id>/postings/<postingId>
 *     -> { postingUrl, applyUrl, active, jobAd: { sections: { companyDescription, jobDescription,
 *          qualifications, additionalInformation: { title, text (HTML) } } } }   404 once the posting is gone.
 *
 * Stored in config/companies.json as board "<company id>" (e.g. "BoschGroup").
 */

const PAGE = 100;
const DEFAULTS = { maxPages: 10, maxDetails: 40, delayMs: 300 };
const API = "https://api.smartrecruiters.com/v1/companies";

interface Posting {
  id?: string;
  name?: string;
  releasedDate?: string;
  location?: { city?: string; region?: string; country?: string; remote?: boolean; fullLocation?: string };
}
interface ListResp {
  totalFound?: number;
  content?: Posting[];
}
interface Section {
  title?: string;
  text?: string;
}
interface DetailResp {
  postingUrl?: string;
  active?: boolean;
  jobAd?: { sections?: Record<string, Section | undefined> };
}

const SECTION_ORDER = ["jobDescription", "qualifications", "additionalInformation", "companyDescription"];

function location(p: Posting): string {
  const l = p.location ?? {};
  const place = l.fullLocation || [l.city, l.region, l.country?.toUpperCase()].filter(Boolean).join(", ");
  return l.remote ? (place ? `${place} (Remote)` : "Remote") : place;
}

export async function fetchSmartRecruiters(company: Company, fetcher: Fetcher, opts: BoardOptions = {}): Promise<BoardFetch> {
  const id = encodeURIComponent(company.board.trim());
  const maxPages = opts.maxPages ?? DEFAULTS.maxPages;
  const maxDetails = opts.maxDetails ?? DEFAULTS.maxDetails;
  const delayMs = opts.delayMs ?? DEFAULTS.delayMs;
  const country = company.country?.toLowerCase();
  let requests = 0;
  const polite = async <T>(p: () => Promise<T>): Promise<T> => {
    if (requests++ > 0) await pause(delayMs);
    return p();
  };
  const list = (offset: number) =>
    polite(() => fetcher(`${API}/${id}/postings?limit=${PAGE}&offset=${offset}${country ? `&country=${country}` : ""}`) as Promise<ListResp>);

  const first = await list(0);
  const total = first.totalFound ?? 0;
  const listed: Posting[] = [...(first.content ?? [])];
  let lastLen = listed.length;
  let pages = 1;
  while (lastLen === PAGE && listed.length < total && pages < maxPages) {
    const page = await list(listed.length);
    const got = page.content ?? [];
    listed.push(...got);
    lastLen = got.length;
    pages++;
  }
  const reachedEnd = lastLen < PAGE || listed.length >= total;

  let countryCount: number | null = null;
  if (opts.countCountry) {
    const want = opts.countCountry.toLowerCase();
    countryCount = want === country
      ? total
      : ((await polite(() => fetcher(`${API}/${id}/postings?limit=1&offset=0&country=${want}`) as Promise<ListResp>)).totalFound ?? null);
  }

  const base = { company: company.name, ats: "smartrecruiters" as const };
  const listedIds = new Set<string>();
  const jobs: RawJob[] = [];
  let detailCalls = 0;
  let failures = 0;
  for (const p of listed) {
    if (!p.id || !p.name) continue;
    const jobId = `smartrecruiters:${company.board}:${p.id}`;
    if (listedIds.has(jobId)) continue;
    listedIds.add(jobId);
    const listJob: RawJob = {
      ...base,
      id: jobId,
      title: p.name,
      location: location(p),
      url: `https://jobs.smartrecruiters.com/${id}/${encodeURIComponent(p.id)}`,
      description: "",
      postedAt: p.releasedDate ?? null,
    };
    if (!(opts.describe ?? (() => true))(listJob)) {
      jobs.push(listJob);
      continue;
    }
    if (detailCalls >= maxDetails || failures >= 3) continue;
    detailCalls++;
    try {
      const d = (await polite(() => fetcher(`${API}/${id}/postings/${encodeURIComponent(p.id!)}`))) as DetailResp;
      if (d.active === false) continue;
      const sections = d.jobAd?.sections ?? {};
      const description = SECTION_ORDER.map((k) => sections[k])
        .filter((s): s is Section => Boolean(s?.text))
        .map((s) => `${s.title ? `${s.title}\n` : ""}${htmlToText(s.text!)}`)
        .join("\n");
      jobs.push({ ...listJob, url: d.postingUrl || listJob.url, description });
    } catch (err) {
      if (!isNotFound(err)) failures++;
    }
  }

  return { jobs, listedIds, complete: !country && reachedEnd && listedIds.size >= total, total, countryCount, detailCalls };
}

/** Whether a stored SmartRecruiters posting is still up (404 or inactive once it's gone). Null when it can't tell. */
export async function smartRecruitersPostingOpen(company: Company, jobId: string, fetcher: Fetcher): Promise<boolean | null> {
  const postingId = jobId.split(":").pop();
  if (!postingId) return null;
  try {
    const d = (await fetcher(`${API}/${encodeURIComponent(company.board.trim())}/postings/${encodeURIComponent(postingId)}`)) as DetailResp;
    return d.active !== false;
  } catch (err) {
    return isNotFound(err) ? false : null;
  }
}
