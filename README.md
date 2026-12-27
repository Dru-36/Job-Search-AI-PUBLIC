# Job Search AI

Job-search automation for one person: it finds jobs, scores them, tailors your CV and helps fill the forms, and you approve every step. Everything runs on your laptop and your own Claude plan, with no API spend and no hosting. Your CV, profile and applications stay on your computer and are never part of this repo.

It runs as a **Mac app** (build it once, open it like any other app, and set everything up inside it), or as a local web app you start from a terminal. Both are the same program.

**Set up:** [Mac app](desktop/README.md) or [Approach B: Claude Code on Pro](docs/SETUP_B.md) (start here) · [Approach C: local model for scoring](docs/SETUP_C.md) · [Working abroad](docs/ABROAD.md)

**Use it:** [Product guide](docs/PRODUCT_GUIDE.md) · [Using it for the Indian market](#using-it-for-the-indian-market) · [From your phone](docs/REMOTE_ACCESS.md)

**Full documentation:** [Technical requirements](docs/TRD.md) · [Tech stack](docs/TECH_STACK.md) · [App flow](docs/APP_FLOW.md) · [Backend schema](docs/SCHEMA.md)

```
discover → free pre-filter → score (router) → Gate 1 (you) → tailor + claim check (Claude) → Gate 2 (you) → extension fills/submits → track → learn
```

| Step | Runs on | Notes |
| --- | --- | --- |
| Monitor | Your Mac, every morning at the time you choose (07:30 by default; off until you turn it on at `/automation`) | Discovers, scores and ranks **Today's picks** (top 15), then sends a notification. If the Mac was asleep or the app closed at that time, it runs when the app is next open |
| Discover | Your laptop | Five employer systems on the watch list: Greenhouse, Lever and Ashby public APIs, and Workday and SmartRecruiters career sites (the last two can be limited to one country); job boards for abroad and remote roles (MyCareersFuture, Arbeitnow, Remotive, Himalayas, We Work Remotely, Remote OK); portal searches on LinkedIn, Indeed and Naukri through an optional add-on, set up on the **Job searches** page; or paste a URL |
| Pre-filter | Your laptop | Title, seniority and location rules from your profile; no model calls. Indian city names count as one place (Bangalore is Bengaluru), so listing specific cities leaves out postings in other Indian cities |
| Can you take it? | Your laptop | With a mobility profile: reads each posting's location and sponsorship, leaves out jobs you couldn't legally take, and answers visa questions per destination. Where a posting is silent on sponsorship, checks the Netherlands (IND) and Ireland (DETE) sponsor registers |
| Score | Router: Claude Code (B) or a local model (C) | Presets B, C, C-trial; fallback, shadow scoring, daily Claude Code cap; your recent decisions are fed back in |
| Tailor | Claude Code (Opus by default) | Starts from the job's **CV track** (role-specific version of your master CV), then tailors the CV, cover note and screening answers to the destination country's CV conventions (spelling, dates, length, work-rights line); every bullet cites achievement IDs |
| Claim check | Rules + Claude Code (Sonnet by default) | Invented numbers, missing citations and unsupported claims block approval |
| Gate 2 | You | Edit, re-check, approve; renders the PDF; daily cap and a limit of two active applications per company (referrals and recruiter routes skip it) |
| Submit | Chrome extension in your browser | Auto-submit on Greenhouse, Lever and Ashby only; dry run by default; Workday, SmartRecruiters, LinkedIn, Indeed, Naukri and the job boards are never auto-submitted (the extension may pre-fill them; you click Submit) |
| Track | You, or `/status` with the Gmail connector | Stages from submitted to offer |
| Learn | `/insights` page, `/weekly` | Qualified conversations (recruiter screen calls) by channel, with counts until there are enough applications to read a rate; Gate 1 approval rate; reject reasons |
| Referrals and being found | Your Mac | **People you know** imports your own LinkedIn connections and drafts introduction requests; **Get found by recruiters** writes Naukri and LinkedIn profile text from your achievements bank. You send every message yourself |

## Using it for the Indian market

The app can search India first, then remote jobs, then visa-sponsored jobs abroad:

- **Naukri, LinkedIn and Indeed searches in India.** On the **Job searches** page, one search per city you list (two at most), or all of India if you list none, plus a remote search.
- **Workday and SmartRecruiters companies** can be watched with a country set to India (`IN`), so only their Indian postings are read.
- **Indian city names.** Spellings such as Bangalore and Bengaluru count as one place. If you list specific cities, postings in other Indian cities are left out before any model sees them.
- **Indian standard answers.** Forms in India ask for your current and expected CTC (cost to company: the yearly pay package), notice period, experience and similar. These have their own answer fields on the profile.
- **Facts for the scorer.** Your total experience, notice period and lowest acceptable pay (in lakhs a year, LPA, where 1 lakh is 100,000 rupees) are given to the scorer. A posting that clearly states less pay is marked down. A posting that states no pay is not judged on pay.
- **CV for Indian employers.** One to two pages, with no personal details and no pay or notice period on the CV.

Some Indian job sites cannot be read by the app: they have no usable public feed, or their terms forbid automated access. Use their email job alerts and add the jobs you want with **Add a job**. The list is in the [product guide](docs/PRODUCT_GUIDE.md#find-jobs-on-india-portals-that-cant-be-automated).

These features are covered by tests on sample inputs. The scoring rules for Indian postings have not been run against the real scoring model, and the portal searches have been run against the live sites once (one Bengaluru search on 14 November 2026, during development), not through regular use.

## Setup

### Option 1: the Mac app (recommended)

The app starts its own server, lives in the menu bar, shows notifications natively and keeps your personal files in `~/Library/Application Support/Job Search AI`, so it never touches this folder. It needs an Apple Silicon Mac, Node 22.5+ to build it, and Claude Code logged in with your Pro account. It is not signed by Apple (see [desktop/README.md](desktop/README.md) for what that means on first launch).

```bash
git clone -b main https://github.com/Dru-36/job-search-ai-public.git
```

```bash
cd job-search-ai-public && npm ci && cd desktop && npm ci && npm run build
```

```bash
npm run install-app
```

The build produces an app of roughly 320 MB. `install-app` copies it to `/Applications`. Open **Job Search AI**: it listens on `http://127.0.0.1:3717` (the next free port if that one is busy) and opens on **Today**. On first launch, go to **Setup guide** in the sidebar. About ten minutes, and you can stop and resume:

1. **Import your CV** (PDF, .docx or pasted text). Claude drafts your profile; it copies only numbers your CV states.
2. **Check your experience:** confirm the **achievements bank**, the only source of facts tailoring may use.
3. **What you're looking for:** title keywords, locations, dealbreakers.
4. **Where you can work:** countries you'd move to and how, or skip.
5. **Standard answers:** work authorization, notice period and similar.
6. **Companies to watch:** paste a careers-page link and the app works out the Greenhouse, Lever, Ashby, Workday or SmartRecruiters board.
7. **Where to look:** turn on the LinkedIn, Indeed and Naukri searches and the remote and abroad job boards that match your profile.

Then open **Automation** to turn on the morning schedule and check that Claude, notifications and the extension address are working. Nothing needs hand-editing; the JSON files described in [Backend schema](docs/SCHEMA.md) are still there if you prefer to edit them.

To update after pulling new code, run `npm run build && npm run install-app` again in `desktop/`. Your data is untouched.

### Option 2: in a browser, from a terminal

Requires Node 22.5+ (built-in SQLite), Chrome, and Claude Code logged in with your Pro account. Ollama is optional. Python 3.10 or newer is optional too, and only the LinkedIn, Indeed and Naukri searches need it. Apple's built-in Python is version 3.9, which is too old.

```bash
git clone -b main https://github.com/Dru-36/job-search-ai-public.git
```

```bash
cd job-search-ai-public
```

**Easiest:** open the folder in Claude Code and type `/setup`. It installs everything, drafts `profile/profile.json` from your CV (you confirm the achievements bank), builds your watch list, starts the app as a background service, and walks you through the extension. (The in-app **Setup guide** at `/setup` does the same profile and watch-list work in the browser.)

**By hand:**

```bash
npm run setup
```

This checks Node and Claude Code, installs packages and the PDF browser, creates `profile/profile.json` and `config/companies.json` from the examples (git-ignored), and builds the app. Then either open the app and use **Setup guide**, **Profile** and **Companies**, or edit both files yourself: the **achievements bank** is the only source of facts tailoring may use, so add real metrics. For the watch list, use the Greenhouse board token, Lever company slug, Ashby job-board name, Workday `tenant.wdN/Site` (from `tenant.wdN.myworkdayjobs.com/Site`) or SmartRecruiters company ID, and check each one by opening its board URL.

**Keep it running (macOS):** the app runs in the background at http://localhost:3000 (this port applies to this route only; the Mac app uses 3717), starts at login and restarts if it stops. Logs go to `~/Library/Logs/job-search-ai.log`.

```bash
./scripts/service-macos.sh install
```

Also: `status`, `restart`, `logs`, `uninstall`. Without the service, run `npm run start` (or `npm run dev`) in a terminal you keep open. The server listens on `127.0.0.1` only, so nothing else on your network can reach it. Turn on the morning schedule at `/automation`; the older `./scripts/service-macos.sh schedule 07:30` still works but then you should not also turn on the in-app schedule (the Automation page warns if both exist).

The Mac app and the terminal route keep separate data (different folders for personal files and different databases), so what you set up in one is not in the other.

### Both routes

**Scenario B (Claude):** the app strips `ANTHROPIC_API_KEY` when it calls the CLI, so it always uses your plan. Models: `CLAUDE_SCORING_MODEL` (default `sonnet`), `CLAUDE_TAILOR_MODEL` (default `opus`), `CLAUDE_CHECK_MODEL` (default `sonnet`).

**Scenario C (local model):** install [Ollama](https://ollama.com), then pull the model (override with `LOCAL_SCORING_MODEL` and `OLLAMA_URL`). The local model only scores; tailoring always runs on Claude.

```bash
ollama pull gpt-oss:20b
```

**Chrome extension:** open `chrome://extensions`, turn on Developer mode, choose *Load unpacked*, and select the `extension/` folder. In its popup, paste the app address (`http://127.0.0.1:3717` for the Mac app, `http://127.0.0.1:3000` for the terminal route) and the token. The **Automation** page shows both values with copy buttons; the token is also on Settings. Leave dry run on until a few dry runs fill forms correctly.

**Optional LinkedIn, Indeed and Naukri searches:** open **Job searches** in the app and press **Install the add-on**. It installs python-jobspy 1.4.1 into a private Python environment, so no terminal is needed. It needs Python 3.10 or newer; the [product guide](docs/PRODUCT_GUIDE.md#search-linkedin-indeed-and-naukri) says how to get one. These jobs are never auto-submitted: you click Submit yourself.

On the terminal route the same add-on is installed with `npm run cli -- jobspy install`, and `npm run cli -- jobspy status` shows what is installed. Searches are kept in `config/search.json`. To start from the example instead, run `cp config/search.example.json config/search.json`.

**Abroad sources:** in the app, open **Sources** and press **Turn these on**. From a terminal, with a `mobility` section in your profile, generate the job-board list and per-country LinkedIn and Indeed searches (plus Naukri for India), check every source answers, and load the sponsor registers ([details](docs/SETUP_B.md#54-abroad-sources-job-boards-and-sponsor-registers)):

```bash
npm run cli -- sources init
```

```bash
npm run cli -- sources check
```

```bash
npm run cli -- sponsors sync
```

**Why not host it?** The app calls Claude through your logged-in Claude Code CLI, keeps its data in a local SQLite file, and holds your CV and salary rules. A hosted copy would need a paid API key, a hosted database and your personal data on a server. Running it on your own Mac, as the Mac app or a local service, is the deployment.

**From your phone or another laptop:** the Mac stays the host, and Tailscale gives your own devices a private HTTPS link to it ([details](docs/REMOTE_ACCESS.md), including which port to forward when the Mac app is the server, and why your Mac's Tailscale name must be in `REMOTE_HOSTS`). Form filling and submission still happen in Chrome on the Mac.

```bash
./scripts/service-macos.sh remote on
```

## Daily use

Open the Mac app (or http://localhost:3000 on the terminal route), then:

1. **Automatic every morning:** with the schedule on (`/automation`), the app discovers, scores and ranks your picks at the time you chose, then notifies you. Click the notification to open Today's picks. **Run morning check now** in the menu-bar icon, or the buttons on `/automation`, do the same on demand, with live progress. `/daily` in Claude Code runs the same check too.
2. **Gate 1:** on **Today's picks** (`/today`, the home page), approve up to 5 and reject the rest with a reason.
3. **Tailor:** click *Tailor with Claude* on each draft, or run `/tailor`.
4. **Gate 2:** fix flagged claims on `/applications/<id>`, re-check, then approve.
5. **Submit:** the extension picks up approved applications every 2 minutes (or click *Run now*).
6. **Track:** run `/status` to read recruiter replies through the Gmail connector, and `/weekly` for a review.

The sidebar groups pages as **Daily** (Today, Applications, Pipeline), **Find jobs** (Shortlist, Add a job, Job searches, Sources, Companies), **You** (Profile, People you know, Get found by recruiters, Setup guide) and **System** (Automation, Engines, Claude vs local, Settings, Overview). On a phone, a tab bar shows Today, Applications, Shortlist and Pipeline, with the rest under More.

| Page | What it's for |
| --- | --- |
| `/today` | Home. Today's picks: the top 15 undecided jobs, approvals left today, last automatic check |
| `/applications` | Every application by stage |
| `/applications/[id]` | Gate 2: tailored CV with sources, flags, answers, approve, dry run, stage; an **Apply yourself** panel for sites the extension can't fill |
| `/insights` (Pipeline) | Qualified conversations, replies, interviews, offers, rejected, no response; weekly trend and cohorts; what converts by country, CV track, source, score and channel; where rejections happen; recruiters who contacted you; applications waiting for a reply, with a follow-up draft; funnel |
| `/network` | **People you know**: import your LinkedIn connections export, see who you know at a company, draft and track introduction requests |
| `/get-found` | **Get found by recruiters**: Naukri and LinkedIn profile text, a checklist of what recruiters filter on, an update reminder |
| `/shortlist` | Gate 1 |
| `/jobs/new` | Add a job from any site; paste a link and the app fills in the details where the site allows it |
| `/sources` | Visa-sponsor registers (download, upload, look up an employer, watch-list coverage) and your job boards, each of which you can turn on or pause |
| `/searches` | **Job searches**: install the LinkedIn, Indeed and Naukri add-on, edit, pause or add searches, and run them now |
| `/companies` | Your watch list: add a company from a careers-page link (Greenhouse, Lever, Ashby, Workday or SmartRecruiters), check its board, rename or remove |
| `/profile` | Edit your profile in sections: about you, roles and achievements, skills, standard answers, targeting, CV tracks, where you can work |
| `/setup` | The Setup guide: import your CV and fill in the rest step by step |
| `/automation` | Morning schedule on or off and its time, last run and what went wrong, run now with progress, health checks (Claude, local model, notifications, the search add-on), extension address and token |
| `/engines` | Engine health, presets B / C / C-trial, custom route, daily cap |
| `/compare` | Claude vs local model, with the promotion rule for Scenario C |
| `/settings` | Your CVs (master and track previews), daily approval cap, active applications per company, optional cooldown, dry-run default, Today's picks size and minimum score, extension token |
| `/` (Overview) | Counts, active route, Claude Code calls today; run discovery and scoring |

## CLI

```bash
npm run cli -- help
```

`morning`, `picks`, `daily`, `score`, `tailor [id|drafts]`, `apps [stage...] [--json]`, `set-status <id> <stage> [note]`, `insights [--json]`, `jobspy status|install`, `boards`, `sources init|check`, `sponsors status|sync|import|find`, `route [B|C|C-trial]`, `health`, `compare`, `demo` (sample postings, no network needed).

## When is Scenario C safe?

A cheap scorer fails quietly: a good job scored too low never reaches your shortlist. Run **C-trial** first. `/compare` recommends promoting the local model only after at least 100 jobs scored by both engines, with no more than 5% of Claude's 4+ jobs scored below 4 locally, and none of your approved jobs scored low.

## Safety rails

- Tailoring may only use your achievements bank; every bullet cites its sources.
- Rule check: invented numbers, missing or unknown citations, unanswered required questions.
- Claude check: every bullet, answer, headline, summary and cover note against its sources. If the check can't run, approval stays blocked.
- Correcting or removing a fact on your master CV also invalidates the check, and calls back applications that are queued but not sent.
- Any edit invalidates the last check, and a draft can only be edited or approved while it is in review (a stale tab cannot re-queue an application that was already sent).
- At most 5 approvals a day and two active applications per company (configurable; a referral or recruiter route skips the company limit).
- The extension never guesses: unknown required fields send the application back to Gate 2.
- Auto-submit only on Greenhouse, Lever and Ashby, only with dry run off, one application at a time at a human pace.
- Data stays on your laptop (in `data/` on the terminal route, in `~/Library/Application Support/Job Search AI` for the Mac app); the extension API needs a token, and the buttons that start runs refuse requests that come from other websites. Every request must be addressed to this machine (`127.0.0.1`, `localhost`) or to a name you list in `REMOTE_HOSTS`; anything else gets HTTP 421. If you open the app by a Tailscale or network name, list it first ([REMOTE_ACCESS.md](docs/REMOTE_ACCESS.md)).
- Introduction requests, recruiter messages and follow-ups are drafts. The app sends nothing and reads no LinkedIn page.
- The database, profile, watch list and searches are copied to `backups/` in the data folder once a day, for the last 14 days the app ran.
- Quitting the Mac app stops any Claude or Python process it started.

## Development

```bash
npm test
```

```bash
npm run typecheck
```

295 tests at the time of writing (`JOB_SCHEDULER=0 npm test` on 2026-11-15: 295 pass, 0 fail; 277 were passing at the last code commit, the rest cover changes not yet committed). They include real PDF rendering and the form filler running in Chromium against fixture forms. Set `CHROMIUM_PATH` if Playwright's own browser isn't installed, or `SKIP_PDF=1` to skip the PDF test.

## Licence

[MIT](LICENSE)
