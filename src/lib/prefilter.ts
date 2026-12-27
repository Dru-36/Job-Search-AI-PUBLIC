import type { DatabaseSync } from "node:sqlite";
import type { Profile, RawJob } from "./types";
import { indiaLocationMatch, indiaPlaces, remoteElsewhere, restrictionsAllow, targetPlaces } from "./mobility";

export interface PrefilterResult {
  pass: boolean;
  reason: string;
}

const has = (haystack: string, needle: string) => haystack.toLowerCase().includes(needle.toLowerCase());

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Matches `kw` as whole words (an optional plural s), so "intern" no longer hits "Internal" or "International". */
function wordRegex(kw: string, flags = "gi"): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(kw.trim()).replace(/\s+/g, "\\s+")}s?(?![\\p{L}\\p{N}])`, `${flags}u`);
}

/** Words about level or contract type: an excluded one of these always excludes, wherever it sits in the title. */
const LEVEL_WORDS = new Set(["intern", "internship", "trainee", "apprentice", "junior", "jr", "associate", "fresher", "graduate", "contract", "freelance", "temporary", "temp", "part-time", "part time", "volunteer"]);

/** Splits "Product Manager, Sales Platform" / "PM - Sales" / "PM (Sales)" / "PM for Sales" into the role part and the rest. */
const QUALIFIER_SPLIT = /\s*(?:,|:|\||\(|\s[-–—]\s|\sfor\s)\s*/i;

/**
 * Whether an excluded keyword rules this title out. Whole-word match; and conservative about "object of the role":
 * "Product Manager, Sales Platform" passes with exclude "sales" because "sales" only qualifies the product,
 * but "Sales Manager", "Product Manager, Sales" (sales is the whole qualifier) and anything with a level or
 * contract word ("Product Manager - Intern Programme") still exclude. It passes only when ALL hold: the word
 * comes after a comma, dash, colon, bracket, "|" or "for"; the part before it already matches an include keyword;
 * it is not a level word; and another word follows it inside the qualifier.
 */
export function titleExcluded(title: string, keyword: string, includeKeywords: string[]): boolean {
  const kw = keyword.trim();
  if (!kw) return false;
  const matches = [...title.matchAll(wordRegex(kw))];
  if (matches.length === 0) return false;
  const split = QUALIFIER_SPLIT.exec(title);
  if (!split || LEVEL_WORDS.has(kw.toLowerCase())) return true;
  const head = title.slice(0, split.index);
  const headHasRole = includeKeywords.some((k) => k.trim() && wordRegex(k).test(head));
  if (!headHasRole) return true;
  const tailStart = split.index + split[0].length;
  return matches.some((m) => {
    const at = m.index ?? 0;
    if (at < tailStart) return true; // in the role part itself
    const after = title.slice(at + m[0].length).replace(/^[\s)]+/, "");
    return !/^[\p{L}\p{N}]/u.test(after); // the excluded word ends the qualifier: it names the job, not an object
  });
}

/**
 * Rule-based filter that runs before any model sees a job. It costs nothing and keeps
 * roughly two-thirds of postings away from the scorer, which protects Pro usage limits.
 */
export function prefilter(job: RawJob, profile: Profile): PrefilterResult {
  const excluded = profile.excludeTitleKeywords.find((k) => titleExcluded(job.title, k, profile.includeTitleKeywords));
  if (excluded) return { pass: false, reason: `title contains excluded keyword "${excluded}"` };

  const included = profile.includeTitleKeywords.find((k) => has(job.title, k));
  if (!included) return { pass: false, reason: "title matches no target keyword" };

  const loc = job.location || "";
  // "Anywhere in India" and "Pan India" mean any Indian city, not remote work.
  const remote = /remote|work from home|\bwfh\b|anywhere/i.test(loc.replace(/anywhere in india/gi, ""));
  // Locations in your target countries pass too; whether you could legally take the job is
  // decided after scoring, from what the description says about location and sponsorship.
  const places = [...profile.locations, ...targetPlaces(profile.mobility, profile.locations)];
  const placeOk = places.some((l) => l.trim() && wordRegex(l, "i").test(loc)) || (!(remote && !profile.remoteOk && indiaPlaces(loc).groups.length === 0) && indiaLocationMatch(loc, places));
  const locOk = placeOk || (profile.remoteOk && remote) || loc === "";
  if (!locOk) return { pass: false, reason: `location "${loc}" is outside your list` };

  // Remote boards state where candidates must live as a field; drop jobs you couldn't take before any model sees them.
  if (job.restrictions?.length && profile.mobility) {
    const r = restrictionsAllow(job.restrictions, profile.mobility);
    if (!r.allowed) return { pass: false, reason: r.reason };
  }
  // "Remote - USA" from an employer's own board is remote for people in the USA only.
  else if (remote && !placeOk && profile.mobility && remoteElsewhere(loc, profile.mobility)) {
    return { pass: false, reason: `remote only for people based in ${loc.length > 80 ? `${loc.slice(0, 79)}…` : loc}` };
  }

  return { pass: true, reason: `matched "${included}"` };
}

/* ---------- Titles skipped for matching no keyword ---------- */

export const NO_KEYWORD_REASON = "title matches no target keyword";

/** Words too common to define a role family: "senior manager" says nothing about which family. */
const GENERIC_WORDS = new Set([
  "manager", "managers", "senior", "sr", "lead", "head", "director", "principal", "staff", "associate", "junior", "jr", "vp", "of", "and", "the", "for",
  "engineer", "engineering", "executive", "specialist", "analyst", "officer", "global", "group", "chief", "intern", "assistant", "consultant", "in", "at",
]);

const words = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The words of the include keywords that name the role family ("product" from "product manager"). */
export function familyWords(profile: Profile): string[] {
  const out = new Set<string>();
  for (const k of profile.includeTitleKeywords) for (const w of words(k)) if (w.length >= 3 && !GENERIC_WORDS.has(w)) out.add(w);
  return [...out];
}

export interface SkippedTitles {
  /** Postings skipped for matching no keyword whose title shares a family word with your keywords. */
  total: number;
  /** Most frequent titles first. */
  titles: { title: string; count: number }[];
}

/**
 * Jobs the pre-filter dropped only because the title matched no keyword, narrowed to titles that look like
 * your target family (they share a word such as "product" with your include keywords), most frequent first.
 * Pure database read and string matching: no model is called, and nothing is loosened; it only tells you.
 */
export function skippedTitleHints(db: DatabaseSync, profile: Profile, limit = 5): SkippedTitles {
  const family = familyWords(profile);
  if (family.length === 0) return { total: 0, titles: [] };
  const rows = db
    .prepare("SELECT title, COUNT(*) AS n FROM jobs WHERE status = 'filtered_out' AND prefilter_reason = ? AND closed_at IS NULL GROUP BY lower(trim(title))")
    .all(NO_KEYWORD_REASON) as { title: string; n: number }[];
  const looksLikeFamily = (title: string) => words(title).some((w) => family.includes(w) || (w.endsWith("s") && family.includes(w.slice(0, -1))));
  const matching = rows
    .filter((r) => looksLikeFamily(r.title) && !profile.excludeTitleKeywords.some((k) => titleExcluded(r.title, k, profile.includeTitleKeywords)))
    .map((r) => ({ title: r.title.trim(), count: Number(r.n) }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
  return { total: matching.reduce((n, r) => n + r.count, 0), titles: matching.slice(0, limit) };
}
