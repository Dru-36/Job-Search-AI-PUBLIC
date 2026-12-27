# Tech stack

| | |
| --- | --- |
| Product | Job Search AI (personal job-search automation) |
| Status | v1 built (P0 + P1), Scenarios B and C |
| Last updated | 2026-11-12 |
| Related docs | PRD · [Technical requirements](TRD.md) · [Backend schema](SCHEMA.md) · [Product guide](PRODUCT_GUIDE.md) · [Remote access](REMOTE_ACCESS.md) |

---

## Summary

Job Search AI is a local-first Next.js app. It stores its data in a local SQLite file and a folder of PDFs, and it runs on the owner's Mac either as a Mac app (an Electron shell that starts the server itself on `127.0.0.1:3717`) or as a background service at http://localhost:3000. Model calls go through the Claude Code command-line program (`claude`), logged in with a Claude Pro plan, so no API key is used. A local model served by Ollama can do the scoring instead. A Chrome extension (Manifest V3) fills and submits approved applications in the owner's own browser. Nothing is hosted: the owner's other devices reach the Mac through a private Tailscale link.

The "Why" column gives the documented reason where one exists. Where a choice was never written down as a decision, it says what the piece does instead of guessing at a motive.

## Stack at a glance

| Layer | Choice | Version | Why |
| --- | --- | --- | --- |
| Language and runtime | TypeScript (strict) on Node.js | TypeScript 5.9.3; Node >= 22.5 | Node 22.5+ is needed for the built-in `node:sqlite` (TRD §2). TypeScript's strict mode checks the shapes shared by the app, the CLI and the tests. |
| Web framework | Next.js, App Router with server actions | 16.4.5 | One codebase for pages, form actions and the small API the extension uses. All pages are `force-dynamic`, so they always show current data (TRD §2). |
| UI | React, with plain CSS | 19.3.1 | Server components render straight from SQLite; styles are one `globals.css` (a design system of tokens, with light and dark themes) plus CSS modules for the larger pages (TRD §2). |
| Database | SQLite through `node:sqlite` (`DatabaseSync`), WAL mode | Built into Node | Local-first: one SQLite file and no database service (TRD §1, rule 2). |
| Validation | zod | 4.6.7 | Checks everything that crosses a boundary: config files, settings, API bodies and model outputs (TRD §2). |
| Model access | Claude Code CLI, headless (`claude -p`) | Not pinned ("any recent", TRD §2) | No paid API key; $0 beyond the Pro plan (PRD §12, 2026-11-04). `ANTHROPIC_API_KEY` is stripped before the call (TRD §1, rule 3). |
| Optional local model | Ollama, `/api/chat` with a JSON-schema format | Not pinned | Local model for scoring only, behind a trial: cheap scorers fail silently (PRD §12). |
| PDF rendering | Playwright Chromium | 1.63.0 | Consistent, ATS-readable PDF CVs via local Chromium (PRD §12). |
| Browser automation | Chrome extension, Manifest V3, plain JavaScript, no build step | Extension 0.2.0 | Applications are sent from the owner's own browser and sessions, with no stored passwords (PRD F9). It polls the local API with a token (TRD §1). |
| Portal search add-on (optional) | Python 3.10 or newer, with python-jobspy | python-jobspy 1.4.1, pinned in `src/lib/sources/jobspy-env.ts` | The route to LinkedIn, Indeed and Naukri search results. The app builds the add-on's own Python environment from the Job searches page, so no terminal is needed. Kept optional and fill-only because of account risk (PRD §5.1, F36, TRD §5.2). |
| Mac app | Electron, packaged with `@electron/packager`, in `desktop/` | Electron 45.3.1; packager 20.3.0 | Opening the app like any other Mac app, with a menu-bar icon and native notifications, instead of a service set up from a terminal (PRD F32, decision 2026-11-13). The server runs under Electron's own Node, so no system Node is needed at run time. Unsigned, arm64 only. |
| Morning schedule | A scheduler inside the app (`src/lib/scheduler.ts`), started from `src/instrumentation.ts` | No dependency | Runs the morning check while the app is open and catches up when it was closed, with progress shown in the app (PRD F34). Replaces the launchd job for most uses. |
| Scheduling and service (older route) | macOS launchd (LaunchAgents), set up by `scripts/service-macos.sh` | macOS; not pinned | Morning run at 07:30 without a server, running on wake if the Mac was asleep (PRD §12). The service starts at login and restarts if it stops (README). Still works; don't turn on both schedules. |
| Remote access | Tailscale with `tailscale serve`, forwarding to the app on 127.0.0.1 | Not pinned | Daily use from the phone without a cloud server, a paid API key or the CV leaving the Mac (PRD §12, 2026-11-12). The app stays on 127.0.0.1; `tailscale serve` forwards to it, and `REMOTE_HOSTS` lets the app accept the Tailscale hostname. |
| Tests | `node:test` and `assert`, run through tsx (`npm test`) | tsx 4.20.6 | Built into Node, so no test framework to install. Model calls are faked, so tests spend no plan usage (TRD §13). |
| Type checking | `tsc --noEmit` (`npm run typecheck`) | TypeScript 5.9.3 | Catches shape mismatches before anything runs. |

## What is deliberately not in the stack

| Not in the stack | Reason | Source |
| --- | --- | --- |
| Cloud hosting | No paid API and no hosting, so $0 beyond the Claude plan. Confirmed on 2026-11-12: "hosting" means the Mac plus private access. | PRD §12 |
| Paid model API key | Claude is reached only through the `claude` CLI, with API keys stripped from its environment. There is no SDK dependency. | PRD §12 (2026-11-04); TRD §1, rule 3; TRD §12 |
| Hosted database | Local-first: one SQLite file on the owner's machine. | TRD §1, rule 2 |
| ORM | No decision recorded. The code runs SQL directly through `DatabaseSync`; the schema is seven tables. | TRD §2, §4 |
| Spreadsheet library | A small built-in .xlsx reader: one fewer dependency to trust, and registers only need the first sheet. | PRD §12 (2026-11-04) |
| CSS framework | No decision recorded. One plain stylesheet, `globals.css`. | TRD §2 |
| Authentication system | One user. The server listens on 127.0.0.1 only, remote access is limited to the owner's Tailscale devices, and the extension API uses a rotatable 48-hex token. | PRD §12 (2026-11-12); TRD §12 |

## External services the app talks to

| Service | Used for | Required or optional |
| --- | --- | --- |
| Anthropic, through the Claude Code CLI on a Pro plan | Scoring (Scenario B), tailoring (Opus by default) and claim checks (Sonnet by default) | Required for tailoring and claim checks. Required for scoring unless Scenario C is used. |
| Greenhouse, Lever and Ashby public job APIs; Workday and SmartRecruiters job sites | Watch-list discovery, and Greenhouse application questions (TRD §5.1, §5.1a) | Optional per source. A failing source is recorded and skipped (TRD §1, rule 5). |
| Six job boards: Remotive, Himalayas, Remote OK, We Work Remotely, Arbeitnow, MyCareersFuture | Discovery for abroad and remote roles (TRD §5.2a) | Optional. Read only when `config/boards.json` exists. |
| Netherlands IND and Ireland DETE sponsor registers | Checking visa sponsorship when a posting is silent (README, TRD §5.2b) | Optional. Needed only for the abroad check. |
| LinkedIn, Indeed and Naukri, through the portal search add-on | Portal searches (TRD §5.2) | Optional. Needs `config/search.json` and the add-on, which needs Python 3.10 or newer. |
| ATS application forms and job sites, through the extension | Filling and submitting approved applications (extension host permissions) | Optional. Used only for applications approved at Gate 2. |
| Gmail, through the Claude Code connector | Reading recruiter replies for `/status` (PRD F13) | Optional. `/status` stops when the connector is missing (TRD §12). |
| Ollama on localhost (`127.0.0.1:11434`) | Local scoring in Scenario C | Optional. |
| Playwright Chromium download | PDF rendering (`npx playwright install chromium` during setup) | Required for PDFs, unless `CHROMIUM_PATH` points to a browser. |

## Runtime requirements

- Node.js 22.5 or newer. `scripts/setup.sh` stops if the version is older, because the app uses the built-in SQLite.
- Chrome, for the extension.
- Claude Code (`claude`), logged in with a Pro account. Needed for tailoring and claim checks, and for scoring unless Scenario C is used. `scripts/setup.sh` warns if it is missing.
- A Chromium for PDFs: Playwright's own build, or the browser at `CHROMIUM_PATH`.
- Optional: Ollama (Scenario C), and Python 3.10 or newer for the portal search add-on (LinkedIn, Indeed and Naukri).
- macOS for the background service script. On Linux, `npm run start` runs the app.
- The Mac app additionally needs an Apple Silicon Mac. Building it needs Node 22.5+ and the `desktop/` dependencies (`cd desktop && npm ci`); running it needs no system Node. See [desktop/README.md](../desktop/README.md).

`npm run setup` runs these checks, installs packages and Chromium, creates the personal files from their examples, and builds the app. It is safe to re-run.

## Environment variables

Set these in `.env.local` at the repo root (git-ignored). The template is `.env.example`. Restart the service after editing. For the Mac app the file is `~/Library/Application Support/Job Search AI/.env.local`.

| Variable | Default | Purpose | In `.env.example` |
| --- | --- | --- | --- |
| `JOB_DB_PATH` | `data/app.db` | SQLite database. PDFs go in a `cv/` folder beside it. | Yes |
| `CLAUDE_BIN` | `claude` | Claude Code binary. Set a full path if the service cannot find it. | Yes |
| `CLAUDE_SCORING_MODEL` | `sonnet` | Scoring through Claude Code. | Yes |
| `CLAUDE_TAILOR_MODEL` | `opus` | Tailoring. | Yes |
| `CLAUDE_CHECK_MODEL` | `sonnet` | Claude claim check. | Yes |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama server for the local engine. | Yes |
| `LOCAL_SCORING_MODEL` | `gpt-oss:20b` | Local scoring model. | Yes |
| `LOCAL_NUM_CTX` | `8192` | Ollama context window, in tokens. | Yes |
| `CHROMIUM_PATH` | Playwright's bundled Chromium | Browser for PDF rendering and browser tests. | Yes |
| `PYTHON_BIN` | Unset: the add-on's environment, then the first Python found (TRD §5.2) | Python interpreter for the portal search add-on. | Yes (commented) |
| `SKIP_PDF` | unset | `1` skips the real-PDF test. | No |
| `JOB_HOME` | unset (project folder) | Where personal files live. The Mac app sets it. | Yes (commented) |
| `JOB_SCHEDULER` | unset | `0` turns off the in-app morning schedule. | Yes (commented) |
| `CLAUDE_IMPORT_MODEL` | `sonnet` | Model for the Setup guide's CV import. | Yes (commented) |
| `CLAUDE_FOLLOWUP_MODEL`, `CLAUDE_REFERRAL_MODEL`, `CLAUDE_PACK_MODEL` | `sonnet` | Follow-up drafts, introduction requests on People you know, the profile pack on Get found. | Yes (commented) |
| `APP_URL`, `PORT` | `http://127.0.0.1:3000` | Address used in notification links and shown on Automation. Set by the Mac app. | Yes (commented) |
| `JOB_DESKTOP`, `JOB_DESKTOP_BUILD`, `JOB_NOTIFY_URL`, `JOB_NOTIFY_TOKEN` | unset | Set by the Mac app and its build, not by you (TRD §11.1). | Yes (commented, with a warning) |
| `REMOTE_HOSTS` | empty | Comma-separated extra hostnames the app may be opened under, for example the Mac's Tailscale name. The Host-header guard (`src/proxy.ts`) reads it on every request and answers HTTP 421 to any name not loopback or listed; `next.config.ts` reads it at build time for the form-submission origin check. Written by `./scripts/service-macos.sh remote on`. In the Mac app set it in `.env.local` and at build time (REMOTE_ACCESS.md §4a). | Yes |

`ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are ignored on purpose. They are stripped from the environment before Claude Code is started (TRD §11.1).

## Where to read more

- [Technical requirements](TRD.md): how the system is built, module by module.
- [Backend schema](SCHEMA.md): what is stored.
- PRD: what the product does and why, including the decision log.
- [Remote access](REMOTE_ACCESS.md): using the app from your phone.
- : what was built and what's left to go live.
- [Product guide](PRODUCT_GUIDE.md): how to use the app day to day.
