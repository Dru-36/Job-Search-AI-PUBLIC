import type { Company, RawJob } from "../types";
import type { FormQuestion } from "../tailor";
import { defaultFetcher, htmlToText, inCountry, type BoardFetch, type BoardOptions, type Fetcher } from "./http";
import { fetchWorkday, workdayPostingOpen } from "./workday";
import { fetchSmartRecruiters, smartRecruitersPostingOpen } from "./smartrecruiters";

export { defaultFetcher, htmlToText, type BoardFetch, type BoardOptions, type Fetcher, type FetchInit } from "./http";

interface GreenhouseResp {
  jobs: { id: number; title: string; absolute_url: string; location?: { name?: string }; content?: string; updated_at?: string; first_published?: string }[];
}
interface LeverPosting {
  id: string; text: string; hostedUrl: string; categories?: { location?: string; allLocations?: string[] }; country?: string; workplaceType?: string; descriptionPlain?: string; createdAt?: number;
}
interface AshbyResp {
  jobs: {
    id: string; title: string; location?: string; jobUrl: string; descriptionPlain?: string; publishedAt?: string; isListed?: boolean;
    isRemote?: boolean | null; workplaceType?: string | null; address?: AshbyAddress | null; secondaryLocations?: { location?: string; address?: AshbyAddress | null }[];
  }[];
}
interface AshbyAddress { postalAddress?: { addressCountry?: string } }

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/** "IN" → "India"; anything that isn't a two-letter code is returned as it is. */
export function countryLabel(country: string | null | undefined): string {
  const c = country?.trim() ?? "";
  if (!/^[A-Za-z]{2}$/.test(c)) return c;
  try {
    return regionNames.of(c.toUpperCase()) ?? c;
  } catch {
    return c;
  }
}

/**
 * One location text from the separate fields job systems use: every place the job can be done from, plus the word
 * "Remote" (and the country it is remote in) when only a flag says so. Without this, a remote job listed as
 * "San Francisco", or a Bengaluru job whose first location is London, would fail the location rule.
 */
export function placesText(places: { place?: string; country?: string }[], remote: boolean): string {
  const out: string[] = [];
  for (const { place, country } of places) {
    const p = place?.trim() ?? "";
    const c = remote ? countryLabel(country) : "";
    const text = c && !p.toLowerCase().includes(c.toLowerCase()) ? [p, c].filter(Boolean).join(", ") : p;
    // Lever repeats the main location without its country; "New Jersey" after "New Jersey, United States" adds nothing.
    if (text && !out.some((o) => o === text || o.startsWith(`${text}, `))) out.push(text);
  }
  if (remote && !out.some((p) => /remote/i.test(p))) out.push("Remote");
  return out.join("; ");
}

/**
 * Reads one company's board. Greenhouse, Lever and Ashby return every posting with its description in
 * one request, so their read is always complete. Workday and SmartRecruiters list first and fetch a
 * description per posting, only for postings `opts.describe` wants (see BoardOptions).
 */
export async function fetchCompanyBoard(company: Company, fetcher: Fetcher = defaultFetcher, opts: BoardOptions = {}): Promise<BoardFetch> {
  if (company.ats === "workday") return fetchWorkday(company, fetcher, opts);
  if (company.ats === "smartrecruiters") return fetchSmartRecruiters(company, fetcher, opts);
  const jobs = await fetchAllAtOnce(company, fetcher);
  return {
    jobs,
    listedIds: new Set(jobs.map((j) => j.id)),
    complete: true,
    total: jobs.length,
    countryCount: opts.countCountry ? jobs.filter((j) => inCountry(j.location, opts.countCountry!)).length : null,
    detailCalls: 0,
  };
}

/** Every posting the board's read returns (see fetchCompanyBoard for the options). */
export async function fetchCompanyJobs(company: Company, fetcher: Fetcher = defaultFetcher, opts: BoardOptions = {}): Promise<RawJob[]> {
  return (await fetchCompanyBoard(company, fetcher, opts)).jobs;
}

/**
 * Whether one stored posting is still open, for boards whose read wasn't complete (filtered or capped).
 * True/false when the source answered; null when it couldn't tell, or the source never needs asking.
 */
export async function postingStillOpen(company: Company, job: { id: string; url: string }, fetcher: Fetcher = defaultFetcher): Promise<boolean | null> {
  if (company.ats === "workday") return workdayPostingOpen(company, job.url, fetcher);
  if (company.ats === "smartrecruiters") return smartRecruitersPostingOpen(company, job.id, fetcher);
  return null;
}

async function fetchAllAtOnce(company: Company, fetcher: Fetcher): Promise<RawJob[]> {
  const base = { company: company.name, ats: company.ats };
  const key = (externalId: string | number) => `${company.ats}:${company.board}:${externalId}`;

  switch (company.ats) {
    case "greenhouse": {
      const data = (await fetcher(
        `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(company.board)}/jobs?content=true`,
      )) as GreenhouseResp;
      return data.jobs.map((j) => ({
        ...base,
        id: key(j.id),
        title: j.title,
        location: j.location?.name ?? "",
        url: j.absolute_url,
        description: htmlToText(j.content ?? ""),
        // updated_at moves with every edit, so an old posting would look new.
        postedAt: j.first_published ?? j.updated_at ?? null,
      }));
    }
    case "lever": {
      const site = encodeURIComponent(company.board);
      // Lever runs two regions with separate data. jobs.eu.lever.co boards live on api.eu.lever.co and 404 on the global host
      // (checked against Lever's public postings API), so a 404 from the global host means "try the EU host".
      let data: LeverPosting[];
      try {
        data = (await fetcher(`https://api.lever.co/v0/postings/${site}?mode=json`)) as LeverPosting[];
      } catch (err) {
        if (!/\b404\b/.test((err as Error).message)) throw err;
        data = (await fetcher(`https://api.eu.lever.co/v0/postings/${site}?mode=json`)) as LeverPosting[];
      }
      return data.map((j) => ({
        ...base,
        id: key(j.id),
        title: j.text,
        location: placesText([{ place: j.categories?.location, country: j.country }, ...(j.categories?.allLocations ?? []).map((place) => ({ place }))], j.workplaceType === "remote"),
        url: j.hostedUrl,
        description: j.descriptionPlain ?? "",
        postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : null,
      }));
    }
    case "ashby": {
      const data = (await fetcher(
        `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(company.board)}`,
      )) as AshbyResp;
      return data.jobs
        .filter((j) => j.isListed !== false)
        .map((j) => ({
          ...base,
          id: key(j.id),
          title: j.title,
          location: placesText(
            [j, ...(j.secondaryLocations ?? [])].map((l) => ({ place: l.location, country: l.address?.postalAddress?.addressCountry })),
            j.workplaceType ? /^remote$/i.test(j.workplaceType) : j.isRemote === true,
          ),
          url: j.jobUrl,
          description: j.descriptionPlain ?? "",
          postedAt: j.publishedAt ?? null,
        }));
    }
    default:
      throw new Error(`Unknown job system "${company.ats}".`);
  }
}

interface GreenhouseQuestionsResp {
  questions?: { label: string; required: boolean; fields: { name: string; type: string; values?: { label: string }[] }[] }[];
}

/** Fields the extension fills from your profile, so they never need a tailored answer. */
const STANDARD_FIELD = /^(first_name|last_name|preferred_name|email|phone|resume|resume_text|cover_letter|cover_letter_text|location|linkedin.*|website.*)$/i;

/** Greenhouse publishes each job's custom application questions; tailoring answers them before Gate 2. */
export async function fetchGreenhouseQuestions(jobId: string, fetcher: Fetcher = defaultFetcher): Promise<FormQuestion[]> {
  const [ats, board, externalId] = jobId.split(":");
  if (ats !== "greenhouse" || !board || !externalId) return [];
  const data = (await fetcher(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${encodeURIComponent(externalId)}?questions=true`,
  )) as GreenhouseQuestionsResp;
  return (data.questions ?? [])
    .filter((q) => !q.fields.every((f) => STANDARD_FIELD.test(f.name)))
    .map((q) => {
      const options = q.fields.flatMap((f) => (f.values ?? []).map((v) => v.label));
      return { label: q.label, required: q.required, type: q.fields[0]?.type, ...(options.length ? { options } : {}) };
    });
}
