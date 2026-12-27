import type { Ats, JobSource } from "./types";
import { parseWorkdayBoard } from "./sources/workday";

/** A watch-list entry worked out from a careers or job-board URL. */
export interface DetectedBoard {
  ats: Ats;
  board: string;
  /** A display name guessed from the board token ("acme-labs" → "Acme Labs"). */
  name: string;
}

export const ATS_LABEL: Record<Ats, string> = {
  greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", workday: "Workday", smartrecruiters: "SmartRecruiters",
};

/** The public board URL people can open to see the same postings. */
export function boardUrl(ats: Ats, board: string): string {
  const b = encodeURIComponent(board);
  if (ats === "greenhouse") return `https://job-boards.greenhouse.io/${b}`;
  if (ats === "lever") return `https://jobs.lever.co/${b}`;
  if (ats === "workday") {
    const wd = parseWorkdayBoard(board);
    return wd ? `https://${wd.host}/${wd.site}` : "https://www.myworkday.com";
  }
  if (ats === "smartrecruiters") return `https://careers.smartrecruiters.com/${b}`;
  return `https://jobs.ashbyhq.com/${b}`;
}

/** Brand spellings a plain title-case would get wrong. Small on purpose: the owner can edit any name before adding. */
const KNOWN_NAMES: Record<string, string> = { openai: "OpenAI", github: "GitHub", linkedin: "LinkedIn", paypal: "PayPal", doordash: "DoorDash", datadog: "Datadog", hubspot: "HubSpot", youtube: "YouTube" };
const UPPER_WORDS = new Set(["ai", "ml", "io", "hq", "uk", "us", "eu", "api", "hr", "it"]);

/** "acme-labs" -> "Acme Labs", "acme-ai" -> "Acme AI", "openai" -> "OpenAI". A starting point the user can edit. */
export function guessName(board: string): string {
  // Workday "acme.wd5/External": the tenant is the company.
  const wd = parseWorkdayBoard(board);
  if (wd) board = wd.tenant;
  const known = KNOWN_NAMES[board.trim().toLowerCase()];
  if (known) return known;
  return board
    .replace(/([a-z])([A-Z][a-z])/g, "$1 $2") // SmartRecruiters IDs: "BoschGroup" → "Bosch Group"
    .replace(/[-_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((w) => (UPPER_WORDS.has(w.toLowerCase()) && w.length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

const RESERVED = new Set(["embed", "v1", "v0", "boards", "jobs", "posting-api", "job-board", "postings", "api", "oneclick-ui", "sr-jobs"]);

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s; // a stray % in the link
  }
};

/**
 * Watch-list board from a URL: Greenhouse, Lever, Ashby, Workday or SmartRecruiters. Handles board pages,
 * single-job links, embeds (`?for=token`), locale prefixes and the public API URLs. Returns null for anything else.
 */
export function detectAts(input: string): DetectedBoard | null {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const segs = url.pathname.split("/").filter(Boolean).map(safeDecode);
  const make = (ats: Ats, board: string | undefined | null): DetectedBoard | null => {
    const b = board?.trim();
    if (!b || RESERVED.has(b.toLowerCase())) return null;
    return { ats, board: b, name: guessName(b) };
  };

  if (host.endsWith("greenhouse.io")) {
    const forParam = url.searchParams.get("for");
    if (forParam) return make("greenhouse", forParam);
    // boards-api.greenhouse.io/v1/boards/<token>/jobs
    const bi = segs.indexOf("boards");
    if (host.startsWith("boards-api") && bi >= 0) return make("greenhouse", segs[bi + 1]);
    // boards.greenhouse.io/<token>[/jobs/<id>], job-boards(.eu).greenhouse.io/<token>
    return make("greenhouse", segs[0]);
  }
  if (host.endsWith("lever.co")) {
    // api.lever.co/v0/postings/<slug>
    const pi = segs.indexOf("postings");
    if (host.startsWith("api") && pi >= 0) return make("lever", segs[pi + 1]);
    if (host.startsWith("jobs.")) return make("lever", segs[0]);
    return null;
  }
  if (host.endsWith("ashbyhq.com")) {
    // api.ashbyhq.com/posting-api/job-board/<name>
    const ji = segs.indexOf("job-board");
    if (host.startsWith("api") && ji >= 0) return make("ashby", segs[ji + 1]);
    if (host.startsWith("jobs.")) return make("ashby", segs[0]);
    return null;
  }
  // <tenant>.<wdN>.myworkdayjobs.com/[<locale>/]<site>[/job/...], or the JSON API /wday/cxs/<tenant>/<site>/jobs
  const wd = /^([a-z0-9][a-z0-9-]*)\.(wd\d{1,3})\.myworkdayjobs\.com$/.exec(host);
  if (wd) {
    const [, tenant, n] = wd;
    let site: string | undefined;
    if (segs[0] === "wday" && segs[1] === "cxs") site = segs[3];
    else site = (LOCALE.test(segs[0] ?? "") ? segs[1] : segs[0]) ?? undefined;
    if (!site || !/^[A-Za-z0-9_-]+$/.test(site) || ["job", "wday", "login"].includes(site.toLowerCase())) return null;
    const board = `${tenant}.${n}/${site}`;
    return { ats: "workday", board, name: guessName(board) };
  }
  if (host.endsWith("smartrecruiters.com")) {
    // api.smartrecruiters.com/v1/companies/<id>/postings, jobs|careers.smartrecruiters.com/<id>[/<posting>],
    // jobs.smartrecruiters.com/oneclick-ui/company/<id>/...
    const ci = segs.indexOf("companies");
    if (host.startsWith("api.") && ci >= 0) return make("smartrecruiters", segs[ci + 1]);
    if (segs[0]?.toLowerCase() === "oneclick-ui" && segs[1] === "company") return make("smartrecruiters", segs[2]);
    if (host.startsWith("jobs.") || host.startsWith("careers.")) return make("smartrecruiters", segs[0]);
    return null;
  }
  return null;
}

/** Workday URLs may start with a locale ("en-US", "fr-FR", "en"). */
const LOCALE = /^[a-z]{2}(-[A-Za-z]{2})?$/;

/**
 * Finds a watch-list board linked or embedded in a company's own careers page HTML.
 * Returns the most frequently mentioned one.
 */
export function detectAtsInHtml(html: string): DetectedBoard | null {
  const re = new RegExp(
    [
      String.raw`https?://(?:boards|job-boards(?:\.eu)?|boards-api)\.greenhouse\.io/[^\s"'<>)]+`,
      String.raw`https?://jobs\.(?:eu\.)?lever\.co/[^\s"'<>)]+`,
      String.raw`https?://(?:jobs|api)\.ashbyhq\.com/[^\s"'<>)]+`,
      String.raw`https?://[a-z0-9-]+\.wd\d{1,3}\.myworkdayjobs\.com/[^\s"'<>)]+`,
      String.raw`https?://(?:jobs|careers)\.smartrecruiters\.com/[^\s"'<>)]+`,
    ].join("|"),
    "gi",
  );
  const counts = new Map<string, { hit: DetectedBoard; n: number }>();
  for (const m of html.replace(/&amp;/g, "&").matchAll(re)) {
    const hit = detectAts(m[0]);
    if (!hit) continue;
    const key = `${hit.ats}:${hit.board.toLowerCase()}`;
    const c = counts.get(key);
    if (c) c.n++;
    else counts.set(key, { hit, n: 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n)[0]?.hit ?? null;
}

/**
 * The source of a job link pasted under Add a job. Hosts are matched as whole domain names, so
 * "greenhouse.io.example.com" is "other": the source decides whether the extension may auto-submit.
 */
export function sourceFromUrl(url: string): JobSource {
  const host = new URL(url).hostname.toLowerCase();
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  if (on("greenhouse.io")) return "greenhouse";
  if (on("lever.co")) return "lever";
  if (on("ashbyhq.com")) return "ashby";
  if (on("myworkdayjobs.com") || on("myworkdaysite.com") || on("workday.com")) return "workday";
  if (on("smartrecruiters.com")) return "smartrecruiters";
  if (on("linkedin.com")) return "linkedin";
  if (/(^|\.)indeed\.[a-z.]+$/.test(host)) return "indeed";
  if (on("naukri.com")) return "naukri";
  if (/(^|\.)glassdoor\.[a-z.]+$/.test(host)) return "glassdoor";
  return "other";
}
