# Approach B: set up and run on Claude Code (Pro plan)

Approach B runs every model step through the **Claude Code CLI on your Claude Pro plan**: scoring, tailoring and the claim check. There are no API keys, no hosting and no spend beyond Pro. It's the default, and it's required even if you later add [approach C](SETUP_C.md), because tailoring, claim checks and the safety fallback always use Claude.

Time: about 30–45 minutes the first time, mostly filling in your profile.

> **Mac app.** On an Apple Silicon Mac you can skip most of this guide: build and install the Mac app ([desktop/README.md](../desktop/README.md)), open it, and use the in-app **Setup guide**, which does steps 4, 5 and 7 for you (import your CV, fill in the profile and watch list, turn on the morning schedule). You still need Claude Code installed and logged in (step 2). This guide is the terminal route: it uses port 3000, a background service and, if you like, hand-edited files. Both routes run the same program but keep separate data.

Related: [Approach C](SETUP_C.md) · [App flow](APP_FLOW.md) · [TRD](TRD.md)

---

## Contents

1. [What you need](#1-what-you-need)
2. [Install and log in to Claude Code](#2-install-and-log-in-to-claude-code)
3. [Get the app](#3-get-the-app)
4. [Install the app](#4-install-the-app)
5. [Fill in your profile and watch list](#5-fill-in-your-profile-and-watch-list) (and [abroad sources](#54-abroad-sources-job-boards-and-sponsor-registers))
6. [Confirm the B route and its limits](#6-confirm-the-b-route-and-its-limits)
7. [Run it as a background service](#7-run-it-as-a-background-service) (and the [morning run](#71-turn-on-the-morning-run))
8. [Load the Chrome extension](#8-load-the-chrome-extension)
9. [First end-to-end run](#9-first-end-to-end-run)
10. [Daily and weekly routine](#10-daily-and-weekly-routine)
11. [Pro usage: what each step costs](#11-pro-usage-what-each-step-costs)
12. [Updating](#12-updating)
13. [Troubleshooting](#13-troubleshooting)
14. [Uninstalling](#14-uninstalling)

---

## 1. What you need

| Requirement | Why | Check |
| --- | --- | --- |
| macOS 13 or newer (Linux works without the background service) | Claude Code and the service script | Apple menu → About This Mac |
| Claude **Pro** (or Max) subscription | All model work runs on it | claude.ai → Settings → Billing |
| Node.js **22.5 or newer** | The app uses Node's built-in SQLite | `node -v` |
| Git | To get the code | `git --version` |
| Python **3.10 or newer** (optional) | Only for the LinkedIn, Indeed and Naukri searches. Apple's built-in Python is version 3.9 and is too old. Install the current one from python.org/downloads | `python3 --version` |
| Google Chrome | The extension fills forms in your browser | — |
| About 1 GB of disk | Packages plus the Chromium used for PDFs | — |

Install Node if you don't have it (Homebrew shown; the installer from nodejs.org works too):

```bash
brew install node
```

## 2. Install and log in to Claude Code

Install with the native installer (it updates itself):

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

Open a **new** terminal window, then check it:

```bash
claude --version
```

If the terminal says `claude: command not found`, the installer's folder (usually `~/.local/bin`) isn't on your PATH. Add it to your shell profile and open a new window. The [Claude Code setup docs](https://code.claude.com/docs/en/setup) and [troubleshooting page](https://code.claude.com/docs/en/troubleshoot-install) cover this, along with the Homebrew alternative (`brew install --cask claude-code`, which doesn't auto-update).

Log in **with your Pro account**: run `claude`, follow the browser login, and choose your Claude subscription (not an API/Console account). Then exit with `/exit`.

**Make sure no API key is set.** If `ANTHROPIC_API_KEY` is set in your shell, interactive Claude Code sessions (the ones where you type `/daily`) can bill the paid API instead of your plan. The app's own calls strip it, but your interactive session doesn't.

```bash
echo ${ANTHROPIC_API_KEY:-not set}
```

If it prints a key, remove the `export ANTHROPIC_API_KEY=...` line from `~/.zshrc` (or `~/.zprofile`) and open a new terminal.

## 3. Get the app

```bash
git clone -b main https://github.com/Dru-36/job-search-ai-public.git
```

```bash
cd job-search-ai-public
```

(`main` holds everything for this app. The `-b main` is needed until `main` is set as the repository's default branch in GitHub's settings; after that a plain `git clone` is enough.)

## 4. Install the app

### Option A: guided (recommended)

```bash
claude
```

Then type `/setup`. Claude Code installs everything, drafts your profile from your CV (you confirm the achievements before they're saved), builds your watch list, installs the background service and walks you through the extension. Steps 4–8 below are what it does, so read them if anything goes wrong.

### Option B: by hand

```bash
npm run setup
```

`scripts/setup.sh` checks Node (and stops if it's older than 22.5), reports whether Claude Code and Ollama are installed, runs `npm ci`, installs Chromium for PDF rendering, creates `profile/profile.json` and `config/companies.json` from the examples if they don't exist, builds the app, and checks both engines. It's safe to run again.

Expected end of the output:

```
Engine check
OK   Claude Code (Pro plan) [sonnet]: 2.x.x (Claude Code); uses your logged-in plan
DOWN Local model (Ollama) [gpt-oss:20b]: No Ollama server at http://127.0.0.1:11434. ...
```

`DOWN` for the local model is expected with approach B.

## 5. Fill in your profile and watch list

You can do this in the browser instead of editing files: start the app (step 7), open the **Setup guide** (`/setup`) to import your CV and fill in the rest step by step, then use **Profile** (`/profile`) and **Companies** (`/companies`) for later changes. They write the same two files described below. Editing the files by hand still works, and is useful for fields such as tracks and per-country answers if you prefer JSON.

These two files are git-ignored: they stay on your Mac and never reach GitHub.

### 5.1 `profile/profile.json`

Every field is described in [SCHEMA §6.1](SCHEMA.md#61-profileprofilejson). What matters most:

| Section | Do | Don't |
| --- | --- | --- |
| `achievements` | One entry per concrete accomplishment, with a unique `id`, the `roleId` it belongs to, and the `metric` exactly as you'd defend it in an interview | Don't round up or merge achievements; tailoring can only use what's here, and the claim checker flags anything else |
| `roles` | Every role you want on the CV, `start`/`end` as `YYYY-MM`, `end: null` for your current role | — |
| `standardAnswers` | Work authorization, sponsorship, notice period, salary expectation, relocation: the questions every form asks | Don't leave these out, or every application comes back as "needs input" |
| `includeTitleKeywords` / `excludeTitleKeywords` | Title words you want / never want | Don't make the include list too narrow at first: the pre-filter is strict |
| `locations`, `remoteOk` | Places you'd work | — |
| `mustHaves`, `dealbreakers` | Plain sentences the scorer judges against | — |
| `tracks` | One entry per kind of role you're applying for (your role-specific CVs): `titleKeywords` that identify it in job titles, a headline and summary, the achievements to lead with, and the skills order | Don't put new facts in a track: if a role-specific CV says something the bank doesn't, add it to the bank |

**Role-specific CVs (tracks).** Your master CV is the achievements bank. Each track is a variant of it for one kind of role:

```json
"tracks": [
  { "id": "ai-platform", "name": "AI platform PM",
    "titleKeywords": ["platform", "agent", "llm"],
    "headline": "AI Product Manager, LLM platforms and evaluation",
    "summary": "Two or three sentences for platform roles.",
    "leadAchievementIds": ["a2", "a1"],
    "skills": ["LLM evaluation", "Retrieval-augmented generation"] }
]
```

A job goes to the track whose keywords match its title most; no match means the master CV. You can change the track for any application at Gate 2. Preview every version at Settings → **Your CVs** (`/cv/master`, `/cv/ai-platform`, ...). `/setup` can draft tracks from your existing role-specific CVs.

Check it loads:

```bash
npm run cli -- health
```

The Settings page in the app also shows "Your profile is loaded: N achievements in the bank" or the exact validation error.

### 5.2 `config/companies.json`

The **Companies** page does the lookup below for you: paste a careers-page link and it finds the board and checks it returns jobs.

```json
[
  { "name": "Anthropic", "ats": "greenhouse", "board": "anthropic" },
  { "name": "Example Co", "ats": "lever", "board": "exampleco" },
  { "name": "Another Co", "ats": "ashby", "board": "anotherco" },
  { "name": "Salesforce", "ats": "workday", "board": "salesforce.wd12/External_Career_Site", "country": "IN" },
  { "name": "Bosch", "ats": "smartrecruiters", "board": "BoschGroup", "country": "IN" }
]
```

To find a company's board, open its careers page and follow a job link:

| Job link looks like | `ats` | `board` | Check URL (should list jobs) |
| --- | --- | --- | --- |
| `boards.greenhouse.io/<board>/...` or `job-boards.greenhouse.io/<board>/...` | `greenhouse` | `<board>` | `https://boards-api.greenhouse.io/v1/boards/<board>/jobs` |
| `jobs.lever.co/<board>/...` | `lever` | `<board>` | `https://api.lever.co/v0/postings/<board>?mode=json` |
| `jobs.ashbyhq.com/<board>/...` | `ashby` | `<board>` | `https://api.ashbyhq.com/posting-api/job-board/<board>` |
| `<tenant>.<wdN>.myworkdayjobs.com/<Site>/...` (a locale such as `en-US/` may come first) | `workday` | `<tenant>.<wdN>/<Site>`, e.g. `salesforce.wd12/External_Career_Site` | Open `https://<tenant>.<wdN>.myworkdayjobs.com/<Site>` and check it lists jobs |
| `jobs.smartrecruiters.com/<CompanyID>/...` or `careers.smartrecruiters.com/<CompanyID>` | `smartrecruiters` | `<CompanyID>`, e.g. `BoschGroup` | `https://api.smartrecruiters.com/v1/companies/<CompanyID>/postings?limit=1` (a JSON answer with `totalFound`) |
| SuccessFactors, iCIMS, own site | — | — | Not on the watch list: add those jobs by URL at `/jobs/new` |

`country` is optional. It is a two-letter country code (for example `IN`), and it works only for `workday` and `smartrecruiters`. With it, the app reads only that country's postings from the site. Other systems don't accept it.

### 5.3 Mobility: where you could work

Add a `mobility` section to `profile/profile.json` if you're open to roles abroad or remote roles with foreign employers. The app then reads every posting's location and sponsorship terms and leaves out jobs you couldn't legally take. The example profile has a complete version.

```json
"mobility": {
  "homeCountry": "IN",
  "remoteFromHome": true,
  "targets": [
    { "country": "SG", "mode": "relocate_sponsored", "priority": 1 },
    { "country": "NL", "mode": "relocate_sponsored", "priority": 2 },
    { "country": "AU", "mode": "relocate_sponsored", "priority": 3 }
  ],
  "answersByCountry": {
    "remote": { "sponsorship": "No sponsorship needed: I'd work remotely from India." },
    "SG": { "sponsorship": "Yes, I would need an Employment Pass." }
  }
}
```

- `mode`: `relocate_sponsored` (you need the employer to sponsor a visa) or `relocate_own_visa` (you already have the right to work there, e.g. after getting PR yourself).
- `priority`: 1 is your first choice; it decides which country an EU-wide posting maps to.
- `answersByCountry`: answers that differ by destination (`"remote"`, `"home"` or a country code), merged over `standardAnswers`. Set at least `sponsorship`, `work_authorization` and `relocation` for each target, or the extension will give the same visa answer everywhere.
- Locations in your target countries pass the pre-filter automatically, so you don't need to list foreign cities in `locations`.
- Indian cities work differently. If you list specific Indian cities in `locations` (for example `pune`), postings in other Indian cities are filtered out before scoring. Listing `india` instead, or no Indian city at all, lets every Indian city through. Spellings such as Bangalore and Bengaluru count as one city.
- If `homeCountry` is `IN`, the Profile page shows an India section under **Standard answers** (current and expected CTC, notice period, experience, relocation within India and similar), and an India section under **Where you can work** for your total experience, notice period in days and the lowest pay you would consider in lakhs a year (`mobility.homeMarket`). Leave any of these empty to say nothing about it. The scorer reads them as stated.
- CVs follow each destination's conventions (spelling, date style, length, a work-rights line); see [ABROAD §6](ABROAD.md#6-country-cv-conventions). To change the work-rights line for a country, add `"cv_work_rights": "your wording"` under that country in `answersByCountry` (an empty string hides it).
- Add `"languages": [{ "language": "English", "level": "C2" }, ...]` to your profile if you target the Netherlands or Germany: employers there expect it.
- Preview how your CV looks for each target from **Settings → Your CVs**.
- Which countries to choose, and why: [ABROAD.md](ABROAD.md).

### 5.4 Abroad sources: job boards and sponsor registers

Once `mobility` is filled in, generate the discovery configs from it:

```bash
npm run cli -- sources init
```

This writes two files, both git-ignored. Edit them freely; re-running never overwrites them without `--force`.

- `config/boards.json`:
  - Remotive, Himalayas, We Work Remotely and Remote OK, if you're open to remote work.
  - MyCareersFuture, if Singapore is a target.
  - Arbeitnow, if Germany is a target.
- `config/search.json`: the portal searches. For an Indian home country, that is one LinkedIn, Indeed and Naukri search for each of up to two cities you list (or all of India if you list none), plus a remote search on LinkedIn and Naukri. Each target country gets a LinkedIn and Indeed search. These need the search add-on, which you install from the **Job searches** page in the app. On the terminal route, run this instead:

```bash
npm run cli -- jobspy install
```

The add-on needs Python 3.10 or newer. Check what is installed with `npm run cli -- jobspy status`. It installs into a private Python environment at `~/Library/Application Support/Job Search AI/python` (on the terminal route) or inside your data folder (in the Mac app), and pins python-jobspy to version 1.4.1.

Check that every source answers from your Mac and still has the shape the app expects (this saves nothing):

```bash
npm run cli -- sources check
```

- **`OK`** lines show how many postings came back and a sample. If a line also lists "empty fields", that board changed its format: tell Claude Code which board and paste the line.
- **`FAIL`** lines name the host. On a home network that usually means the site is down; try again later.

Then load the visa-sponsor registers for your sponsored targets (the Netherlands and Ireland publish them; Singapore, Australia and Germany don't):

```bash
npm run cli -- sponsors sync
```

If a download fails, open the register's page (shown in the error, and on `/sources`), save the list as a file, and load it. The IND register can be saved as a web page (.html); Ireland's is an .xlsx:

```bash
npm run cli -- sponsors import nl-ind ~/Downloads/register.html
```

From then on, the morning run reads the boards every day and refreshes the registers weekly. `/sources` in the app shows the registers, lets you look up an employer, and checks your watch list against them.

## 6. Confirm the B route and its limits

B is the default route. Confirm it:

```bash
npm run cli -- route B
```

Optional settings go in `.env.local` (git-ignored; read by the app, the service and the CLI):

```bash
cp .env.example .env.local
```

| Setting | Default | Change it when |
| --- | --- | --- |
| `CLAUDE_SCORING_MODEL` | `sonnet` | You want cheaper (`haiku`) or stricter (`opus`) scoring |
| `CLAUDE_TAILOR_MODEL` | `opus` | Opus usage runs out too fast on your plan (`sonnet`) |
| `CLAUDE_CHECK_MODEL` | `sonnet` | — |
| `CLAUDE_BIN` | `claude` | The service can't find Claude Code: use the full path from `which claude` |

In the app:

- **Engines page → Daily cap on Claude Code calls** (default 150). It counts scoring, tailoring and checks together and protects your Pro usage window.
- **Settings page → Applications per day** (default 5 Gate 2 approvals) and **active applications per company** (default 2; referrals and recruiter routes skip it). An optional cooldown after submitting to a company is off by default.

## 7. Run it as a background service

```bash
./scripts/service-macos.sh install
```

```bash
./scripts/service-macos.sh status
```

Expected: "Service installed." and "App is answering at http://localhost:3000". Open **http://127.0.0.1:3000**.

The service starts when you log in, restarts the app if it stops, and logs to `~/Library/Logs/job-search-ai.log`. It remembers your terminal's `PATH` at install time, so if you install or move Claude Code or Node later, run `install` again. Other commands: `restart`, `logs`, `uninstall`.

Without the service (or on Linux), run this in a terminal you keep open:

```bash
npm run start
```

The app only listens on `127.0.0.1`, so other devices on your network can't reach it.

### 7.1 Turn on the morning run

This makes the app proactive: every day it checks your watch list, scores what's new and notifies you with Today's picks.

**Easiest:** open **Automation** (`/automation`) in the app, tick *Run the morning check automatically*, choose a time and Save. The app does the check itself while it is running, and catches up if the time passed while it was closed or the Mac was asleep. The same page has *Run the morning check now* with live progress, and shows what went wrong in plain words. Use this **or** the launchd command below, not both: with both on you get two runs a day (the Automation page warns you and can remove the launchd job).

The launchd way, which runs even when the app isn't open:

```bash
./scripts/service-macos.sh schedule 07:30
```

Optional, so clicking the notification opens Today's picks:

```bash
brew install terminal-notifier
```

- With launchd: if your Mac is asleep at 07:30, the run happens when it wakes. If it's off, that day is skipped and the next run catches up.
- Try it now instead of waiting: `./scripts/service-macos.sh run-now`, then `./scripts/service-macos.sh morning-logs`.
- Change the time by running `schedule` again with a new time; stop it with `unschedule`.
- The first time, macOS may ask whether to allow notifications. Allow them (System Settings → Notifications → terminal-notifier, or Script Editor without terminal-notifier).
- On Linux, add a cron entry that runs `npm run cli -- morning` in the repo folder.

## 8. Load the Chrome extension

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extension/` folder inside `job-search-ai`.
3. Pin it, open its popup, and enter:
   - **App address:** `http://127.0.0.1:3000` for the terminal route. The popup's default is `http://127.0.0.1:3717`, the Mac app's port, so change it here.
   - **Token:** copy it from the app's **Automation** or **Settings** page (the Automation page also shows the address, with copy buttons).
4. Click **Save**, then **Check connection**. You should see "Connected. 0 application(s) waiting."
5. Tick **Process approved applications every 2 minutes** and Save again.

New applications start in **dry run**: the extension fills forms but never clicks Submit. Keep it that way until a few dry runs have filled real forms correctly (step 9).

## 9. First end-to-end run

Do this once, in order, before relying on the app.

| # | Do | You should see |
| --- | --- | --- |
| 1 | `./scripts/service-macos.sh run-now` (or `/daily` in Claude Code) | A notification "N picks today …" (or a short summary in Claude Code) |
| 2 | Open **Today** (`/today`) | Up to 15 ranked picks with reasons, red flags and a CV track badge; "You can still send 5 of 5 applications today" |
| 3 | Approve one strong job; reject one with a reason | It moves to Applications; the reason is saved |
| 4 | Open the application, click **Tailor with Claude** (or run `/tailor`) | After 15 s – 3 min: a tailored CV with a source under every bullet, flags if any |
| 5 | Fix red-bordered fields, then **Save and re-check claims** | "Check passed." |
| 6 | **Preview CV**, then **Approve application** (dry run on) | Stage "Queued for the extension" |
| 7 | Wait up to 2 minutes, or click **Run now** in the extension popup | A tab opens and fills; the stage becomes "Pre-filled: you submit" |
| 8 | Check every field in that tab, fix anything wrong, click Submit yourself, then set the stage to **Submitted** | The application shows as Submitted |

Repeat steps 6–8 for a few jobs on each ATS you use. When the forms fill correctly, untick **Dry run** on future applications (or untick the default on Settings) to let the extension submit on Greenhouse, Lever and Ashby. Workday, SmartRecruiters, LinkedIn, Indeed, Naukri and other sites are never auto-submitted.

## 10. Daily and weekly routine

| When | Do | Time |
| --- | --- | --- |
| Every morning (automatic) | Nothing: the morning run discovers and scores, then notifies you | 0 min |
| Every morning | Open **Today's picks**: approve up to 5, reject the rest with a reason | 5–10 min |
| Any time | `/daily` in Claude Code for an extra check (e.g. after adding companies) | 1 min + scoring time |
| When you have drafts | `/tailor`, then Gate 2 on each application | ~2 min each |
| As they arrive | Click Submit on "Pre-filled" applications; answer "Needs your input" questions | — |
| Weekly | `/status` (updates stages from Gmail), then `/weekly` (review plus suggestions) | 5 min |

## 11. Pro usage: what each step costs

| Step | Claude Code calls | Model (default) |
| --- | --- | --- |
| Score one job | 1 | Sonnet |
| Job boards, sponsor registers, eligibility re-checks | 0 | None: board jobs are pre-filtered (including "USA only" remote limits) before any model call |
| Tailor one application | 1, plus 1 for the claim check | Opus + Sonnet |
| Re-check after edits | 1 | Sonnet |
| `/daily`, `/tailor`, `/status`, `/weekly` sessions | Your interactive session's usage | Your session's model |

Rule of thumb: about 100 scored jobs and 5 tailored applications a week is roughly 120 calls a week. Pro has a 5-hour window and a weekly limit shared with all your Claude use. Run `/daily` at a different time from long coding sessions. If you hit limits, lower the daily cap, tighten the pre-filter keywords, or add [approach C](SETUP_C.md) to take scoring off Claude.

## 12. Updating

```bash
git pull
```

```bash
npm ci && npm run build
```

```bash
./scripts/service-macos.sh restart
```

Your data (`data/`), profile and watch list are untouched. Database changes are applied automatically on start.

(Mac app: pull, then run `npm run build && npm run install-app` in `desktop/` instead.)

## 13. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Node vX is too old` | Node < 22.5 | `brew upgrade node`, open a new terminal, re-run `npm run setup` |
| Engines page: Claude Code "Not ready … CLI not found" | The service can't see `claude` | Run `./scripts/service-macos.sh install` again from a terminal where `claude --version` works, or set `CLAUDE_BIN` in `.env.local` to the output of `which claude` |
| Scoring fails with a login or authentication message | Claude Code logged out | Run `claude`, log in with your Pro account, exit |
| Scoring or tailoring fails with a usage-limit message | Pro's 5-hour or weekly limit | Wait for the window to reset; lower the daily cap; consider approach C for scoring |
| "daily Claude Code cap would be exceeded" | App's own cap reached | Raise it on the Engines page, or wait until tomorrow |
| Tailoring fails with "unknown option --json-schema" | Old Claude Code | `claude update` |
| `status`: "App isn't answering yet" | Build missing, port 3000 busy, or a crash | `./scripts/service-macos.sh logs`; run `npm run build`; check nothing else uses port 3000 |
| Extension: "Wrong token" | Token changed or mistyped | Copy it again from Settings |
| Extension: "Can't reach the app" | App not running, or wrong address | `./scripts/service-macos.sh status`; use `http://127.0.0.1:3000` |
| PDF rendering fails at approval | Chromium missing | `npx playwright install chromium` |
| No notification in the morning | Schedule not installed, Mac was off, notifications blocked, or Focus mode on | `./scripts/service-macos.sh status`; `morning-logs`; allow notifications for terminal-notifier (or Script Editor) |
| Today's picks says "No automatic check has run yet" | Schedule not turned on | Turn it on at `/automation` (or `./scripts/service-macos.sh schedule 07:30`, then `run-now`) |
| Today's picks shows "fetch failed" errors | Wrong board name, or no network at run time | Check the board URL (§5.2); the next run retries |
| Morning log shows "Skipped: another run is in progress" | A run was already going (e.g. `run-now` during the scheduled run) | Nothing to do; a lock older than 2 hours is ignored automatically |
| Settings: "track … leads with unknown achievement" | A track points at an achievement ID that isn't in the bank | Fix the ID in `tracks`, or add the achievement |
| Settings or Profile: "profile.json has a problem" | Invalid JSON or a validation error | Fix what the message names (e.g. a duplicate achievement ID), on the Profile page or in the file. The version before your last save from the app is `profile/profile.json.bak` |
| `sources check`: a board shows "empty fields" | The board changed its feed format | Ask Claude Code to update that adapter in `src/lib/sources/boards.ts`, pasting the line |
| Job searches: "Python 3.10 or newer is needed" | No current Python on this Mac (Apple's Python is 3.9) | Install the latest Python 3 from python.org/downloads, then press **Install the add-on** again (terminal route: `npm run cli -- jobspy install`) |
| `jobspy status` shows the add-on as "not the tested version" | Another python-jobspy version is installed | It usually still works. Run `npm run cli -- jobspy install` to put back the tested version 1.4.1 |
| Company refused: "must look like tenant.wd5/Site" | A Workday board was typed as a full URL or without its site name | Use `tenant.wdN/Site` from the careers link, or paste the careers-page link on **Companies** and let the app work it out |
| `country` on a company refused: "works only for Workday and SmartRecruiters" | The `country` field was set on Greenhouse, Lever or Ashby | Remove the `country` field; those systems can't be filtered by country |
| `sponsors sync`: "refused: only N names, down from M" | The register page changed and the wrong table was read, or the list really shrank | Check the page; if the new list is right, `sponsors sync <id> --force` |
| A Dutch employer you know sponsors shows "isn't on the IND register" | The register uses its legal name (e.g. a holding company) | Search on `/sources`; the posting itself still decides if it states sponsorship |
| Every application comes back "Needs your input" | Missing standard answers | Add them to `standardAnswers` in your profile |

## 14. Uninstalling

```bash
./scripts/service-macos.sh uninstall
```

Then remove the extension from `chrome://extensions` and delete the `job-search-ai` folder. Back up `data/` first if you want to keep your history.
