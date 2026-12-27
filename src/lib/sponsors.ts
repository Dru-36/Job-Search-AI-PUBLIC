import type { DatabaseSync } from "node:sqlite";
import { logEvent, now } from "./db";
import { countryName, evaluateEligibility, type EligibilityResult, type Mobility, type WorkAuth } from "./mobility";
import { parseTable, type Rows } from "./tabular";
import type { Profile } from "./types";

/**
 * Public lists of employers that sponsor work visas, used as evidence when a posting in a
 * country where you need sponsorship doesn't say whether it sponsors.
 *
 * Only some countries publish one. Singapore, Australia and Germany don't publish a list of
 * sponsoring employers, so jobs there keep relying on what the posting says.
 */

/** Downloads a URL as raw bytes. Injected in tests. */
export type BinaryFetcher = (url: string) => Promise<{ body: Buffer; contentType: string; url: string }>;

export const defaultBinaryFetcher: BinaryFetcher = async (url) => {
  const res = await fetch(url, { headers: { "user-agent": "job-search-ai (personal job search)" }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return { body: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "", url: res.url || url };
};

export interface SponsorEntry {
  name: string;
  /** Extra columns worth keeping: KvK number, permits issued, town. */
  details: Record<string, string>;
}

export interface Register {
  id: string;
  country: string;
  label: string;
  /**
   * "required": you can only be sponsored by an employer on this list (Netherlands: a highly
   * skilled migrant permit needs an IND recognised sponsor), so being absent is a real warning.
   * "history": the list shows employers that sponsored recently (Ireland: permits issued), so
   * being on it is strong evidence and being absent says little.
   */
  strength: "required" | "history";
  /** Where the list is published, for you to check by hand. */
  pageUrl: string;
  /** Fetches and parses the current list. */
  fetch: (fetcher: BinaryFetcher) => Promise<SponsorEntry[]>;
}

const NAME_HEADER = /^(organi[sz]ation|organisatie|employer|company|naam|name|bedrijf)/i;

/**
 * Finds the header row (the first row with a name-like column within the first 25 rows),
 * then reads one entry per later row. Columns other than the name are kept as details.
 */
export function rowsToEntries(rows: Rows): SponsorEntry[] {
  const headerAt = rows.slice(0, 25).findIndex((r) => r.some((c) => NAME_HEADER.test(c)));
  if (headerAt < 0) {
    // No header: a one-column list of names (or the first column is the name).
    return rows.filter((r) => r[0] && r[0].length > 1).map((r) => ({ name: r[0], details: {} }));
  }
  const header = rows[headerAt];
  const nameCol = header.findIndex((c) => NAME_HEADER.test(c));
  return rows
    .slice(headerAt + 1)
    .filter((r) => (r[nameCol] ?? "").length > 1 && !NAME_HEADER.test(r[nameCol]))
    .filter((r) => !/^(total|grand total)$/i.test(r[nameCol]))
    .map((r) => ({
      name: r[nameCol],
      details: Object.fromEntries(
        header.map((h, i) => [h, r[i] ?? ""] as const).filter(([h, v], i) => i !== nameCol && h && v),
      ),
    }));
}

/** Absolute links on a page whose URL matches a pattern (for "download the latest list" pages). */
export function findLinks(html: string, base: string, pattern: RegExp): string[] {
  return [...html.matchAll(/href="([^"]+)"/gi)]
    .map((m) => new URL(m[1].replace(/&amp;/g, "&"), base).toString())
    .filter((u) => pattern.test(u));
}

export const REGISTERS: Record<string, Register> = {
  "nl-ind": {
    id: "nl-ind",
    country: "NL",
    label: "IND public register of recognised sponsors (regular labour and highly skilled migrants)",
    strength: "required",
    pageUrl: "https://ind.nl/en/public-register-recognised-sponsors/public-register-regular-labour-and-highly-skilled-migrants",
    async fetch(fetcher) {
      const page = await fetcher(this.pageUrl);
      // The IND shows the register as a table and may also link a spreadsheet; take whichever exists.
      const html = page.body.toString("utf8");
      const sheet = findLinks(html, page.url, /\.(xlsx|csv)(\?|$)/i)[0];
      if (sheet) {
        const file = await fetcher(sheet);
        return rowsToEntries(parseTable(file.body, sheet));
      }
      return rowsToEntries(parseTable(page.body, "register.html"));
    },
  },
  "ie-dete": {
    id: "ie-dete",
    country: "IE",
    label: "DETE employment permits issued to companies (this year)",
    strength: "history",
    pageUrl: `https://enterprise.gov.ie/en/publications/employment-permit-statistics-${new Date().getFullYear()}.html`,
    async fetch(fetcher) {
      let page;
      try {
        page = await fetcher(this.pageUrl);
      } catch {
        // Early in January this year's page may not exist yet.
        page = await fetcher(this.pageUrl.replace(/\d{4}\.html$/, `${new Date().getFullYear() - 1}.html`));
      }
      const links = findLinks(page.body.toString("utf8"), page.url, /\.xlsx(\?|$)/i);
      const companies = links.find((u) => /compan/i.test(u)) ?? links[0];
      if (!companies) throw new Error(`no "permits issued to companies" spreadsheet linked from ${page.url}`);
      const file = await fetcher(companies);
      return rowsToEntries(parseTable(file.body, companies));
    },
  },
};

/** Registers for the countries where you said you need sponsorship. */
export function registersFor(mobility: Mobility | undefined): Register[] {
  const sponsored = new Set((mobility?.targets ?? []).filter((t) => t.mode === "relocate_sponsored").map((t) => t.country));
  return Object.values(REGISTERS).filter((r) => sponsored.has(r.country));
}

/* ---------- Matching company names ---------- */

/** Legal forms and filler that differ between a posting ("Adyen") and a register ("Adyen N.V."). */
const NOISE = new Set([
  "bv", "nv", "vof", "cv", "ltd", "limited", "unlimited", "gmbh", "mbh", "ag", "se", "kg", "plc", "inc", "incorporated", "llc", "llp", "lp",
  "pty", "pte", "co", "corp", "corporation", "company", "uc", "dac", "clg", "teoranta", "sa", "sas", "sarl", "srl", "spa", "ab", "as", "aps", "oy",
  "the", "and", "of", "holding", "holdings", "group", "international", "global", "europe", "emea",
  "nederland", "netherlands", "the netherlands", "ireland", "benelux", "branch", "private",
]);

/** Lower case, no accents, no punctuation, no legal form: "Booking.com B.V." → "bookingcom". */
export function normalizeCompany(name: string): string {
  const tokens = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\([^)]*\)/g, " ") // "(Amsterdam branch)"
    .replace(/\./g, "") // "b.v." → "bv", "booking.com" → "bookingcom"
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const kept = tokens.filter((t) => !NOISE.has(t));
  return (kept.length ? kept : tokens).join(" ");
}

export interface SponsorMatch {
  registerId: string;
  country: string;
  name: string;
  details: Record<string, string>;
  /** exact: same name once legal forms are removed. prefix: the register name starts with the company's ("Philips" → "Philips Consumer Lifestyle"). */
  kind: "exact" | "prefix";
}

/** Looks a company up in one country's registers. Exact matches first; prefix matches only for names of 4+ characters. */
export function findSponsor(db: DatabaseSync, company: string, country: string): SponsorMatch | null {
  const key = normalizeCompany(company);
  if (!key) return null;
  const pick = (sql: string, ...args: string[]) =>
    db.prepare(`SELECT register_id, country, name, details FROM sponsors WHERE country = ? AND ${sql} ORDER BY length(normalized) LIMIT 1`).get(country, ...args) as
      | { register_id: string; country: string; name: string; details: string | null }
      | undefined;
  const exact = pick("normalized = ?", key);
  const prefix = exact || key.length < 4 ? undefined : pick("substr(normalized, 1, ?) = ?", String(key.length + 1), `${key} `);
  const row = exact ?? prefix;
  if (!row) return null;
  return {
    registerId: row.register_id,
    country: row.country,
    name: row.name,
    details: row.details ? JSON.parse(row.details) : {},
    kind: exact ? "exact" : "prefix",
  };
}

/* ---------- Storing a register ---------- */

export interface SyncResult {
  registerId: string;
  count: number;
  previous: number;
  /** Set when the new list was refused and the old one kept. */
  refused?: string;
}

export function registerCount(db: DatabaseSync, registerId: string): number {
  return Number((db.prepare("SELECT COUNT(*) AS n FROM sponsors WHERE register_id = ?").get(registerId) as { n: number }).n);
}

/**
 * Replaces one register's entries. A list that shrank by more than half is refused and the
 * old one kept: that usually means the page changed shape and the parser read the wrong table.
 */
export function storeRegister(db: DatabaseSync, register: Pick<Register, "id" | "country">, entries: SponsorEntry[], opts: { force?: boolean; source?: string } = {}): SyncResult {
  const previous = registerCount(db, register.id);
  const unique = new Map<string, SponsorEntry>();
  for (const e of entries) {
    const key = normalizeCompany(e.name);
    if (key && !unique.has(key)) unique.set(key, e);
  }
  const result: SyncResult = { registerId: register.id, count: unique.size, previous };
  if (unique.size === 0) result.refused = "no employer names found";
  else if (!opts.force && previous > 0 && unique.size < previous / 2) {
    result.refused = `only ${unique.size} names, down from ${previous}; kept the old list (use --force if this is right)`;
  }
  if (result.refused) {
    logEvent(db, "sponsor_sync", { ...result, source: opts.source });
    return result;
  }
  const at = now();
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM sponsors WHERE register_id = ?").run(register.id);
    const insert = db.prepare("INSERT INTO sponsors (register_id, country, name, normalized, details, updated_at) VALUES (?, ?, ?, ?, ?, ?)");
    for (const [key, e] of unique) insert.run(register.id, register.country, e.name, key, Object.keys(e.details).length ? JSON.stringify(e.details) : null, at);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  logEvent(db, "sponsor_sync", { ...result, source: opts.source });
  return result;
}

/** Downloads a register and stores it. */
export async function syncRegister(db: DatabaseSync, register: Register, fetcher: BinaryFetcher = defaultBinaryFetcher, opts: { force?: boolean } = {}): Promise<SyncResult> {
  const entries = await register.fetch(fetcher);
  return storeRegister(db, register, entries, { ...opts, source: register.pageUrl });
}

/** Loads a register from a file you downloaded yourself (CSV, .xlsx or a saved HTML page). */
export function importRegister(db: DatabaseSync, registerId: string, content: Buffer, fileName: string, opts: { force?: boolean } = {}): SyncResult {
  const register = REGISTERS[registerId];
  if (!register) throw new Error(`Unknown register "${registerId}". Use one of: ${Object.keys(REGISTERS).join(", ")}`);
  return storeRegister(db, register, rowsToEntries(parseTable(content, fileName)), { ...opts, source: fileName });
}

export interface RegisterStatus {
  register: Register;
  count: number;
  updatedAt: string | null;
}

export function registerStatus(db: DatabaseSync): RegisterStatus[] {
  return Object.values(REGISTERS).map((register) => {
    const row = db.prepare("SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM sponsors WHERE register_id = ?").get(register.id) as { n: number; at: string | null };
    return { register, count: Number(row.n), updatedAt: row.at };
  });
}

/** Registers you need (from your targets) that are empty or older than maxAgeDays. */
export function staleRegisters(db: DatabaseSync, mobility: Mobility | undefined, maxAgeDays = 7, at = new Date()): Register[] {
  const status = new Map(registerStatus(db).map((s) => [s.register.id, s]));
  return registersFor(mobility).filter((r) => {
    const s = status.get(r.id);
    return !s?.updatedAt || at.getTime() - new Date(s.updatedAt).getTime() > maxAgeDays * 86_400_000;
  });
}

export function searchSponsors(db: DatabaseSync, query: string, limit = 50): { registerId: string; country: string; name: string; details: Record<string, string> }[] {
  const key = normalizeCompany(query);
  if (!key) return [];
  const rows = db
    .prepare("SELECT register_id, country, name, details FROM sponsors WHERE normalized LIKE ? ORDER BY normalized != ?, length(normalized) LIMIT ?")
    .all(`%${key}%`, key, limit) as { register_id: string; country: string; name: string; details: string | null }[];
  return rows.map((r) => ({ registerId: r.register_id, country: r.country, name: r.name, details: r.details ? JSON.parse(r.details) : {} }));
}

/* ---------- Using the evidence ---------- */

/**
 * Adds register evidence to an eligibility decision. Only touches jobs in a country where you
 * need sponsorship and the posting doesn't say either way; an explicit "we don't sponsor" in the
 * posting always wins over the register.
 */
export function withSponsorEvidence(
  db: DatabaseSync, result: EligibilityResult, workAuth: WorkAuth | null | undefined, company: string,
): EligibilityResult {
  if (result.status !== "risky" || result.mode !== "relocate_sponsored" || !result.country) return result;
  if (workAuth?.sponsorship !== "not_mentioned") return result;
  const registers = Object.values(REGISTERS).filter((r) => r.country === result.country && registerCount(db, r.id) > 0);
  if (!registers.length) return result; // no published list for this country, or not synced yet
  const match = findSponsor(db, company, result.country);
  const name = countryName(result.country);
  if (match) {
    const register = REGISTERS[match.registerId];
    const how = match.kind === "exact" ? "" : ` (matched "${match.name}")`;
    const permits = Object.entries(match.details).find(([k]) => /permit|total|number/i.test(k))?.[1];
    const evidence =
      register?.strength === "required"
        ? `${company} is an IND recognised sponsor${how}`
        : `${company} received${permits ? ` ${permits}` : ""} employment permits this year${how}`;
    return { ...result, status: "eligible", reason: `In ${name}; sponsorship not mentioned, but ${evidence}` };
  }
  const required = registers.some((r) => r.strength === "required");
  return {
    ...result,
    reason: required
      ? `In ${name}; sponsorship not mentioned, and ${company} isn't on the IND register of recognised sponsors (check its legal name on /sponsors)`
      : `${result.reason}; ${company} isn't among this year's permit holders`,
  };
}

/**
 * Re-runs the eligibility check on every open, undecided job that has been scored, using the
 * stored workAuth. Run after a register sync or a change to your mobility profile; it costs no model calls.
 */
export function reevaluateEligibility(db: DatabaseSync, profile: Profile): { checked: number; changed: number } {
  const rows = db
    .prepare("SELECT id, company, work_auth, eligibility, eligibility_reason FROM jobs WHERE work_auth IS NOT NULL AND status IN ('scored', 'snoozed') AND closed_at IS NULL")
    .all() as { id: string; company: string; work_auth: string; eligibility: string; eligibility_reason: string | null }[];
  const update = db.prepare("UPDATE jobs SET eligibility = ?, eligibility_reason = ?, job_country = ?, work_mode = ? WHERE id = ?");
  let changed = 0;
  for (const r of rows) {
    const workAuth = JSON.parse(r.work_auth) as WorkAuth;
    const result = withSponsorEvidence(db, evaluateEligibility(workAuth, profile.mobility), workAuth, r.company);
    if (result.status !== r.eligibility || result.reason !== r.eligibility_reason) changed += 1;
    update.run(result.status, result.reason || null, result.country, result.mode, r.id);
  }
  return { checked: rows.length, changed };
}
