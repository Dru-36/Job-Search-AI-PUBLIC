/*
 * People you know: contacts, matching them to companies, referral asks and their follow-ups.
 *
 * Everything here is a draft or a record for the user to act on. Nothing sends a message, logs in
 * anywhere or reads LinkedIn: contacts come from the user's own LinkedIn data export (Connections.csv)
 * or a manual form, and live only in the local database.
 *
 * Exports other code wires in:
 *   contactsAt(db, companyName)          people you know at a company (handles "Google India Pvt Ltd" = "Google")
 *   pendingReferralFor(db, companyName)  an ask still waiting on an answer, to warn before a cold application
 *   setApplicationChannel(...)           sets applications.channel, tolerating a missing column
 */
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { now as nowIso } from "./db";
import { assertClaudeBudget, loggedCall } from "./claude-calls";
import type { JsonModel } from "./engines/claude-code";
import { makeFlag, numbersIn, ruleCheck, type ClaimFlag } from "./claims";
import { normalizeCompany } from "./sponsors";
import { parseCsv } from "./tabular";
import type { Profile } from "./types";

/* ---------- Dates ---------- */

const DAY = 86_400_000;
/** YYYY-MM-DD in local time. */
export function isoDate(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}
export function daysBetween(from: string, to: string): number {
  const f = from.split("-").map(Number);
  const t = to.split("-").map(Number);
  return Math.round((Date.UTC(t[0], t[1] - 1, t[2]) - Date.UTC(f[0], f[1] - 1, f[2])) / DAY);
}

/* ---------- Reading a LinkedIn export ---------- */

export interface ParsedContact {
  name: string;
  company: string;
  position: string;
  url: string | null;
  email: string | null;
  connectedOn: string | null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ymd = (y: string | number, m: number, d: string | number) => {
  const dd = Number(d);
  if (m < 1 || m > 12 || dd < 1 || dd > 31) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
};
const monthIndex = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/**
 * LinkedIn's "Connected On" as YYYY-MM-DD. Accepts "04 Jan 2024" (what the export is described as using),
 * "Jan 4, 2024", ISO dates, and numeric "04/01/2024". A numeric date is read as day/month or month/day per
 * `slashOrder` (see detectSlashOrder); with no way to tell, it returns null rather than guess. Anything else: null.
 */
export function parseConnectedOn(text: string, slashOrder: "dmy" | "mdy" | null = null): string | null {
  const t = text.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(t);
  if (m) return ymd(m[1], Number(m[2]), m[3]);
  m = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})\.?,?[\s-]+(\d{4})$/.exec(t);
  if (m && monthIndex(m[2]) > 0) return ymd(m[3], monthIndex(m[2]), m[1]);
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(t);
  if (m && monthIndex(m[1]) > 0) return ymd(m[3], monthIndex(m[1]), m[2]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const order = a > 12 ? "dmy" : b > 12 ? "mdy" : slashOrder;
    if (order === "dmy") return ymd(m[3], b, a);
    if (order === "mdy") return ymd(m[3], a, b);
  }
  return null;
}

/** Which way a file writes numeric dates, judged from the whole column: any "25/03/2024" means day first, "03/25/2024" month first. */
export function detectSlashOrder(values: string[]): "dmy" | "mdy" | null {
  let dmy = false, mdy = false;
  for (const v of values) {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}$/.exec(v.trim());
    if (!m) continue;
    if (Number(m[1]) > 12) dmy = true;
    if (Number(m[2]) > 12) mdy = true;
  }
  return dmy && !mdy ? "dmy" : mdy && !dmy ? "mdy" : null;
}

export interface ConnectionsParse {
  contacts: ParsedContact[];
  /** Rows without a name. */
  skipped: number;
  /** Lines before the header row (LinkedIn puts a "Notes:" paragraph there). */
  preambleLines: number;
}

/**
 * LinkedIn's Connections.csv. Third-party descriptions of the export (LinkedIn's own help page doesn't give the layout)
 * agree it starts with a few lines before the header, though the count varies (two or three):
 *   Notes:
 *   "When exporting your connection data, you may notice that some of the email addresses are missing. ..."
 *   (blank line)
 *   First Name,Last Name,URL,Email Address,Company,Position,Connected On
 * So this finds the header row by its column names (anywhere, or at the very top when there is no preamble), reads
 * columns by name rather than position, tolerates a byte-order mark, a missing email/URL/date column, a few header
 * spellings, a single "Name" column, and several date formats.
 */
export function parseConnections(text: string): ConnectionsParse {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
  const headerAt = rows.findIndex((r) => {
    const cells = r.map(norm);
    const hasName = (cells.includes("firstname") && (cells.includes("lastname") || cells.includes("company"))) || ((cells.includes("name") || cells.includes("fullname")) && (cells.includes("company") || cells.includes("companyname") || cells.includes("position")));
    return hasName && cells.length >= 2;
  });
  if (headerAt < 0) throw new Error("This doesn't look like LinkedIn's Connections.csv: no row with \"First Name\" and \"Last Name\" columns was found.");
  const col: Record<string, number> = {};
  rows[headerAt].forEach((h, i) => { const k = norm(h); if (k && !(k in col)) col[k] = i; });
  const get = (r: string[], ...keys: string[]) => {
    for (const k of keys) if (k in col && r[col[k]]) return r[col[k]].trim();
    return "";
  };
  const body = rows.slice(headerAt + 1);
  const dateKeys = ["connectedon", "connected", "connectiondate", "connecteddate", "dateconnected"];
  const order = detectSlashOrder(body.map((r) => get(r, ...dateKeys)));
  const contacts: ParsedContact[] = [];
  let skipped = 0;
  for (const r of body) {
    const name = get(r, "firstname") || get(r, "lastname")
      ? [get(r, "firstname"), get(r, "lastname")].filter(Boolean).join(" ").trim()
      : get(r, "name", "fullname");
    if (!name) { skipped++; continue; }
    contacts.push({
      name,
      company: get(r, "company", "companyname", "organization"),
      position: get(r, "position", "title", "jobtitle"),
      url: get(r, "url", "profileurl", "linkedinurl", "linkedinprofile") || null,
      email: get(r, "emailaddress", "email") || null,
      connectedOn: parseConnectedOn(get(r, ...dateKeys), order),
    });
  }
  return { contacts, skipped, preambleLines: headerAt };
}

/* ---------- Matching companies ---------- */

/** Words that only describe a local branch or legal arm ("Google India Pvt Ltd", "Walmart Global Tech India"). */
const BRANCH_WORDS = new Set([
  "india", "indian", "pvt", "private", "ltd", "limited", "asia", "apac", "apj", "south", "technologies", "technology", "tech", "software",
  "development", "centre", "center", "labs", "solutions", "internet", "operations", "engineering", "rd",
]);

/** Same company once legal forms and a local-branch suffix are ignored. "Tata" does not match "Tata Motors"; "ING" does not match "INGKA". */
export function companiesMatch(a: string, b: string): boolean {
  const ta = normalizeCompany(a).split(" ").filter(Boolean);
  const tb = normalizeCompany(b).split(" ").filter(Boolean);
  if (!ta.length || !tb.length) return false;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (!short.every((t, i) => long[i] === t)) return false;
  return long.slice(short.length).every((t) => BRANCH_WORDS.has(t));
}

/* ---------- Contacts ---------- */

export interface Contact {
  id: number;
  source: "linkedin" | "manual";
  name: string;
  company: string;
  position: string;
  relationship: string;
  url: string | null;
  email: string | null;
  connectedOn: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

type Row = Record<string, string | number | null>;
const toContact = (r: Row): Contact => ({
  id: Number(r.id), source: r.source as Contact["source"], name: String(r.name), company: String(r.company), position: String(r.position),
  relationship: String(r.relationship), url: (r.url as string) ?? null, email: (r.email as string) ?? null,
  connectedOn: (r.connected_on as string) ?? null, notes: String(r.notes), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});

/** Profile URL without scheme, query, "www." or a trailing slash, lower case. */
function urlKey(url: string): string {
  return url.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
}
function dedupeKey(c: { name: string; company: string; url?: string | null }): string {
  return c.url && urlKey(c.url) ? `url:${urlKey(c.url)}` : `name:${c.name.toLowerCase().replace(/\s+/g, " ").trim()}|${normalizeCompany(c.company)}`;
}

export interface ImportResult { added: number; updated: number; skipped: number; total: number }

/** Adds contacts or updates the ones already stored (same profile URL, or same name and company). Notes and "how you know them" are never overwritten. */
export function upsertContacts(db: DatabaseSync, list: ParsedContact[], source: Contact["source"], relationship = ""): ImportResult {
  const find = db.prepare("SELECT id FROM contacts WHERE dedupe_key = ?");
  const insert = db.prepare(
    `INSERT INTO contacts (dedupe_key, source, name, company, company_key, position, relationship, url, email, connected_on, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE contacts SET name = ?, company = ?, company_key = ?, position = ?, url = COALESCE(?, url), email = COALESCE(?, email),
       connected_on = COALESCE(?, connected_on), updated_at = ? WHERE id = ?`,
  );
  const result: ImportResult = { added: 0, updated: 0, skipped: 0, total: list.length };
  const t = nowIso();
  db.exec("BEGIN");
  try {
    for (const c of list) {
      if (!c.name.trim()) { result.skipped++; continue; }
      const key = dedupeKey(c);
      const hit = find.get(key) as { id: number } | undefined;
      if (hit) {
        update.run(c.name, c.company, normalizeCompany(c.company), c.position, c.url, c.email, c.connectedOn, t, hit.id);
        result.updated++;
      } else {
        insert.run(key, source, c.name, c.company, normalizeCompany(c.company), c.position, relationship, c.url, c.email, c.connectedOn, t, t);
        result.added++;
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return result;
}

export function importConnections(db: DatabaseSync, csvText: string): ImportResult & { preambleLines: number } {
  const parsed = parseConnections(csvText);
  const r = upsertContacts(db, parsed.contacts, "linkedin");
  return { ...r, skipped: r.skipped + parsed.skipped, preambleLines: parsed.preambleLines };
}

export interface ManualContact { name: string; company: string; position?: string; relationship?: string; url?: string; email?: string }

/** The manual form. Typing a person who is already stored updates them, including "how you know them". */
export function addManualContact(db: DatabaseSync, input: ManualContact): Contact {
  const name = input.name.trim();
  if (!name) throw new Error("Enter their name.");
  if (!input.company.trim()) throw new Error("Enter the company they work at.");
  const parsed: ParsedContact = { name, company: input.company.trim(), position: input.position?.trim() ?? "", url: input.url?.trim() || null, email: input.email?.trim() || null, connectedOn: null };
  upsertContacts(db, [parsed], "manual", input.relationship?.trim() ?? "");
  const row = db.prepare("SELECT * FROM contacts WHERE dedupe_key = ?").get(dedupeKey(parsed)) as Row;
  if (input.relationship?.trim()) db.prepare("UPDATE contacts SET relationship = ? WHERE id = ?").run(input.relationship.trim(), row.id);
  return getContact(db, Number(row.id))!;
}

export function getContact(db: DatabaseSync, id: number): Contact | null {
  const r = db.prepare("SELECT * FROM contacts WHERE id = ?").get(id) as Row | undefined;
  return r ? toContact(r) : null;
}

export function updateContact(db: DatabaseSync, id: number, patch: { relationship?: string; notes?: string; position?: string }): void {
  const c = getContact(db, id);
  if (!c) throw new Error("No such contact");
  db.prepare("UPDATE contacts SET relationship = ?, notes = ?, position = ?, updated_at = ? WHERE id = ?").run(
    patch.relationship?.trim() ?? c.relationship, patch.notes?.trim() ?? c.notes, patch.position?.trim() ?? c.position, nowIso(), id,
  );
}

export function deleteContact(db: DatabaseSync, id: number): void {
  db.prepare("DELETE FROM contacts WHERE id = ?").run(id);
}

export function listContacts(db: DatabaseSync, opts: { q?: string; limit?: number; offset?: number } = {}): { contacts: Contact[]; total: number } {
  const q = opts.q?.trim().toLowerCase();
  const where = q ? "WHERE lower(name || ' ' || company || ' ' || position) LIKE ?" : "";
  const args = q ? [`%${q.replace(/[%_]/g, "")}%`] : [];
  const total = Number((db.prepare(`SELECT COUNT(*) AS n FROM contacts ${where}`).get(...args) as { n: number }).n);
  const rows = db.prepare(`SELECT * FROM contacts ${where} ORDER BY name COLLATE NOCASE LIMIT ? OFFSET ?`).all(...args, opts.limit ?? 50, opts.offset ?? 0) as Row[];
  return { contacts: rows.map(toContact), total };
}

export function contactCount(db: DatabaseSync): number {
  return Number((db.prepare("SELECT COUNT(*) AS n FROM contacts").get() as { n: number }).n);
}

/** People you know at a company. Matches "Google" with "Google India Pvt Ltd" but not "ING" with "INGKA". */
export function contactsAt(db: DatabaseSync, companyName: string): Contact[] {
  const key = normalizeCompany(companyName);
  const first = key.split(" ")[0];
  if (!first) return [];
  const rows = db
    .prepare("SELECT * FROM contacts WHERE company_key = ? OR company_key LIKE ? ORDER BY name COLLATE NOCASE")
    .all(first, `${first} %`) as Row[];
  return rows.map(toContact).filter((c) => companiesMatch(c.company, companyName));
}

/* ---------- Referral asks ---------- */

export const ASK_STATUSES = ["drafted", "asked", "replied", "referred", "declined", "no_reply"] as const;
export type AskStatus = (typeof ASK_STATUSES)[number];
export const ASK_LABEL: Record<AskStatus, string> = {
  drafted: "Drafted", asked: "Asked", replied: "Replied", referred: "Referred", declined: "Declined", no_reply: "No reply",
};
/** Statuses you can move to from each one. referred and declined are final. */
export const ASK_NEXT: Record<AskStatus, AskStatus[]> = {
  drafted: ["asked"],
  asked: ["replied", "referred", "declined", "no_reply"],
  replied: ["referred", "declined", "no_reply"],
  no_reply: ["asked", "replied", "referred"],
  referred: [],
  declined: [],
};
export const FOLLOW_UP_DAYS = 4;

export interface ReferralAsk {
  id: number;
  contactId: number;
  contactName: string;
  contactCompany: string;
  jobId: string | null;
  company: string;
  jobTitle: string;
  jobUrl: string;
  message: string;
  achievementIds: string[];
  flags: ClaimFlag[];
  status: AskStatus;
  askedOn: string | null;
  followUpOn: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

const ASK_SELECT = `SELECT a.*, c.name AS contact_name, c.company AS contact_company FROM referral_asks a JOIN contacts c ON c.id = a.contact_id`;
const toAsk = (r: Row): ReferralAsk => ({
  id: Number(r.id), contactId: Number(r.contact_id), contactName: String(r.contact_name), contactCompany: String(r.contact_company),
  jobId: (r.job_id as string) ?? null, company: String(r.company), jobTitle: String(r.job_title), jobUrl: String(r.job_url),
  message: String(r.message), achievementIds: JSON.parse(String(r.achievement_ids)), flags: JSON.parse(String(r.flags)),
  status: r.status as AskStatus, askedOn: (r.asked_on as string) ?? null, followUpOn: (r.follow_up_on as string) ?? null,
  notes: String(r.notes), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});

export function getAsk(db: DatabaseSync, id: number): ReferralAsk | null {
  const r = db.prepare(`${ASK_SELECT} WHERE a.id = ?`).get(id) as Row | undefined;
  return r ? toAsk(r) : null;
}

export function listAsks(db: DatabaseSync, opts: { contactId?: number; company?: string } = {}): ReferralAsk[] {
  const rows = (opts.contactId
    ? db.prepare(`${ASK_SELECT} WHERE a.contact_id = ? ORDER BY a.id DESC`).all(opts.contactId)
    : db.prepare(`${ASK_SELECT} ORDER BY a.id DESC`).all()) as Row[];
  const asks = rows.map(toAsk);
  return opts.company ? asks.filter((a) => companiesMatch(a.company, opts.company!) || companiesMatch(a.contactCompany, opts.company!)) : asks;
}

/** Moves an ask along (drafted → asked → replied / referred / declined / no_reply). Asking sets the follow-up date to 4 days on. */
export function setAskStatus(db: DatabaseSync, id: number, status: AskStatus, today: string = isoDate()): ReferralAsk {
  const ask = getAsk(db, id);
  if (!ask) throw new Error("No such ask");
  if (!ASK_NEXT[ask.status].includes(status)) throw new Error(`An ask that is "${ASK_LABEL[ask.status]}" can't become "${ASK_LABEL[status]}".`);
  const fields: Record<string, string | null> = { status };
  if (status === "asked") {
    fields.asked_on = today;
    fields.follow_up_on = addDays(today, FOLLOW_UP_DAYS);
  } else {
    fields.follow_up_on = null;
  }
  const sets = Object.keys(fields).map((k) => `${k} = ?`).join(", ");
  db.prepare(`UPDATE referral_asks SET ${sets}, updated_at = ? WHERE id = ?`).run(...Object.values(fields), nowIso(), id);
  return getAsk(db, id)!;
}

export function setFollowUp(db: DatabaseSync, id: number, date: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Use a date like 2026-12-01.");
  db.prepare("UPDATE referral_asks SET follow_up_on = ?, updated_at = ? WHERE id = ? AND status IN ('asked', 'no_reply')").run(date, nowIso(), id);
}

export function setAskNotes(db: DatabaseSync, id: number, notes: string): void {
  db.prepare("UPDATE referral_asks SET notes = ?, updated_at = ? WHERE id = ?").run(notes.trim(), nowIso(), id);
}

export function deleteAsk(db: DatabaseSync, id: number): void {
  db.prepare("DELETE FROM referral_asks WHERE id = ?").run(id);
}

/** Asks whose follow-up date has come: still "asked" and due today or earlier. */
export function dueFollowUps(db: DatabaseSync, today: string = isoDate()): ReferralAsk[] {
  const rows = db.prepare(`${ASK_SELECT} WHERE a.status = 'asked' AND a.follow_up_on IS NOT NULL AND a.follow_up_on <= ? ORDER BY a.follow_up_on`).all(today) as Row[];
  return rows.map(toAsk);
}

export interface PendingReferral {
  askId: number;
  contactId: number;
  contactName: string;
  company: string;
  jobTitle: string;
  status: "asked" | "replied";
  askedOn: string | null;
  /** Whole days since the ask (null if the date is unknown). */
  daysAgo: number | null;
  followUpOn: string | null;
  /** Ready-made: "you asked Priya Nair for an introduction 2 days ago". */
  summary: string;
}

/**
 * An introduction you asked for at this company that hasn't been settled (asked, or replied but not yet referred),
 * so the approval step can say "wait, or apply anyway?". The most recent ask wins. Null when there is none.
 */
export function pendingReferralFor(db: DatabaseSync, companyName: string, today: string = isoDate()): PendingReferral | null {
  const rows = db.prepare(`${ASK_SELECT} WHERE a.status IN ('asked', 'replied') ORDER BY COALESCE(a.asked_on, a.created_at) DESC, a.id DESC`).all() as Row[];
  for (const r of rows) {
    const a = toAsk(r);
    if (!companiesMatch(a.company, companyName)) continue;
    const daysAgo = a.askedOn ? Math.max(0, daysBetween(a.askedOn, today)) : null;
    const when = daysAgo === null ? "" : daysAgo === 0 ? " today" : ` ${daysAgo} day${daysAgo === 1 ? "" : "s"} ago`;
    return {
      askId: a.id, contactId: a.contactId, contactName: a.contactName, company: a.company, jobTitle: a.jobTitle,
      status: a.status as "asked" | "replied", askedOn: a.askedOn, daysAgo, followUpOn: a.followUpOn,
      summary: a.status === "replied" ? `${a.contactName} replied about an introduction${when}` : `you asked ${a.contactName} for an introduction${when}`,
    };
  }
  return null;
}

/* ---------- Application channel ---------- */

export const CHANNELS = ["cold", "referral", "recruiter_inbound", "agency", "direct"] as const;
export type Channel = (typeof CHANNELS)[number];

/**
 * Sets applications.channel (and channel_note). The column is added by another change, so this checks for it first:
 * returns false, changing nothing, when the column (or the application) doesn't exist.
 */
export function setApplicationChannel(db: DatabaseSync, applicationId: number, channel: Channel, note?: string): boolean {
  if (!CHANNELS.includes(channel)) throw new Error(`Unknown channel "${channel}"`);
  const cols = (db.prepare("PRAGMA table_info(applications)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("channel")) return false;
  const sets = ["channel = ?"];
  const args: (string | number)[] = [channel];
  if (cols.includes("channel_note") && note !== undefined) { sets.push("channel_note = ?"); args.push(note); }
  if (cols.includes("updated_at")) { sets.push("updated_at = ?"); args.push(nowIso()); }
  const res = db.prepare(`UPDATE applications SET ${sets.join(", ")} WHERE id = ?`).run(...args, applicationId);
  return Number(res.changes) > 0;
}

/**
 * The referral came through: marks the ask referred and, if the job has an application, sets its channel to "referral"
 * with a note naming the person. `channelSet` is false when there is no application yet or no channel column.
 */
export function markReferred(db: DatabaseSync, askId: number, today: string = isoDate()): { ask: ReferralAsk; channelSet: boolean } {
  const ask = setAskStatus(db, askId, "referred", today);
  let channelSet = false;
  if (ask.jobId) {
    const app = db.prepare("SELECT id FROM applications WHERE job_id = ?").get(ask.jobId) as { id: number } | undefined;
    if (app) channelSet = setApplicationChannel(db, app.id, "referral", `Introduced by ${ask.contactName}`);
  }
  return { ask, channelSet };
}

/* ---------- Drafting the ask ---------- */

export interface ReferralJob { id?: string | null; title: string; company: string; url: string }

export const REFERRAL_SYSTEM = [
  "You draft a short message for a job-seeker to send, themselves, to someone they know who works at a company.",
  "Rules, from a senior recruiter in India:",
  "- Ask for an introduction to the hiring team or the right person, not for \"a referral\". One clear ask.",
  "- Include the role link exactly as given.",
  "- One sentence on why the sender fits, using exactly one achievement from the list. Copy its figures exactly; add no other number, tool, scope or outcome.",
  "- Make it easy to say yes or no (\"happy to send a two-line summary you can forward, and no problem at all if it's not a fit\").",
  "- Say nothing about how the two know each other except what is stated under HOW THEY KNOW EACH OTHER. If it is empty, do not describe any shared history.",
  "- 60 to 100 words, warm and plain, no flattery, no buzzwords, no emoji. Start with their first name and end with the sender's first name.",
  "Reply with JSON only, matching the schema. achievementIds lists the one achievement id you used.",
].join("\n");

export const REFERRAL_JSON_SCHEMA = {
  type: "object",
  properties: { message: { type: "string" }, achievementIds: { type: "array", items: { type: "string" } } },
  required: ["message", "achievementIds"],
  additionalProperties: false,
} as const;
const ReferralSchema = z.object({ message: z.string().min(1), achievementIds: z.array(z.string()) });

/** What the user recorded about the relationship; the only source for any claim about it. */
export function relationshipFacts(c: Contact): string {
  return c.relationship.trim() || (c.source === "linkedin" ? "Connected on LinkedIn" : "");
}

/** Words that assert a shared history. Each must be traceable to what the user recorded. */
const RELATION_WORDS: [label: string, pattern: RegExp, recorded: RegExp][] = [
  ["worked together", /\b(worked (together|with you|alongside)|working together|our time (at|together)|were (colleagues|teammates))\b/i, /\b(work|colleague|team|company|office|employ|report|manager|boss|project)/i],
  ["colleagues", /\b(colleague|teammate|coworker|co-worker)s?\b/i, /\b(colleague|teammate|coworker|co-worker|work|team|office|employ)/i],
  ["studied together", /\b(classmate|batchmate|batch ?mate|college|university|school|alumn|studied|iim|iit)(s|i)?\b/i, /\b(class|batch|college|universit|school|alumn|studied|iim|iit|mba|b\.?tech)/i],
  ["friends", /\b(friend|buddy|mentor|mentee|neighbou?r|family|cousin|brother|sister)\b/i, /\b(friend|buddy|mentor|mentee|neighbou?r|family|cousin|brother|sister)/i],
  ["met", /\b(we met|met (at|you|through|in)|introduced (us|me to you)|our (conversation|chat|call|meeting)|spoke (at|with you)|catch(ing)? up|last time we|good to see|great to see|ages since|long time)\b/i, /\b(met|meet|conference|event|meetup|introduc|conversation|spoke|call|chat|catch)/i],
  ["knew you", /\b(i know you|knew you|you know me|you may remember|you'll remember|you will remember|remember me)\b/i, /\b(known|know|remember)/i],
];

export function checkReferralMessage(
  profile: Profile, contact: Contact, message: string, achievementIds: string[], job: ReferralJob,
): ClaimFlag[] {
  const flags: ClaimFlag[] = [];
  const flag = (sev: ClaimFlag["severity"], msg: string) => flags.push(makeFlag("message", sev, msg, "rule"));
  const body = message.replace(/https?:\/\/\S+/g, " ");

  // The existing rule check: cited sources exist, every number is somewhere in the profile.
  const answer = { question: "Referral message", answer: body, sourceIds: achievementIds, required: false };
  for (const f of ruleCheck(profile, { headline: "", summary: "", roles: [], skills: [] }, [answer], "")) {
    flags.push({ ...f, target: "message", message: f.message.replace("doesn't appear anywhere in your profile", "isn't in your achievements bank") });
  }
  if (achievementIds.length === 0) flag("error", "It doesn't cite an achievement, so the line about why you fit has no source.");
  // Stricter than the profile-wide check: numbers must come from the cited achievements or the role itself.
  const cited = profile.achievements.filter((a) => achievementIds.includes(a.id));
  const allowed = new Set(numbersIn([...cited.flatMap((a) => [a.text, a.metric ?? ""]), job.title, job.company, contact.position, contact.company, relationshipFacts(contact)].join(" ")));
  for (const n of numbersIn(body)) {
    if (!allowed.has(n) && !flags.some((f) => f.message.startsWith(`"${n}"`))) flag("error", `"${n}" isn't in the achievement it cites.`);
  }

  // A relationship the user didn't record.
  const recorded = relationshipFacts(contact);
  for (const [label, said, backing] of RELATION_WORDS) {
    const m = said.exec(body);
    if (m && !backing.test(recorded)) flag("error", `It says "${m[0]}", but you didn't record that (${label}). How you know them: ${recorded ? `"${recorded}"` : "nothing recorded"}.`);
  }
  if (/\breferral\b/i.test(body)) flag("warning", "Asks for \"a referral\". Recruiters report better replies when you ask for an introduction.");
  if (body.trim().split(/\s+/).length > 130) flag("warning", "Longer than about 100 words; shorter messages get answered.");
  if (job.url && !message.includes(job.url)) flag("warning", "The role link is missing.");
  return flags;
}

export interface DraftDeps { model: JsonModel; dailyCap?: number; modelName?: string }

function buildReferralPrompt(profile: Profile, contact: Contact, job: ReferralJob): string {
  const facts = relationshipFacts(contact);
  return [
    `SENDER: ${profile.contact.firstName} ${profile.contact.lastName}`,
    `RECIPIENT: ${contact.name}${contact.position ? `, ${contact.position}` : ""} at ${contact.company}`,
    `HOW THEY KNOW EACH OTHER (the only thing you may say about it): ${facts || "(nothing recorded: do not mention any shared history)"}`,
    `ROLE: ${job.title} at ${job.company}`,
    `ROLE LINK: ${job.url || "(none)"}`,
    "",
    "SENDER'S ACHIEVEMENTS (cite exactly one by id):",
    ...profile.achievements.map((a) => `- ${a.id}: ${a.text}${a.metric ? ` (${a.metric})` : ""}`),
  ].join("\n");
}

/**
 * Drafts the ask on Claude and stores it as "drafted". One model call, counted against the daily cap and logged.
 * The rule checks run on the result; errors are stored on the draft and block copying in the UI.
 */
export async function draftReferral(db: DatabaseSync, contactId: number, job: ReferralJob, profile: Profile, deps: DraftDeps): Promise<ReferralAsk> {
  const contact = getContact(db, contactId);
  if (!contact) throw new Error("No such contact");
  if (!job.title.trim()) throw new Error("Enter the role you are asking about.");
  assertClaudeBudget(db, 1, deps.dailyCap);
  const modelName = deps.modelName ?? process.env.CLAUDE_REFERRAL_MODEL ?? "sonnet";
  const parsed = await loggedCall(db, modelName, "referral", async () =>
    ReferralSchema.parse(await deps.model.runJson({ system: REFERRAL_SYSTEM, prompt: buildReferralPrompt(profile, contact, job), schema: REFERRAL_JSON_SCHEMA, model: modelName })));
  // The role link is required: add it if the model left it out.
  let message = parsed.message.trim();
  if (job.url && !message.includes(job.url)) message = `${message}\n\nThe role: ${job.url}`;
  const flags = checkReferralMessage(profile, contact, message, parsed.achievementIds, job);
  const t0 = nowIso();
  const res = db.prepare(
    `INSERT INTO referral_asks (contact_id, job_id, company, job_title, job_url, message, achievement_ids, flags, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'drafted', ?, ?)`,
  ).run(contactId, job.id ?? null, job.company, job.title, job.url, message, JSON.stringify(parsed.achievementIds), JSON.stringify(flags), t0, t0);
  return getAsk(db, Number(res.lastInsertRowid))!;
}

/** Saves an edited message and runs the checks again, so an edit can't slip an unsupported claim past them. */
export function updateAskMessage(db: DatabaseSync, id: number, message: string, profile: Profile): ReferralAsk {
  const ask = getAsk(db, id);
  if (!ask) throw new Error("No such ask");
  const contact = getContact(db, ask.contactId)!;
  const flags = checkReferralMessage(profile, contact, message, ask.achievementIds, { id: ask.jobId, title: ask.jobTitle, company: ask.company, url: ask.jobUrl });
  db.prepare("UPDATE referral_asks SET message = ?, flags = ?, updated_at = ? WHERE id = ?").run(message.trim(), JSON.stringify(flags), nowIso(), id);
  return getAsk(db, id)!;
}
