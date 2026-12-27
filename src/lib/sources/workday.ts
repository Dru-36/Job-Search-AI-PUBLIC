import type { Company, RawJob } from "../types";
import { countryName } from "../mobility";
import { htmlToText, inCountry, isNotFound, pause, type BoardFetch, type BoardOptions, type Fetcher } from "./http";

/*
 * Workday career sites (https://<tenant>.<wdN>.myworkdayjobs.com/[<locale>/]<site>) load their jobs from
 * a JSON search the page itself calls. Checked live (Nov 2026, Salesforce and PwC):
 *
 *   POST /wday/cxs/<tenant>/<site>/jobs  {appliedFacets, limit (max 20), offset, searchText}
 *     -> { total, jobPostings: [{ title, externalPath, locationsText, postedOn, bulletFields }], facets }
 *        `total` and `facets` are only filled on the first page (later pages say total 0).
 *        locationsText is "India - Bangalore" or "3 Locations"; postedOn is "Posted Today",
 *        "Posted 3 Days Ago", "Posted 30+ Days Ago".
 *   GET  /wday/cxs/<tenant>/<site>/job/<location>/<jobPostingId>
 *     -> { jobPostingInfo: { jobDescription (HTML), location, additionalLocations[], startDate, externalUrl, jobReqId } }
 *        Keyed by the last path segment (jobPostingId, e.g. "Business-Analyst_JR368325"); 404 once the posting is gone.
 *
 * Facets differ per tenant: Salesforce has a country facet (a custom parameter name, descriptor "Country"),
 * PwC only city-level "locations". searchText "India" matched 253 postings against 104 in the India
 * facet, so it is not used as a location filter.
 *
 * Stored in config/companies.json as board "<tenant>.<wdN>/<site>" (e.g. "salesforce.wd12/External_Career_Site").
 */

const PAGE = 20;
const DEFAULTS = { maxPages: 25, maxDetails: 40, delayMs: 300 };

export interface WorkdayBoard {
  tenant: string;
  host: string;
  site: string;
  /** Base of the JSON API: https://<host>/wday/cxs/<tenant>/<site> */
  api: string;
}

const BOARD_RE = /^([a-z0-9][a-z0-9-]*)\.(wd\d{1,3})\/([A-Za-z0-9_-]+)$/i;

export function parseWorkdayBoard(board: string): WorkdayBoard | null {
  const m = BOARD_RE.exec(board.trim());
  if (!m) return null;
  const [, tenant, wd, site] = m;
  const host = `${tenant.toLowerCase()}.${wd.toLowerCase()}.myworkdayjobs.com`;
  return { tenant: tenant.toLowerCase(), host, site, api: `https://${host}/wday/cxs/${tenant.toLowerCase()}/${site}` };
}

export const isWorkdayBoard = (board: string) => parseWorkdayBoard(board) !== null;

interface ListPosting {
  title?: string;
  externalPath?: string;
  locationsText?: string;
  postedOn?: string;
}
interface FacetValue {
  descriptor?: string;
  id?: string;
  count?: number;
  facetParameter?: string;
  values?: FacetValue[];
}
interface Facet {
  facetParameter?: string;
  descriptor?: string;
  values?: FacetValue[];
}
interface ListResp {
  total?: number;
  jobPostings?: ListPosting[];
  facets?: Facet[];
}
interface DetailResp {
  jobPostingInfo?: {
    title?: string;
    jobDescription?: string;
    location?: string;
    additionalLocations?: string[];
    startDate?: string;
    externalUrl?: string;
  };
}

/** "Posted Today" / "Posted Yesterday" / "Posted 3 Days Ago" → ISO date; "30+ Days Ago" and anything else → null. */
export function parsePostedOn(text: string | undefined, now = Date.now()): string | null {
  const t = (text ?? "").toLowerCase();
  let days: number | null = null;
  if (/\btoday\b/.test(t)) days = 0;
  else if (/\byesterday\b/.test(t)) days = 1;
  else {
    const m = /posted (\d+) days? ago/.exec(t);
    if (m) days = Number(m[1]);
  }
  return days === null ? null : new Date(now - days * 86_400_000).toISOString().slice(0, 10);
}

/** Flattens Workday's facets (some nest: locationMainGroup → locations) into parameter → values. */
function flattenFacets(facets: (Facet | FacetValue)[] | undefined, out = new Map<string, FacetValue[]>()): Map<string, FacetValue[]> {
  for (const f of facets ?? []) {
    if (!f.facetParameter || !Array.isArray(f.values)) continue;
    const leaves = f.values.filter((v) => !v.facetParameter);
    if (leaves.length) out.set(f.facetParameter, [...(out.get(f.facetParameter) ?? []), ...leaves]);
    flattenFacets(f.values.filter((v) => v.facetParameter), out);
  }
  return out;
}

/**
 * The facet to filter by country: a facet with a value named exactly like the country (a country facet),
 * else the location facet with the most values in that country (all of them applied; Workday ORs values
 * within one facet). Null when the site offers neither.
 */
export function countryFacet(facets: Facet[] | undefined, code: string): { param: string; ids: string[]; count: number } | null {
  const name = countryName(code.toUpperCase()).toLowerCase();
  const flat = flattenFacets(facets);
  for (const [param, values] of flat) {
    const hit = values.find((v) => v.id && v.descriptor?.trim().toLowerCase() === name);
    if (hit?.id) return { param, ids: [hit.id], count: hit.count ?? 0 };
  }
  let best: { param: string; ids: string[]; count: number } | null = null;
  for (const [param, values] of flat) {
    if (!/location/i.test(param)) continue;
    const hits = values.filter((v) => v.id && v.descriptor && inCountry(v.descriptor, code));
    if (hits.length && (!best || hits.length > best.ids.length)) {
      best = { param, ids: hits.map((v) => v.id!), count: hits.reduce((n, v) => n + (v.count ?? 0), 0) };
    }
  }
  return best;
}

const MULTI = /^\d+\s+locations?$/i;

/**
 * Many sites name only the office ("Bengaluru Millenia"). When the read was filtered to a country, every
 * posting has a location there, so the country is added for the pre-filter and the scorer.
 */
function withCountry(location: string, country: string | undefined): string {
  if (!country || !location || inCountry(location, country)) return location;
  return `${location}, ${countryName(country.toUpperCase())}`;
}

/** The posting ID Workday's detail endpoint is keyed by: the last segment of externalPath. */
const postingId = (externalPath: string) => externalPath.split("/").filter(Boolean).pop() ?? externalPath;

export async function fetchWorkday(company: Company, fetcher: Fetcher, opts: BoardOptions = {}): Promise<BoardFetch> {
  const wd = parseWorkdayBoard(company.board);
  if (!wd) throw new Error(`"${company.board}" isn't a Workday board. Use <tenant>.<wdN>/<site>, e.g. acme.wd5/External.`);
  const maxPages = opts.maxPages ?? DEFAULTS.maxPages;
  const maxDetails = opts.maxDetails ?? DEFAULTS.maxDetails;
  const delayMs = opts.delayMs ?? DEFAULTS.delayMs;
  const list = (appliedFacets: Record<string, string[]>, offset: number) =>
    fetcher(`${wd.api}/jobs`, { method: "POST", body: { appliedFacets, limit: PAGE, offset, searchText: "" } }) as Promise<ListResp>;

  let requests = 0;
  const polite = async <T>(p: () => Promise<T>): Promise<T> => {
    if (requests++ > 0) await pause(delayMs);
    return p();
  };

  // The first, unfiltered page carries the facets (and the board's total).
  const first = await polite(() => list({}, 0));
  const countryCount = opts.countCountry ? (countryFacet(first.facets, opts.countCountry)?.count ?? null) : null;
  let applied: Record<string, string[]> = {};
  let localFilter = false;
  if (company.country) {
    const f = countryFacet(first.facets, company.country);
    if (f) applied = { [f.param]: f.ids };
    else localFilter = true; // no facet to filter by: read everything and keep what the location text places there
  }
  const filtered = Object.keys(applied).length > 0;
  const page0 = filtered ? await polite(() => list(applied, 0)) : first;
  const total = page0.total ?? 0;

  const listed: ListPosting[] = [...(page0.jobPostings ?? [])];
  let lastLen = listed.length;
  let pages = 1;
  while (lastLen === PAGE && listed.length < total && pages < maxPages) {
    const page = await polite(() => list(applied, listed.length));
    const got = page.jobPostings ?? [];
    listed.push(...got);
    lastLen = got.length;
    pages++;
  }
  const reachedEnd = lastLen < PAGE || listed.length >= total;

  const base = { company: company.name, ats: "workday" as const };
  const listedIds = new Set<string>();
  const jobs: RawJob[] = [];
  let detailCalls = 0;
  let failures = 0;
  for (const p of listed) {
    if (!p.externalPath || !p.title) continue;
    const id = `workday:${company.board}:${postingId(p.externalPath)}`;
    if (listedIds.has(id)) continue;
    listedIds.add(id);
    const locText = p.locationsText ?? "";
    const multi = MULTI.test(locText);
    if (localFilter && !multi && !inCountry(locText, company.country!)) continue;
    const listJob: RawJob = {
      ...base,
      id,
      title: p.title,
      location: multi ? "" : withCountry(locText, company.country),
      url: `https://${wd.host}/${wd.site}${p.externalPath}`,
      description: "",
      postedAt: parsePostedOn(p.postedOn),
    };
    const want = (opts.describe ?? (() => true))(listJob);
    if (!want) {
      if (!(localFilter && multi)) jobs.push({ ...listJob, location: multi ? locText : listJob.location });
      continue;
    }
    // Over the cap, or the site keeps failing: leave it for the next run (it stays listed, so nothing closes).
    if (detailCalls >= maxDetails || failures >= 3) continue;
    detailCalls++;
    try {
      const d = (await polite(() => fetcher(`${wd.api}${p.externalPath}`))) as DetailResp;
      const info = d.jobPostingInfo ?? {};
      const locations = [info.location, ...(info.additionalLocations ?? [])].filter((x): x is string => Boolean(x));
      if (localFilter && !locations.some((l) => inCountry(l, company.country!))) continue;
      const location = locations.length ? withCountry(locations.join("; "), company.country) : listJob.location;
      jobs.push({
        ...listJob,
        location,
        description: htmlToText(info.jobDescription ?? ""),
        postedAt: info.startDate ? new Date(info.startDate).toISOString().slice(0, 10) : listJob.postedAt,
      });
    } catch (err) {
      if (!isNotFound(err)) failures++;
    }
  }

  return {
    jobs,
    listedIds,
    complete: !company.country && reachedEnd && listedIds.size >= total,
    total,
    countryCount,
    detailCalls,
  };
}

/**
 * Whether a stored Workday posting is still up: the detail endpoint answers 404 once it's gone.
 * Null when it can't tell (network error, odd URL).
 */
export async function workdayPostingOpen(company: Company, url: string, fetcher: Fetcher): Promise<boolean | null> {
  const wd = parseWorkdayBoard(company.board);
  if (!wd) return null;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const at = path.indexOf("/job/");
  if (at < 0) return null;
  try {
    await fetcher(`${wd.api}${path.slice(at)}`);
    return true;
  } catch (err) {
    return isNotFound(err) ? false : null;
  }
}
