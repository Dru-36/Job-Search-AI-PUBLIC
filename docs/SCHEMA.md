# Backend schema

Everything the app stores, field by field: the SQLite database, the JSON documents inside it, the configuration files, files on disk and the extension's local storage. Code references point to the file that owns each structure.

Related: PRD · [TRD](TRD.md) · [App flow](APP_FLOW.md)

---

## 1. Storage at a glance

**Where files live.** Two folders matter. The *app folder* holds the program and the committed `*.example.json` templates. Your *personal folder* holds your own files. They are the same folder (the project folder) when you run from a terminal, which is how it always worked. When the environment variable `JOB_HOME` is set, personal files are read from and written to that folder instead. The Mac app sets `JOB_HOME` to `~/Library/Application Support/Job Search AI` and `JOB_DB_PATH` to `data/app.db` inside it, so nothing personal sits inside the app bundle. In the table below, relative paths for personal files (`profile/`, `config/`) are relative to the personal folder, and `data/` is wherever `JOB_DB_PATH` points (the Mac app: `<JOB_HOME>/data`). The example fallbacks always come from the app folder. Code: `src/lib/paths.ts` (`userRoot()`, `appRoot()`).

| Store | Location | Owner | Holds | In git? |
| --- | --- | --- | --- | --- |
| SQLite database | `data/app.db` (or `$JOB_DB_PATH`) | `src/lib/db.ts` | Jobs, scores, applications, model calls, settings, events, sponsor registers, your contacts, introduction asks, the profile pack and its checklist | No (`data/` ignored) |
| Tailored CV PDFs | `data/cv/application-<id>.pdf` | `src/lib/applications.ts` | One PDF per application approved at Gate 2 | No |
| Profile | `profile/profile.json` (fallback `profile/profile.example.json`) | `src/lib/profile.ts` (read), `src/lib/profile-store.ts` (write) | Your facts and targeting rules | Personal file no; example yes |
| Profile draft | `profile/profile.draft.json` | `src/lib/profile-store.ts` | A CV import or hand-typed profile waiting for review (§6.5) | No (personal file) |
| Setup progress | `config/setup.json` | `src/lib/profile-store.ts` | Which setup steps you skipped or finished (§6.6) | No (personal file) |
| Backups | `<file>.bak` next to each file the app saves | `src/lib/profile-store.ts` | The version before the last save (§6.7) | No (personal file) |
| Watch list | `config/companies.json` (fallback `.example`) | `src/lib/profile.ts` (read), `src/lib/profile-store.ts` (write) | Companies and their ATS boards | Personal file no; example yes |
| Portal searches | `config/search.json` (optional) | `src/lib/sources/jobspy.ts` | Saved searches on LinkedIn, Indeed and Naukri (§6.3) | Personal file no; example yes |
| Portal add-on | `<JOB_HOME>/python`, or `~/Library/Application Support/Job Search AI/python` when `JOB_HOME` is not set | `src/lib/sources/jobspy-env.ts` | A Python virtual environment with python-jobspy 1.4.1, built by the app | No (outside the repo) |
| Job boards | `config/boards.json` (optional) | `src/lib/sources/boards.ts` | Which boards to read and with what search | Personal file no; example yes |
| Morning-run lock | `data/morning.lock` | `src/lib/morning.ts` | PID and start time while a run is in progress; created atomically and removed when the run ends. Taken over when the process that wrote it is gone, or when it is 2 hours old | No |
| Morning-run log | `~/Library/Logs/job-search-ai-morning.log` | launchd (`scripts/service-macos.sh schedule`) | Output of each scheduled run; only exists if you use the launchd schedule | No |
| Mac app logs | `~/Library/Logs/Job Search AI/` (`main.log`, `server.log`) | `desktop/src/main.js` | The shell's and the server's output; each is rotated to `.1` at 5 MB | No |
| Mac app state | `<JOB_HOME>/.electron/` (`window-state.json`, `server.pid`) | `desktop/src/main.js` | Window size and position, the running server's process ID | No |
| Environment overrides (Mac app) | `<JOB_HOME>/.env.local` | `desktop/src/main.js` | `KEY=value` lines passed to the server | No |
| Extension storage | `chrome.storage.local` in your Chrome profile | `extension/background.js` | App URL, token, on/off, recent activity | n/a |

The database runs with `journal_mode = WAL`, `foreign_keys = ON` and `busy_timeout = 5000` ms, so the web app and the CLI can use it at the same time. Node's built-in `node:sqlite` driver is used; nothing native is compiled.

## 2. Entity relationships

```mermaid
erDiagram
    jobs ||--o{ scores : "scored by (1 row per attempt)"
    jobs ||--o| applications : "approved at Gate 1 (at most 1)"

    jobs {
        TEXT id PK
        TEXT company
        TEXT ats
        TEXT title
        TEXT status
        INTEGER fit_score
        TEXT fit_engine
    }
    scores {
        INTEGER id PK
        TEXT job_id FK
        TEXT engine
        TEXT role
        INTEGER score
        TEXT error
    }
    applications {
        INTEGER id PK
        TEXT job_id FK "UNIQUE"
        TEXT stage
        TEXT check_status
        INTEGER dry_run
        INTEGER max_stage_rank
    }
    llm_calls {
        INTEGER id PK
        TEXT engine
        TEXT purpose
        TEXT created_at
    }
    events {
        INTEGER id PK
        TEXT type
        TEXT payload
    }
    settings {
        TEXT key PK
        TEXT value
    }
    sponsors {
        TEXT register_id PK
        TEXT normalized PK
        TEXT country
        TEXT name
    }
```

`llm_calls` and `events` don't have foreign keys. `sponsors` is matched to `jobs.company` by normalized name at lookup time, not by a key. `events.payload` carries IDs (job or application) as JSON.

## 3. Tables

All timestamps are ISO 8601 strings in UTC (for example `2026-11-04T14:53:12.345Z`), written by `now()` in `db.ts`. "Per day" limits use **local** midnight converted to UTC (`startOfToday()`).

### 3.1 `jobs`: every posting ever seen

One row per posting, from any source. Written by discovery, import, scoring and Gate 1.

| Column | Type | Null | Default | Meaning | Written by |
| --- | --- | --- | --- | --- | --- |
| `id` | TEXT | PK | — | Stable posting ID; format in §3.1.1 | `insertJob` |
| `company` | TEXT | no | — | Company display name | `insertJob` |
| `ats` | TEXT | no | — | Source: `greenhouse`, `lever`, `ashby`, `workday`, `smartrecruiters`, `linkedin`, `indeed`, `naukri`, `glassdoor`, `google`, `other`, or a job-board name (`remotive`, `himalayas`, `remoteok`, `weworkremotely`, `arbeitnow`, `mycareersfuture`). Despite the column name, it is the source, not the ATS | `insertJob` |
| `title` | TEXT | no | — | Job title as posted | `insertJob` |
| `location` | TEXT | no | `''` | Location text as posted; may be empty | `insertJob` |
| `url` | TEXT | no | — | Posting URL (Lever/Ashby: posting page; the extension adds `/apply` or `/application`) | `insertJob` |
| `description` | TEXT | no | `''` | Plain-text job description | `insertJob` |
| `posted_at` | TEXT | yes | — | Posting or update date from the source | `insertJob` |
| `discovered_at` | TEXT | no | — | When the app first saw it | `insertJob` |
| `prefilter_pass` | INTEGER | no | `0` | 1 if it passed the rule-based pre-filter (or was imported by you) | `insertJob` |
| `prefilter_reason` | TEXT | yes | — | Why it passed or failed, e.g. `matched "product manager"`, `title contains excluded keyword "intern"`, `added by you` | `insertJob` |
| `fit_score` | INTEGER | yes | — | 1–5 from the deciding engine; null until scored | `setFitScore` |
| `fit_engine` | TEXT | yes | — | `claude-code` or `local`: whichever engine's score was used | `setFitScore` |
| `status` | TEXT | no | `'new'` | See §3.1.2 | `insertJob`, `setFitScore`, `decide` |
| `decided_at` | TEXT | yes | — | When you made the Gate 1 decision | `decide` |
| `reject_reason` | TEXT | yes | — | Your reason when rejecting (only kept for `rejected`) | `decide` |
| `restrictions` | TEXT | yes | — | JSON list of where a remote board says candidates must be based, kept so the job can be re-checked when your profile changes. Added after v1 via `ensureColumn` | `insertJob` |
| `closed_at` | TEXT | yes | — | When the posting disappeared from its watch-list board; null while open; cleared if it reappears. Added after v1 via `ensureColumn` | `syncBoard` |
| `work_auth` | TEXT (JSON `WorkAuth`) | yes | — | What the scorer read: arrangement, countries, regions, sponsorship, relocation support (§4.10) | `setFitScore` |
| `eligibility` | TEXT | no | `'unchecked'` | `eligible`, `risky`, `ineligible`, or `unchecked` (no mobility profile, or scored before the check existed) | `setFitScore` |
| `eligibility_reason` | TEXT | yes | — | Plain-words reason, e.g. "Remote, but only for people based in United States" | `setFitScore` |
| `job_country` | TEXT | yes | — | ISO code the job would put you in (home, a target, or null) | `setFitScore` |
| `work_mode` | TEXT | yes | — | `home`, `remote_from_home`, `relocate_sponsored`, `relocate_own_visa`, or null | `setFitScore` |

#### 3.1.1 Job ID formats

| Source | Format | Example |
| --- | --- | --- |
| Watch list (Greenhouse, Lever, Ashby, SmartRecruiters) | `<ats>:<board>:<externalId>` | `greenhouse:anthropic:4012345`, `smartrecruiters:BoschGroup:<posting id>` |
| Watch list (Workday) | `workday:<tenant>.<wdN>/<site>:<last segment of the posting path>` | `workday:salesforce.wd12/External_Career_Site:Business-Analyst_JR368325` |
| Portal searches (LinkedIn, Indeed, Naukri, and other sites the search names) | `<site>:jobspy:<site's id or sha1(url)[0..16]>` | `linkedin:jobspy:li-3912` |
| Job boards | `<board>:board:<board's id, guid or slug>` | `remotive:board:1932011`, `mycareersfuture:board:5f1c…` |
| Pasted URL | `<detected source>:manual:<last 24 chars of base64url(url)>` | `workday:manual:aWRheS5jb20vam9icy8xMjM` |
| Demo data | `demo:demo:<n>` | `demo:demo:4` |

The Greenhouse question fetch parses the ID back into `board` and `externalId`, so watch-list Greenhouse IDs must keep this format.

#### 3.1.2 `jobs.status` values

| Value | Set when | Next |
| --- | --- | --- |
| `new` | Inserted and passed the pre-filter (or imported) | `scored` |
| `filtered_out` | Inserted and failed the pre-filter | terminal |
| `scored` | The router produced a score (only from `new`) | `approved`, `rejected`, `snoozed` |
| `approved` | Gate 1 approve; an application row is created | terminal for the job (the application takes over) |
| `rejected` | Gate 1 reject | terminal |
| `snoozed` | Gate 1 snooze | stays out of the shortlist (no automatic un-snooze in v1) |

`closed_at` is independent of `status`. A closed job keeps its status, but `listJobs` leaves it out unless asked (so it's never scored or shortlisted), and `countByStatus` reports undecided closed jobs (`new`, `scored`, `snoozed`) as `closed`. Closing is per board: `syncBoard` compares the IDs under one prefix (`greenhouse:anthropic:`), matched with `substr(id, 1, length(prefix))` so `acme:` never matches `acme2:`.

### 3.2 `scores`: every scoring attempt

One row per engine attempt (primary, fallback or shadow), successful or not. Written by `recordAttempts`.

| Column | Type | Null | Meaning |
| --- | --- | --- | --- |
| `id` | INTEGER | PK, autoincrement | |
| `job_id` | TEXT | no, FK → `jobs.id` | |
| `engine` | TEXT | no | `claude-code` or `local` |
| `model` | TEXT | no | Model name used, e.g. `sonnet`, `gpt-oss:20b` |
| `role` | TEXT | no | `primary`, `fallback` or `shadow` |
| `score` | INTEGER | yes | 1–5; null when the attempt failed |
| `reasons` | TEXT (JSON `string[]`) | yes | Up to 3 reasons |
| `red_flags` | TEXT (JSON `string[]`) | yes | Up to 3 red flags |
| `interview_chance` | TEXT (JSON `{ level, reason }`) | yes | How well your experience matches the posting's stated requirements: `level` is `low`, `medium` or `high`, `reason` one sentence (at most 300 characters). Null for attempts made before it existed, or when the model left it out. The score stored in `score` is already capped by it (low 3, medium 4, high 5). Added with `ensureColumn` |
| `latency_ms` | INTEGER | no | Wall time of the attempt |
| `error` | TEXT | yes | Error text, e.g. `[local] fetch failed`, `daily Claude Code cap reached` |
| `created_at` | TEXT | no | |

Index: `scores_job (job_id)`.

### 3.3 `applications`: one per job approved at Gate 1

Created by `approveJob` (`INSERT OR IGNORE`, so one per job). Everything from tailoring to offer lives here.

| Column | Type | Null | Default | Meaning |
| --- | --- | --- | --- | --- |
| `id` | INTEGER | PK, autoincrement | — | Application ID, used in URLs (`/applications/<id>`) and the CLI |
| `job_id` | TEXT | no, UNIQUE, FK → `jobs.id` | — | |
| `stage` | TEXT | no | — | See §3.3.1 |
| `tailored` | TEXT (JSON `TailoredCv`) | yes | — | The tailored CV; null until tailored (§4.1) |
| `cover_note` | TEXT | yes | — | Cover note, plain text |
| `questions` | TEXT (JSON `FormQuestion[]`) | yes | — | Known form questions (from Greenhouse or the extension) (§4.2) |
| `answers` | TEXT (JSON `Answer[]`) | yes | — | One per question plus extras (§4.3) |
| `flags` | TEXT (JSON `ClaimFlag[]`) | yes | — | Claim-checker findings from the last check (§4.4) |
| `check_status` | TEXT | no | `'pending'` | `pending` (never checked), `passed` (0 errors), `flagged` (≥ 1 error), `stale` (edited since the last check) |
| `keywords` | TEXT (JSON `KeywordReport`) | yes | — | Keyword coverage from the last check (§4.5) |
| `dry_run` | INTEGER | no | `1` | 1 = the extension fills but never clicks Submit. Initial value from settings `dryRunDefault` |
| `track_id` | TEXT | yes | — | CV track used for tailoring (a `tracks[].id` from the profile); null = master CV. Set at Gate 1 approval from the job title; changeable at Gate 2. A track later removed from the profile falls back to the master CV. Added after v1 via `ensureColumn` |
| `country` | TEXT | yes | — | Copied from `jobs.job_country` at Gate 1; selects per-destination answers |
| `work_mode` | TEXT | yes | — | Copied from `jobs.work_mode` at Gate 1; drives the tailoring placement line and the CV's "relocating to" note |
| `channel` | TEXT | no | `'cold'` | How the application came about: `cold`, `referral`, `recruiter_inbound`, `agency` or `direct`. Set at approval or later (§3.3.3). Any value other than `cold` skips the per-company rules. Unknown stored values read as `cold` |
| `channel_note` | TEXT | yes | — | Free text, for example who referred you |
| `company_override` | TEXT | yes | — | The typed reason (at least 5 characters) for "apply anyway" past the per-company rules; null = no override |
| `followup_text` | TEXT | yes | — | The follow-up message drafted for you to send yourself (never sent by the app) |
| `followed_up_at` | TEXT | yes | — | When that follow-up was drafted; set at most once per application |
| `first_response_at` | TEXT | yes | — | First time a submitted application moved to screen, interview, offer or rejected; never overwritten. Feeds response rate and time to reply |
| `max_stage_rank` | INTEGER | no | `0` | Furthest funnel rank ever reached (§3.3.2); never decreases |
| `submission` | TEXT (JSON `ExtensionResult & { at }`) | yes | — | Last report from the extension (§4.6) |
| `notes` | TEXT | yes | — | History lines, `YYYY-MM-DD: note`, newline-separated |
| `error` | TEXT | yes | — | Last tailoring or extension error shown on the page |
| `created_at` | TEXT | no | — | |
| `updated_at` | TEXT | no | — | Bumped on every update |
| `approved_at` | TEXT | yes | — | Gate 2 approval time; cleared when sent back or when the form needs input. Used for the daily cap |
| `submitted_at` | TEXT | yes | — | First time the stage became `submitted`. Used for the optional company cooldown, the follow-up (7 days) and weekly cohorts |

#### 3.3.1 `applications.stage` values

| Stage | Label in the app | Rank | Set by |
| --- | --- | --- | --- |
| `drafting` | Drafting | 0 | Gate 1 approval |
| `review` | Gate 2: your review | 1 | Tailoring success; send back |
| `approved` | Queued for the extension | 2 | Gate 2 approval |
| `prefilled` | Pre-filled: you submit | 3 | Extension (dry run or fill-only source) |
| `submitted` | Submitted | 4 | Extension, or you |
| `screen` | Recruiter screen | 5 | You or `/status` |
| `interview` | Interview | 6 | You or `/status` |
| `offer` | Offer | 7 | You or `/status` |
| `needs_input` | Needs your input | — (keeps rank) | Extension found unknown required fields |
| `failed` | Extension failed | — | Extension |
| `rejected` | Rejected | — | You or `/status` |
| `no_response` | No response | — | The morning run, after `noResponseDays` with no reply (or you) |
| `withdrawn` | Withdrawn | — | You |

Manual moves (UI, `set-status`, `/status`) are limited to `submitted`, `screen`, `interview`, `offer`, `rejected`, `no_response` and `withdrawn`.

Which stages allow what: editing, saving edits and re-tailoring only in `drafting`, `review`, `needs_input` (`EDITABLE_STAGES`); Gate 2 approval only from `review`, `needs_input` (`APPROVABLE_STAGES`). Stages that count as *active* for the per-company limit (`ACTIVE_STAGES`): `approved`, `prefilled`, `submitted`, `screen`, `interview`.

#### 3.3.3 Channel values

| Value | Label in the app | Skips the per-company rules |
| --- | --- | --- |
| `cold` | Cold (applied to a posting) | No |
| `referral` | Referral | Yes |
| `recruiter_inbound` | Recruiter approached me | Yes |
| `agency` | Agency | Yes |
| `direct` | Messaged the hiring manager | Yes |

#### 3.3.2 `max_stage_rank`

`setStage` writes `max(current rank, rank of new stage)`. Side stages have no rank, so they don't lower it. This is what lets the interview count and the qualified-conversation count (rank 5 or more) include an application that was later rejected.

### 3.4 `llm_calls`: every model call, for the daily cap

| Column | Type | Null | Meaning |
| --- | --- | --- | --- |
| `id` | INTEGER | PK | |
| `engine` | TEXT | no | `claude-code` or `local` |
| `model` | TEXT | no | Model used |
| `purpose` | TEXT | no | `score`, `tailor`, `check`, `import` (CV import), `followup`, `referral` (introduction request) or `profile_pack` (`LlmPurpose` in `src/lib/jobs.ts`). Every row counts toward the daily Claude cap |
| `latency_ms` | INTEGER | no | |
| `error` | TEXT | yes | Error text if the call failed |
| `created_at` | TEXT | no | |

Index: `llm_calls_day (engine, created_at)`.

Scoring attempts blocked by the daily cap are **not** recorded here (they never reached the engine). Failed calls **are** recorded (they used Pro capacity).

### 3.4a `sponsors`: employers on public visa-sponsor registers

Owner: `src/lib/sponsors.ts`. One row per employer per register; a sync replaces all of a register's rows in one transaction.

| Column | Type | Null | Meaning |
| --- | --- | --- | --- |
| `register_id` | TEXT | no | `nl-ind` (IND recognised sponsors) or `ie-dete` (Irish permits issued to companies) |
| `country` | TEXT | no | ISO code the register covers (`NL`, `IE`) |
| `name` | TEXT | no | Employer name as published, e.g. `Adyen N.V.` |
| `normalized` | TEXT | no | Lower case, no accents, punctuation or legal form: `adyen`. Job companies are normalized the same way and compared to this |
| `details` | TEXT (JSON) | yes | The register's other columns, by their published header, e.g. `{"KvK number": "34259528"}` or `{"Total": "210"}` |
| `updated_at` | TEXT | no | When this register was last stored |

Primary key `(register_id, normalized)`, so the same employer listed twice is stored once. Index `sponsors_lookup (country, normalized)`.

Lookup (`findSponsor`): exact `normalized` match first. Otherwise a register name starting with the company's name plus a space, only for names of 4+ characters. Example: "Philips" matches `philips consumer lifestyle`, but "ING" never matches `ingka`.

### 3.4b People you know and the profile pack: `src/lib/network.ts`, `src/lib/profile-pack.ts`

Personal data: these tables live only in the local database.

**`contacts`**: one row per person.

| Column | Type | Null | Meaning |
| --- | --- | --- | --- |
| `id` | INTEGER | PK, autoincrement | |
| `dedupe_key` | TEXT | no, UNIQUE | The LinkedIn profile URL (without scheme, query, `www.` or trailing slash, lower case), else name plus company. A re-import with the same key updates the row instead of adding one |
| `source` | TEXT | no | `linkedin` (imported) or `manual` |
| `name` | TEXT | no | |
| `company` | TEXT | no, default `''` | As written |
| `company_key` | TEXT | no, default `''` | `normalizeCompany(company)`, for matching: legal forms and local-branch words are ignored, so "Google India Pvt Ltd" matches "Google"; "ING" does not match "INGKA" |
| `position` | TEXT | no, default `''` | |
| `relationship` | TEXT | no, default `''` | How you know them. The only source for any claim about the relationship in a drafted message. Never overwritten by a re-import |
| `url`, `email` | TEXT | yes | |
| `connected_on` | TEXT | yes | `YYYY-MM-DD`, from LinkedIn's "04 Jan 2024" or an ISO date |
| `notes` | TEXT | no, default `''` | Yours; never overwritten by a re-import |
| `created_at`, `updated_at` | TEXT | no | |

Index: `contacts_company (company_key)`.

**`referral_asks`**: one row per introduction request.

| Column | Type | Null | Meaning |
| --- | --- | --- | --- |
| `id` | INTEGER | PK, autoincrement | |
| `contact_id` | INTEGER | no, FK → `contacts.id`, `ON DELETE CASCADE` | |
| `job_id` | TEXT | yes | `jobs.id` when the role is one the app knows |
| `company`, `job_title` | TEXT | no | |
| `job_url` | TEXT | no, default `''` | |
| `message` | TEXT | no, default `''` | The drafted (or edited) message |
| `achievement_ids` | TEXT (JSON `string[]`) | no, default `'[]'` | The achievement the message cites |
| `flags` | TEXT (JSON `ClaimFlag[]`) | no, default `'[]'` | Checks on the message, target `message` (§4.4). Errors block copying in the page |
| `status` | TEXT | no, default `'drafted'` | `drafted`, `asked`, `replied`, `referred`, `declined`, `no_reply`. Moves: drafted to asked; asked to replied, referred, declined, no_reply; replied to referred, declined, no_reply; no_reply to asked, replied, referred; `referred` and `declined` are final |
| `asked_on` | TEXT | yes | `YYYY-MM-DD` |
| `follow_up_on` | TEXT | yes | `YYYY-MM-DD`; set to 4 days after `asked_on` when the status becomes `asked`; you can change it |
| `notes` | TEXT | no, default `''` | |
| `created_at`, `updated_at` | TEXT | no | |

Index: `referral_asks_status (status, follow_up_on)`.

**`profile_packs`**: each generated pack. `id` INTEGER PK; `pack` TEXT (JSON `ProfilePack`, §4.11); `model` TEXT; `created_at` TEXT. The newest row is the one shown.

**`profile_updates`**: when you updated a profile site. `id` INTEGER PK; `site` TEXT (`naukri` or `linkedin`); `updated_on` TEXT (`YYYY-MM-DD`); `created_at` TEXT. The page reads `MAX(updated_on)` per site.

**`profile_checklist`**: `key` TEXT PK (one of the eight checklist keys: `notice`, `ctc`, `locations`, `experience`, `open_to_work`, `photo`, `title`, `resume`); `done_on` TEXT (`YYYY-MM-DD`). A row exists only while the item is ticked.

### 3.5 `settings`: key/value JSON

| Key | Value shape | Owner | Defaults |
| --- | --- | --- | --- |
| `routing` | `RoutingConfig` (§4.7) | `src/lib/settings.ts` | Preset B; daily Claude Code cap 150 |
| `app` | `AppSettings` (§4.8) | `src/lib/app-settings.ts` | Cap 5/day, 2 active applications per company, cooldown off (0), dry run on, morning schedule off at 07:30, random token |
| `inbound_contacts` | `{ [weekStartMonday: "YYYY-MM-DD"]: number }` | `src/lib/metrics.ts` | Empty. How many recruiters contacted you first in that week, entered by you on the Pipeline page (whole numbers 0 to 999) |

If the routing value fails validation, the defaults are used. App settings are read field by field (§4.8): an invalid field gets its default and every valid field, the token included, is kept.

### 3.6 `events`: append-only log

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | INTEGER | PK |
| `type` | TEXT | Event type (§5) |
| `payload` | TEXT (JSON) | Event data |
| `created_at` | TEXT | |

Nothing reads events for app behaviour except the edits-per-application metric (`draft_edited`). They exist for audit and analysis.

## 4. JSON document shapes

TypeScript definitions, copied from the code that owns them.

### 4.1 `TailoredCv` (`applications.tailored`): `src/lib/tailor.ts`

```ts
interface TailoredBullet { text: string; achievementIds: string[] }

interface TailoredCv {
  headline: string;
  summary: string;                       // one line of positioning
  impact?: TailoredBullet[];             // "Selected impact": at most 3, each from achievements that have a metric
  roles: { roleId: string; title?: string; bullets: TailoredBullet[] }[];
  skills: string[];
  needsMetric?: string[];                // IDs of achievements used in this draft that have no number
  outreach?: { message: string; followUp: string; achievementIds: string[] };  // not printed on the CV
}
```

`impact`, `outreach`, `needsMetric` and each role's `title` are optional because drafts saved before they existed do not have them; everything treats them as absent. `title` is the company title or the role's `marketTitle`, exactly as written in the profile; anything else is replaced with the company title when the draft is made and when an edit is saved. `outreach.message` is three sentences for you to send to a recruiter or hiring manager; the app never sends it.

Roles appear in the CV in **profile order**, whatever order the model returned; roles missing from `roles` are printed with no bullets. Each role keeps at most a number of bullets that depends on how recent it is: the most recent role (or any role with no end date) 5, the one before it 3, anything that ended more than about 8 years ago 2, other roles 2.

### 4.2 `FormQuestion` (`applications.questions`)

```ts
interface FormQuestion {
  label: string;      // question text as shown on the form
  required: boolean;
  type?: string;      // Greenhouse field type, e.g. "input_text", "multi_value_single_select"
  options?: string[]; // choices for selects/radios
}
```

Merging rule (`mergeQuestions`): questions are de-duplicated by label, lower-cased with non-alphanumerics collapsed.

### 4.3 `Answer` (`applications.answers`)

```ts
interface Answer {
  question: string;
  answer: string;       // "" = needs your answer
  sourceIds: string[];  // "a3", "standard:notice_period", "profile:contact"
  required: boolean;
}
```

The array index is the answer's identity in the UI (`answer:<index>` form fields and flag targets).

### 4.4 `ClaimFlag` (`applications.flags`): `src/lib/claims.ts`

```ts
interface ClaimFlag {
  id: string;            // sha1(target|message)[0..10], or "claude-check-missing"
  target: string;        // see table below
  severity: "error" | "warning";
  message: string;
  source: "rule" | "claude";
}
```

| `target` format | Refers to |
| --- | --- |
| `bullet:<roleId>:<index>` | One CV bullet |
| `impact:<index>` | One Selected impact line |
| `title:<roleId>` | A role title that is neither the company title nor the market title |
| `outreach`, `outreach-followup` | The outreach message; its follow-up line |
| `message` | A drafted introduction request (`referral_asks.flags`) |
| `headline:<index>`, `about`, `resumeHeadline`, `skills`, `keySkills`, `bullet:<index>` | Lines of the profile pack (`profile_packs.pack.flags`, §4.11) |
| `role:<roleId>` | A role the model invented |
| `headline`, `summary`, `cover` | Those fields |
| `skill:<name>` | A skill not in your profile |
| `answer:<index>` | One answer |
| `check` | The Claude check itself failed to run |
| `cv` | The whole CV: a convention warning (too long for the destination, missing languages section) |

### 4.5 `KeywordReport` (`applications.keywords`): `src/lib/keywords.ts`

```ts
interface KeywordReport {
  coverage: number;   // 0–1, two decimals
  matched: string[];
  missing: string[];
}
```

### 4.6 `ExtensionResult` (`applications.submission`)

```ts
interface ExtensionResult {
  outcome: "submitted" | "prefilled" | "needs_input" | "failed";
  unknownFields?: { label: string; required: boolean }[]; // ≤ 50, labels ≤ 500 chars
  message?: string;       // ≤ 2000 chars
  confirmation?: string;  // matched confirmation text
  finalUrl?: string;
  at: string;             // added by the server
}
```

### 4.7 `RoutingConfig` (`settings.routing`): `src/lib/engines/router.ts`

```ts
interface RoutingConfig {
  scoring: {
    primary: "claude-code" | "local";
    fallback: "claude-code" | "local" | "none";
    shadow: "claude-code" | "local" | "none";
  };
  tailoring: { primary: "claude-code" }; // fixed
  limits: { claudeCodeDailyMax: number }; // integer ≥ 0
}
```

### 4.8 `AppSettings` (`settings.app`): `src/lib/app-settings.ts`

```ts
interface AppSettings {
  submitDailyCap: number;  // 0–50, default 5: Gate 2 approvals per local day
  maxActivePerCompany: number; // 1–20, default 2: most active applications (approved up to interview) at one company; referral, recruiter, agency and direct skip it
  cooldownDays: number;    // 0–365, default 0 (off): optional second rule, days to wait after submitting to a company
  dryRunDefault: boolean;  // default true
  dailyPicks: number;      // 5–50, default 15: size of Today's picks
  minPickScore: number;    // 1–5, default 3: lowest fit score in Today's picks
  noResponseDays: number;  // 7–90, default 21: days without a reply before "No response"
  morningEnabled: boolean; // default false: run the morning check automatically, from inside the app
  morningTime: string;     // "HH:MM", 24-hour local time, default "07:30"
  extensionToken: string;  // 48 hex chars (24 random bytes)
}
```

Loaded **field by field**: a missing or invalid field gets its default and every valid field is kept, so settings added in later versions never reset the others. In particular the extension token survives upgrades. Settings saved before `maxActivePerCompany` existed: if it was never stored and `cooldownDays` is exactly 30 (the old default), the cooldown is switched off; any other stored cooldown is kept. Databases created before the schedule existed get `morningEnabled: false` and `morningTime: "07:30"`, so upgrading never starts runs by itself. The in-app scheduler reads these two fields (`src/lib/scheduler.ts`); `JOB_SCHEDULER=0` turns the scheduler off whatever they say.

### 4.10 `WorkAuth` (`jobs.work_auth`): `src/lib/mobility.ts`

```ts
interface WorkAuth {
  arrangement: "remote" | "hybrid" | "onsite" | "unclear";
  countries: string[];   // ISO alpha-2 where the person must be based; named countries beat regions
  regions: string[];     // worldwide, EU, Europe, EMEA, APAC, Americas (only used when no country is named)
  sponsorship: "offered" | "not_offered" | "not_mentioned";
  relocationSupport: "yes" | "no" | "not_mentioned";
}
```

### 4.9 `Feedback` (built on the fly, not stored)

```ts
interface Feedback {
  approved: { title: string; company: string }[];                  // last 5 by decided_at
  rejected: { title: string; company: string; reason: string }[];  // last 8 with a non-empty reason
}
```

### 4.11 `ProfilePack` (`profile_packs.pack`): `src/lib/profile-pack.ts`

```ts
interface PackLine { text: string; sourceIds: string[] }   // sourceIds: achievement IDs, or "profile:headline" | "profile:roles" | "profile:skills" | "profile:summary"

interface ProfilePack {
  createdAt: string; model: string;
  headlines: PackLine[];       // 3 LinkedIn headline options, under 220 characters each
  about: PackLine;             // 120 to 200 words, first person
  skills: string[];            // chosen and ordered from your profile's skills list, in its spelling
  resumeHeadline: PackLine;    // Naukri, under 250 characters
  keySkills: string[];         // Naukri key skills, the first 20 of skills
  roleId: string; roleLabel: string;
  roleBullets: PackLine[];     // 3 to 5 for the current role
  flags: ClaimFlag[];
  droppedSkills?: string[];    // suggested skills that are not in your list; left out of the pack
}
```

Site limits: LinkedIn headline 220, Naukri headline 250, About 2,600 characters, Naukri key skills 25. `droppedSkills` is absent in packs stored before it existed.

## 5. Event catalogue

| `type` | Written by | Payload |
| --- | --- | --- |
| `discover` | `discover()` | `{ fetched, newJobs, passedPrefilter, closed, reopened, closedApplications: { applicationId, company, title, stage, closedAt }[], errors: { company, error }[] }` |
| `discover_jobspy` | `discoverJobspy()` | same shape as `discover`, plus `duplicates` and `searches`: one entry per saved search run, with `index`, `term`, `location`, `found`, `newJobs`, `duplicates`, `known`, `filteredOut`, `fullDescriptions`, `errors` and `bySite` (per site: `found`, `newJobs`, `duplicates`, `filteredOut`, `error`). `closed` and `reopened` are always 0 |
| `discover_boards` | `discoverBoards()` | same shape as `discover_jobspy`, plus `duplicates` (jobs already found on another source) |
| `sponsor_sync` | `storeRegister()` (sync, import) | `{ registerId, count, previous, refused?, source }`; `source` is the page URL or the imported file name |
| `score_run` | `scorePending()` | `{ scored, failed, byEngine: { [engine]: count } }` |
| `gate1_decision` | `decide()` | `{ jobId, decision, reason? }` |
| `routing_changed` | `saveRouting()` | full `RoutingConfig` |
| `settings_changed` | `saveAppSettings()` | `AppSettings` with the token replaced by `"[hidden]"` |
| `extension_token_rotated` | `rotateExtensionToken()` | `{}` |
| `questions_fetch_failed` | `tailorApplication()` | `{ applicationId, error }` |
| `tailor_failed` | `tailorApplication()` | `{ applicationId, error }` |
| `tailored` | `tailorApplication()` | `{ applicationId }` |
| `checked` | `checkApplication()` | `{ applicationId, errors }` (count of error flags) |
| `draft_edited` | `saveEdits()` | `{ applicationId }` (only when something changed) |
| `gate2_approved` | `approveForSubmit()` | `{ applicationId, dryRun }` |
| `stage_changed` | `setStage()` | `{ applicationId, from, to, note? }` |
| `check_discarded` | `checkApplication()` | `{ applicationId, reason }`: the draft changed while Claude was checking, so the result was thrown away |
| `channel_changed` | `setChannel()` | `{ applicationId, from, to }` |
| `company_rule_overridden` | `overrideCompanyRule()` | `{ applicationId, reason }` |
| `followup_drafted` | `draftFollowUp()` | `{ applicationId }` |
| `followup_rejected` | `draftFollowUp()` | `{ applicationId, flags: string[] }`: the draft failed its check and was not saved |
| `extension_result` | `recordExtensionResult()` | `{ applicationId, ...ExtensionResult }` |
| `track_changed` | `setTrack()` | `{ applicationId, trackId }` (`null` = master CV) |
| `morning_run` | `runMorning()` | `MorningRun`: `{ startedAt, finishedAt, skipped?, discover?, jobspy?, boards?, sponsors?: { synced: SyncResult[], reevaluated }, score?, markedNoResponse?, picks?: { count, newToday, eligible, top: { title, company, score }[] }, errors?: string[], notification?: { title, body } }`. The latest one feeds the status line on Today's picks |

## 6. Configuration file schemas

Validated with zod on every load (`src/lib/profile.ts`). A validation error names the field.

### 6.1 `profile/profile.json`

| Field | Type | Required | Used by | Notes |
| --- | --- | --- | --- | --- |
| `name` | string | yes | CV | |
| `contact.firstName`, `contact.lastName` | string | yes | Extension, CV | |
| `contact.email`, `contact.phone`, `contact.location` | string | yes | Extension, CV | |
| `contact.linkedin`, `contact.website`, `contact.github` | string | no | Extension, CV | |
| `headline` | string | yes | Tailoring | |
| `summary` | string | yes | Scoring, tailoring | What the scorer judges fit against |
| `roles[]` | `{ id, company, title, marketTitle?, start, end \| null, location? }` | yes | Tailoring, CV | `start`/`end` as `YYYY-MM` (`null` = present). `marketTitle` (up to 80 characters) is the title as the market reads it, entered by you; same job, same level. Saving is refused if it adds a seniority word (senior, sr, lead, principal, staff, head, director, vp, vice president, chief, group, general manager) that `title` lacks. Tailoring may show `title` or `marketTitle`, nothing else; when the market title is shown and leaves out a word of the company title, the CV also prints the company title |
| `achievements[]` | `{ id, roleId?, text, metric? }` | yes | Tailoring, claim checks | **IDs unique; `roleId` must exist** |
| `skills[]` | string | yes | Tailoring, skill check | |
| `education[]` | `{ school, degree, year? }` | yes | CV | |
| `standardAnswers` | `Record<string, string>` | yes | Tailoring, extension | Keys like `notice_period`; the extension also matches the key with `_` → space. Keys the app suggests (defined in `src/lib/india.ts`): for India, `current_ctc`, `expected_ctc`, `notice_period_negotiable`, `notice_period`, `last_working_day`, `total_years_of_experience`, `relevant_years_of_experience`, `willing_to_relocate`, `preferred_location`, `reason_for_change`, `highest_qualification`; for any market, `work_authorization`, `sponsorship`, `salary_expectation`, `relocation`, `remote_preference`. Any other key can be added. Empty values are never filled in |
| `includeTitleKeywords[]` | string, ≥ 1 | yes | Pre-filter | Case-insensitive substring |
| `excludeTitleKeywords[]` | string | yes | Pre-filter | Checked first |
| `locations[]` | string | yes | Pre-filter, scoring | Case-insensitive substring |
| `remoteOk` | boolean | yes | Pre-filter, scoring | |
| `mustHaves[]`, `dealbreakers[]` | string | yes | Scoring | Plain words |
| `mobility` | `{ homeCountry, targets: { country, mode: relocate_sponsored \| relocate_own_visa, priority }[], remoteFromHome, answersByCountry: { [code \| "remote" \| "home"]: { [key]: answer } }, homeMarket? }` | no | Pre-filter (target places), scoring prompt, eligibility, per-destination answers, CV work-rights line | Country codes are ISO 3166-1 alpha-2, upper-cased on load. Absent = no work-authorization check. The special key `cv_work_rights` under a country replaces the CV's work-rights line (empty string hides it) |
| `mobility.homeMarket` | `{ totalExperienceYears?: number 0–60, relevantExperienceYears?: number 0–60 (not more than the total), relevantExperienceLabel?: string ≤ 24 characters (for example "product"), noticePeriodDays?: integer 0–365 (0 = can join at once), minCtcLpa?: number 0–10000 (lakhs a year) }` | no | Scoring prompt (only when `homeCountry` is `IN`); the years also go beside the headline on the CV ("9 yrs total · 6 yrs product") and into the claim check's facts | All entered by you, never inferred. A missing field is left out of the prompt, so the scorer doesn't assume it |
| `cvSettings` | `{ educationPlacement?: "after_experience" \| "top", noticeOnCv?: boolean }` | no | CV rendering | Default: education after experience, and no notice period on the CV. `noticeOnCv` prints your own `noticePeriodDays` (or a short `standardAnswers.notice_period`) in the contact line; it is never generated |
| `answerSettings` | `{ expectedCtcOnlyWhenRequired?: boolean, reasonForChange?: { text: string, trackId?: string }[] (at most 3) }` | no | Tailoring answers, extension queue | `expectedCtcOnlyWhenRequired` leaves an optional expected-pay question empty (`expected_ctc`, `salary_expectation`), and holds back a stated figure from the extension, which cannot tell whether a field is required. `reasonForChange`: the variant tied to the application's CV track wins, then an untied one, then `standardAnswers.reason_for_change`; every `trackId` must exist in `tracks` |
| `languages[]` | `{ language, level }` (both non-empty) | no | CV (Languages section), convention check | Level is free text: CEFR `A1`–`C2` or "native". Dutch and German applications warn when it's missing |
| `tracks[]` | `{ id, name, titleKeywords[] (≥ 1), headline, summary, leadAchievementIds[], skills[] }` | no (default `[]`) | Track matching, tailoring, CV previews, scoring prompt | IDs unique; every `leadAchievementIds` entry must exist in `achievements`; `skills: []` = the profile's skills. Tracks never add facts |

### 6.2 `config/companies.json`

Written by the Companies page and Setup guide, or by hand. Names must be non-empty and an `ats`/`board` pair may appear once.

```json
[{ "name": "Anthropic", "ats": "greenhouse", "board": "anthropic" }]
```

`ats` ∈ `greenhouse | lever | ashby | workday | smartrecruiters`. `board` depends on the system:

| `ats` | `board` | Example |
| --- | --- | --- |
| `greenhouse` | Board token | `anthropic` |
| `lever` | Company slug | `spotify` |
| `ashby` | Job-board name | `openai` |
| `workday` | `<tenant>.<wdN>/<Site>`, from `<tenant>.<wdN>.myworkdayjobs.com/<Site>` | `salesforce.wd12/External_Career_Site` |
| `smartrecruiters` | Company ID (case-insensitive) | `BoschGroup` |

`country` (optional) is a two-letter ISO code (stored upper-case). It is accepted only for `workday` and `smartrecruiters`; with it, only that country's postings are read. A Workday `board` that doesn't match the format is refused at load with a message that names the field.

```json
[
  { "name": "Salesforce", "ats": "workday", "board": "salesforce.wd12/External_Career_Site", "country": "IN" },
  { "name": "Bosch", "ats": "smartrecruiters", "board": "BoschGroup", "country": "IN" }
]
```

### 6.3 `config/search.json` (optional)

```json
{ "searches": [{ "term": "AI product manager", "location": "India", "sites": ["linkedin", "indeed"],
                 "results": 30, "hoursOld": 72, "countryIndeed": "India" }] }
```

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `term` | string, 1–120 characters in the page | required | A job title or words to search for. An entry with no term is skipped |
| `location` | string | `""` | A city, `India`, `Remote`, a country, or any text. The page offers the Indian cities in its list |
| `sites` | `linkedin \| indeed \| naukri` (the page's choices; `glassdoor` and `google` work if typed in by hand) | `["linkedin","indeed"]` | Each site is one separate call |
| `results` | integer 1–100 in the file; 1–50 on the page | 20 | Results per site. For Naukri the sidecar asks for twice this (20 to 60) and then applies the age limit |
| `hoursOld` | integer 1–2160 | 72 | How recent, in hours. Not sent to Naukri, which is asked by relevance; the app applies the limit afterwards |
| `countryIndeed` | string | — | Indeed's country name, for example `India` or `Singapore`. Set automatically for Indian locations |
| `googleTerm` | string | — | Search wording for Google Jobs, which only runs if typed in by hand |
| `enabled` | boolean | on | `false` pauses the search; it stays in the file |

Other keys in the file are kept when the app saves it. `npm run cli -- sources init` writes one search per target country from your mobility profile, and for an Indian home country, one per city you list (at most two), or all of India if you list none, plus a remote search.

### 6.4 `config/boards.json` (optional)

```json
{ "boards": [
  { "source": "remotive", "search": "product manager" },
  { "source": "himalayas", "search": "product manager", "country": "IN", "pages": 4 },
  { "source": "weworkremotely", "category": "remote-product-jobs" },
  { "source": "remoteok" },
  { "source": "mycareersfuture", "search": "product manager", "pages": 2 },
  { "source": "arbeitnow", "pages": 3 }
] }
```

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `source` | `remotive \| himalayas \| remoteok \| weworkremotely \| arbeitnow \| mycareersfuture` | required | |
| `search` | string | — | Used by Remotive, Himalayas (search endpoint) and MyCareersFuture (default "product manager") |
| `category` | string | — | Remotive category slug; We Work Remotely category (default `remote-product-jobs`) |
| `country` | two-letter code | — | Himalayas only: just the jobs open to people living there. Set to your home country when the app writes the file |
| `pages` | integer 1–10 | 1 | Himalayas, Arbeitnow, MyCareersFuture |
| `limit` | integer 1–100 | 50 | Results per page where the board takes a limit (Himalayas browsing caps at 20) |
| `enabled` | boolean | true | `false` keeps the entry but skips it |

Validated with zod (`BoardConfigSchema`); a bad file shows its error on `/sources` and fails `npm run cli -- boards`.

### 6.5 `profile/profile.draft.json`

Written by the Setup guide while a profile is not finished yet (`src/lib/profile-store.ts`). Validated loosely, as a draft: it may be incomplete. It is deleted, with its `.bak`, once saving the targeting step produces a valid profile.

| Field | Type | Notes |
| --- | --- | --- |
| `confirmed` | boolean | True once you pressed *This is right: continue* on the review step |
| `source` | string | The imported file's name, `pasted text`, or `typed by hand` |
| `createdAt` | ISO timestamp | |
| `profile` | `Profile` | Same shape as §6.1; an import fills what the CV states and leaves the rest empty |
| `warnings[]` | string, optional | What the import wants you to check: unclear dates, numbers it removed because the CV doesn't state them |

### 6.6 `config/setup.json`

Things the profile itself can't say (`SetupState`). All fields optional; a missing or unreadable file counts as `{}`.

| Field | Type | Meaning |
| --- | --- | --- |
| `mobilitySkipped` | boolean | You chose not to set up working abroad; the "Where you can work" step then counts as done |
| `answersDone` | boolean | You went through the standard-answers step (it is optional) |
| `companiesDone` | boolean | You finished the watch-list step |

Setup is complete when: the profile exists, validates and has no example text left; at least one achievement has text; there is at least one title keyword; mobility is set or skipped; the watch list has at least one company; and the Claude Code CLI answers. Standard answers are optional. This is computed from the files on every visit (`getSetupStatus()`), not stored.

### 6.7 Saving and `.bak` files

Every file the app writes (`profile.json`, `companies.json`, the draft, `setup.json`) goes through one routine (`writeJsonAtomic`): the new content is written to a temporary file next to the target and renamed over it, so a crash never leaves half a file. If the target already existed, it is first copied to `<file>.bak`, **one generation only**: the next save replaces the previous backup. Files are created readable by you only (mode 600). To undo your last save, copy `profile.json.bak` over `profile.json` with the app closed. Saves from the app are validated first; a profile that fails validation is not written, and the messages name the field in words.

## 7. Extension storage (`chrome.storage.local`)

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `appUrl` | string | `http://127.0.0.1:3000` | Where the app runs |
| `token` | string | `""` | Extension token from Settings |
| `enabled` | boolean | `false` | Poll every 2 minutes when true |
| `log` | `{ at, applicationId?, company?, title?, outcome, message }[]` | `[]` | Last 20 results, newest first |

## 8. Derived metrics (exact queries)

| Metric | Query (simplified) |
| --- | --- |
| Discovered | `COUNT(*) FROM jobs` |
| Passed pre-filter | `COUNT(*) FROM jobs WHERE prefilter_pass = 1` |
| Scored | `COUNT(*) FROM jobs WHERE fit_score IS NOT NULL` |
| Approved at Gate 1 | `COUNT(*) FROM jobs WHERE status = 'approved'` |
| Tailored | `COUNT(*) FROM applications WHERE tailored IS NOT NULL` |
| Submitted | `COUNT(*) FROM applications WHERE max_stage_rank >= 4` |
| Interviews | `... WHERE max_stage_rank >= 6` |
| Offers | `... WHERE max_stage_rank >= 7` |
| Interview rate | Interviews ÷ Submitted; shown as a percentage only when Submitted ≥ 30 (`MIN_RATE_SAMPLE`), else as counts |
| Qualified conversations | Applications with `max_stage_rank ≥ 5` (recruiter screen or beyond); "this week" uses the first `stage_changed` event to screen, interview or offer, else `first_response_at`, `submitted_at`, `created_at`; by channel: grouped on `applications.channel` |
| Applications per interview | Applied ÷ interviews, only when there is an interview and applied ≥ 30 |
| Gate 1 approval rate | approved ÷ (approved + rejected) |
| Approval by score | `GROUP BY fit_score` over approved + rejected jobs |
| Top reject reasons | `LOWER(TRIM(reject_reason))`, top 8 by count |
| Edits per application | `COUNT(events WHERE type='draft_edited')` ÷ Tailored |
| Claude calls today | `COUNT(*) FROM llm_calls WHERE engine='claude-code' AND created_at >= local midnight` |
| Approvals today (cap) | `COUNT(*) FROM applications WHERE approved_at >= local midnight AND id != current` |
| Company limit hit | Other applications whose `jobs.company` matches (lower case, trimmed) with `stage` in `approved`, `prefilled`, `submitted`, `screen`, `interview`, counting `maxActivePerCompany` or more. Not applied when `channel` is not `cold` or `company_override` is set |
| Cooldown hit (optional, `cooldownDays > 0`) | Another application for the same company with `submitted_at` within `cooldownDays` (same exemptions) |
| Claude vs local pairs | Jobs with a successful score from both engines (max score per engine per job) |
| Today's picks | Jobs with status `scored`, `closed_at` null and `fit_score ≥ minPickScore`, ordered by `fit_score` plus the freshness adjustment desc (posted under 7 days ago +0.3, over 30 days ago -0.6, otherwise or undated 0; ordering only), then `discovered_at ≥ local midnight` first, then `COALESCE(posted_at, discovered_at)` desc; first `dailyPicks` rows |
| Approvals left today | `submitDailyCap` − applications with `approved_at ≥ local midnight` |
| Today's picks: left out | Scored, open, undecided jobs at or above the minimum score with `eligibility = 'ineligible'` |
| Pipeline: applied | Applications with `max_stage_rank ≥ 4` |
| Pipeline: responses | Applied with `first_response_at` set or `max_stage_rank ≥ 5` |
| Pipeline: rejected / no response / withdrawn | Current `stage` equal to that value (rejected counts only applied ones) |
| Pipeline: active | `stage` in submitted, screen, interview |
| Pipeline: median days to reply | Median of `first_response_at − submitted_at` |
| Pipeline: cohorts | Per local Monday-start week of `submitted_at` (or `created_at`), last 12: applied, replies (`first_response_at` set or rank ≥ 5), screens (rank ≥ 5), interviews (rank ≥ 6); *maturing* when the week ended less than 21 days ago |
| Pipeline: rejected after | Applications at stage `rejected` by `max_stage_rank`: 6 or more = after an interview, 5 = after a recruiter screen, less = after applying |
| Pipeline: by channel | Applied applications grouped on `applications.channel` |
| Pipeline: recruiters who contacted you | The last 8 weeks of `settings.inbound_contacts`; the last-4-weeks total |
| Pipeline: weekly | Per local Monday-start week, last 12: applied by `submitted_at`, responses by `first_response_at`, interviews by the first `stage_changed` event to `interview` |
| Pipeline: by country / track / source / score | Applied applications grouped by `applications.country` + `work_mode`, `track_id`, `jobs.ats`, `jobs.fit_score` |
| Pipeline: waiting | `stage = 'submitted'` and submitted ≥ 7 days ago, oldest first |
| Taken down before you decided | Jobs with `closed_at` set and status `new`, `scored` or `snoozed` |
| Applications on closed postings | Applications in drafting, review, needs_input, approved, prefilled or failed whose job has `closed_at` |

## 9. Migrations, backup and reset

- **Migrations:** `openDb()` runs `CREATE TABLE/INDEX IF NOT EXISTS` on every start, then `ensureColumn()` for each entry in `ADDED_COLUMNS` (currently `jobs.closed_at`, `jobs.restrictions`, `jobs.work_auth`, `jobs.eligibility`, `jobs.eligibility_reason`, `jobs.job_country`, `jobs.work_mode`, `applications.track_id`, `applications.country`, `applications.work_mode`, `applications.first_response_at`, `scores.interview_chance`, `applications.channel`, `applications.channel_note`, `applications.company_override`, `applications.followup_text` and `applications.followed_up_at`). The tables added by the recruiter review (`contacts`, `referral_asks`, `profile_packs`, `profile_updates`, `profile_checklist`) are created the same way. A database from before them reads every application as `cold`. New tables (such as `sponsors`) and new nullable columns therefore appear automatically in existing databases (verified on a database created before `closed_at` existed). **Renaming, retyping or dropping a column still needs a manual migration**: there's no version table yet.
- **Backup:** stop the app, then copy `data/` (the `.db` file plus `-wal` and `-shm` if present). For the Mac app also copy `profile/` and `config/` from `~/Library/Application Support/Job Search AI`; or copy that whole folder.
- **Reset:** stop the app and delete `data/`. Profile and config files are untouched. To start the Mac app over completely, quit it and delete `~/Library/Application Support/Job Search AI` (profile, config and database together).
- **Try without real data:** set `JOB_DB_PATH` to a scratch file and run `npm run cli -- demo`.
