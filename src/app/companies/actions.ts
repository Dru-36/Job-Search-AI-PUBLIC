"use server";

import { revalidatePath } from "next/cache";
import { ATS_LABEL, detectAts, detectAtsInHtml, guessName, type DetectedBoard } from "@/lib/ats-detect";
import { readOwnCompanies, saveCompanies, type FieldError } from "@/lib/profile-store";
import { COUNTRY_FILTER_ATS } from "@/lib/profile";
import { fetchCompanyBoard, type FetchInit } from "@/lib/sources";
import { MAX_PAGE_BYTES, readJson, readText } from "@/lib/sources/http";
import { parseWorkdayBoard } from "@/lib/sources/workday";
import type { Ats, Company } from "@/lib/types";

const ATS = Object.keys(ATS_LABEL) as Ats[];
/** The Check reports how many postings are in India: the owner's first target. */
const CHECK_COUNTRY = "IN";

export interface CheckInput {
  url?: string;
  name?: string;
  ats?: string;
  board?: string;
  /** Workday and SmartRecruiters: only postings in this country (ISO code). Empty = everywhere. */
  country?: string;
}

export interface CheckResult {
  ok: boolean;
  /** The entry that was checked (from the URL, or the fields as typed). */
  company: Company | null;
  /** How the board was found: "url", "page" (linked from a careers page) or "fields". */
  via: "url" | "page" | "fields" | null;
  /** Open postings the board reports (within the country filter, when one is set). */
  count: number;
  /** Of all its postings, how many are in India (null when the system can't tell from one page). */
  inIndia: number | null;
  sample: string[];
  /** Something worth knowing even though the check worked. */
  note: string | null;
  error: string | null;
}

async function fetchJson(url: string, init?: FetchInit): Promise<unknown> {
  const post = init?.body !== undefined;
  const res = await fetch(url, {
    method: post ? "POST" : "GET",
    headers: post ? { accept: "application/json", "content-type": "application/json" } : { accept: "application/json" },
    body: post ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404) throw new Error("No board with that name: the system answered 404 Not Found. Check the spelling.");
  if (!res.ok) throw new Error(`The board answered ${res.status} ${res.statusText}.`);
  return readJson(res);
}

async function fromCareersPage(url: string): Promise<DetectedBoard | null> {
  const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
  if (!/^https?:$/.test(u.protocol)) return null;
  const res = await fetch(u, { headers: { "user-agent": "job-search-ai (personal job search)", accept: "text/html" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`The careers page answered ${res.status} ${res.statusText}.`);
  // The careers page may simply redirect to the job system.
  return detectAts(res.url) ?? detectAtsInHtml((await readText(res, MAX_PAGE_BYTES)).slice(0, 3_000_000));
}

/** Works out the board (from a URL or the typed fields) and fetches it, so typos show before saving. */
export async function checkBoardAction(input: CheckInput): Promise<CheckResult> {
  const empty: CheckResult = { ok: false, company: null, via: null, count: 0, inIndia: null, sample: [], note: null, error: null };
  let company: Company | null = null;
  let via: CheckResult["via"] = null;
  const url = input.url?.trim();
  try {
    if (url) {
      const hit = detectAts(url);
      if (hit) {
        company = withCountry({ name: input.name?.trim() || hit.name, ats: hit.ats, board: hit.board }, input.country);
        via = "url";
      } else {
        const found = await fromCareersPage(url).catch((err: Error) => {
          throw new Error(`Couldn't read that page (${err.message}).`);
        });
        if (!found) {
          return {
            ...empty,
            error:
              "That page doesn't link to a Greenhouse, Lever, Ashby, Workday or SmartRecruiters board. If the company uses another system or its own site, add its jobs one at a time from Add a job.",
          };
        }
        company = withCountry({ name: input.name?.trim() || found.name, ats: found.ats, board: found.board }, input.country);
        via = "page";
      }
    } else {
      const ats = ATS.find((a) => a === input.ats);
      const board = input.board?.trim();
      if (!ats || !board) return { ...empty, error: "Paste a URL, or choose the job system and type the board name." };
      if (ats === "workday" && !parseWorkdayBoard(board)) {
        return { ...empty, error: "A Workday board is written tenant.wdN/Site, e.g. acme.wd5/External for acme.wd5.myworkdayjobs.com/External. Pasting the careers URL is easier." };
      }
      company = withCountry({ name: input.name?.trim() || guessName(board), ats, board }, input.country);
      via = "fields";
    }
    // One page and no descriptions: enough to prove the board answers, without loading thousands of postings.
    const read = await fetchCompanyBoard(company, fetchJson, { describe: () => false, maxPages: 1, countCountry: CHECK_COUNTRY, delayMs: 200 });
    const note =
      company.ats === "smartrecruiters" && read.total === 0
        ? "SmartRecruiters answers the same for a company ID it doesn't know as for one with no openings: check the ID if you expected postings."
        : read.total > read.jobs.length && read.jobs.length > 0
          ? `The sample is from the first page; the morning run reads up to ${company.ats === "workday" ? 500 : 1000} postings and fetches descriptions only for those that match your titles.`
          : null;
    return {
      ok: true, company, via, count: read.total, inIndia: read.countryCount, note, error: null,
      sample: read.jobs.slice(0, 5).map((j) => `${j.title}${j.location ? ` · ${j.location}` : ""}`),
    };
  } catch (err) {
    return { ...empty, company, via, error: (err as Error).message };
  }
}

/** Keeps a country filter only where the system supports one. */
function withCountry(company: Company, country: string | undefined): Company {
  const c = country?.trim().toUpperCase();
  return c && (COUNTRY_FILTER_ATS as readonly string[]).includes(company.ats) ? { ...company, country: c } : company;
}

export interface SaveCompaniesResult {
  ok: boolean;
  errors: FieldError[];
  message: string | null;
}

/** The list on disk, or why it can't be read. An unreadable file is never treated as empty: saving would wipe it. */
function current(): { list: Company[] } | { problem: SaveCompaniesResult } {
  const own = readOwnCompanies();
  if (!own.exists) return { list: [] };
  if ("value" in own) return { list: own.value };
  return { problem: { ok: false, errors: [], message: `Your watch list file can't be read, so nothing was changed: ${own.error}` } };
}

/** Adds one company. The board is fetched first; a board that doesn't answer is refused unless `force`. */
export async function addCompanyAction(company: Company, force = false): Promise<SaveCompaniesResult & { check?: CheckResult }> {
  const now = current();
  if ("problem" in now) return now.problem;
  if (!force) {
    const check = await checkBoardAction({ name: company.name, ats: company.ats, board: company.board, country: company.country });
    if (!check.ok) return { ok: false, errors: [], message: check.error, check };
  }
  const r = saveCompanies([...now.list, withCountry({ name: company.name, ats: company.ats, board: company.board }, company.country)]);
  if (!r.ok) return { ok: false, errors: r.errors, message: r.errors.map((e) => `${e.where}: ${e.message}`).join(" ") };
  revalidatePath("/companies");
  revalidatePath("/setup");
  return { ok: true, errors: [], message: `Added ${company.name}.` };
}

export async function removeCompanyAction(ats: string, board: string): Promise<SaveCompaniesResult> {
  const now = current();
  if ("problem" in now) return now.problem;
  const { list } = now;
  const next = list.filter((c) => !(c.ats === ats && c.board === board));
  if (next.length === list.length) return { ok: false, errors: [], message: "That company wasn't on the list." };
  const r = saveCompanies(next);
  if (!r.ok) return { ok: false, errors: r.errors, message: "Couldn't save." };
  revalidatePath("/companies");
  revalidatePath("/setup");
  return { ok: true, errors: [], message: null };
}
