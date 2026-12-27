import { COUNTRY_INFO, countryName } from "../mobility";

/** A POST body for sources whose job search is a POST (Workday). Absent = GET. */
export interface FetchInit {
  method?: "GET" | "POST";
  body?: unknown;
}

/** Returns parsed JSON; throws on non-2xx with the status code in the message ("404 Not Found for …"). */
export type Fetcher = (url: string, init?: FetchInit) => Promise<unknown>;

/** Most a web page (a careers page, a posting) may be, and most a known job feed (a Workday or Greenhouse list) may be. */
export const MAX_PAGE_BYTES = 5 * 1024 * 1024;
export const MAX_FEED_BYTES = 25 * 1024 * 1024;

/** Reads a response body, giving up with a clear error once it passes `maxBytes`. Nothing past the limit is kept in memory. */
export async function readLimited(res: Response, maxBytes: number): Promise<Buffer> {
  const tooBig = () => new Error(`The answer from ${res.url || "that address"} is larger than ${Math.round(maxBytes / 1024 / 1024)} MB, so it was not read.`);
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw tooBig();
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooBig();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export const readText = async (res: Response, maxBytes = MAX_PAGE_BYTES): Promise<string> => (await readLimited(res, maxBytes)).toString("utf8");

export async function readJson(res: Response, maxBytes = MAX_FEED_BYTES): Promise<unknown> {
  const text = await readText(res, maxBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`The answer from ${res.url || "that address"} was not JSON.`);
  }
}

export const defaultFetcher: Fetcher = async (url, init) => {
  const post = init?.method === "POST" || init?.body !== undefined;
  const res = await fetch(url, {
    method: post ? "POST" : "GET",
    headers: post ? { accept: "application/json", "content-type": "application/json" } : { accept: "application/json" },
    body: post ? JSON.stringify(init?.body ?? {}) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return readJson(res);
};

export const isNotFound = (err: unknown) => /\b(404|410)\b/.test((err as Error)?.message ?? "");

export const pause = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

/** Turns HTML (Greenhouse sends it entity-escaped) into plain text for the scorer. */
function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(x[0-9a-f]{1,6}|\d{1,7});/gi, (m, n: string) => {
      const code = n[0].toLowerCase() === "x" ? parseInt(n.slice(1), 16) : Number(n);
      return code === 0xa0 ? " " : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/&amp;/g, "&");
}

/** No real posting is this long; the limit keeps a hostile one from tying up the server. */
const MAX_HTML = 200_000;

/** Turns HTML into plain text. Greenhouse escapes its HTML, so entities are decoded before and after tags are stripped. */
export function htmlToText(html: string): string {
  const stripped = decodeEntities(html.slice(0, MAX_HTML))
    .replace(/<(br|\/p|\/li|\/h\d)\s*\/?>/gi, "\n")
    .replace(/<[^<>]+>/g, "");
  return decodeEntities(stripped)
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether a location text names the country or one of its main cities, as whole words
 * ("India - Bangalore" yes, "Indiana - Indianapolis" no).
 */
export function inCountry(location: string, code: string): boolean {
  const info = COUNTRY_INFO[code.toUpperCase()];
  const words = info ? [info.name, ...info.places] : [countryName(code)];
  return words.some((w) => new RegExp(`(^|[^\\p{L}])${escapeRe(w)}($|[^\\p{L}])`, "iu").test(location));
}

/** What one read of a company's board produced. */
export interface BoardFetch {
  /** Postings ready to store (with descriptions where the source needs a detail call). */
  jobs: import("../types").RawJob[];
  /**
   * Every posting ID the listing showed, including ones left out of `jobs` (detail not fetched or
   * failed). They are all open, so none of them may be closed.
   */
  listedIds: Set<string>;
  /**
   * True only when the listing is every open posting on the board: no location filter, all pages
   * read, and as many postings as the board says it has. Only then can a missing posting be closed.
   */
  complete: boolean;
  /** Postings the board reports for this query (can exceed what was read when pages are capped). */
  total: number;
  /** Postings in `countCountry`, when asked for and the source can tell; null otherwise. */
  countryCount: number | null;
  /** Detail requests made. */
  detailCalls: number;
}

export interface BoardOptions {
  /**
   * For sources that need one request per description (Workday, SmartRecruiters): called with the
   * posting as listed (title, location, no description). Return true to fetch its description.
   * Default: fetch every description (subject to `maxDetails`).
   */
  describe?: (job: import("../types").RawJob) => boolean;
  /** Pages of the listing to read at most. */
  maxPages?: number;
  /** Descriptions to fetch at most in one run; the rest wait for the next run. */
  maxDetails?: number;
  /** Pause between requests to the same company, in ms. */
  delayMs?: number;
  /** Also report how many postings are in this country (ISO code), for the Check button. */
  countCountry?: string;
}
