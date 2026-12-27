import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS jobs (
     id TEXT PRIMARY KEY,
     company TEXT NOT NULL,
     ats TEXT NOT NULL,
     title TEXT NOT NULL,
     location TEXT NOT NULL DEFAULT '',
     url TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     posted_at TEXT,
     discovered_at TEXT NOT NULL,
     prefilter_pass INTEGER NOT NULL DEFAULT 0,
     prefilter_reason TEXT,
     fit_score INTEGER,
     fit_engine TEXT,
     status TEXT NOT NULL DEFAULT 'new',
     decided_at TEXT,
     reject_reason TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS scores (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     job_id TEXT NOT NULL REFERENCES jobs(id),
     engine TEXT NOT NULL,
     model TEXT NOT NULL,
     role TEXT NOT NULL,           -- primary | fallback | shadow
     score INTEGER,
     reasons TEXT,                 -- JSON array
     red_flags TEXT,               -- JSON array
     latency_ms INTEGER NOT NULL,
     error TEXT,
     created_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS scores_job ON scores(job_id)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS events (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     type TEXT NOT NULL,
     payload TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS llm_calls (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     engine TEXT NOT NULL,
     model TEXT NOT NULL,
     purpose TEXT NOT NULL,        -- score | tailor | check
     latency_ms INTEGER NOT NULL,
     error TEXT,
     created_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS llm_calls_day ON llm_calls(engine, created_at)`,
  `CREATE TABLE IF NOT EXISTS applications (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
     stage TEXT NOT NULL,
     tailored TEXT,                -- JSON TailoredCv
     cover_note TEXT,
     questions TEXT,               -- JSON FormQuestion[]
     answers TEXT,                 -- JSON Answer[]
     flags TEXT,                   -- JSON ClaimFlag[]
     check_status TEXT NOT NULL DEFAULT 'pending',  -- pending | passed | flagged | stale
     keywords TEXT,                -- JSON KeywordReport
     dry_run INTEGER NOT NULL DEFAULT 1,
     max_stage_rank INTEGER NOT NULL DEFAULT 0,  -- furthest stage reached, for funnel metrics
     submission TEXT,              -- JSON extension result
     notes TEXT,
     error TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     approved_at TEXT,
     submitted_at TEXT
   )`,
  // Employers on public visa-sponsor registers (Netherlands IND, Ireland DETE), one row per employer per register.
  `CREATE TABLE IF NOT EXISTS sponsors (
     register_id TEXT NOT NULL,    -- nl-ind | ie-dete
     country TEXT NOT NULL,        -- ISO code the register covers
     name TEXT NOT NULL,           -- as published
     normalized TEXT NOT NULL,     -- lower case, no legal form; what job companies are matched against
     details TEXT,                 -- JSON: other published columns (KvK number, permits issued)
     updated_at TEXT NOT NULL,
     PRIMARY KEY (register_id, normalized)
   )`,
  `CREATE INDEX IF NOT EXISTS sponsors_lookup ON sponsors(country, normalized)`,
  // People you know (referrals) and the profile pack. Personal data: lives only in this database.
  `CREATE TABLE IF NOT EXISTS contacts (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     dedupe_key TEXT NOT NULL UNIQUE,   -- LinkedIn profile URL, else name + company; re-imports update the same row
     source TEXT NOT NULL,              -- linkedin | manual
     name TEXT NOT NULL,
     company TEXT NOT NULL DEFAULT '',
     company_key TEXT NOT NULL DEFAULT '',  -- normalizeCompany(company), for matching
     position TEXT NOT NULL DEFAULT '',
     relationship TEXT NOT NULL DEFAULT '', -- how you know them: the only source of any relationship claim
     url TEXT,
     email TEXT,
     connected_on TEXT,
     notes TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS contacts_company ON contacts(company_key)`,
  `CREATE TABLE IF NOT EXISTS referral_asks (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
     job_id TEXT,                       -- jobs.id when the role is one the app knows
     company TEXT NOT NULL,
     job_title TEXT NOT NULL,
     job_url TEXT NOT NULL DEFAULT '',
     message TEXT NOT NULL DEFAULT '',
     achievement_ids TEXT NOT NULL DEFAULT '[]',  -- JSON string[]
     flags TEXT NOT NULL DEFAULT '[]',            -- JSON ClaimFlag[]
     status TEXT NOT NULL DEFAULT 'drafted',      -- drafted | asked | replied | referred | declined | no_reply
     asked_on TEXT,                     -- YYYY-MM-DD
     follow_up_on TEXT,                 -- YYYY-MM-DD
     notes TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS referral_asks_status ON referral_asks(status, follow_up_on)`,
  `CREATE TABLE IF NOT EXISTS profile_packs (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     pack TEXT NOT NULL,                -- JSON ProfilePack
     model TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS profile_updates (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     site TEXT NOT NULL,                -- naukri | linkedin
     updated_on TEXT NOT NULL,          -- YYYY-MM-DD
     created_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS profile_checklist (key TEXT PRIMARY KEY, done_on TEXT NOT NULL)`,
];

let cached: DatabaseSync | null = null;

export function dataDir(): string {
  const file = process.env.JOB_DB_PATH;
  return file && file !== ":memory:" ? path.dirname(file) : path.join(/*turbopackIgnore: true*/ process.cwd(), "data");
}

export function openDb(file?: string): DatabaseSync {
  const target = file ?? process.env.JOB_DB_PATH ?? path.join(/*turbopackIgnore: true*/ dataDir(), "app.db");
  if (target !== ":memory:") mkdirSync(path.dirname(target), { recursive: true });
  const db = new DatabaseSync(target);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  for (const sql of MIGRATIONS) db.exec(sql);
  for (const [table, column, ddl] of ADDED_COLUMNS) ensureColumn(db, table, column, ddl);
  return db;
}

/**
 * Columns added after the first release. SQLite can't add a column "if not exists",
 * so each one is checked against the table's current columns and added once.
 */
const ADDED_COLUMNS: [table: string, column: string, ddl: string][] = [
  ["jobs", "closed_at", "TEXT"], // when the posting disappeared from its board; null = still open
  ["applications", "checked_facts", "TEXT"], // JSON fingerprints of the profile facts the last claim check read
  ["applications", "track_id", "TEXT"], // CV track used for tailoring; null = master CV
  ["jobs", "work_auth", "TEXT"], // JSON WorkAuth read by the scorer
  ["jobs", "eligibility", "TEXT NOT NULL DEFAULT 'unchecked'"], // eligible | risky | ineligible | unchecked
  ["jobs", "eligibility_reason", "TEXT"],
  ["jobs", "job_country", "TEXT"], // ISO code the job would put you in
  ["jobs", "work_mode", "TEXT"], // home | remote_from_home | relocate_sponsored | relocate_own_visa
  ["applications", "country", "TEXT"], // copied from the job at Gate 1; picks per-country answers
  ["applications", "work_mode", "TEXT"],
  ["applications", "first_response_at", "TEXT"], // first employer reply after submission (screen, interview, offer, rejection)
  ["scores", "interview_chance", "TEXT"], // JSON {level, reason}: how well your experience matches the posting's requirements
  ["scores", "evidence", "TEXT"], // JSON EvidenceMatch[]: the posting's requirements against the master CV
  ["jobs", "restrictions", "TEXT"], // JSON string[]: where candidates must be based, when the source says so as a field
  ["jobs", "cv_hash", "TEXT"], // version of the master CV behind fit_score (see cvHash)
  ["applications", "channel", "TEXT NOT NULL DEFAULT 'cold'"], // cold | referral | recruiter_inbound | agency | direct
  ["applications", "channel_note", "TEXT"], // free text, e.g. who referred you
  ["applications", "company_override", "TEXT"], // typed reason for "apply anyway" past the per-company rules
  ["applications", "followup_text", "TEXT"], // the follow-up message drafted for you to send yourself
  ["applications", "followed_up_at", "TEXT"], // when it was drafted; one follow-up per application
];

export function ensureColumn(db: DatabaseSync, table: string, column: string, ddl: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

/** Shared connection for the web app and CLI. Tests call openDb(":memory:") instead. */
export function getDb(): DatabaseSync {
  if (!cached) {
    process.umask(0o077); // files the app creates are readable by you only
    cached = openDb();
  }
  return cached;
}

export function now(): string {
  return new Date().toISOString();
}

/** ISO timestamp of local midnight today, for "per day" limits. */
export function startOfToday(nowDate = new Date()): string {
  const start = new Date(nowDate);
  start.setHours(0, 0, 0, 0);
  return start.toISOString();
}

export function logEvent(db: DatabaseSync, type: string, payload: unknown): void {
  db.prepare("INSERT INTO events (type, payload, created_at) VALUES (?, ?, ?)").run(
    type,
    JSON.stringify(payload),
    now(),
  );
}
