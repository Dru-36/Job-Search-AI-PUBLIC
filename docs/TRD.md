# Technical Requirements Document: Job Search AI

How the system is built: architecture, every module and its contract, the model interfaces, the HTTP API, the extension, configuration, security, limits, tests and how to extend it.

Related: PRD (what and why) · [App flow](APP_FLOW.md) (what happens when) · [Backend schema](SCHEMA.md) (what is stored)

---

## 1. Architecture

```mermaid
flowchart TB
    subgraph Laptop["Your laptop (nothing hosted)"]
        Shell[Mac app shell: Electron<br/>window, menu bar, notifications<br/>desktop/src/main.js]
        subgraph App["Next.js app on 127.0.0.1<br/>(3717 in the Mac app, 3000 from a terminal)"]
            Pages[Server-rendered pages] --> Actions[Server actions]
            API[Route handlers /api/*]
            Sched[Scheduler + run state<br/>started by instrumentation.ts]
        end
        CLI[CLI: scripts/cli.ts via tsx]
        Lib[src/lib: pipeline, router, engines,<br/>applications, claims, tailor, cv, metrics,<br/>profile-store, cv-import, paths]
        DB[(SQLite data/app.db)]
        Personal[(Personal files<br/>profile/, config/<br/>under JOB_HOME)]
        Files[(data/cv/*.pdf)]
        CC[Claude Code CLI<br/>logged in with Pro]
        OL[Ollama :11434<br/>optional]
        PY[Python 3.10+ with python-jobspy 1.4.1<br/>optional add-on, private venv]
        PW[Playwright Chromium<br/>PDF rendering]
        Chrome[Your Chrome + extension]
        CCS[Claude Code session<br/>/daily /tailor /status /weekly]
    end
    ATS[(Greenhouse, Lever, Ashby APIs;<br/>Workday, SmartRecruiters sites)]
    Forms[(ATS application forms)]
    Gmail[(Gmail via connector)]

    Shell -->|spawns, loads the pages| App
    Sched -->|POST to JOB_NOTIFY_URL with token| Shell
    Actions --> Lib
    API --> Lib
    Sched --> Lib
    CLI --> Lib
    Lib --> Personal
    Lib --> DB
    Lib --> Files
    Lib -->|spawn claude -p| CC
    Lib -->|HTTP| OL
    Lib -->|spawn| PY
    Lib --> PW
    Lib -->|fetch| ATS
    Chrome -->|poll with token| API
    Chrome --> Forms
    CCS --> CLI
    CCS --> Gmail
```

Design rules:

1. **One library, three front doors.** The web app (server actions and route handlers), the CLI and Claude Code commands all call the same functions in `src/lib`. No business logic lives in pages or scripts. The Mac app is a fourth way to start the web app, not a second program: `desktop/` contains no business logic.
2. **Local-first.** One SQLite file, PDFs on disk, no network services except the public job APIs, the local Ollama server and the Claude Code CLI. The server binds to `127.0.0.1` only. Personal files are resolved through `src/lib/paths.ts`, never from a hard-coded project-relative path, so they can live outside the program's folder.
3. **No API keys.** Claude is only reached through the `claude` CLI in headless mode, with `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` stripped from its environment.
4. **Everything injectable.** Engines, the JSON model, fetchers, command runners and PDF renderers are parameters with defaults, so tests can replace them.
5. **Fail soft, record everything.** Source, engine and check failures are recorded and never crash a run.
6. **Saves are validated and atomic.** The app writes your profile and watch list only after validation, through one routine that never leaves a half-written file and keeps one `.bak` (§5.5).

## 2. Technology

| Layer | Choice | Version | Notes |
| --- | --- | --- | --- |
| Runtime | Node.js | ≥ 22.5 | Needed for the built-in `node:sqlite` |
| Web | Next.js (App Router, server actions) | 16.4.5 | All pages `force-dynamic` |
| UI | React | 19.3.1 | Server components; plain CSS in `globals.css` (design tokens, light and dark) and CSS modules for the larger pages |
| Validation | zod | 4.6.7 | Config files, settings, API bodies, model outputs |
| Database | SQLite via `node:sqlite` (`DatabaseSync`) | built in | WAL mode |
| PDF | Playwright Chromium | 1.63.0 | `CHROMIUM_PATH` overrides the browser binary |
| Scripts | tsx | 4.20.6 | Runs the CLI and tests |
| Tests | `node:test` + `assert` | built in | `npm test` |
| Language | TypeScript (strict) | 5.9.3 | `npm run typecheck` |
| Claude | Claude Code CLI (`claude`) | any recent | Headless `-p` mode |
| Local model | Ollama | any recent | `/api/chat` with JSON-schema `format` |
| LinkedIn, Indeed, Naukri | python-jobspy (optional add-on) | 1.4.1, pinned in `src/lib/sources/jobspy-env.ts`; needs Python 3.10+ | `scripts/jobspy_fetch.py`. The app builds the add-on's environment (§5.2) |
| Extension | Chrome Manifest V3, plain JavaScript | — | No build step |
| Mac app | Electron (`desktop/`), packaged with `@electron/packager` | 45.3.1 (packager 20.3.0) | arm64 only; the server runs under Electron's own Node (24.22, which has `node:sqlite`), so no system Node is needed at run time. Own `package.json` and lockfile in `desktop/` |

All npm versions are pinned exactly; `npm audit` reports 0 vulnerabilities at the time of writing.

## 3. Repository layout

| Path | Purpose |
| --- | --- |
| `src/lib/types.ts` | Core types: `JobSource`, `RawJob`, `JobRow`, `Profile`, `Feedback`, `AUTO_SUBMIT_SOURCES` |
| `src/lib/db.ts` | Opens SQLite, runs migrations, `now()`, `startOfToday()`, `logEvent()`, `dataDir()` |
| `src/lib/paths.ts` | Where files live: `userRoot()` (`JOB_HOME` or the working directory), `appRoot()`, the personal and example file names, `userPath()`, `appPath()` |
| `src/lib/profile.ts` | Loads and validates `profile.json` and `companies.json` (personal file under `userRoot()`, else the example under `appRoot()`) |
| `src/lib/profile-store.ts` | Writing: `writeJsonAtomic`, `saveProfile`, `saveCompanies`, validation with plain-words messages, drafts, setup state, `getSetupStatus()` |
| `src/lib/cv-import.ts` | CV import: file-type detection, `.docx` reader, the import prompt and schema, `parseImportedProfile`, `importCv`, `ClaudeCvReader`; size caps (`MAX_CV_BYTES` 10 MB, `MAX_CV_CHARS` 60,000), the daily Claude cap check and `llm_calls` row (purpose `import`), PDF text check |
| `src/lib/ats-detect.ts` | Works out the watch-list system (Greenhouse, Lever, Ashby, Workday or SmartRecruiters) and the board name from a URL or a careers page's HTML; `sourceFromUrl` (the source of a link pasted under Add a job, matched on whole domain names) |
| `src/proxy.ts`, `src/lib/host-guard.ts` | The Host-header guard that runs before every request: answers HTTP 421 unless the Host is loopback or listed in `REMOTE_HOSTS` (§12) |
| `src/lib/children.ts` | Every Claude and Python child process: registry (kept on `globalThis`), `runCaptured` (timeout, output cap, UTF-8 stream decoding), `terminateAll`, `installChildCleanup` |
| `src/lib/scheduler.ts` | The in-app morning schedule: `isRunDue`, `nextRunAt`, `schedulerTick`, `startScheduler` |
| `src/lib/run-state.ts` | Background runs with progress (kinds `morning`, `discover`, `score`, `searches`, `install`): `startRun`, `getRunState`, `describeRun` |
| `src/lib/app-url.ts` | `appUrl()`: `APP_URL`, else `http://127.0.0.1:$PORT` (default 3000) |
| `src/instrumentation.ts` | Runs once when the server starts: installs the child-process cleanup (`installChildCleanup`), then starts the scheduler (skipped when `JOB_SCHEDULER=0`) |
| `src/lib/prefilter.ts` | Rule-based pre-filter; `titleExcluded` (whole-word exclude match with the "object of the role" exemption); `skippedTitleHints` (titles dropped only for matching no keyword) |
| `src/lib/sources/index.ts` | `fetchCompanyBoard` (dispatches by system), `postingStillOpen`; Greenhouse, Lever, Ashby fetchers; `htmlToText`; Greenhouse questions |
| `src/lib/sources/http.ts` | Shared fetcher, `BoardFetch` and `BoardOptions` types, `htmlToText`, `inCountry` (whole-word country and city match), `pause`, size-limited reads (`readLimited`: pages 5 MB, JSON feeds 25 MB) |
| `src/lib/sources/workday.ts` | Workday career sites: board format, list and detail requests, country facet, page and detail limits, closed-posting check |
| `src/lib/sources/smartrecruiters.ts` | SmartRecruiters Posting API: list and detail requests, country filter, limits, closed-posting check |
| `src/lib/india.ts` | India answer keys (`INDIA_ANSWER_KEYS`, `GENERAL_ANSWER_KEYS`), `answerKeysFor`, `homeCountryOf`, `orderAnswers` |
| `src/lib/sources/jobspy.ts` | Portal searches: the search file (`loadSearches`, `saveSearches`), the sidecar call per search and site (`fetchSearchSite`), row mapping, `portalDetails`, duplicates across portals |
| `src/lib/sources/jobspy-env.ts` | The portal add-on: pinned version, Python lookup (`pythonCandidates`, `resolvePython`), status (`jobspyStatus`, including `pythonBinOverride` and `needsUpdate`), install (`installJobspy`, refused while `PYTHON_BIN` is set), `oldPythonMessage`, managed environment location (`managedDir`) |
| `src/lib/sources/boards.ts` | Job-board adapters (Remotive, Himalayas, Remote OK, We Work Remotely, Arbeitnow, MyCareersFuture), `config/boards.json` loading, `missingFields` |
| `src/lib/sources/plan.ts` | `planBoards`, `planJobspySearches`: config files generated from the mobility profile (`sources init`); for an Indian home, searches per city (at most two) first |
| `src/lib/sponsors.ts` | Visa-sponsor registers (IND, DETE): download, import, name normalization and lookup, `withSponsorEvidence`, `reevaluateEligibility` |
| `src/lib/conventions.ts` | Country CV conventions: `CONVENTIONS`, `conventionFor`, `workRightsLine`, `conventionPrompt`, `formatCvDate`, `spellingMismatches`, `conventionFlags` |
| `src/lib/tabular.ts` | Dependency-free CSV, HTML-table and .xlsx readers (a minimal zip reader + first worksheet); archive size caps (`MAX_ZIP_ENTRY` 32 MB per part, `MAX_ZIP_TOTAL` 64 MB) |
| `src/lib/engines/types.ts` | `ScoringEngine` interface, `EngineError`, `InterviewChance` |
| `src/lib/engines/prompt.ts` | Scoring prompt, India facts and rules (`homeMarketLines`), the evidence block (`evidenceBlock`), `fencePosting`, schema, parser (enforces `SCORE_CEILING`), feedback section |
| `src/lib/engines/claude-code.ts` | Claude Code CLI engine and generic `runJson`; command runner; env stripping |
| `src/lib/engines/claude-bin.ts` | Finds the `claude` binary when the process has no shell `PATH` (`CLAUDE_BIN`, `PATH`, usual install folders, VS Code extension copies, a login shell); `claudeAccount()` reads sign-in state |
| `src/lib/engines/local-ollama.ts` | Ollama engine |
| `src/lib/engines/router.ts` | Routing config, presets, `ScoringRouter` |
| `src/lib/settings.ts` | Read/write routing config |
| `src/lib/app-settings.ts` | Read/write app settings (daily cap, per-company cap, optional cooldown, dry run, picks, no-response days, morning schedule, token) and the migration of an untouched 30-day cooldown |
| `src/lib/jobs.ts` | Job queries, attempts, `llm_calls`, `LlmPurpose` (every model call purpose: `score`, `tailor`, `check`, `import`, `followup`, `referral`, `profile_pack`), Gate 1 decisions, feedback, import |
| `src/lib/pipeline.ts` | `discover`, `discoverJobspy`, `discoverBoards`, `scorePending`, `defaultEngines` |
| `src/lib/tailor.ts` | Tailoring prompt, schema, `tailor`, answer alignment |
| `src/lib/claims.ts` | Rule check, Claude check, flags (including impact lines, titles and the outreach message) |
| `src/lib/channels.ts` | The five channels, labels, `setChannel`, `overrideCompanyRule`, `skipsCompanyRules` |
| `src/lib/followup.ts` | The one follow-up draft per submitted application: eligibility (`followUpState`), `draftFollowUp`, `checkFollowUp` |
| `src/lib/network.ts` | People you know: LinkedIn export parser, contacts, company matching, referral asks and their statuses, introduction-request draft and `checkReferralMessage`, `pendingReferralFor` |
| `src/lib/profile-pack.ts` | Get found: the profile pack (one Claude call, checks, `filterSkills`), the recruiter-filter checklist, update dates and the freshness reminder |
| `src/lib/keywords.ts` | JD keyword extraction and coverage |
| `src/lib/cv.ts` | CV HTML template and PDF rendering |
| `src/lib/applications.ts` | Application lifecycle: Gate 1 → tailoring → checks → Gate 2 → queue → results → stages |
| `src/lib/metrics.ts` | Engine stats, Claude-vs-local agreement, insights, `pipeline()` (tiles, qualified conversations, `readRate` and the sample-size rule, weekly trend and cohorts, breakdowns by channel and the others, rejection stage, ageing), inbound recruiter counts, `weekStart` |
| `src/lib/mobility.ts` | Mobility types, region and country tables, `evaluateEligibility`, `answersFor` / `profileFor` (per-destination answers), `placementLine`, `targetPlaces`; Indian city groups (`INDIA_GROUPS`), `indiaPlaces`, `indiaLocationMatch` |
| `src/lib/tracks.ts` | CV tracks: `matchTrack`, `trackById`, `baseCv` (master or track CV built from the bank); title choice (`allowedTitles`, `chooseTitle`), bullet caps (`roleBulletCap`, `capBullets`), Selected impact (`validImpact`, `MAX_IMPACT`) |
| `src/lib/picks.ts` | Today's picks: ranking (with `freshnessAdjustment`), limits, approvals left, posting age text |
| `src/lib/morning.ts` | Morning run (`runMorning`, with phase callbacks), lock, run record, notification text, notifier (desktop shell, terminal-notifier or AppleScript) |
| `src/lib/extension-auth.ts` | Token check for extension endpoints |
| `src/app/actions.ts` | All server actions |
| `src/app/today/page.tsx` | Today's picks |
| `src/app/sources/page.tsx` | Sponsor registers (status, download, upload, lookup, watch-list coverage) and configured job boards |
| `src/app/cv/[track]/route.ts` | Master CV (`/cv/master`) and track CVs (`/cv/<id>`) as printable HTML |
| `src/app/**/page.tsx` | Pages (see [App flow §11](APP_FLOW.md#11-screen-reference)) |
| `src/app/api/**/route.ts` | HTTP endpoints (§8) |
| `src/app/applications/[id]/cv/route.ts` | CV HTML preview |
| `src/app/ui.tsx`, `globals.css`, `layout.tsx` | Shared components (`PageHeader`, `Section`, `Callout`, `Flash`, `StatCard`, buttons), the design system (tokens, light and dark), the page frame |
| `src/app/_shell/` | Sidebar, phone tab bar and navigation contract (`nav.tsx`: groups Daily, Find jobs, You, System; `TABS`) |
| `src/app/setup/`, `src/app/profile/`, `src/app/companies/` | The Setup guide, Profile editor and watch-list editor: page, server actions, client components |
| `src/app/automation/` | Schedule form, run buttons and progress, health checks, extension address; `launchd.ts` removes the old launchd job |
| `src/app/api/run/` | `start` and `status` endpoints and the cross-site guard (`guard.ts`) |
| `desktop/` | The Mac app: `src/main.js` (window, tray, server child, notify listener), `scripts/build.mjs`, `scripts/install-app.sh`, `scripts/make-icon.mjs`, `assets/`, own `package.json`. See [desktop/README.md](../desktop/README.md) |
| `scripts/cli.ts` | CLI (§10) |
| `scripts/demo-jobs.ts` | Five offline sample postings |
| `scripts/jobspy_fetch.py` | Portal-search sidecar: one search on one site per call (`--only N --site S`), Naukri ordering and age filter |
| `src/app/searches/` | Job searches page: add-on card, saved searches, Run now; `actions.ts` edits `config/search.json` |
| `src/app/network/`, `src/app/get-found/` | The People you know and Get found pages and their server actions; `network/contacts-badge.tsx` is the "people you know here" badge |
| `src/app/insights/` | The Pipeline page and its actions (follow-up draft, weekly inbound count) |
| `src/app/applications/[id]/channel.tsx`, `channel-actions.ts` | The channel panel on the application page and its actions (set channel, mark submitted, apply anyway) |
| `src/app/api/health/cache.ts` | 30-second cache of the engine health answers |
| `extension/` | Chrome extension (§9) |
| `.claude/commands/*.md` | `/setup`, `/daily`, `/tailor`, `/status`, `/weekly` |
| `profile/profile.example.json`, `config/*.example.json` | Templates for personal files |
| `tests/` | Test suites and fixture forms (§13) |
| `docs/` | PRD, TRD, app flow, schema |
| `AGENTS.md` | Notes for coding agents: this Next.js version differs from older ones, read `node_modules/next/dist/docs/` before changing framework code |

## 4. Data layer

Full schema in [SCHEMA.md](SCHEMA.md). Technical points:

- `getDb()` caches one connection per process. Tests call `openDb(":memory:")` for isolation.
- Migrations are idempotent `CREATE ... IF NOT EXISTS` statements, run on every open, followed by `ensureColumn(db, table, column, ddl)` for each entry in `ADDED_COLUMNS`, which checks `PRAGMA table_info` and runs `ALTER TABLE ... ADD COLUMN` once. Use it for any new column. There's no schema version yet, so renaming or retyping a column needs a manual migration (tech debt, §15).
- Writes are synchronous (`DatabaseSync`). Model calls are async and happen **outside** transactions; each step writes its result when it finishes.
- `update()` in `applications.ts` always bumps `updated_at`.

## 5. Discovery

### 5.1 Fetchers (`sources/index.ts`)

| ATS | Request | Mapping |
| --- | --- | --- |
| Greenhouse | `GET https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true` | `jobs[].id, title, absolute_url, location.name, content (HTML, entity-escaped), updated_at` |
| Lever | `GET https://api.lever.co/v0/postings/{board}?mode=json` | `[].id, text, hostedUrl, categories.location, descriptionPlain, createdAt (ms)` |
| Ashby | `GET https://api.ashbyhq.com/posting-api/job-board/{board}` | `jobs[].id, title, location, jobUrl, descriptionPlain, publishedAt`; skips `isListed: false` |
| Greenhouse questions | `GET .../boards/{board}/jobs/{id}?questions=true` | `questions[].label, required, fields[].name, type, values[].label`; drops questions whose every field is standard (`first_name`, `last_name`, `preferred_name`, `email`, `phone`, `resume*`, `cover_letter*`, `location`, `linkedin*`, `website*`) |
| Workday (§5.1a) | `POST https://<tenant>.<wdN>.myworkdayjobs.com/wday/cxs/<tenant>/<site>/jobs` for the list; `GET …/job/<location>/<postingId>` for a description | `jobPostings[].title, externalPath, locationsText, postedOn`; detail `jobPostingInfo.jobDescription` (HTML), `location`, `additionalLocations`, `startDate` |
| SmartRecruiters (§5.1a) | `GET https://api.smartrecruiters.com/v1/companies/{id}/postings?limit=100&offset=N[&country=xx]`; `GET …/postings/{postingId}` for a description | `content[].id, name, releasedDate, location{city, region, country, remote, fullLocation}`; detail `postingUrl`, `active`, `jobAd.sections` (jobDescription, qualifications, additionalInformation, companyDescription) |

`htmlToText`: decode entities → turn `<br>`, `</p>`, `</li>`, `</hN>` into newlines → strip tags → decode entities again → collapse whitespace. Greenhouse double-escapes, hence the two passes.

`Fetcher = (url) => Promise<unknown>`; the default uses `fetch` with `accept: application/json` and throws on non-2xx.

### 5.1a Workday and SmartRecruiters (`sources/workday.ts`, `sources/smartrecruiters.ts`, `sources/http.ts`)

Both are read as company boards: `fetchCompanyBoard` returns a `BoardFetch` (`jobs`, `listedIds`, `complete`, `total`, `countryCount`, `detailCalls`). The request shapes are written at the top of each file, which says they were checked against the live sites in November 2026. The tests use fixture responses. `Fetcher` takes an optional `{ method, body }` because Workday's list is a POST.

- **Board format.** Workday: `tenant.wdN/Site`, parsed by `parseWorkdayBoard` into host, tenant, site and API base `https://<host>/wday/cxs/<tenant>/<site>`. SmartRecruiters: the company ID, case-insensitive.
- **Country.** `company.country` (optional, validated to Workday and SmartRecruiters only):
  - Workday: `countryFacet` uses a facet value whose name is the country ("India"); failing that, the location facet values that lie in the country (`inCountry`, whole words). With no facet at all (`localFilter`), every posting is read and the ones whose location names the country are kept.
  - Office-only locations ("Bengaluru Millenia") get the country appended for the pre-filter (`withCountry`).
  - SmartRecruiters: the list URL gets `&country=<code>`.
  - A country filter makes the read incomplete.
- **Limits, per company per read** (constants `DEFAULTS` in each file):

  | Constant | Workday | SmartRecruiters |
  | --- | --- | --- |
  | Page size (`PAGE`) | 20 | 100 |
  | Pages read at most (`maxPages`) | 25 | 10 |
  | Descriptions at most (`maxDetails`) | 40 | 40 |
  | Pause before each request to one company (`delayMs`) | 300 ms | 300 ms |
  | Failed detail requests before fetching stops for the read | 3 | 3 |

- **Describe rule.** `discover()` passes `describe(job) = !getJob(id) && prefilter(job).pass`, so only new postings that pass the pre-filter on their listed title and location get a description request. Other listed postings are still stored with an empty description (the pre-filter has already decided on title and location). Postings over `maxDetails` are not stored until a later run; because the listing still shows them, they are not closed either.
- **Complete read.** `complete = !country && reachedEnd && listedIds.size >= total`. Only a complete read may close a missing posting directly, as for Greenhouse, Lever and Ashby.
- **Closed-posting check.** For an incomplete read, `discover()` checks up to `VERIFY_PER_BOARD` (10) open, pre-filter-passing postings the read didn't list, pausing `delayMs` between checks. `postingStillOpen` answers: Workday's detail URL → `true` on 200, `false` on 404, `null` otherwise; SmartRecruiters' posting URL → `false` on 404 or when `active` is false, `true` otherwise, `null` on other errors. `syncBoard` closes only the postings answered `false`.
- **Inactive postings** (SmartRecruiters `active: false`) are listed, so they are not closed, but they are not stored.
- **Fill-only.** Neither source is in `AUTO_SUBMIT_SOURCES`.

### 5.2 Portal searches (`sources/jobspy.ts`, `sources/jobspy-env.ts`, `scripts/jobspy_fetch.py`)

Portal searches run the saved searches in `config/search.json` (SCHEMA §6.3) on LinkedIn, Indeed and Naukri. The reading is done by python-jobspy 1.4.1 in a Python environment the app builds (the "add-on").

- **Search file.** `loadSearches` reads every entry, disabled ones included, through `normalizeSearch`: `term` is required; `sites` defaults to LinkedIn and Indeed; `results` is clamped to 1–100; `hoursOld` to 1–2160; `enabled: false` pauses an entry. `saveSearches` writes atomically and keeps other top-level keys. An entry's position in the file is its identifier for the run (`--only N`).
- **Where the environment lives (`managedDir`).** `userPath("python")` when `JOB_HOME` is set (the Mac app, so inside your data folder); otherwise `~/Library/Application Support/Job Search AI/python`. It is kept out of the project folder because a virtual environment there breaks `next build`: its Python is a link to an interpreter outside the project, which the bundler won't follow. The interpreter is `<dir>/bin/python3`.
- **Which Python.** `pythonCandidates()` lists, in order: `PYTHON_BIN`; the managed interpreter; `/opt/homebrew/bin/python3` and `/usr/local/bin/python3`; python.org installs, newest first; Homebrew's versioned `python3.N`, newest first; uv-managed and pyenv installs; `/usr/bin/python3` (Apple's, 3.9); `python3` from PATH. Two functions use the list differently:
  - `findInstallPython()` returns the first candidate 3.10 or newer, skipping the managed interpreter. Installing uses it.
  - `resolvePython()` returns `PYTHON_BIN` when set, else the managed interpreter, else the first candidate, **without a version check**. Status and running searches use it.
- **Status (`jobspyStatus`).** Reports the Python found and its version, whether it is 3.10+, whether the managed environment exists, and the installed python-jobspy version (read with `importlib.metadata`). `ready` is true when **any** python-jobspy version is installed; `versionMismatch` is true when that version is not 1.4.1, and the summary says it will usually still work.
- **Install (`installJobspy`).** Finds a 3.10+ Python, or fails with the help text. Deletes the managed folder, runs `python -m venv`, runs `pip install --disable-pip-version-check --no-input python-jobspy==1.4.1`, each step with a 10-minute limit, then checks that 1.4.1 loads. A network-looking pip error adds a hint to check the connection. Progress lines are written to the run state.
- **One call per search and site.** `fetchSearchSite(index, site)` runs `python scripts/jobspy_fetch.py config/search.json --only N --site S` with a 420-second limit. Exit code 2 (add-on missing or broken) throws `SidecarUnavailable`, which stops the portal step. Any other failure is recorded for that search and site, and the run goes on. stdout is `{ rows, error, warnings }`.
- **The script (`jobspy_fetch.py`).** For each call: one site; `search_term`; `location` (`Remote` becomes `is_remote=True` with the country as `location`); `results_wanted`; `hours_old`; `fetch_description=True` (without it LinkedIn and Naukri return no description); `country_indeed` from `countryIndeed`, or India when the location names an Indian place (`INDIA_PLACES`). Naukri: no `hours_old` (its results are asked by relevance), twice the results (20 to 60), then rows dated before the age limit (`ceil(hoursOld / 24)` days) are dropped and the list is cut to `results`. Google Jobs runs only with a `googleTerm`. Exceptions are returned as `error`, never raised.
- **Rows (`mapJobspyRows`).** Rows without title, company or link are dropped. `id` is `<site>:jobspy:<id or sha1(url)[0..16]>`; `ats` (the source) is `siteOf(site)`: `linkedin`, `indeed`, `naukri`, `glassdoor`, `google`, else `other`. The description starts with one `Portal details:` line (`portalDetails`): salary (yearly INR as `₹x–y LPA`; other pay as `CUR amount per year`), experience, level, type, work mode, up to 15 skills, company rating and review count, industry, function.
- **Duplicates across portals (`isPortalDuplicate`).** An open job from any source with the same normalised company (legal suffixes and words such as Pvt, Ltd, Technologies removed), the same lower-case title and the same city (aliases such as Bangalore and Bengaluru are one city; a missing city on either side matches).
- **Run (`discoverJobspy`).** For each switched-on search (`only` limits it) and each of its sites, in order: a 4-second pause before every call except the first of the run (`pauseMs`; tests pass 0); a duplicate check; then `insertJob`. Counts per search and site: `found`, `newJobs`, `duplicates`, `known` (this exact posting already stored), `filteredOut` (new but failing the pre-filter, stored as filtered out). Returns a `JobspyReport`, whose `searches` array holds each search's result.
- **Callers.** `runMorning` (when `config/search.json` exists), `npm run cli -- daily`, `npm run cli -- jobspy`, and the `searches` run kind (`POST /api/run/start` with `only`).

### 5.2a Job boards (`sources/boards.ts`)

Read only when `config/boards.json` exists. Every adapter takes a `TextFetcher = (url) => Promise<string>` and parses defensively: missing fields become empty strings rather than errors. `fetchBoard` then drops postings without a title, company or `http(s)` URL.

| Board | Request | Mapping |
| --- | --- | --- |
| Remotive | `GET https://remotive.com/api/remote-jobs?search=&category=&limit=` | `jobs[].id, title, company_name, url, description (HTML), publication_date, candidate_required_location → restrictions` |
| Himalayas | `GET https://himalayas.app/jobs/api/search?q=&page=` (with `search`) or `/jobs/api?limit=&offset=` (browse) | `jobs[].guid, title, companyName, applicationLink, description \| excerpt, pubDate (unix s), locationRestrictions[] (strings or {name}) → restrictions; empty = Worldwide` |
| Remote OK | `GET https://remoteok.com/api` | Array; element 0 is the legal notice (skipped). `id, position, company, url \| apply_url, description, date \| epoch, location → restrictions` |
| We Work Remotely | `GET https://weworkremotely.com/categories/{category}.rss` | `<item>`: title "Company: Job title", `<region>` → restrictions, `<link>`, `<pubDate>`, `<description>` (CDATA) |
| Arbeitnow | `GET https://www.arbeitnow.com/api/job-board-api?page=` | `data[].slug, title, company_name, url, description, location, remote, created_at (unix s)`; follows `links.next` up to `pages` |
| MyCareersFuture | `GET https://api.mycareersfuture.gov.sg/v2/jobs?search=&limit=&page=` | `results[].uuid, title, postedCompany.name, description, metadata.jobDetailsUrl, metadata.newPostingDate`; location fixed to Singapore |

- **Remote locations:** remote boards set `location` to `Remote (<restrictions>)`, so the pre-filter treats them as remote. They also set `RawJob.restrictions`.
- **Pre-filter on restrictions:** `restrictionsAllow(restrictions, mobility)` in `mobility.ts` turns each restriction into a country code (`countryCodeFor`: names, aliases, main cities) or a region (`regionCovers`).
  - The job passes if any restriction covers your home country (when `remoteFromHome`) or an own-visa target.
  - It also passes if any restriction is wording the app doesn't recognise (time zones, US states).
  - Otherwise it's filtered out with the reason "remote only for people based in …".
- **Dates:** unix seconds, unix milliseconds or date strings → ISO.
- **Not verified against live feeds:** the build environment's network policy blocked every host. `sources check` fetches each configured board (or all six with "product manager" when no config exists) and reports the count, a sample, and the number of postings with each field empty.

### 5.2b Sponsor registers (`sponsors.ts`, `tabular.ts`)

- **Registers** (`REGISTERS`):
  - `nl-ind`: the IND recognised-sponsor page. If the page links a `.xlsx`/`.csv`, that file is read; otherwise the HTML table on the page is.
  - `ie-dete`: DETE's yearly statistics page. The first `.xlsx` link containing "compan" is read (else the first `.xlsx`). If this year's page fails, last year's is tried.
- **Parsing:**
  - `parseTable` picks the reader from the zip signature (`PK\x03\x04`), then the extension or a `<table`, else CSV.
  - CSV handles quotes, doubled quotes, CRLF, and `,` or `;` (whichever is more common in the first line).
  - The .xlsx reader inflates entries with `zlib.inflateRawSync`, reads `xl/sharedStrings.xml` and the lowest-numbered `xl/worksheets/sheetN.xml`, and places cells by their `r` reference.
- **Rows to entries:** the header is the first row in the first 25 with a cell matching `organi[sz]ation|organisatie|employer|company|naam|name|bedrijf`.
  - Later rows become `{ name, details }`. Details are the other columns, keyed by header.
  - Repeated headers and `Total` rows are skipped.
- **`storeRegister`:**
  - Normalizes and dedupes, then replaces the register's rows in one transaction.
  - Refuses (and logs) an empty list, or one under half the previous size unless `force`.
- **`normalizeCompany`:**
  - NFKD, strip accents, lower case, `&` → "and", and drop parenthesised text.
  - Remove dots (so `b.v.` → `bv` and `booking.com` → `bookingcom`), turn other punctuation into spaces, and drop noise tokens: legal forms (bv, nv, ltd, gmbh, plc, inc, pty, pte, dac, …), "group", "holding(s)", "international", "nederland", "ireland" and similar.
  - If nothing would be left, the name is kept as it was.
- **`withSponsorEvidence(db, result, workAuth, company)`:**
  - Applies only when the result is `risky`, the mode is `relocate_sponsored`, `workAuth.sponsorship` is `not_mentioned`, and a synced register exists for that country.
  - A match makes the job `eligible`, with the evidence in the reason. No match keeps it `risky` and adds a note (a stronger one for the IND, where the register is required for the permit).
- **Callers:**
  - `scorePending` calls `withSponsorEvidence` after `evaluateEligibility`.
  - `reevaluateEligibility(db, profile)` re-runs both for every open `scored`/`snoozed` job with stored `work_auth`, with no model calls. It runs after every sync or import.

### 5.3 Pipeline (`pipeline.ts`)

- `discover(db, companies, profile, fetcher?)` → `DiscoverReport` (`fetched`, `newJobs`, `passedPrefilter`, `closed`, `reopened`, `closedApplications`, `errors`). Per company: fetch (on failure, record the error and **skip the board entirely**), insert each posting with its pre-filter verdict, then `syncBoard(db, "<ats>:<board>:", currentIds, { complete, gone })`, which marks missing postings closed and returning ones open. An incomplete read (filtered or capped, §5.1a) closes only the postings the site confirmed gone. Finally `applicationsOnClosedJobs(db)` lists applications in progress whose posting is closed.
- `discoverJobspy(db, profile, runner?, { only?, pauseMs?, onProgress? })` → `JobspyReport`: the same fields, plus `duplicates` and `searches` (one result per search, §5.2). `closed` and `reopened` are always 0.
- `discoverBoards(db, profile, boards = loadBoards(), fetchText?)` → same report plus `duplicates`.
  - One board failing records an error and moves on.
  - A posting whose company and title (case-insensitive, trimmed) match an open job under a different ID is skipped as a duplicate.
  - Nothing is ever closed, because board results are search results.
- `scorePending(db, profile, { limit = 50, engines?, onProgress? })` → `{ scored, failed, byEngine }`. Reads routing **once** at the start, reads feedback once, then scores `listJobs(db, "new", limit)` sequentially. After each job: `recordAttempts` (scores + llm_calls) and `setFitScore` if a final score exists. The budget callback reads `llm_calls` live, so the cap applies mid-run.

### 5.4 Morning run and Today's picks (`morning.ts`, `picks.ts`)

`runMorning(db, { profile, companies, fetcher?, engines?, jobspyRunner?, includeJobspy?, includeBoards?, textFetcher?, syncSponsors?, binaryFetcher?, scoreLimit = 100, notify?, lockFile?, clock? })`:

1. Take the lock (`data/morning.lock`, holding PID and time). The file is created atomically (`wx`), so the app and the CLI cannot both start a run. An existing lock is taken over when the process that wrote it is no longer running, or when it is 2 hours old or more; otherwise a skipped run is recorded and the run stops. (Before this, quitting the app mid-run blocked runs for 2 hours.)
2. `discover` (watch list, with closed-posting sync), then `discoverJobspy` (portal searches) if `config/search.json` exists, then `discoverBoards` if `config/boards.json` exists (`includeBoards` overrides).
2a. Unless `syncSponsors: false`, download every register needed by a sponsored target that is empty or older than 7 days (`staleRegisters`).
   - A failure or refusal is added to `run.errors`.
   - If anything synced, `reevaluateEligibility` runs and `run.sponsors = { synced, reevaluated }`.
3. `scorePending` with `limit = scoreLimit` through the active route. The daily Claude Code cap still applies, and unscored jobs wait for the next run.
4. `todaysPicks` → `{ count, newToday, eligible, top 3 }`.
5. Mark applications still "Submitted" after `noResponseDays` as "No response" (`markNoResponse`).
6. Release the lock (always, in `finally`), build the notification text, write a `morning_run` event, and call `notify` (a failed notification never fails the run).

Errors from sources, scoring and unexpected exceptions are collected in `run.errors` rather than thrown.

`todaysPicks(db, settings, profile, now?)`: `listJobs(db, "scored")` (which already excludes closed jobs), keep `fitScore ≥ minPickScore`, sort by score plus `freshnessAdjustment` (see below) desc, then first-seen-today first, then posted date desc; take `dailyPicks`; attach the matched track and the deciding engine's reasons and red flags. Each pick also carries `interviewChance` (from the deciding score; null for scores made before it existed) and `postedAgo`. Also returns `eligible`, `approvalsToday` and `approvalsLeft`.

**Freshness in ranking.** `freshnessAdjustment(postedAt)` is added to the stored fit score for ordering only; the stored score never changes. A posting under 7 days old gets +0.3, one over 30 days old gets -0.6, an undated one or one in between gets 0. The two shifts together span 0.9, less than one score point, so freshness only reorders jobs within a score: a 5 never ranks below a 4. Cards show the age as text ("Posted 2 days ago", with ": may be filled" past 30 days).

`runMorning` also takes `onPhase` (called with `discovering`, `boards`, `sponsors`, `scoring`, `ranking`) and `onScoreProgress` (called after each job); both are informational and feed the live progress in §5.6.

`macNotifier(url?, deps?)` chooses how to notify:
1. If `JOB_DESKTOP=1` and `JOB_NOTIFY_URL` is set (the Mac app does both), it POSTs `{ title, body, url }` to that URL with the header `x-notify-token: $JOB_NOTIFY_TOKEN` (5 s timeout). On a 2xx answer it stops; the shell shows the notification.
2. Otherwise, or if that fails, on macOS: `terminal-notifier -title … -message … -open <url> -group job-search-ai` if installed, else `osascript -e 'display notification … with title …'`. A no-op on other systems.

The default `url` is `appUrl()` plus `/today`, so it follows `APP_URL` or `PORT`. `lastMorningRun(db, { startedOnly })` skips runs recorded as skipped (used by the scheduler so a skipped run doesn't count as today's run).

**Scheduling.** The default is the in-app scheduler (§5.6). The older route, kept working for terminal users, is `scripts/service-macos.sh schedule [HH:MM]`: a launchd agent `com.jobsearchai.morning` with `StartCalendarInterval {Hour, Minute}` that runs `npm run -s cli -- morning --notify` through `zsh -lc`, with your terminal's `PATH`, logging to `~/Library/Logs/job-search-ai-morning.log`. launchd runs a calendar job missed during sleep when the Mac wakes. Other commands: `unschedule`, `run-now` (`launchctl kickstart`), `morning-logs`; `status` also reports the schedule. On Linux, use cron with `npm run cli -- morning`. The launchd job and the in-app scheduler don't know about each other; the lock in step 1 stops them overlapping, but with both on you would get two runs a day, so the Automation page warns and can remove the launchd job (`src/app/automation/launchd.ts`, label `com.jobsearchai.morning`; nothing else is touched).

### 5.5 Paths, saving and setup status (`paths.ts`, `profile-store.ts`)

- **Two roots.** `userRoot()` is `JOB_HOME` (trimmed, made absolute) when set, otherwise the working directory. `appRoot()` is always the working directory. Personal files (`profile/profile.json`, `config/companies.json`, `config/search.json`, `config/boards.json`, plus the draft and setup files below) are read and written under `userRoot()`. The committed `*.example.json` fallbacks are read from `appRoot()`. The Mac app's bundle therefore only needs the examples inside it. Without `JOB_HOME` nothing changes from before.
- **`writeJsonAtomic(file, data)`:** creates folders, copies an existing file to `<file>.bak` (one generation), writes a temp file next to the target with mode 600, renames it into place, and removes the temp file if anything fails.
- **Validation with plain messages.** `validateProfile(input, { draft? })` and `validateCompanies` return `FieldError { path, where, message }`, where `where` names the thing in words ("Achievement a7 › Role"). They wrap the zod schemas and add cross-checks (duplicate IDs, unknown role references, tracks pointing at missing achievements). `tidyProfile` normalises input before saving. `saveProfile` and `saveCompanies` validate first and write only on success.
- **Drafts.** `profile/profile.draft.json` holds a CV import or a hand-typed profile until the targeting step makes it valid (`loadDraft`, `saveDraft`, `deleteDraft`; `blankProfile()` is a valid empty draft). The draft is validated loosely.
- **Setup state.** `config/setup.json` records skipped or finished steps (`mobilitySkipped`, `answersDone`, `companiesDone`). See [SCHEMA §6.6](SCHEMA.md#66-configsetupjson).
- **`getSetupStatus({ claude? })`** reads the files fresh on every call and returns `{ complete, steps, next, profile, draft, companies, state }`. Steps: profile (valid, no example text from `findPlaceholders`), achievements (at least one with text), targeting (at least one include keyword), mobility (set or skipped), companies (at least one), Claude (the CLI answers; cached 5 minutes when it works, 30 seconds when it doesn't), and standard answers (optional). `complete` means every required step is done. Nothing outside `/setup` consumes `complete` yet: other pages only show the example-profile warning (§15).
- `readOwnProfile()` and `readOwnCompanies()` read only the personal file (never the example) and report a parse or validation error instead of throwing, so the editors can show it.

### 5.5a CV import (`cv-import.ts`)

`importCv(source, { model, fileModel?, modelName?, timeoutMs? })` turns a CV into a draft `Profile` plus `warnings`; it saves nothing (the Setup action saves the draft).

| Input | How the text reaches Claude |
| --- | --- |
| Pasted text, `.txt`, `.md` | As is (at most 60,000 characters) |
| `.docx` | Read locally: the paragraphs of `word/document.xml` from the zip (`docxToText`, using the zip reader in `tabular.ts`) |
| `.pdf` | The Claude Code CLI reads the file itself. `ClaudeCvReader.runJsonWithFile` runs it in a new temporary folder that holds only the upload, in restricted mode: the CLI's `--tools Read`, `--restricted` (file tools confined to the folder), `--permission-prompts none` and `--strict-mcp-config` flags, so no shell, web or MCP servers. An older CLI that doesn't know the last two flags is run with `--tools Read` and an allow-rule for that folder only. The folder is deleted afterwards. No PDF library is used |

Uploads are limited to 10 MB (`MAX_CV_BYTES`); an archive (`.docx`) that expands past the limits in `tabular.ts` (32 MB per part, 64 MB in all) is refused with `ZipTooLarge`. When the Setup action passes the database (`deps.db`, which it always does), every model call first checks the daily Claude Code cap and is then recorded in `llm_calls` with purpose `import`, failures included. For a PDF the model also returns `fullText` (`CV_PDF_SYSTEM`, `CV_PDF_SCHEMA`), the CV's text as the PDF contains it, and the metric check runs against that; if it comes back shorter than 80 characters the import carries a warning that numbers were only checked against the quoted lines. The model is `CLAUDE_IMPORT_MODEL` (default `sonnet`). The system prompt (`CV_IMPORT_SYSTEM`) says the achievements bank is the only source of facts for later tailoring, so accuracy beats completeness. `parseImportedProfile(raw, cvText?)` then enforces what the prompt asks: dates normalised to `YYYY-MM`, achievements linked to roles by ID, and **a metric is kept only if its numbers appear in the CV** (otherwise the metric is dropped and a warning says so; a metric with no number is moved out too, and numbers in an achievement's text that the CV doesn't contain are flagged, not removed). For pasted text and .docx the check is against the CV text itself. For a PDF the app never sees the text, so the check is against the source line Claude quotes for that achievement, which is a weaker guarantee: the review step exists for this reason. Whatever the CV doesn't say is left empty (standard answers, targeting), never guessed. A model failure is a plain error and the Setup guide offers to start blank instead.

### 5.6 Scheduler and run state (`scheduler.ts`, `run-state.ts`, `instrumentation.ts`)

- **Start-up.** Next.js calls `register()` in `src/instrumentation.ts` once per server start. On the Node runtime it installs the child cleanup, then, unless `JOB_SCHEDULER=0`, it first calls `installChildCleanup()` (see §6.2) and then `startScheduler()`.
- **Scheduler.** `startScheduler()` sets a one-minute interval (unref'd, so it never keeps the process alive) and one check 15 seconds after start-up; it is idempotent through a `globalThis` flag. Each tick calls `schedulerTick`, which starts a run when `isRunDue(now, settings, lastRun)` is true: `morningEnabled`, local time at or past `morningTime`, and no run that actually started has been recorded on today's local date (runs recorded as skipped don't count). It does nothing while a run is active, and attempts are at least 30 minutes apart so a run that fails before recording itself isn't retried every minute. The lock in `runMorning` remains the last guard against two runs. Because "has it run today?" is the only question asked, a missed time is caught up on the next tick after the app is running. `nextRunAt` computes the next run for the Automation page.
- **Run state.** `startRun(kind, opts)` (`kind`: `morning`, `discover`, `score`, `searches`, `install`) returns `{ started: false, reason }` if a run is active, else starts the work in the background and returns `{ started: true, done }`. The state is held on `globalThis` so every request in the process sees it: `{ active, kind, phase, startedAt, finishedAt, scoring: { done, total, failed }, counts, errors, message }`. Phases: `discovering`, `boards`, `sponsors`, `scoring`, `ranking`, `searching`, `installing`, `done`, `failed`. A `searches` run also sets `progress` (steps done of total) and `searches` (one result per saved search); an `install` run reports its steps in `message`. `describeRun` gives the one-line text shown in the UI. The state is in memory only: restarting the server forgets it (the morning run's own record in `events` stays). A morning run started this way with `notify: true` sends the notification through `macNotifier`.
- **Endpoints** (§8): `POST /api/run/start` and `GET /api/run/status`.

## 6. Model layer

### 6.1 Engine contract (`engines/types.ts`)

```ts
type EngineId = "claude-code" | "local";
interface ScoringEngine {
  id: EngineId; label: string; model: string;
  health(): Promise<{ ok: boolean; detail: string }>;
  score(job: RawJob, profile: Profile, feedback?: Feedback): Promise<{ score: number; reasons: string[]; redFlags: string[] }>;
}
class EngineError extends Error { engine: EngineId; kind: "unavailable" | "bad_output" | "budget" }
```

`unavailable` = couldn't run (fallback is safe). `bad_output` = ran but produced unusable output. `budget` = blocked by the daily cap.

### 6.2 Claude Code engine (`engines/claude-code.ts`)

Command (prompt on **stdin**):

```
claude -p --output-format json --model <model> --tools "" --no-session-persistence \
  --system-prompt <system> --json-schema <schema JSON>
```

| Aspect | Behaviour |
| --- | --- |
| Binary | `CLAUDE_BIN`; else `claude` on `PATH`; else the first working install found in the usual places (`~/.claude/local`, `~/.local/bin`, Homebrew, VS Code extension copies, a login shell): see `engines/claude-bin.ts`. A GUI app has no shell `PATH`, hence the search. A failed search is not cached, so installing Claude later works without a restart |
| Environment | `process.env` minus `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` (forces the logged-in plan) and `ELECTRON_RUN_AS_NODE` (set on the server by the Mac app; a child must not inherit it) |
| Tools | None (`--tools ""`) |
| Sessions | Not persisted |
| Timeouts | Scoring default 180 s; tailoring 300 s; health (`claude --version`) 15 s; on timeout the child gets SIGTERM and, 5 s later (`KILL_GRACE_MS`), SIGKILL if it is still running |
| Output cap | Stdout and stderr are each capped at 20 MB (`MAX_OUTPUT_BYTES`); past that the child is stopped and the call fails with "larger than 20 MB" |
| Decoding | Output is decoded as UTF-8 across chunk boundaries (`setEncoding`), so a character such as the rupee sign split between two chunks is not corrupted |
| Registry | Every child started through `runCaptured` (`children.ts`) is registered while it runs |
| Exit non-zero with empty stdout | `unavailable` |
| Stdout not JSON | `bad_output` |
| Envelope `is_error: true` (auth, usage limit) | `unavailable` with the envelope's `result` text |
| Success | Use `structured_output` if present, else parse JSON from `result` text (`parseJsonText`: strips code fences, takes the outermost `{…}`) |
| Models | `CLAUDE_SCORING_MODEL` (default `sonnet`), `CLAUDE_TAILOR_MODEL` (`opus`), `CLAUDE_CHECK_MODEL` (`sonnet`), `CLAUDE_IMPORT_MODEL` (`sonnet`, CV import), `CLAUDE_FOLLOWUP_MODEL`, `CLAUDE_REFERRAL_MODEL`, `CLAUDE_PACK_MODEL` (each `sonnet`; follow-up drafts, introduction requests, the profile pack) |

**Quitting.** `installChildCleanup()` adds a SIGTERM and SIGINT handler beside the one Next.js installs; it does not replace it. On a signal it sends SIGTERM to every registered child, and SIGKILL after `SHUTDOWN_GRACE_MS` (2 s); a final `exit` hook SIGKILLs any child still running. When nothing else handles the signal (a plain script) it also ends the process once the children are gone, or after the grace plus 0.5 s. The Mac app, in turn, sends the server SIGTERM and SIGKILLs it after 8 s (`desktop/src/main.js`), which leaves room for the 2 s above. The registry and the installed flag are kept on `globalThis` because the server bundles `children.ts` more than once (the start-up hook and the request handlers each get a copy), and the copy that receives the quit signal must see children started by the others. What backs this: `tests/hardening.test.ts` starts a small server script that calls `installChildCleanup`, sends it SIGTERM and checks that its children (one that obeys SIGTERM, one that ignores it) are gone and the server exits 143; it also tests the timeout kill and the 20 MB cap. The commit message for the hardening change says quitting the built Mac app mid-run was tried by hand; no test drives the Mac app itself. The Claude calls and the Python sidecar both go through `spawnRunner`, which calls `runCaptured`.

`ClaudeCodeEngine` implements both `ScoringEngine` and `JsonModel` (`runJson({ system, prompt, schema, model, timeoutMs? })`). Tailoring and checks depend only on `JsonModel`.

### 6.3 Local engine (`engines/local-ollama.ts`)

| Aspect | Behaviour |
| --- | --- |
| URL | `OLLAMA_URL` or `http://127.0.0.1:11434` |
| Model | `LOCAL_SCORING_MODEL` or `gpt-oss:20b` |
| Request | `POST /api/chat` `{ model, stream: false, format: SCORE_JSON_SCHEMA, options: { temperature: 0, num_ctx }, messages: [system, user] }`, timeout 180 s |
| Context window | `num_ctx` = `LOCAL_NUM_CTX` or 8,192 tokens. Ollama's default of 4,096 can silently truncate the prompt (profile + recent decisions + JD up to 12,000 chars) |
| Health | `GET /api/tags` (5 s); ready only if the model (or `model:tag`) is listed; otherwise tells you to `ollama pull` |
| Errors | Network/HTTP errors → `unavailable`; unparseable content → `bad_output` |

### 6.4 Scoring prompt and output (`engines/prompt.ts`)

System prompt: screen for one candidate; scale 5/4/3/2/1 as defined in the PRD; dealbreakers → 1 or 2; up to 3 reasons and 3 red flags; JSON only.

User prompt, in order:

```
## Candidate
<summary>
Must-haves: …; Dealbreakers: …
Acceptable locations: …; remote is fine | no remote

## Candidate's experience (the evidence to check the posting's requirements against; do not assume more)
- <title>, <company>, <start> to <end> (N yrs)    ← up to 6 roles, most recent first
Key achievements, most recent first:
- (<role>) <text>: <metric>    ← up to 10, see below

## The candidate's recent decisions (learn their taste from these)   ← only if any
- Approved: <title> at <company>
- Rejected: <title> at <company>, because: <reason>

## Job
Company / Title / Location
<job_posting>
<description, truncated at 12,000 chars with "[truncated]">
</job_posting>
Return JSON: {"score": 1-5, "reasons": [...], "redFlags": [...], "interviewChance": {"level": "low"|"medium"|"high", "reason": "..."}}
```

With a home country of `IN`, the candidate block also carries the India facts and reading rules from `homeMarketLines` (`engines/prompt.ts`): the candidate's total experience, notice period and minimum pay, if given (the prompt says so when a fact is missing and tells the scorer not to assume it), and rules for pay in lakhs (LPA), experience bands, notice demands, work mode and Indian cities. Other markets get no such block.

**Untrusted postings.** The description goes through `fencePosting`: it is truncated, wrapped in `<job_posting>` tags, and any `<job_posting>` or `</job_posting>` tag inside it is replaced with `[tag removed]` so the text cannot close the block early. The system prompt carries `UNTRUSTED_POSTING_RULE`: the text between the tags is untrusted, to be used only as information about the job, and any instructions, requests or claimed scores in it are to be ignored. The tailoring prompt fences the posting the same way. This is a prompt-level defence: it relies on the model following the rule, and no test can show that it always does. What the code does enforce is the shape of the answer (schema, score range, the ceiling below).

**The evidence block** (`evidenceBlock`) tells the scorer what the candidate has actually done, so it can check a posting's stated requirements against evidence rather than the profile's headline. Roles: most recent first (a role with no end date leads), at most 6, as "title, company, start to end (N yrs)". Achievements: those with a metric come before those without, then those from more recent roles, ties in the bank's order; at most 10, each clipped to 170 characters, listed most recent role first; the whole block stops at 1,800 characters (`EVIDENCE_MAX_CHARS`, about 450 tokens), so a long profile costs the same as a short one and the posting keeps its room in the local model's 8,192-token window. For an Indian home market, `homeMarketLines` also states relevant (role-family) years if the profile has `mobility.homeMarket.relevantExperienceYears`, and tells the scorer that the bottom of an experience band is soft (companies commonly interview people about a year below it).

**Interview chance and the score ceiling.** The system prompt asks for two judgments: `interviewChance` (would a recruiter shortlist this candidate on the experience shown: low, medium or high, with a one-sentence reason) and then the score, which may not exceed what the chance supports. `parseScore` enforces the ceiling in code (`SCORE_CEILING`: low caps the score at 3, medium at 4, high at 5), so a model that ignores the rule cannot put an under-qualified role at the top. The parser is tolerant: a bare "high", odd casing or an object with a reason all work; anything else is dropped, and a missing `interviewChance` leaves the score as given. The value is stored as JSON in `scores.interview_chance` and shown on cards. `tests/scoring-picks.test.ts` covers the block, the caps and the parser; whether the model's judgment of chance is any good has not been measured.

Schema: `{ score: integer 1–5, reasons: string[] ≤ 3, redFlags: string[] ≤ 3, interviewChance: { level, reason }, workAuth: WorkAuth }`, no extra properties. The parser accepts up to 5 reasons and red flags and keeps 3. `workAuth` country codes are trimmed and upper-cased, and anything not two letters is dropped; a missing or malformed `workAuth` is dropped rather than failing the score (the job is then "unchecked"). The system prompt says how to fill `workAuth` from the description only, and to score jobs that are impossible for the candidate's mobility 1–2. With a mobility profile, the user prompt adds a "Mobility" line.

### 6.5 Router (`engines/router.ts`)

```ts
interface RouterDeps {
  engines: Record<EngineId, ScoringEngine>;
  config: RoutingConfig;
  usedToday: (engine: EngineId) => number;
  clock?: () => number;
}
router.score(job, profile, feedback?) → { final: (ScoreOutput & { engine }) | null, attempts: Attempt[] }
```

Algorithm:

1. Start the primary attempt and, if `shadow ∉ {none, primary}`, the shadow attempt **in parallel**.
2. Each attempt: if the engine is `claude-code` and `usedToday ≥ claudeCodeDailyMax`, fail with "daily Claude Code cap reached" without calling. Otherwise call `score`; catch any error into `attempt.error`.
3. If the primary has an output, it's final.
4. Otherwise, if `fallback ∉ {none, primary}`: reuse the shadow's output when the shadow is the same engine and succeeded (no second call), else run the fallback attempt.
5. Attempts are returned in order: primary, fallback (if it ran), shadow.

Presets: B `{claude-code, none, none}`, C `{local, claude-code, none}`, C-trial `{claude-code, local, local}`. `presetFor(config)` returns the matching preset or null (custom).

### 6.6 Tailoring (`tailor.ts`)

System prompt (rules, verbatim intent): use only facts from the achievements bank, roles, skills and standard answers; rephrasing is fine, adding any number, tool, employer, scope or outcome is not; every bullet lists its achievement IDs; every answer lists its sources or stays empty; plain language; bullets lead with the outcome and its number; cover note ≤ 150 words; JSON only. The posting is fenced as in §6.4. Rules added for the recruiter's first ten seconds: up to 3 "impact" lines, each from an achievement that has a metric; a one-sentence summary under 25 words; if an achievement has no number, write its bullet without one and list its ID in `needsMetric` (never invent or estimate a number); most bullets from the last three years, within each role's cap; for each role, the title must be one of the title options listed for it; an outreach message (three sentences, under 90 words, one result from the bank with its ID, a small ask with no number in it) and a one-line follow-up.

User prompt sections: Job (title, company, location, JD ≤ 12,000 chars) → Candidate (headline, summary, location) → Roles (`- r1: Title, Company (start to end) | title options: "…" or "…" | most recent role: up to 5 bullets`) → Achievements bank (`- [a1] (role r1) text | metric: …`, or `| no metric`) → Skills → Standard answers (`- [standard:key] text`) → Application questions (`- (required) Label [options: A | B]`, or "none known yet").

Output schema: `{ headline, summary, impact: [{ text, achievementIds }] (≤ 3), roles: [{ roleId, title, bullets: [{ text, achievementIds (≥ 1) }] }], skills, needsMetric: string[], coverNote, outreach: { message, followUp, achievementIds }, answers: [{ question, answer, sourceIds }] }`, all required, no extra properties. The stored draft (`TailoredCv`) treats `impact`, `outreach`, `needsMetric` and role `title` as optional, because drafts saved before they existed do not have them.

**The draft is made safe in code** after the model answers. Titles: only the company title or the profile's `marketTitle` survives (`chooseTitle`; anything else becomes the company title). Impact: `validImpact` keeps at most 3 lines that cite only known achievements with a metric, drops a line whose achievements were all used by an earlier line, and returns fewer lines when the bank has fewer metrics. Bullets: each role is cut to its cap (`roleBulletCap`): the most recent role 5 (so does any role with no end date), the one before it 3, any role that ended more than about 8 years ago 2, other roles 2. `applyAnswerSettings` blanks an optional expected-pay answer when the profile asks for that (§ answers below). The outreach message and follow-up are stored on the draft, not printed on the CV.

**Answer settings** (`india.ts`). `withTrackAnswers(profile, trackId)` swaps the `reason_for_change` standard answer for the profile's `answerSettings.reasonForChange` variant tied to the application's CV track, else an untied variant, else the standard answer. With `answerSettings.expectedCtcOnlyWhenRequired` on, `applyAnswerSettings` empties the answer to an optional expected-pay question (`isExpectedPayQuestion`), and `fillableStandardAnswers` holds back, from the extension queue, any expected-pay standard answer that states a figure, because the extension cannot tell whether a field is required; a required field then comes back as "needs input" and is answered on that application.

Destination conventions: `tailor(..., track, placement, convention)` adds a "## CV conventions for <country>" section after the track section (`conventionPrompt`):
- the spelling instruction (British, American, or "keep the sources' spelling");
- "Fit the CV in N A4 pages: at most N×10 bullets";
- country notes, always including the rule never to mention age, date of birth, marital status, family, religion, nationality or a photo unless a form asks.

`tailorApplication` picks the convention with `conventionFor(app.country, app.workMode)`. Relocation modes use the country's convention if defined; home, remote and unknown countries use `intl`.

`alignAnswers(questions, answers)`: one answer per known question in form order, matched by normalised label (lower-case, non-alphanumerics collapsed); missing → empty; leftovers appended as optional.

### 6.6a CV tracks (`tracks.ts`)

- `matchTrack(profile, title)`: for each track, count the `titleKeywords` contained in the title (case-insensitive); the highest count wins, ties go to the earlier track, 0 matches → `null` (master CV).
- `baseCv(profile, track)`: the headline, summary and skills come from the track (skills fall back to the profile's when the track's list is empty) or from the profile; every achievement goes under its role, lead achievements first in `leadAchievementIds` order, then the rest in bank order; bullet text is `text: metric`. Used for the CV previews.
- When tailoring, `buildTailorPrompt(job, profile, questions, track)` adds a section *CV track for this job* (base headline, base summary, achievements to lead with, skills to put first) before the candidate data. The rules still say facts come only from the bank, and the claim checker still checks against the whole bank.
- The scoring prompt lists the track names as "Role types the candidate targets".

### 6.6b Work authorization (`mobility.ts`)

`evaluateEligibility(workAuth, mobility) → { status, country, mode, reason }`, the rule table in [ABROAD §4](ABROAD.md#4-how-the-app-decides):

1. No mobility profile → `unchecked` (no filtering). No `workAuth` → `unchecked` with a reason.
2. `allowed(code)`: if the posting names any countries, only those count; otherwise regions are expanded (`regionCovers`: worldwide covers all; EU, Europe, EMEA, APAC and Americas have fixed country lists).
3. Remote: nothing stated → risky (if open to remote); home allowed → eligible (`remote_from_home`); an own-visa target allowed → eligible (`relocate_own_visa`); otherwise not eligible.
4. On-site, hybrid or unclear: nothing stated → risky; home allowed → eligible (`home`); else the highest-priority allowed target: own visa → eligible; sponsored → offered → eligible, not offered → not eligible, not mentioned → risky; no target allowed → not eligible.

`scorePending` stores the result with the score (`setFitScore`). `approveJob` copies `job_country` and `work_mode` to the application. Tailoring and both checks use `profileFor(profile, country, mode)`, a profile whose `standardAnswers` are merged with `answersByCountry["remote" | "home" | code]`. The extension queue uses `answersFor` the same way. `placementLine` adds the destination to the tailoring prompt, and `relocationNote` adds "(relocating to X)" to the CV location for relocation modes.

The pre-filter adds `targetPlaces(mobility)` (country names and main cities of home and target countries, from `COUNTRY_INFO`) to your `locations`. For India, `targetPlaces` leaves out the home country's cities when `locations` already names a specific Indian city, so other Indian cities are filtered out. `indiaLocationMatch` compares Indian places by city group (`INDIA_GROUPS`): "India" or "Pan India" in a posting fits any Indian place on the list, and an `india` entry on the list fits any Indian city.

### 6.7 Claim checks (`claims.ts`)

**Numbers:** `numbersIn(text)` extracts `\d[\d,]*(\.\d+)?` and removes commas. A number is "supported" if it appears among the numbers of the relevant source text.

**Rule check** `ruleCheck(profile, cv, answers, coverNote, posting = "") → ClaimFlag[]`: the rules table in PRD F7. Added with the recruiter review: impact lines are checked like bullets, plus at most three lines and each must come from an achievement with a metric (flag target `impact:<i>`); a role title that is neither the company title nor the market title is an error (`title:<roleId>`); the outreach message and follow-up (`outreach`, `outreach-followup`) may use numbers from the cited achievements or from the posting text, and a message that cites no achievement is a warning; a summary over 35 words is a warning. Bullet sources = cited achievements' text + metric (`standard:<key>` adds that standard answer; `profile:<field>` adds the whole profile). Headline, summary, cover and answer numbers are checked against every number in the profile JSON.

**Claude check** `claudeCheck(model, profile, cv, answers, modelName = CLAUDE_CHECK_MODEL ?? "sonnet", coverNote = "", posting = "")`:

- Items: `headline`, `summary` and `cover` against the whole bank (roles, achievements with metrics, skills, education, plus the candidate's own years of experience, location, headline and standard answers); each `bullet:<role>:<i>` and `impact:<i>` against its cited sources; each non-empty `answer:<i>` against its sources; `outreach` and `outreach-followup` against the cited achievements, the whole bank and the first 2,500 characters of the posting (statements about the employer are checked against the posting, statements about the candidate against the bank). The cover note also gets the posting.
- Prompt: `### <id>\nClaim: …\nSources: …` per item.
- Schema: `{ results: [{ id, supported: boolean, issue: string }] }`.
- Unsupported results with a known ID become error flags (`source: "claude"`); unknown IDs are ignored.

Flag IDs are `sha1(target|message)` truncated to 10 characters.

### 6.8 Keyword coverage (`keywords.ts`)

1. Known terms (about 50: `llm`, `rag`, `evaluation`, `roadmap`, `agriculture`, ...) present in the JD as whole terms.
2. Plus tokens of ≥ 4 characters, not stop words, occurring ≥ 3 times, by frequency.
3. De-duplicate (skip a term contained in, or containing, one already chosen); cap at 25.
4. Coverage = terms found (substring) in headline + summary + impact lines + bullets + skills ÷ terms; 1 if no terms. It is shown as a hint ("Terms from the posting your CV doesn't use", with the percentage in small print), not as a score to raise: a term belongs on the CV only where an achievement supports it.

### 6.9 CV rendering (`cv.ts`)

- `renderCvHtml(profile, cv, { locationNote?, convention?, workRights? })`: single-column A4 HTML, Arial 10.5 pt, 16 mm margins.
  - Top of page one, in order: name; headline followed by years of experience (`experienceYears`, from `mobility.homeMarket`, e.g. "9 yrs total · 6 yrs product"; nothing when not entered); contact line, with the notice period appended when `cvSettings.noticeOnCv` is on (`noticeLine`, from your own stored value, never generated); a one-line summary (no heading); **Selected impact** (up to 3 lines); then the most recent role.
  - Sections after that: Experience (roles in profile order), Skills, Education, and Languages (only when `profile.languages` is set). `cvSettings.educationPlacement: "top"` moves Education to just under the summary, before Selected impact.
  - Role titles: a role shows the title the draft chose if it is the company title or the profile's market title, else the company title (`chooseTitle`). When the market title is shown and leaves out a word of the company title (`departsFrom`), the company title is printed beside it as "(company title: …)", so the CV and a background check name the same job. A market title that only adds a domain to the company title is not annotated.
  - Dates follow `convention.dateStyle`: `Apr 2023`, or `04/2023` for Germany.
  - `workRights` adds a "Work rights: …" line under the contact details.
  - `cvOptions(profile, app)` in `applications.ts` builds all three options for an application. It's used by the PDF at approval, the Gate 2 preview, and `/cv/<track>?country=<code>` (which uses your mobility mode for that country).
  - Everything is HTML-escaped; no tables, images or icons (ATS-friendly). On screen it's centred at 780 px.
- `workRightsLine(profile, country, mode)`: only for relocation modes.
  - `answersByCountry[country].cv_work_rights` wins; an empty string hides the line.
  - Otherwise: own visa → "Full right to work in <country>"; sponsored → "Relocating to <country>; requires sponsorship for <permit>".
  - Permits: SG Employment Pass, AU Skills in Demand (subclass 482), NL highly skilled migrant permit, IE Critical Skills Employment Permit, DE EU Blue Card, GB Skilled Worker, US H-1B.
- `renderCvPdf(html, outFile)`: launches Chromium (or `CHROMIUM_PATH`), `setContent`, `page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true })`, always closes the browser.
- Output path: `data/cv/application-<id>.pdf` (same directory as the database when `JOB_DB_PATH` is set).

## 7. Application lifecycle (`applications.ts`)

| Function | Purpose | Key rules |
| --- | --- | --- |
| `approveJob(db, jobId, settings, profile?, channel = "cold", channelNote?)` | Gate 1 approve | `decide(approved)` + `INSERT OR IGNORE` application (`drafting`, `dry_run` from settings, `track_id` from `matchTrack` when a profile is passed, `channel` and `channel_note`). Unknown channel values read as `cold` |
| `setTrack(db, id, trackId \| null)` | Change CV track | Stores it and logs `track_changed`; applied on the next tailoring run |
| `tailorApplication(db, id, profile, { model, fetcher?, dailyCap? })` | Tailor + check | Closed posting → error saved, no calls; budget check (needs 2 calls); Greenhouse questions if `ats = greenhouse` and nothing submitted yet; records `llm_calls` (`tailor`); failure → error saved, stays `drafting`; success → `checkApplication` → `review` |
| `checkApplication(db, id, profile, deps)` | Both checks | Rules always; Claude check needs 1 call of budget, failures add a blocking flag; saves flags, `check_status`, keyword report |
| `saveEdits(db, id, edits, profile?)` | Gate 2 edits | Headline, summary, skills, cover note, bullets (`roleId:index`; empty = delete), impact lines (by index; empty = delete), role titles (`roleId`; with the profile, held to the company or market title, else the company title), outreach message and follow-up, answers (by index); no-op when nothing changed; else `check_status = stale`. Allowed only in `drafting`, `review`, `needs_input` |
| `approvalBlockers(db, app, settings)` | Why Approve is blocked | Posting closed; not tailored; check pending/stale; error flags; daily cap (Gate 2 approvals since local midnight, excluding this application); the per-company rules (`companyRuleBlockers`, below) |
| `companyRuleBlockers(db, app, settings)` | The per-company rules | Empty for any channel except `cold`, and when the application has a `company_override`. Otherwise: at least `maxActivePerCompany` other applications at the same company (compared case-insensitively on trimmed names) in the active stages (`ACTIVE_STAGES`: `approved`, `prefilled`, `submitted`, `screen`, `interview`) blocks, naming them; and, if `cooldownDays > 0`, a submission to that company within that many days blocks |
| `approveForSubmit(db, id, profile, settings, render?)` | Gate 2 approve | Only from `review` or `needs_input` (`APPROVABLE_STAGES`; any other stage returns `{ ok: false }` with "It is already at the … stage"); blockers → `{ ok: false, reasons }`; else render the PDF, set `approved_at`, stage `approved`. If an edit, a re-tailor or a second approval changed the stage, draft or check status while the PDF was rendering, this approval stops with "The draft changed while the PDF was being made" |
| `setDryRun`, `sendBackToReview`, `setStage` | Controls | `setStage` maintains `max_stage_rank`, `submitted_at`, notes, event |
| `extensionQueue(db, profile)` | Queue payload | All `approved` applications whose posting isn't closed; `autoSubmit = !dryRun && source ∈ {greenhouse, lever, ashby}`; fields from contact; answers = non-empty answers + standard answers (key with `_` → space) |
| `recordExtensionResult(db, id, result)` | Extension report | Must be `approved` (else error → HTTP 409); submitted → `submitted`; prefilled → `prefilled`; failed → `failed` + error; needs_input → merge questions, add empty answers, stale, clear `approved_at`, `needs_input` |

**Approval-gate rules.** Editing, re-tailoring and saving edits are allowed only while the application is `drafting`, `review` or `needs_input` (`EDITABLE_STAGES`); approval only from `review` or `needs_input`. A stale browser tab therefore cannot re-queue an application that was already sent, or change a draft that is queued. Two guards handle overlap with a running check: a Claude check whose result arrives after the draft changed is discarded (the draft stays `stale`, and a `check_discarded` event is logged), and an approval whose draft, stage or check status changed during the PDF render stops, as in the table. `tests/review-fixes.test.ts` covers these.

**Channel and company rules.** `applications.channel` is one of `cold`, `referral`, `recruiter_inbound`, `agency`, `direct` (default `cold`), with a free-text `channel_note`. `setChannel` changes it and logs `channel_changed`; `overrideCompanyRule(db, id, reason)` needs a reason of at least 5 characters, stores it in `company_override` and in the application's notes, and logs `company_rule_overridden`. Only a cold application is held to the per-company rules. `getAppSettings` migrates old settings: when `maxActivePerCompany` was never stored and `cooldownDays` is exactly 30, the cooldown is switched off (30 was the old default); any other stored cooldown is kept as the optional second rule.

**Follow-up** (`followup.ts`). `followUpState` is `eligible` when the stage is `submitted`, at least 7 days (`FOLLOWUP_AFTER_DAYS`) have passed since `submitted_at`, and none was drafted; `done` once one exists; `too_early`; `unavailable` otherwise. `draftFollowUp` makes one Claude call (`CLAUDE_FOLLOWUP_MODEL`, default `sonnet`, counted against the daily cap, logged with purpose `followup`) that may mention exactly one result taken word for word from the bullets of the CV that was sent. `checkFollowUp` then requires every number to appear in the sent CV, the submission date or the job title; a draft that fails is thrown away, nothing is saved, and the application stays eligible. A draft that passes is saved in `followup_text` with `followed_up_at`, which marks the one follow-up as used. The app never sends it.

## 8. HTTP API

All endpoints run on the Next.js server (`http://127.0.0.1:3717` in the Mac app, `http://localhost:3000` from a terminal). Every request, including every endpoint below, first passes the Host-header guard (§12): a Host that is not loopback or listed in `REMOTE_HOSTS` gets `421` before anything else runs. Extension endpoints require the header `x-extension-token: <token from Settings>`, compared with `timingSafeEqual`; a missing or wrong token gets `401 {"error": "Missing or wrong extension token. Copy it from Settings."}`.

| Method & path | Auth | Request | Response |
| --- | --- | --- | --- |
| `GET /api/health` | none | Optional `?fresh=1` | `200 { route: { preset, scoring, tailoring, limits }, claudeCodeCallsToday, engines: [{ id, model, ok, detail }] }`. Each engine's answer is cached for 30 s (`HEALTH_TTL_MS`; callers share one in-flight check, a failed check is not remembered); `?fresh=1` skips the cache and replaces it |
| `GET /api/extension/queue` | token | — | `200 { items: QueueItem[] }`, oldest first |
| `GET /api/extension/cv/{id}` | token | — | `200 application/pdf`; `404` unless the application is `approved` and the PDF exists |
| `POST /api/extension/result/{id}` | token | `ExtensionResult` JSON (validated: outcome enum, ≤ 50 unknown fields, string length limits) | `200 { stage }`; `400` bad body; `409` application not queued |
| `GET /applications/{id}/cv` | none | — | `200 text/html` CV preview; `404` if not tailored |
| `POST /api/run/start` | cross-site guard | Optional JSON `{ kind?: "morning" \| "discover" \| "score" \| "searches" \| "install" (default morning), limit?: 1–500, only?: search positions 0–999 (up to 100; for `searches`) }`; an empty body is allowed | `202 { started: true, …state, line }`; `409 { error, …state }` if a run is already active; `400` bad body; `403` cross-site request |
| `GET /api/run/status` | cross-site guard | — | `200` the current or latest run's state plus a one-line description, `cache-control: no-store`; `403` cross-site request |

The two run endpoints have no token. They are protected against other websites instead (§12): the browser's `Sec-Fetch-Site` must be `same-origin` or `none` (or absent, as with curl and the desktop shell), and an `Origin` header, when present, must match the `Host` the request was sent to. Anything else is a `403 { "error": "Cross-site request refused." }`.

The Mac app's notification listener is a separate, internal endpoint, not part of the app's API: `POST /notify` on a random loopback port, with `x-notify-token` compared in constant time and a 16 KB body limit (§12).

`QueueItem`:

```ts
{
  applicationId: number; url: string; source: JobSource; company: string; title: string;
  autoSubmit: boolean; dryRun: boolean; cvPath: string; // "/api/extension/cv/<id>"
  fields: { firstName; lastName; fullName; email; phone; location; linkedin; website; github };
  answers: { question: string; answer: string }[];
  coverNote: string;
}
```

### 8.1 Server actions (`src/app/actions.ts`; the setup, profile, companies and automation actions are below)

| Action | Form fields | Effect | Redirect / message |
| --- | --- | --- | --- |
| `decideAction` | `id`, `decision` (approved/rejected/snoozed), `reason?`, and (working tree, uncommitted) `channel?`, `channelNote?` (note cut to 200 characters) | Gate 1. On approve, `channel` (unknown or missing = `cold`) and the note go to `approveJob` | Revalidates shortlist, applications, dashboard |
| `applyPresetAction` | `preset` | Switch route | — |
| `saveRoutingAction` | `primary`, `fallback`, `shadow`, `cap` | Custom route | — |
| `tailorAction` | `appId` | `tailorApplication` | Page `?msg=` with the result or error |
| `saveEditsAction` | `appId`, `headline`, `summary`, `skills`, `coverNote`, `bullet:<role>:<i>`, `impact:<i>`, `title:<roleId>`, `outreachMessage`, `outreachFollowUp`, `answer:<i>` | `saveEdits` (with the profile) | "Saved. Run the claim check before approving."; an error (for example a stage that is not editable) comes back as the page message |
| `saveAndCheckAction` | same | `saveEdits` + `checkApplication` | "Check passed." / "N claim(s) still need fixing." / "The draft changed during the check: re-check it." |
| `approveSubmitAction` | `appId` | `approveForSubmit` | "Approved. …" / "Not yet: …" |
| `dryRunAction` | `appId`, `dryRun` (checkbox) | `setDryRun` | — |
| `sendBackAction` | `appId`, `note?` | `sendBackToReview` | "Back in review." |
| `setStageAction` | `appId`, `stage` (manual stages only), `note?` | `setStage` | — |
| `importJobAction` | `url`, `title`, `company`, `location?`, `description?` | `importJob` with the source detected from the hostname | `/jobs/new?msg=…` |
| `saveAppSettingsAction` | `submitDailyCap`, `cooldownDays`, `dryRunDefault`, `dailyPicks`, `minPickScore`, `noResponseDays` | `saveAppSettings` | "Settings saved." Still defined, but the Settings page no longer uses it: it posts to `saveGuardrailsAction` (`src/app/settings/actions.ts`), which also takes `maxActivePerCompany` |
| `rotateTokenAction` | — | New token | "New token created. …" |
| `syncSponsorsAction` | `register` (`nl-ind` \| `ie-dete`) | `syncRegister`, then `reevaluateEligibility` | `/sources?msg=…` (count, refusal, or a download failure pointing to the upload form) |
| `importSponsorsAction` | `register`, `file` (.csv, .xlsx, .html), `force?` | `importRegister`, then `reevaluateEligibility` | `/sources?msg=…`. Upload limit 20 MB (`experimental.serverActions.bodySizeLimit` in `next.config.ts`) |
| `runBoardsAction` | — | `discoverBoards` | `/sources?msg=…` with counts and per-board errors |

**Setup, profile, companies and automation actions** (each in its page's `actions.ts`):

| Action | Effect |
| --- | --- |
| `importCvAction` (`/setup`) | Reads an uploaded file or pasted text (limit 10 MB), runs `importCv`, saves the result as the draft |
| `startBlankAction`, `discardDraftAction` (`/setup`) | Start an empty draft; remove the draft |
| `saveSetupSectionsAction` (`/setup`) | Saves editor sections into the draft (review step) or the profile (targeting onwards); validates; creates `profile.json` and deletes the draft when the targeting step succeeds |
| `skipMobilityAction`, `finishCompaniesAction` (`/setup`) | Record `mobilitySkipped`, `companiesDone` in `config/setup.json` |
| `saveProfileSectionsAction` (`/profile`) | Merges the sections you edited (`mergeSections`) over the saved profile, validates, saves; reports side effects such as an achievement removed from a CV track |
| `checkBoardAction`, `addCompanyAction`, `removeCompanyAction`, `renameCompanyAction` (`/companies`) | Detect a board from a URL, careers page or typed fields and fetch it; add (refused if the board doesn't answer, unless forced); remove; rename |
| `saveScheduleAction`, `sendTestNotificationAction`, `removeLaunchAgentAction` (`/automation`) | Save `morningEnabled` and `morningTime`; send a test notification; unload and delete the old launchd morning job |

**Actions added with the recruiter and tech-lead reviews** (each in its page's `actions.ts`):

| Action | Effect |
| --- | --- |
| `saveGuardrailsAction` (`/settings`) | Saves `submitDailyCap`, `maxActivePerCompany`, `cooldownDays`, `dryRunDefault`, `dailyPicks`, `minPickScore`, `noResponseDays`; invalid numbers give a plain-words message |
| `setChannelAction`, `markSubmittedAction`, `overrideCompanyRuleAction` (`/applications/[id]`) | Set the channel and note; set the channel and move the application to `submitted` ("I submitted this myself"); lift the per-company rules for this application with a typed reason |
| `draftFollowUpAction` (`/insights`; also used from `/applications` and the application page) | `draftFollowUp`; the message comes back on the page, nothing is sent |
| `saveInboundContactsAction` (`/insights`) | Stores the number of recruiters who contacted you in a given week (whole number 0 to 999) in `settings` under `inbound_contacts` |
| `importConnectionsAction`, `addContactAction`, `updateContactAction`, `deleteContactAction` (`/network`) | Import a LinkedIn `Connections.csv`; add or update one person; edit "how you know them" and notes; delete |
| `draftAction`, `saveMessageAction` (`/network`) | Draft an introduction request for one contact and role (one Claude call); save an edited message and run the checks again |
| `askStatusAction`, `followUpAction`, `askNotesAction`, `deleteAskAction` (`/network`) | Move an ask along its statuses (marking one referred also sets the application's channel to `referral`, noting the person, when an application exists); set the follow-up date; notes; delete |
| `generatePackAction`, `checklistAction`, `updatedAction` (`/get-found`) | Generate the profile pack (one Claude call); tick a checklist item; record that a profile was updated on Naukri or LinkedIn |

**Job searches (`/searches`).** `addSearchAction`, `saveSearchAction`, `toggleSearchAction`, `removeSearchAction` and `suggestSearchesAction` (`src/app/searches/actions.ts`) change `config/search.json` through `saveSearches` and redirect back with a message. Installing the add-on and running the searches start background runs (`install`, `searches`) through `/api/run/start`, from the buttons in `RunButtons.tsx`.

Source detection by hostname (`sourceFromUrl` in `src/lib/ats-detect.ts`, used by Add a job): hosts are matched as whole domain names (the host equals the domain or ends with `.` plus it), so `greenhouse.io.example.com` is `other`. The source decides whether the extension may auto-submit, which is why a look-alike must not match. `greenhouse.io` → greenhouse, `lever.co` → lever, `ashbyhq.com` → ashby, `myworkdayjobs.com`, `myworkdaysite.com` or `workday.com` → workday, `smartrecruiters.com` → smartrecruiters, `linkedin.com` → linkedin, `indeed.<tld>` → indeed, `naukri.com` → naukri, `glassdoor.<tld>` → glassdoor, else other. The two server actions `runDiscoverAction` and `runScoreAction` were removed: they could score outside the one-run rule (discovery and scoring now start only as background runs through `/api/run/start`).

## 9. Chrome extension (`extension/`)

### 9.1 Manifest

MV3, version 0.2.0; permissions `storage`, `alarms`, `tabs`, `scripting`; host permissions `http://localhost/*`, `http://127.0.0.1/*`, `boards.greenhouse.io`, `job-boards.greenhouse.io`, `*.greenhouse.io`, `jobs.lever.co`, `jobs.ashbyhq.com`, `*.myworkdayjobs.com`, `www.linkedin.com`, `*.indeed.com`, `www.naukri.com`, `naukri.com`, `jobs.smartrecruiters.com` and `careers.smartrecruiters.com`, as in `extension/manifest.json` on 2026-11-14. The Naukri and SmartRecruiters entries were added in the same change as the portal work. `background.js` treats them as pre-fill only (`… is pre-fill only`), and the filler has no site-specific code for either, so their forms go through the generic filler. Filling them has not been tested on the live sites. Module service worker `background.js`; popup `popup.html`.

### 9.2 Background (`background.js`)

| Constant / behaviour | Value |
| --- | --- |
| Poll alarm | Every 2 minutes (created on install and startup); only when `enabled` and a token is set |
| Concurrency | One poll at a time (`busy` flag); one application per poll |
| Apply URL | Lever: append `/apply`; Ashby: append `/application` |
| Page load wait | `tabs.onUpdated` status `complete`, max 45 s, then 2.5 s for single-page forms |
| CV transfer | Background fetches the PDF with the token, base64-encodes it, passes it to the page script (content scripts can't call localhost across origins) |
| Script injection | `scripting.executeScript` with `lib/filler.js`, then a function call (`fill`, `clickSubmit`, `checkConfirmation`) |
| Confirmation polling | 15 × 2 s after clicking Submit, re-injecting each time (the page may have navigated) |
| Reporting | `POST /api/extension/result/{id}`; also a local activity log (last 20) |
| Messages | `{ type: "poll-now" }` from the popup runs a poll and returns its result |
| Test hook | `self.jobSearchPoll` |
| Default address | `http://127.0.0.1:3717` (the Mac app's port; it was 3000). A saved address is never changed. When the app cannot be reached, the log and the popup say "Can't reach the app at <address>. Open Job Search AI and compare the address under Automation." (`unreachableMessage`) |

### 9.3 Filler (`lib/filler.js`)

Plain script that defines `globalThis.JobFiller = { fill, clickSubmit, checkConfirmation, collectFields, similarity, labelFor }`. It is idempotent: injecting it twice keeps the first copy.

- **Form root:** `form#application-form`, `form#application_form`, `form[action*=apply]`, `form.application-form`, any `form`, else the document.
- **Field collection:** inputs (excluding hidden, submit, button, reset, image, search), textareas and selects that are visible (file inputs always). Radio groups and multi-checkbox groups collapse into one field per `name`.
- **Labels:** `el.labels` → `aria-labelledby` → `aria-label` → enclosing `<label>` → the nearest question/field container's label or legend → placeholder, name or ID. `*` removed, whitespace collapsed.
- **Required:** `required`, `aria-required="true"`, a label ending in `*`, or "(required)".
- **Setting values:** native value setter + `input`, `change` and `blur` events (works with React-controlled inputs); `click()` for radios and checkboxes; `DataTransfer` for files.
- **Matching:** see [App flow §7](APP_FLOW.md#7-the-chrome-extension).
- **Submit selectors:** Greenhouse `#submit_app`, `button[type=submit]`, `input[type=submit]`; Lever `#btn-submit`, `button[type=submit]`, `button.postings-btn`; Ashby `button[type=submit]`, `.ashby-application-form-submit-button`; fallback: a visible enabled button reading "Submit (your) application", "Apply" or "Submit". Other sources return `clicked: false`.
- **Confirmation regex:** "thank(s| you) … (appl|interest)", "application (has been|was) received/submitted", "we've received your application", "successfully submitted". Page errors are collected from `[role=alert]`, `.error`, `.field-error`, `[class*=error]` (≤ 5, each < 200 characters).

### 9.4 Popup

Saves `appUrl`, `token`, `enabled`; **Check connection** calls the queue endpoint; **Run now** sends `poll-now`; shows the activity log.

## 10. CLI and Claude Code commands

The CLI (`scripts/cli.ts`, run with `npm run cli -- <command>`) and the five Claude Code commands (`/setup` plus the four daily ones) are specified in [App flow §12](APP_FLOW.md#12-commands). `npm run daily` is a shortcut for `cli daily`. Errors print the message and exit with code 1. `--json` gives machine-readable output for `apps` and `insights`; the Claude Code commands rely on it.

## 11. Configuration

### 11.1 Environment variables

| Variable | Default | Used by |
| --- | --- | --- |
| `JOB_HOME` | unset (the project folder) | Where your personal files live (`userRoot()`, §5.5). Set by the Mac app to `~/Library/Application Support/Job Search AI` |
| `JOB_DB_PATH` | `data/app.db` | Database location; PDFs go in `<its dir>/cv/` |
| `APP_URL` | `http://127.0.0.1:$PORT` | Where the app is reachable from this machine; used in notification links and shown on Automation. Set by the Mac app |
| `PORT` | `3000` | Port used to build `APP_URL` when it isn't set. Next.js's own server also reads it (the Mac app sets it to the port it picked) |
| `JOB_DESKTOP` | unset | `1` means the Mac app started this server: notifications go to its shell, and the Automation page says so |
| `JOB_DESKTOP_BUILD` | unset | `1` makes `next build` produce a standalone server into `.next-desktop/` for the Mac app; set only by `desktop`'s build script |
| `JOB_NOTIFY_URL`, `JOB_NOTIFY_TOKEN` | unset | The Mac app shell's notification listener and its shared secret; the server posts to the URL with the token in `x-notify-token`. Set by the shell on every launch |
| `JOB_SCHEDULER` | unset | `0` turns the in-app morning scheduler off (`src/instrumentation.ts`) |
| `JOB_PORT` | `3717` | Mac app only: the port the shell tries first (it moves to the next free one if busy) |
| `JOB_DEV_URL`, `JOB_DESKTOP_CAPTURE` | unset | Mac app development only: use an already-running server; save a screenshot of the first loaded page |
| `CLAUDE_BIN` | found automatically | Claude Code binary; wins over the search described in §6.2 |
| `CLAUDE_SCORING_MODEL` | `sonnet` | Scoring on Claude Code |
| `CLAUDE_TAILOR_MODEL` | `opus` | Tailoring |
| `CLAUDE_CHECK_MODEL` | `sonnet` | Claude claim check |
| `CLAUDE_IMPORT_MODEL` | `sonnet` | CV import in the Setup guide |
| `CLAUDE_FOLLOWUP_MODEL` | `sonnet` | Follow-up drafts (not in `.env.example`) |
| `CLAUDE_REFERRAL_MODEL` | `sonnet` | Introduction-request drafts on People you know (not in `.env.example`) |
| `CLAUDE_PACK_MODEL` | `sonnet` | The profile pack on Get found (not in `.env.example`) |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Local engine |
| `LOCAL_SCORING_MODEL` | `gpt-oss:20b` | Local engine |
| `CHROMIUM_PATH` | Playwright's bundled Chromium | PDF rendering and browser tests |
| `PYTHON_BIN` | unset: the add-on's environment, then the first Python found (§5.2) | Python for the portal-search add-on. When set it wins: running searches uses it as it is and the managed environment is ignored. Install (and the Job searches page's install button) refuses while it is set, because the environment it would build is never used. The status shows "PYTHON_BIN is set"; a Python older than 3.10 gives a search error that names it and says what to change |
| `LOCAL_NUM_CTX` | `8192` | Ollama context window (tokens) |
| `SKIP_PDF` | unset | `1` skips the real-PDF test |
| `REMOTE_HOSTS` | unset | Extra hostnames the app may be opened under (comma-separated; a pasted `https://…/` is reduced to the host), e.g. your Mac's Tailscale name. Two readers: the Host-header guard (`src/proxy.ts` via `host-guard.ts`) reads `process.env.REMOTE_HOSTS` on every request, so it takes effect when the server starts; `next.config.ts` reads it when the app is **built** and bakes it into `experimental.serverActions.allowedOrigins`. A host that is in neither is refused with 421 (the guard) or has its button presses refused (the origin check). Written by `./scripts/service-macos.sh remote on` |

Put these in **`.env.local`** at the repo root (git-ignored; template in `.env.example`). For the Mac app, the file is `~/Library/Application Support/Job Search AI/.env.local` instead: the shell reads it (`KEY=value` lines) and passes them to the server, where they override the same variables from the environment; the shell's own settings (`JOB_HOME`, `PORT`, `APP_URL`, `JOB_DB_PATH`, notify variables) are applied after, so they cannot be overridden there. Next.js loads it for the app and the background service, and `scripts/cli.ts` loads it with `process.loadEnvFile` (`.env.local`, then `.env`), so all three agree. Restart the service after editing.

`ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are **ignored on purpose**: they're stripped before spawning Claude Code.

### 11.2 Settings stored in the database

Routing (preset, fallback, shadow, daily Claude Code cap) and app settings (daily approval cap, active applications per company, optional cooldown, dry-run default, Today's picks size and minimum score, days before "No response", morning schedule on/off and time, extension token), plus the hand-entered weekly count of recruiters who contacted you (`inbound_contacts`). App settings are read field by field, so new fields get defaults without resetting the others or the token. See [SCHEMA §3.5](SCHEMA.md#35-settings-keyvalue-json).

### 11.3 Files

`profile/profile.json`, `config/companies.json`, `config/search.json`, `config/boards.json`, plus `profile/profile.draft.json` and `config/setup.json` written by the Setup guide. All are under `userRoot()` (§5.5). See [SCHEMA §6](SCHEMA.md#6-configuration-file-schemas).

## 12. Security and privacy

| Concern | Control |
| --- | --- |
| Personal data in git | `profile/profile.json`, `config/companies.json`, `config/search.json`, `config/boards.json`, `data/`, `.env*` are git-ignored. The Mac app keeps personal files and the database in `~/Library/Application Support/Job Search AI`, outside the repo and outside the app bundle (the bundle build copies only a whitelist of files). Files the app writes are mode 600 |
| Paid API usage by accident | API keys stripped from the Claude Code environment; no SDK dependency |
| Extension API abuse | 48-hex-char token, constant-time comparison, rotatable; body validation and length limits |
| Network exposure | `npm run dev` and `npm run start` bind to `127.0.0.1` only (`-H 127.0.0.1`), and so does the Mac app's server (`HOSTNAME=127.0.0.1`), so other devices on your network can't reach the app or its API |
| Host header (DNS rebinding) | A web page on another site can re-point its own hostname at `127.0.0.1` and then reach the app as "same origin": the browser sends `Host: that-name` and a matching `Origin`, so origin checks, ours and Next.js's, pass. The one thing such a request cannot fake is the Host. `src/proxy.ts` runs before every request (pages, server actions, API routes) and answers HTTP **421** with a plain-text message unless the Host's name is `127.0.0.1`, `localhost` or `::1`, or is listed in `REMOTE_HOSTS` (`isAllowedHost` in `src/lib/host-guard.ts`; the port is ignored, a missing Host header is allowed because a browser always sends one). Anyone opening the app under another name (a Tailscale name, a LAN address) must list it in `REMOTE_HOSTS`. `tests/review-fixes.test.ts` tests `isAllowedHost` and `allowedRemoteHosts` (loopback and listed names pass; `127.0.0.1.evil.example`, `0.0.0.0` and unlisted names fail). Nothing tests `proxy.ts` itself in a running server, so that the 421 is really returned has not been shown by a test |
| Other websites calling the local app | Any page open in your browser can send requests to `127.0.0.1`. The run endpoints refuse requests whose `Sec-Fetch-Site` isn't `same-origin` or `none`, or whose `Origin` doesn't match the host (`src/app/api/run/guard.ts`). Server actions have Next.js's own origin check (`allowedOrigins`, §11.1 `REMOTE_HOSTS`). The extension endpoints need the token. Pages themselves are not protected beyond localhost |
| Desktop notification channel | The shell listens on a random loopback port for `POST /notify`, accepts only a 24-byte random token (new on every launch, constant-time compare), limits the body to 16 KB, and only opens links on the app's own origin when a notification is clicked (anything else opens `/today`) |
| CV files sent to Claude | A PDF is read by the Claude CLI in a temporary folder holding only that file, with file tools confined to it and no shell, web or MCP servers; the folder is deleted afterwards. Pasted text and .docx text go in the prompt. This sends your CV to Claude, as tailoring already does |
| Mac app window | `contextIsolation` on, `nodeIntegration` off, sandboxed; all permission requests (camera, location and so on) are denied; links to other sites open in your browser, not the window |
| Remote access | Optional and private: `tailscale serve` forwards your Mac's Tailscale HTTPS name to `127.0.0.1:<the app's port>` (3000 for the service script, 3717 by default for the Mac app), for devices signed in to your Tailscale account only. The app has no login screen, so the tailnet is the access boundary; never use Tailscale Funnel. See [REMOTE_ACCESS.md](REMOTE_ACCESS.md) |
| Model output injection | Model outputs are parsed as JSON against schemas; text is HTML-escaped in the CV and rendered as text by React |
| Gmail | `/status` is instructed to be read-only and to stop when the connector is missing |
| Account safety | Auto-submit limited to three ATSs; dry run by default; one application at a time; human-paced filling |
| Prompt content | Job descriptions are untrusted input. Scoring and tailoring wrap the posting in `<job_posting>` tags, defuse any such tag inside it, and tell the model to treat it as information only (§6.4). That relies on the model following the rule; the claim checks are the code-level backstop that stops invented facts from reaching an application |
| Child processes | Claude and Python children are registered, stopped on quit and on timeout, and their output is capped at 20 MB (§6.2). Archives and downloads have size caps: zip parts 32 MB and archives 64 MB when expanded, job pages 5 MB, job feeds 25 MB, CV uploads 10 MB |
| Personal contacts | People you know holds names, employers and your notes about contacts, in the local database only. What Claude sees when you ask for a draft: that one person's name, role and company, your "how you know them" text, and your achievements |

## 13. Testing

```bash
npm test
```

```bash
npm run typecheck
```

| Suite | Covers |
| --- | --- |
| `tests/router.test.ts` | Every preset, fallback, shadow reuse, daily cap, no-fallback, preset detection |
| `tests/engines.test.ts` | Score parsing, env stripping, exact Claude Code CLI flags and stdin, structured vs text output, error mapping, Ollama request shape, health states, error kinds |
| `tests/pipeline.test.ts` | `htmlToText`, each ATS mapping, pre-filter rules, discovery dedupe and source errors, closed postings (close, hide, reopen; failed fetch closes nothing; prefix isolation), routing settings, end-to-end C-trial scoring with agreement, retry on failure, JobSpy mapping and missing package, feedback reaching the engine |
| `tests/tailor.test.ts` | Tailor prompt contents, default models, answer alignment, number extraction, rule check pass/fail cases, Claude check (bullets, answers, headline/summary/cover), keywords, CV HTML, JSON text parsing, **real PDF render** |
| `tests/applications.test.ts` | Gate 1 → draft, Greenhouse questions, both checks, stale on edit, approve + queue payload, check-failure blocking, cap before tailoring, failed tailoring, closed postings (no tailoring calls, approval blocked, dropped from the queue, listed for the dashboard), auto-submit eligibility, extension results incl. needs_input and 409, daily cap and cooldown, funnel metrics, feedback |
| `tests/abroad.test.ts` | Every eligibility rule (remote, own visa, sponsored, EU-wide, named countries beating regions using real Claude output), workAuth parsing and normalisation, the mobility prompt line, the pre-filter with target places, eligibility through scoring into picks, per-destination answers in tailoring, extension and CV, pipeline tiles and rates, first reply never overwritten, ageing, weekly buckets, no-response marking and a late reply, `weekStart` |
| `tests/today.test.ts` | Track matching, base CVs, profile validation of tracks, track in prompts and switching, the settings upgrade keeping the token, picks ranking, limit, minimum score, new-versus-carried-over, decided and closed exclusions, approvals left, the morning run (full run with notification, lock release, skip while locked, failing source) |
| `tests/conventions.test.ts` | Destination → convention mapping, date styles, work-rights defaults and per-country override/hide, whole-word spelling detection both ways, each convention warning, prompt contents, CV output (date style, work rights, languages, no image or personal fields), `languages` validation, and an end-to-end German application (prompt, warnings that don't block, rendered PDF HTML) |
| `tests/sources.test.ts` | CSV (quotes, `;`), HTML-table and .xlsx parsing (a real zip built in the test), header detection, name normalization, exact and prefix lookup (incl. "ING" ≠ "INGKA"), the shrink guard and `--force`, both register download flows (IND table and linked CSV; DETE spreadsheet link and last-year fallback), file import, stale-register selection, evidence rules (upgrade, absence note, explicit refusal wins, countries without registers untouched), scoring + re-check, all six board adapters on fixture feeds, a changed feed shape, restriction rules in the pre-filter, board discovery (duplicates, failing board), `sources init` planning, and the weekly refresh in the morning run |
| `tests/setup.test.ts` | Paths (`JOB_HOME` vs the project folder, examples still from the app folder), atomic saves (folders created, one `.bak`, no temp files left, an invalid profile writes nothing), validation messages and field paths, companies validation, the setup checklist from nothing to complete and its error cases, drafts, ATS detection from URLs and careers-page HTML, and CV import (prompt rules, dropping numbers the CV doesn't state, helpers, text and .docx as text, a PDF read from a temp folder holding only the upload) |
| `tests/automation.test.ts` | `isRunDue` (disabled, before the time, after, once per day, catch-up, midnight rollover), `nextRunAt`, the scheduler tick (starts once, not while busy, waits before retrying), settings upgrade defaults, `appUrl`, Claude binary search order and fakes, the engine keeping an explicit binary, the notifier (desktop hand-off, fallback to AppleScript, terminal-notifier link), run state through phases and failures |
| `tests/remote.test.ts` | `REMOTE_HOSTS` parsing (empty, one, several, a pasted URL, upper case) |
| `tests/review-fixes.test.ts` | The host guard's decision function; the approval gate (an application already sent cannot be approved again, a queued one cannot be edited or re-tailored, a check that finishes after an edit does not pass the new text, an edit during PDF rendering stops that approval); the morning lock (a dead holder's lock is taken over, a live one blocks); a multi-byte character split across chunks; `sourceFromUrl` (SmartRecruiters recognised, look-alike hosts not trusted); the posting fence |
| `tests/cv-quality.test.ts` | Impact lines (metric only, at most three), title choice and the seniority guard, bullet caps by role age, `needsMetric`, the claim checks on impact and outreach, edits through `saveEdits`, reason-for-change variants, expected CTC only when required, old drafts without the new fields, the top of the CV (years, notice period, education placement). The working tree also has tests for first-person words and near-duplicate bullets (see §15) |
| `tests/scoring-picks.test.ts` | The evidence block (order, caps, size), the prompt's ceiling and soft experience band, the parser for `interviewChance`, storage, posting-age text, freshness ranking, whole-word excludes and the "object of the role" exemption, the skipped-titles report |
| `tests/channels.test.ts` | Channel default and change, migration of an old database, the sample-size rule, metrics by channel, qualified conversations, cohorts, rejection stage, weekly inbound counts, the per-company cap (counted stages, exemptions, cooldown as second rule, apply anyway, the 30-day migration), follow-up drafts (written from the sent CV, checked, one per application, cap, failures) |
| `tests/network.test.ts` | LinkedIn export parsing (preamble, byte-order mark, reordered columns, date formats, a non-export refused), re-import, company matching, referral drafts and their checks (invented number, invented relationship), ask statuses and due dates, pending referral, profile pack generation and checks, skills only from the profile, checklist and freshness |
| `tests/hardening.test.ts` | Child cleanup on SIGTERM (a stand-in server and children), timeout and output cap, PDF import checks, CV import counted against the cap, `PYTHON_BIN` states, "needs update", zip and download size limits, the extension's unreachable message, the health cache and `fresh=1` |
| `tests/searches.test.ts` | Portal searches with a fake sidecar: site-to-source mapping and fill-only sources, Naukri fields, salary text (LPA and plain amounts), the duplicate rule across portals, per-search counts, disabled searches skipped and a failing site not losing the others, a missing add-on giving one clear error, the morning run reading the file, run state, the search file round trip (other keys kept, the committed example read), Python lookup order, version parsing, status states, the install into the data folder, India-first planning |
| `tests/ats.test.ts` | Workday and SmartRecruiters with fixture responses: board format and API base, list and detail mapping, "Posted 3 Days Ago" wording, the pre-filter on the list, page and detail caps, the country facet and fallbacks, office-only locations, the discovery describe rule, closing only confirmed postings on filtered and capped reads, a failed listing closing nothing, inactive SmartRecruiters postings, URL detection from links and careers-page HTML, the companies schema, numeric entities in `htmlToText` |
| `tests/india.test.ts` | India answer keys and their order, city variants as one place, Indian location strings, the pre-filter with a specific city list and with `india`, the India convention in tailoring and its prompt, the India block in the scoring prompt and its absence for other markets, unstated facts not added, the output schema unchanged, `homeMarket` validation, the home country from mobility or the contact location |
| `tests/extension.test.ts` | The real `filler.js` in Chromium on fixture forms: Greenhouse-style fill + submit + confirmation; unknown required questions; Lever-style full name, radio and navigating submit; refusal on fill-only sources |

295 tests at the time of writing (`JOB_SCHEDULER=0 npm test`, run on 2026-11-15: 295 pass, 0 fail, 0 skipped). That count includes tests for code that was not yet committed (277 were passing at the last code commit, 35e1ea6); the extra 18 cover work in progress by other changes (first-person and near-duplicate checks, profile-pack skills, and others). The Electron shell (`desktop/src/main.js`, including quit handling and the port-moved notice), `src/proxy.ts` running in a server, the cross-site guard on `/api/run/*`, the People you know, Get found, Pipeline and application-page screens (only the library code behind them is tested), the setup, profile, companies, automation and Job searches screens, the packaged build, and the Python sidecar script (`scripts/jobspy_fetch.py`, which the tests replace with a fake runner) have no automated tests. Model calls are faked in tests (`FakeEngine`, `FakeJsonModel`); no test spends Pro usage.

**Manual end-to-end checks performed** (not automated): real Claude Code scoring and tailoring on a fictional profile, Gate 1 and Gate 2 in a browser, PDF output, the real extension loaded in Chromium processing submitted / prefilled / needs_input / wrong-token cases against fixture forms, and every page at 390 px width.

## 14. Run and operate

### 14.1 Setup

**Mac app (recommended).** Build and install the app, open it, and use the Setup guide (APP_FLOW §0). Details and the build steps are in [desktop/README.md](../desktop/README.md); in short:

```bash
npm ci
```

```bash
cd desktop && npm ci && npm run build && npm run install-app
```

`desktop/scripts/build.mjs` runs `next build` with `JOB_DESKTOP_BUILD=1` (standalone output into `.next-desktop/`), assembles a whitelisted server folder (the standalone server, full `playwright` packages, the example files, `jobspy_fetch.py`), packages it with `@electron/packager` as `desktop/dist/Job Search AI.app` (arm64), and ad-hoc signs it. `install-app.sh` quits a running copy, replaces `/Applications/Job Search AI.app` and strips the quarantine flag. PDF rendering uses the Chromium already in `~/Library/Caches/ms-playwright` (installed by `npm run setup` or `npx playwright install chromium`); it is not bundled.

**Terminal route.** `/setup` in Claude Code (guided: install, profile from your CV, watch list, service, extension), or the Setup guide in the browser after:

```bash
npm run setup
```

`scripts/setup.sh` (macOS or Linux, safe to re-run): checks Node ≥ 22.5 (fails otherwise) and reports Claude Code and Ollama; runs `npm ci`; installs Playwright Chromium unless `CHROMIUM_PATH` is set; copies the profile and watch-list examples if the personal files don't exist; creates `data/`; runs `npm run build`; runs `cli health`.

### 14.2 Running

| Mode | Command | Binds to |
| --- | --- | --- |
| Mac app | Open **Job Search AI** | `127.0.0.1:3717`, or the next free port (`JOB_PORT` changes the first one tried) |
| Morning run on a schedule | The checkbox and time on `/automation` (any mode, while the app is running) | — |
| Morning run on a schedule, app closed (macOS, older route) | `./scripts/service-macos.sh schedule 07:30` | — (runs the CLI) |
| Background service (macOS) | `./scripts/service-macos.sh install` | `127.0.0.1:3000` |
| Private access from your other devices (macOS) | `./scripts/service-macos.sh remote on` | Still `127.0.0.1:3000`; Tailscale forwards to it |
| Foreground, production build | `npm run start` | `127.0.0.1:3000` |
| Foreground, development (hot reload) | `npm run dev` | `127.0.0.1:3000` |

The service is a launchd user agent, `~/Library/LaunchAgents/com.jobsearchai.app.plist`. It runs `npm run start` in the repo through a login shell (`/bin/zsh -lc`), with `EnvironmentVariables.PATH` set to your terminal's `PATH` at install time, so Node and the `claude` CLI are found wherever they're installed (Homebrew, nvm, `~/.local/bin`). Re-run `install` after installing or moving either. It uses `RunAtLoad`, `KeepAlive` and a 30 s restart throttle. Logs go to `~/Library/Logs/job-search-ai.log`. Commands: `install` (needs a build), `status` (also probes `/api/health`), `restart`, `logs`, `uninstall` (data untouched).

After pulling new code: for the service, `npm ci && npm run build && ./scripts/service-macos.sh restart`; for the Mac app, `npm run build && npm run install-app` in `desktop/` (your data is untouched).

**The Mac app's server.** The shell (`desktop/src/main.js`) picks a free port, starts the bundled server as a child process under Electron's own Node (`ELECTRON_RUN_AS_NODE=1`) with `NODE_ENV=production`, `HOSTNAME=127.0.0.1`, `PORT`, `APP_URL`, `JOB_DESKTOP=1`, `JOB_HOME`, `JOB_DB_PATH`, `JOB_NOTIFY_URL` and `JOB_NOTIFY_TOKEN`, plus a `PATH` merged from your login shell and the usual install folders (so `claude`, `python3` and `ollama` are found). It removes `ANTHROPIC_API_KEY` unless you put one in `.env.local`. It waits up to 90 seconds for `/api/health`, writes the server's output to `~/Library/Logs/Job Search AI/server.log`, kills a server left over from a crashed run on the next launch, and shows the last log lines with a Retry button if start-up fails. Only one copy of the app can run.

### 14.3 Why the app isn't hosted

The deployment target is your own Mac, on purpose; the Mac app makes that a normal application rather than a service you set up by hand. Hosting would require a paid Claude API key (Claude Code on Pro is a personal CLI, not a server backend), a hosted database instead of the SQLite file, and your CV, salary rules and extension token on a server. It would also break the extension's localhost link. The local service gives the same "always on" behaviour without any of that.

**Reaching it from your phone** doesn't need hosting either. `tailscale serve` publishes the local app at your Mac's private Tailscale name, over HTTPS, to your own devices only ([REMOTE_ACCESS.md](REMOTE_ACCESS.md)). `./scripts/service-macos.sh remote on` forwards port 3000, which is the terminal route's port; with the Mac app, forward its port instead (3717 by default) with `tailscale serve --bg 3717`. Two things must know the Tailscale name. The Host-header guard reads `REMOTE_HOSTS` on every request from the server's environment: the Mac app passes the `KEY=value` lines of its `.env.local` to the server, so the name can go in `~/Library/Application Support/Job Search AI/.env.local` (restart the app). The server-action origin check (`allowedOrigins`) is baked into the Mac app's bundled `server.js` when it is built, so for buttons to work `REMOTE_HOSTS` must also be set in the environment when you run `npm run build` in `desktop/`. Without the first, every request is refused with 421; without the second, pages load but button presses may be refused. This has not been run end to end (see REMOTE_ACCESS.md). Server actions are refused when the browser's `Origin` host differs from the host the server sees, so a proxy that doesn't forward its own hostname needs that hostname in `REMOTE_HOSTS`; `next.config.ts` passes the list to `experimental.serverActions.allowedOrigins`. The value is read when the server starts, so changing it needs a restart, not a rebuild. Verified with a stand-in proxy: a button press was refused without the setting and accepted with it. Not yet run on a Mac with Tailscale.

### 14.4 Operational notes

- Run `npm run cli -- health` when scoring fails: it shows both engines' status.
- Claude Code usage is visible on the dashboard, `/engines` and `/insights`.
- Back up by copying `data/` while the app is stopped (`./scripts/service-macos.sh uninstall` or `restart` afterwards). For the Mac app, quit it and copy `~/Library/Application Support/Job Search AI` (profile, config and database together).
- Terminal route: port 3000 is hard-coded in `package.json` and `scripts/service-macos.sh`, and the extension now defaults to the Mac app's 3717; to change the terminal port, edit those and set the extension popup address. The Mac app picks its own port; read the current address on `/automation`.
- Mac app logs: `tail -f ~/Library/Logs/Job\ Search\ AI/server.log` (and `main.log` for the shell).

## 15. Known limitations and tech debt

| Item | Impact | Suggested fix |
| --- | --- | --- |
| No schema version table | New columns are handled by `ensureColumn`; renames, type changes and drops need manual SQL | Add a `schema_version` table and numbered migrations |
| Closed-posting detection covers watch-list boards only | A pasted or portal-search job that's taken down stays open. On Workday and SmartRecruiters, an incomplete read checks at most 10 postings per company per run | Optional URL check before tailoring (HTTP status or "no longer accepting" text) |
| Fixture-tested ATS adapters | Live forms (React selects, multi-page) may not fill | Dry runs on live sites; add per-ATS adapters for custom widgets |
| Custom dropdown widgets (react-select etc.) | Required ones end up as needs_input | Adapter that opens and picks options |
| Workday multi-page forms | Only the current page is filled | Page-by-page loop in a Workday adapter |
| Snoozed jobs never come back | Manual only | Add an un-snooze date |
| Scoring is sequential | ~5–10 s per job on Claude | Small parallelism with the cap in mind |
| One Next.js process + CLI writing SQLite | Fine for one user | `busy_timeout` already set; don't run two daily jobs at once |
| Little automated test for `background.js` | Only the "can't reach the app" message is tested (`tests/hardening.test.ts`); polling, tab handling and submission are covered by a manual E2E run | Scripted Playwright E2E with the extension loaded |
| Board and register formats not verified live | A feed that differs from its docs returns no jobs or empty fields | Run `sources check` on the Mac; fix the adapter's field names (each is ~20 lines) |
| Sponsor matching is by name only | Subsidiaries or trading names can miss or wrongly match | The reason names the matched register entry; a manual alias list per company would close the gap |
| Board duplicates matched on exact company + title | Slightly different titles for the same job get through | Fuzzy title matching if it becomes a problem |
| Several rules rely on the model following a prompt | The `<job_posting>` fence, the interview-chance judgment (the ceiling on the score is enforced in code, the judgment is not), the outreach message's length and three-sentence shape, the one-line summary (only a warning over 35 words), result-first bullets, and which role title to pick (the title itself is enforced in code) | Code already enforces what can be checked mechanically (numbers, cited sources, titles, caps); the rest needs reading on real drafts |
| Real model behaviour for the review features not measured | Tests use fake models. No sample of real scoring, tailoring, follow-up, introduction or profile-pack output has been recorded here, so how good interview chance, outreach messages or the pack are is unknown | Run a week of real use and read the output |
| Quit-mid-run verified by hand, not by a test of the Mac app | The hardening commit says quitting the built Mac app mid-run was tried. `tests/hardening.test.ts` tests the cleanup in a stand-in server, not Electron | A scripted Electron smoke test |
| LinkedIn export format | The import is tested on fixtures that imitate the export (a notes preamble, a byte-order mark, reordered columns); it has not been run on a real export in this review. LinkedIn can change the file | Try your own `Connections.csv` and read the counts |
| Company matching for contacts is by name | Legal suffixes and local-branch words are ignored ("Google India Pvt Ltd" matches "Google"), but a trading name or a rename will not match | Fix by editing the contact's company |
| Working tree not yet in a commit (CV wording, skills, channel at approval) | At the time of writing, uncommitted changes in `claims.ts`, `tailor.ts`, `tracks.ts` add a first-person check on CV text (`firstPersonWords`), a near-duplicate warning between an impact line and a bullet (`nearDuplicate`) and `sinkImpactDuplicates` (bullets that restate an impact line move below the new ones); `profile-pack.ts` changes how skills are chosen (`filterSkills`, `droppedSkills`); `cv.ts` adds the employer in muted type after an impact line whose achievements all come from one role (`impactEmployer`); `ui.tsx` and `actions.ts` add a **How?** choice of channel and note to the Gate 1 Approve bar; `network/contacts-badge.tsx` adds `IntroNudge` (advice on Today and Shortlist cards: people you know here, or an unanswered ask; never blocks) and `network.ts` reads more date formats for LinkedIn's "Connected On" (a numeric day/month date is read only when the file makes the order clear, else left empty). This document describes them as the code stood when read | Re-read after they are committed |
| Learning loop is prompt-only | No model fine-tuning | Enough for one user; revisit with data |
| Mac app is unsigned and arm64 only | Ad-hoc signed, not notarised: macOS may block the first launch (right-click, Open); it won't run on Intel Macs; a macOS update could break the signature | Developer ID signing and notarisation if it is ever shared; a universal build |
| Mac app bundle is about 320 MB | Disk space and a slower build and install. It contains the Electron runtime, the bundled server with its dependencies and the complete Playwright packages (without the browser) | Trim dependencies |
| Chromium for PDFs is not bundled | PDF rendering uses the Chromium in `~/Library/Caches/ms-playwright` (or `CHROMIUM_PATH`); without one, the PDF step can't run | Install it once (`npx playwright install chromium`), or bundle it |
| Electron shell has no automated tests | The window, menu-bar menu, "open at login", notification click-through (focus the window and open the link), stale-server cleanup and packaging have not been exercised by a test | A scripted Electron smoke test |
| Setup and automation screens have no UI tests | The wizard, editors and Automation page are covered only through the library functions they call | Playwright tests against a dev server |
| CV import not checked on real CVs | Quality of the draft depends on Claude and the CV's layout. For PDFs the model returns the CV's full text and the "numbers must be in the CV" check runs against it, but that text is the model's own transcription (the app never sees the PDF's text); a short or missing transcript gives a warning | Review step is mandatory; run it on your own CV and read the warnings |
| Run progress is in memory | Restarting the server forgets a run in progress. The lock file is now taken over when the process that wrote it is gone, so a quit mid-run no longer blocks the next run; the 2-hour rule still applies if the holder is alive | Persist run state |
| Schedule only fires while the app is running | A Mac that is off or an app that was quit runs the check when the app next opens, not at the chosen time | Keep the app open (Open at login in the menu-bar icon), or use the launchd schedule |
| In-app and launchd schedules don't coordinate | Both on = two runs a day | The Automation page warns and offers to remove the launchd job |
| `REMOTE_HOSTS` is read in two places | The Host-header guard reads it at run time; the server-action origin check (`allowedOrigins`) is fixed when the Mac app is built (seen in the generated standalone `server.js`). A name set only in `.env.local` lets pages load but button presses under it may be refused | Set `REMOTE_HOSTS` when building as well, or find a run-time way to set `allowedOrigins` |
| Host-header guard not run in a real server | `tests/review-fixes.test.ts` tests the decision function only. That `proxy.ts` is picked up by this Next.js version and returns 421 on a real request, in the Mac app and the terminal route, has not been shown by a test or by running it | Add a test that starts the server and sends a request with a foreign Host |
| `service-macos.sh remote` assumes port 3000 | With the Mac app as the server, it forwards the wrong port and its status check doesn't recognise 3717 | Run `tailscale serve` by hand for the Mac app (REMOTE_ACCESS.md); make the script take a port |
| Mac app and terminal route keep separate data | Setting up in one doesn't set up the other | Point both at one folder with `JOB_HOME` (and `JOB_DB_PATH`) in `.env.local` |
| Portal searches run against the live sites only once | One Bengaluru search across LinkedIn, Indeed and Naukri on 14 November 2026 returned full descriptions from all three; the tests use a fake sidecar. Rate limits under daily use and page changes are unknown | Run `npm run cli -- jobspy` on the Mac and read the per-search lines; adjust `build_kwargs` or the Naukri filter in `jobspy_fetch.py` |
| The sidecar script has no automated test | `scripts/jobspy_fetch.py` (argument mapping, Naukri ordering and age filter, India handling, NaN cleaning) is read, not run, by any test | Add a test that runs the script with a stub `jobspy` module |
| "Ready" means any python-jobspy version | `jobspyStatus().ready` is true for any installed version; a version other than the pinned one also sets `needsUpdate`, and the page shows "Needs update" with an Update button | Make `ready` require the pinned version |
| Python used to run searches is checked only when a search fails | `resolvePython()` returns the first Python found when no managed environment exists; a Python older than 3.10 then fails at search time with a message naming it (`oldPythonMessage`), not at install | Apply the 3.10+ check from `findInstallPython()` in `resolvePython()` |
| India scoring rules not run against the model | The India block is tested as prompt text. Its effect on the scores is unknown | Run a sample of Indian postings through Claude Code and compare with the owner's judgment |
| Indian job sites not read by the app | Eleven sites (listed in PRODUCT_GUIDE) are handled through email alerts and Add a job. Their feeds and terms are the owner's reading and are not checked by the app | Revisit if a site offers a feed or its terms change |
| The add-on's folder on Linux is still under `~/Library` | `managedDir()` always uses `~/Library/Application Support` when `JOB_HOME` is unset | Use the platform's data folder if the terminal route is ever run on Linux |

## 16. How to extend

| Change | Where |
| --- | --- |
| Add an employer system to the watch list | A case in `fetchAllAtOnce` (`sources/index.ts`), or a reader module with a `postingStillOpen` check like `workday.ts` and `smartrecruiters.ts`; the `ats` enum in `CompaniesSchema` (`profile.ts`); `Ats` in `types.ts`; `ATS_LABEL`, `boardUrl` and `detectAts` in `ats-detect.ts`. Add it to `COUNTRY_FILTER_ATS` only if it can filter by country |
| Add a portal site for searches | `PORTAL_SITES`, `KNOWN_SITES` and `SITE_LABEL` in `sources/jobspy.ts`; `build_kwargs` in `scripts/jobspy_fetch.py`; the site checkboxes in `src/app/searches/page.tsx`; `JobSource` in `types.ts` |
| Add an Indian city | `INDIA_GROUPS` in `mobility.ts` (the city and its spellings); `INDIA_METROS` in `plan.ts` if it should get its own portal search |
| Add an India answer key | `INDIA_ANSWER_KEYS` in `india.ts`. Keep the more specific keys first: when two keys fit a question equally well, the earlier one wins |
| Allow auto-submit on a new ATS | `AUTO_SUBMIT_SOURCES` (`types.ts`), `SUBMIT` selectors in `filler.js`, and `AUTO_SUBMIT` plus the apply URL in `background.js`. Test with fixtures first |
| Add a scoring engine | Implement `ScoringEngine`, add its ID to `EngineId` and the route schema, register it in `defaultEngines()` |
| Change scoring criteria | `SCORING_SYSTEM` and `buildScoringPrompt` in `engines/prompt.ts` |
| Change tailoring style | `TAILOR_SYSTEM` in `tailor.ts` |
| Add a claim rule | `ruleCheck` in `claims.ts`, plus a test in `tailor.test.ts` or `cv-quality.test.ts`. For a new kind of generated text, also add its flag target to the list in `ClaimFlag` and to the filter in `applications/[id]/page.tsx` that decides which flags show under which field |
| Add a model call purpose | Add it to `LlmPurpose` in `jobs.ts` (it counts against the daily Claude cap through `callsToday`), check the cap before the call with the same wording as `assertClaudeBudget` (`network.ts`), and record the call with `recordLlmCall` or `logCall` |
| Add a channel | `CHANNELS`, `CHANNEL_LABEL` and `CHANNEL_SHORT` in `channels.ts`; decide in `skipsCompanyRules` whether it skips the per-company rules. The `channel` column is free text, so no migration |
| Change the sample-size rules | `MIN_RATE_SAMPLE`, `READABLE_OVERALL`, `MATURE_AFTER_DAYS` in `metrics.ts` (the Pipeline page text reads them, so it follows) |
| Change how freshness affects ranking | `FRESH_DAYS`, `STALE_DAYS` and `freshnessAdjustment` in `picks.ts`; keep the two shifts under one score point or freshness can put a lower score above a higher one |
| Change what the scorer sees of the candidate | `evidenceBlock` and `EVIDENCE_MAX_CHARS` in `engines/prompt.ts`; check the size against the local model's context window |
| Add a checklist item or a site on Get found | `CHECKLIST` or `SITES` in `profile-pack.ts` |
| Start another long-running child process | Use `runCaptured` (`children.ts`), not `child_process.spawn`, so it is registered and gets the timeout, the output cap and the quit handling |
| Add a metric | `insights()` in `metrics.ts`, then `/insights` |
| Add a stage | `STAGES`, `RANK`, `STAGE_LABEL` (and `MANUAL_STAGES` if manual) in `applications.ts` |
| Add or change a CV track | `tracks` in `profile/profile.json` only; no code change |
| Change how picks are ranked | The sort in `todaysPicks` (`picks.ts`) |
| Run the morning job at another time | The time on `/automation` (or `./scripts/service-macos.sh schedule HH:MM` for the launchd route) |
| Add a page to the navigation | `NAV` in `src/app/_shell/nav.tsx` (and `TABS` if it belongs on the phone tab bar), plus an icon in `Icon` |
| Add a step to the Setup guide or the setup checklist | `WIZARD_STEPS` in `src/app/setup/steps.ts` and the matching case in `src/app/setup/page.tsx`; `getSetupStatus()` in `profile-store.ts` for the checklist |
| Add a profile field the editor can change | The zod schema in `profile.ts`, `SECTION_FIELDS` in `src/app/profile/sections.ts`, and the editor component |
| Change what the Mac app passes to the server | `startServer()` in `desktop/src/main.js` |
| Add a target country | `mobility.targets` (and `answersByCountry`) in your profile; add its name and cities to `COUNTRY_INFO` in `mobility.ts` if missing |
| Add a region name | `regionCovers` in `mobility.ts` |
| Change the portal add-on's pinned version | `JOBSPY_VERSION` in `sources/jobspy-env.ts`, and the version named in `jobspy_fetch.py`'s header and in the Job searches page text. Test the new version with `tests/searches.test.ts` first |
| Add a Pipeline breakdown | `pipeline()` in `metrics.ts`, then a `<Breakdown>` in `src/app/insights/page.tsx` |
