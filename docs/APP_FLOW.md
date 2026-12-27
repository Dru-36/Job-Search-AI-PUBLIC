# App flow

What happens, step by step, from a new posting appearing on a job board to an offer. Covers every screen, button, command and automated step, including the error paths.

Related: PRD · [TRD](TRD.md) · [Backend schema](SCHEMA.md). Diagrams are Mermaid; GitHub renders them.

The app runs either as the **Mac app** (`desktop/`, its own window and menu-bar icon) or as a local web app started from a terminal. The flows below are the same for both; where they differ (port, where files live, which part starts the morning run) it says so. The first thing you do is the setup flow in §0.

---

## 0. First-run setup

On first launch the app has no profile of its own: it shows example data and the Overview and Settings pages warn about it. The **Setup guide** (`/setup`) turns that into a real profile and watch list. Every step saves as you go, and where you are is worked out from the saved files, so you can leave and come back (or edit the same things later on `/profile` and `/companies`).

```mermaid
flowchart TD
    A([Open Setup guide]) --> C{Claude Code<br/>found and signed in?}
    C -->|no| CX[Import step says what to fix,<br/>you can still type your profile by hand]
    C -->|yes| I
    CX --> I[1. Import your CV<br/>PDF, .docx or pasted text]
    I -->|upload| R[Claude drafts a profile<br/>PDF read by the Claude CLI in a temp folder, .docx read locally]
    I -->|start blank| D
    R --> D[(profile.draft.json)]
    D --> V[2. Check your experience<br/>roles, achievements bank, skills]
    V -->|confirm| T[3. What you're looking for<br/>title keywords, locations, dealbreakers]
    T -->|valid| P[(profile.json)]
    P --> M[4. Where you can work<br/>targets and how, or skip]
    M --> N[5. Standard answers<br/>work authorization, notice period]
    N --> W[6. Companies to watch<br/>paste a careers link, board is detected and checked]
    W --> F[(companies.json)]
    F --> L[7. Where to look<br/>searches and job boards from your profile]
    L --> DONE([Done: turn on the schedule on /automation])
    V -.->|import a different CV| I
```

| Step | What happens | Saved to |
| --- | --- | --- |
| 1. Import your CV | Upload a PDF or .docx (up to 10 MB), paste text, or start blank. A PDF is read by the Claude Code CLI itself, run in a temporary folder that holds only that file with only its Read tool allowed; a .docx is read on your Mac. Claude drafts contact, roles, skills, education and an achievements bank. Numbers the CV doesn't state are dropped; nothing is invented or rounded | `profile/profile.draft.json` |
| 2. Check your experience | You edit the draft against your CV and press *This is right: continue*. The import's warnings (unclear dates, removed metrics) are listed above the form | Draft, marked confirmed |
| 3. What you're looking for | Title keywords to include and exclude, locations, remote, must-haves, dealbreakers. Saving here validates the whole profile and, if it's valid, writes it and removes the draft | `profile/profile.json` |
| 4. Where you can work | Home country and target countries with how you'd work there (see [ABROAD.md](ABROAD.md)), or *skip* | Profile `mobility`, or `config/setup.json` (`mobilitySkipped`) |
| 5. Standard answers | Work authorization, notice period and similar. When home is India, the India answer fields come first (current and expected CTC, notice period, experience, relocation within India) | Profile `standardAnswers`, or `config/setup.json` (`answersDone`) |
| 6. Companies to watch | Paste a careers-page link or a board name; the app works out Greenhouse, Lever, Ashby, Workday or SmartRecruiters and checks that the board returns jobs. Workday and SmartRecruiters companies can take a country (for India, `IN`). Companies on other systems can't be watched; add their jobs one at a time on **Add a job** | `config/companies.json` (`companiesDone` in `config/setup.json` once you finish the step) |
| 7. Where to look | Shows the LinkedIn, Indeed and Naukri searches and the job boards your titles and countries call for. *Turn these on* adds the ones you don't have and changes none you already have; *Not now* skips. The search add-on can be installed here too | `config/search.json`, `config/boards.json` (`sourcesDone` in `config/setup.json`) |

What counts as "set up": a valid profile with no leftover example text, at least one achievement with text, title keywords, mobility set or skipped, at least one watch-list company, the sources step answered, and Claude Code reachable. Standard answers are optional. The same checklist is computed on every visit to `/setup`. Each save keeps the previous version as `<file>.bak`.

## 1. The whole loop

```mermaid
flowchart LR
    S([Every morning, at your chosen time]) --> A
    A[Job sources<br/>Greenhouse · Lever · Ashby · Workday · SmartRecruiters<br/>portal searches · job boards · pasted URL] -->|discover| B[Pre-filter<br/>free rules]
    B -->|pass| C[Score 1–5<br/>router: Claude Code or local]
    B -->|fail| X1[(filtered_out)]
    C --> T[Today's picks<br/>top 15 + notification]
    T --> D{{Gate 1<br/>you}}
    D -->|reject + reason| X2[(rejected)]
    D -->|snooze| X3[(snoozed)]
    D -->|approve, max 5 a day| E[Draft application<br/>CV track chosen]
    E -->|Tailor with Claude| F[Tailored CV, cover note, answers]
    F --> G[Claim check<br/>rules + Claude]
    G --> H{{Gate 2<br/>you}}
    H -->|edit| G
    H -->|approve| I[PDF rendered<br/>queued]
    I -->|extension polls| J[Fill form in your Chrome]
    J -->|unknown required field| H
    J -->|dry run or fill-only site| K[Prefilled: you click Submit]
    J -->|auto-submit site| L[Submitted]
    K -->|you mark it| L
    L -->|/status or you| M[Screen → Interview → Offer]
    X2 -.->|reasons| N[Learning loop]
    M -.->|outcomes| N
    N -.->|recent decisions| C
```

Who does what:

| Step | Automatic | You |
| --- | --- | --- |
| Discover, pre-filter, score, rank | Yes: every morning at the time set on `/automation` (once you turn the schedule on), plus the *Run the morning check now* button, the menu-bar item and `/daily` on demand | Nothing; read the notification |
| Gate 1 | — | On **Today's picks**: approve up to 5, reject (with a reason) or snooze |
| Tailor and check | Yes, when started | Click *Tailor with Claude* or run `/tailor` |
| Gate 2 | — | Fix flags, re-check, approve |
| Fill and submit | Yes (extension) | Keep Chrome open; click Submit on prefilled forms |
| Track | `/status` from Gmail | Confirm ambiguous cases; update stages |
| Learn | Feedback into scoring; `/weekly` | Act on the suggestions |

## 1a. The morning run (automatic)

Inside the app, a scheduler started with the server checks once a minute (and 15 seconds after start-up) whether the morning run is due: the schedule is on, the local time is at or past the chosen time, and no morning run has started today. Because it only asks "has it run today?", a Mac that was asleep or an app that was closed at the chosen time catches up as soon as the app is running again. A run that fails before it can record itself is not retried for 30 minutes.

```mermaid
sequenceDiagram
    participant S as In-app scheduler (checks every minute)
    participant R as Run state (progress)
    participant DB as SQLite
    participant N as Notification
    actor You
    S->>DB: schedule on, time reached, no run started today?
    S->>R: start the morning run in the background
    R->>DB: take the lock (skip if another run holds it)
    R->>R: discovering: watch list, close taken-down postings (§2.1)
    R->>R: portal searches (LinkedIn, Indeed, Naukri) and job boards, if configured (§2.1c, §2.1e)
    R->>R: sponsors: refresh registers older than a week (§2.1d)
    R->>R: scoring: up to 100 new jobs through the route (§2.2)
    R->>DB: ranking: Today's picks, write the morning_run record
    R->>DB: release the lock
    R->>N: "N picks today · X new · top: <job>"
    You->>N: click
    N-->>You: opens /today
    You->>R: Automation page shows live progress (polls /api/run/status)
```

The same run can be started by hand: the **Run the morning check now** button on `/automation` (also *Find new jobs only* and *Score waiting jobs only*), **Run morning check now** in the menu-bar icon, `npm run cli -- morning --notify`, or `/daily`. Only one run goes at a time; a second start is refused while one is active. The notification is shown by the Mac app natively (clicking it brings the window to the front and opens `/today`); on the terminal route it comes from terminal-notifier if installed, otherwise a plain macOS notification.

Errors (a board down, Claude logged out) appear on Today's picks and, in plain words, under *Last run* on `/automation`. Turning the schedule on or changing the time happens on `/automation` and is stored in the app's settings.

**Older schedule:** `./scripts/service-macos.sh schedule` installs a launchd job that runs the CLI instead (§12.3). With both on you would get two runs, so `/automation` shows a warning and a button to remove the old launchd job. The launchd route still works if you don't use the in-app schedule.

## 2. Daily discovery and scoring (on demand)

Started by `/daily` in Claude Code, `npm run daily`, or the Overview buttons (*Discover new postings*, then *Score pending jobs*).

```mermaid
sequenceDiagram
    actor You
    participant CC as Claude Code (/daily)
    participant CLI as npm run daily
    participant ATS as ATS public APIs
    participant JS as Portal search add-on (optional)
    participant DB as SQLite
    participant R as Scoring router
    participant E as Engine(s)

    You->>CC: /daily
    CC->>CLI: npm run cli -- health
    CC->>CLI: npm run daily -- 50
    loop each company in companies.json
        CLI->>ATS: GET postings
        alt fetch failed
            CLI->>DB: record source error (close nothing)
        else fetch succeeded
            ATS-->>CLI: postings
            CLI->>DB: insert new jobs + pre-filter verdict
            CLI->>DB: mark missing postings closed, returning ones reopened
        end
    end
    opt config/search.json exists
        loop each switched-on search, each site
            CLI->>JS: one search on one site
            JS-->>CLI: rows, or an error for that site
            CLI->>DB: duplicate check, insert + pre-filter
        end
    end
    CLI->>DB: read up to 50 jobs with status new, recent decisions
    loop each job, one at a time
        CLI->>R: score(job, profile, feedback)
        R->>E: primary (+ shadow in parallel)
        E-->>R: score or error
        opt primary failed and fallback set
            R->>E: fallback
        end
        R-->>CLI: final score + attempts
        CLI->>DB: scores rows, llm_calls rows, job → scored
    end
    CLI->>DB: list applications in progress on closed postings
    CLI-->>CC: summary (incl. taken-down postings)
    CC-->>You: 5-line summary + "open /shortlist"
```

### 2.1 Pre-filter decision

```mermaid
flowchart TD
    S[New posting] --> A{Title contains an<br/>excluded keyword?}
    A -->|yes| F1[filtered_out:<br/>title contains excluded keyword]
    A -->|no| B{Title contains an<br/>include keyword?}
    B -->|no| F2[filtered_out:<br/>title matches no target keyword]
    B -->|yes| C{Location blank, or matches<br/>your list, or remote and<br/>remote is OK?}
    C -->|no| F3[filtered_out:<br/>location outside your list]
    C -->|yes| P[new: waits for scoring]
```

Pasted URLs skip this and go straight to `new` ("added by you").

**Indian cities.** Indian city names and their spellings are one place (Bangalore is Bengaluru). "India" and "Pan India" fit any Indian place on your list. If you list specific Indian cities, a posting in another Indian city fails the location rule, and the reason says "location … is outside your list". If you list `india`, or no Indian city, every Indian city passes. This is a change from earlier versions, where every Indian city passed (PRD F38).

### 2.1a Closed postings

After each successful board fetch, stored postings from that board that are no longer listed get a "taken down" date, and they reopen if they come back. A taken-down posting disappears from the shortlist and is never scored. If an application is already in progress for it, the dashboard lists it in a red alert, the Applications list shows a **Posting closed** badge, the application page shows a banner, tailoring is skipped, Approve is blocked, and the extension won't pick it up. Only watch-list boards are checked. On Workday and SmartRecruiters, a read that was filtered by country or capped is checked one posting at a time before anything is marked taken down (§2.1f). For pasted or portal-search jobs, check the posting yourself.

### 2.1b Can you legally take it? (work authorization)

After scoring, a fixed rule decides from what the scorer read: eligible, risky (e.g. sponsorship not mentioned) or not eligible (e.g. remote for US residents only). Full table: [ABROAD §4](ABROAD.md#4-how-the-app-decides). Not-eligible jobs never reach Today's picks.

```mermaid
flowchart TD
    W[What the posting says:<br/>arrangement, countries, regions,<br/>sponsorship, relocation] --> R{Remote?}
    R -->|yes| H{Open to your<br/>home country?}
    H -->|yes| E1[✓ Remote from home]
    H -->|not stated| K1[! Risky]
    H -->|no| OV{Limited to a country where<br/>you have your own visa?}
    OV -->|yes| E2[✓ Relocate, own visa]
    OV -->|no| X1[✗ Not eligible]
    R -->|no| C{Where?}
    C -->|home country| E3[✓ Home]
    C -->|not stated| K2[! Risky]
    C -->|outside your targets| X2[✗ Not eligible]
    C -->|a target| M{Your mode there}
    M -->|own visa| E4[✓ Relocate, own visa]
    M -->|sponsored| S{Sponsorship?}
    S -->|offered| E5[✓ Relocate, visa sponsored]
    S -->|not mentioned| K3[! Risky]
    S -->|refused| X3[✗ Not eligible]
```

### 2.1c Job boards (abroad and remote)

With `config/boards.json` (written by the setup step *Where to look*, by **Turn these on** on **Sources**, or by `npm run cli -- sources init`), every morning also reads the boards listed there. See [ABROAD §5.2](ABROAD.md#52-job-boards).

| Board | Covers |
| --- | --- |
| Remotive, Himalayas, We Work Remotely, Remote OK | Remote jobs |
| MyCareersFuture | Singapore |
| Arbeitnow | Germany |

```mermaid
flowchart TD
    B[Board feed] --> M[Map to a posting:<br/>title, company, link, description,<br/>where candidates must be based]
    M --> C{Complete?<br/>title, company, link}
    C -->|no| X0[Dropped]
    C -->|yes| D{Same company + title<br/>already open from<br/>another source?}
    D -->|yes| X1[Skipped as duplicate]
    D -->|no| P{Pre-filter:<br/>title, location}
    P -->|fail| X2[Filtered out]
    P -->|pass| R{Remote limited to places<br/>you can't work from?<br/>e.g. USA only, Europe}
    R -->|yes| X3[Filtered out:<br/>no model call spent]
    R -->|no, or wording unknown| N[New → scored like any job]
```

Board jobs are fill-only: the extension fills the employer's form and you click Submit. Board results are search results, so a job missing from the next fetch isn't marked closed.

### 2.1d Sponsor registers

When a job is in a country where you need sponsorship and the posting doesn't mention it, the employer is looked up in that country's public register:

| Register | Employer found | Employer not found |
| --- | --- | --- |
| Netherlands: IND recognised sponsors | Becomes eligible ("…but Adyen is an IND recognised sponsor") | Stays risky with a warning to check the legal name |
| Ireland: DETE permits issued to companies | Becomes eligible, with the number of permits | Stays risky with a note |

A posting that refuses sponsorship always stays not eligible. Singapore, Australia and Germany have no register. The morning run refreshes the registers you need weekly, then re-checks every open scored job without model calls. You can also download them now or upload a file on `/sources`.

```mermaid
flowchart TD
    E[Eligibility rule says:<br/>! Risky, sponsored target,<br/>sponsorship not mentioned] --> G{Register synced<br/>for that country?}
    G -->|no| K[Unchanged]
    G -->|yes| F{Employer on it?<br/>name without legal form}
    F -->|yes| OK[✓ Eligible, with the evidence]
    F -->|no| W[! Still risky, with a note]
```

### 2.1e Portal searches (LinkedIn, Indeed, Naukri)

The saved searches are in `config/search.json` and are edited on **Job searches** (`/searches`). They run in the morning check, with **Run these searches now** on `/searches`, with `npm run cli -- jobspy`, and with `npm run daily`. Only switched-on searches run, in the order they are listed. Each site of a search is one separate call to the add-on, and the app waits 4 seconds before every call except the first.

```mermaid
flowchart TD
    S[Each switched-on search] --> T[Each of its sites, in turn]
    T --> P{First call of the run?}
    P -->|no| Z[Wait 4 seconds]
    P -->|yes| C
    Z --> C[Ask the add-on for this search on this site]
    C -->|error: rate limit, block or timeout| E[Error kept for this search and site]
    C -->|rows| M[Map each row: it needs a title, company and link]
    E --> T
    M --> D{Same company, title and city<br/>already stored and open?}
    D -->|yes| DUP[Duplicate: not stored again]
    D -->|no| K{This exact posting<br/>already stored?}
    K -->|yes| KN[Known: not stored again]
    K -->|no| F{Pre-filter: title and location}
    F -->|fails| FO[Stored as filtered out]
    F -->|passes| NEW[New: waits for scoring]
```

- The Job searches page and the run report show, for each search, postings found, new, duplicates, filtered out and any error per site. A failing site doesn't stop the other sites or searches.
- **Naukri** is asked by relevance, without the age limit on its side. The app asks for up to twice the results you want (between 20 and 60) and drops postings older than the search's **How recent** setting itself. The Python behind this step is not run by any test (see PRD F36).
- Jobs from these sites are never auto-submitted. The extension may pre-fill the form, and you click Submit.
- If the add-on is missing, the run says so once and the rest of the morning check continues.

### 2.1f Workday and SmartRecruiters reads

A company on Workday or SmartRecruiters is read from the site's own list. The listing shows title and location; a description costs one more request per posting, so only postings that are new and pass the pre-filter get one.

| Limit | Workday | SmartRecruiters |
| --- | --- | --- |
| Postings per listing page | 20 | 100 |
| Listing pages read at most | 25 (up to 500 postings) | 10 (up to 1,000 postings) |
| Descriptions fetched per company per run | 40 | 40 |
| Pause between requests to one company | 300 ms | 300 ms |
| Descriptions stop after this many failed requests | 3 | 3 |

A posting over the description limit waits for the next run. A company with a country set on its entry (for example `IN`) is read with the site's country filter, or, for Workday sites without one, by keeping the postings whose location names that country.

A read that was filtered by country or capped doesn't show every open posting, so the app doesn't close a missing posting on that alone:

```mermaid
flowchart TD
    R[Read of one company's board] --> C{Complete read?<br/>every page, no country filter,<br/>and the count matches}
    C -->|yes| CL[Missing open postings are closed, as for Greenhouse]
    C -->|no| V[Check up to 10 open postings that the read did not list and that passed the pre-filter]
    V --> Q{The site says it is gone?<br/>Workday or SmartRecruiters answers 404,<br/>or SmartRecruiters says inactive}
    Q -->|yes| X[Taken down]
    Q -->|still there, or the check fails| O[Stays open]
```

A posting that comes back later reopens, as for every board.

### 2.2 Router decision for one job

```mermaid
flowchart TD
    J[Job to score] --> P[Primary engine]
    J -->|shadow set and ≠ primary| SH[Shadow engine, in parallel]
    P --> CAP1{Engine is Claude Code<br/>and daily cap reached?}
    CAP1 -->|yes| PF[Primary failed: cap]
    CAP1 -->|no| CALL[Call engine]
    CALL -->|valid JSON score| OK[Use primary score]
    CALL -->|offline / usage limit / bad output| PF
    PF --> FB{Fallback set and ≠ primary?}
    FB -->|no| NONE[No score: job stays new,<br/>retried next run]
    FB -->|yes| REUSE{Shadow is the same engine<br/>and succeeded?}
    REUSE -->|yes| USEH[Use the shadow's answer<br/>no second call]
    REUSE -->|no| CALL2[Call fallback<br/>same cap check] -->|ok| USEF[Use fallback score]
    CALL2 -->|fails| NONE
    SH --> REC[Recorded for comparison only]
```

Every attempt (including failures and shadows) becomes a `scores` row; every real call becomes an `llm_calls` row.

## 3. Gate 1: the shortlist

Screen: `/shortlist` (default shows scores 3 and up; links for 1+, 3+, 4+).

```mermaid
flowchart LR
    C[Scored job card] -->|Approve| A[job: approved<br/>application: drafting<br/>dry run = default]
    C -->|Snooze| S[job: snoozed<br/>hidden from shortlist]
    C -->|Reject + optional reason| R[job: rejected<br/>reason feeds scoring]
    C -->|Open posting| O[New tab]
    C -->|Title link| D["/jobs/[id]: every scoring attempt + JD"]
```

After any decision the page reloads, and the job leaves the list. (In the working tree, not yet committed: **How?** beside Approve opens a channel choice and a note; if you do not open it, the application is cold. A line on the card says "You know N people here: ask for an introduction before applying cold", or that an ask is still waiting for an answer. It never blocks approval.) Each card shows the posting's age, the interview chance (with its reason) and, when you have contacts at the company, a "N people you know here" badge (§11.13). A banner above the list names postings that were skipped only because their titles matched none of your keywords (with counts and a link to your keywords).

## 4. Tailoring and claim checks

Started by **Tailor with Claude** on `/applications/[id]` (stage `drafting`), `npm run cli -- tailor <id|drafts>`, or `/tailor`.

```mermaid
sequenceDiagram
    actor You
    participant UI as Application page
    participant A as applications.ts
    participant GH as Greenhouse API
    participant CC as Claude Code CLI
    participant DB as SQLite

    You->>UI: Tailor with Claude
    UI->>A: tailorApplication(id)
    A->>DB: Claude Code calls today + 2 ≤ cap?
    alt over cap
        A-->>UI: error "daily Claude Code cap would be exceeded"
    end
    opt job is Greenhouse
        A->>GH: GET job questions
        GH-->>A: custom questions (standard fields dropped)
    end
    A->>CC: tailor (opus): job + profile + questions + schema
    alt fails or invalid JSON
        A->>DB: error saved, stage stays drafting
        A-->>UI: "Tailoring failed: …"
    end
    CC-->>A: headline, summary, impact lines, role titles, bullets with IDs, skills, cover note, outreach message, answers
    A->>A: keep only allowed titles, valid impact lines, per-role bullet caps
    A->>DB: save draft (answers aligned to questions)
    A->>A: rule check
    A->>CC: claim check (sonnet): each claim vs its sources
    alt check can't run
        A->>A: add blocking flag "Claude's claim check didn't run"
    end
    A->>DB: flags, check_status, keyword report
    A->>DB: stage → review
    A-->>UI: "Tailored and checked. Review it below."
```

The posting is sent to the model fenced in `<job_posting>` tags as untrusted text. The rule check and the Claude check cover impact lines, role titles and the outreach message as well as bullets and answers; the outreach message is checked against the posting for what it says about the employer.

## 5. Gate 2: review and approve

Screen: `/applications/[id]`.

```mermaid
flowchart TD
    R[Review page] --> E{Any red-bordered fields?}
    E -->|yes| FIX[Edit the text<br/>or empty a bullet to delete it]
    FIX --> SC[Save and re-check claims]
    SC --> E
    E -->|no| B{Approval blockers?}
    B -->|check stale or pending| SC
    B -->|daily cap reached| WAIT[Wait until tomorrow<br/>or raise the cap in Settings]
    B -->|company limit| SKIP[Apply anyway with a reason,<br/>set the channel, or skip]
    B -->|none| AP[Approve application]
    AP --> PDF[Render PDF to data/cv/application-ID.pdf]
    PDF --> Q[stage: approved<br/>queued for the extension]
```

Approval blockers, in the order shown:

1. "The posting was taken down on DATE: it's no longer accepting applications." (closed posting)
2. "Not tailored yet."
3. "Run the claim check on the current text." (check `pending` or `stale`)
4. "N flagged claim(s) to fix." (any error flag)
5. "Daily cap reached: N applications today." (Gate 2 **approvals** since local midnight, excluding this one; the cap counts approvals, not submissions)
6. "You already have N active application(s) at <company> (<titles>); the limit is M. A referral or a recruiter conversation lifts it, or you can apply anyway with a reason." (the per-company limit: other applications at the same company that are approved, pre-filled, submitted, at a recruiter screen or at an interview; only for a cold application with no override)
7. "You applied to <company> (<title>) within the last N days." (only when the optional cooldown in Settings is on, which it is not by default)

**Stage rules.** Editing, saving edits and re-tailoring are allowed only while the application is drafting, in review or needs input. Approval is allowed only from review or needs input; from any other stage the button is replaced by "It is already at the <stage> stage." A browser tab left open on an older version therefore cannot re-queue a sent application or change a queued draft: send it back to review first. If you edit while a claim check is running, the check's result is thrown away and the draft stays *stale*, with the message "The draft changed during the check: re-check it." If you edit (or approve twice) while the PDF is being made, that approval stops: "The draft changed while the PDF was being made. Review it and approve again."

**Channel and "apply anyway".** The side panel's **How it came about** sets the channel (cold, referral, recruiter approached me, agency, messaged the hiring manager) with an optional note. Any channel but cold skips the per-company limit. For a cold application at the limit, **Apply anyway because** + a reason of at least 5 characters lifts the limit for this application; the reason is kept in its history. If you asked someone at the same company for an introduction and have not had an answer, a warning, **An introduction is pending**, links to the ask: a referred application is read first, so consider waiting.

**Save edits** stores changes without checking (status `stale`, Approve stays blocked). **Dry run** checkbox + **Save** toggles whether the extension may click Submit.

## 6. Application stage state machine

```mermaid
stateDiagram-v2
    [*] --> drafting: Gate 1 approve
    drafting --> review: tailoring succeeded
    drafting --> drafting: tailoring failed (error shown)
    review --> review: edit / re-check
    review --> approved: Gate 2 approve
    needs_input --> approved: answer, re-check, approve
    approved --> submitted: extension saw confirmation
    approved --> prefilled: dry run or fill-only site
    approved --> needs_input: unknown required fields
    approved --> failed: no confirmation / error
    prefilled --> submitted: you mark Submitted
    failed --> review: Send back to review
    prefilled --> review: Send back to review
    approved --> review: Send back to review
    submitted --> screen
    submitted --> interview
    screen --> interview
    interview --> offer
    submitted --> rejected
    screen --> rejected
    interview --> rejected
    submitted --> no_response: no reply after 21 days (morning run)
    no_response --> screen: late reply
    no_response --> rejected: late rejection
    offer --> [*]
    rejected --> [*]
    review --> withdrawn
    submitted --> withdrawn
    withdrawn --> [*]
```

Manual moves (any stage → `submitted`, `screen`, `interview`, `offer`, `rejected`, `no_response`, `withdrawn`) are allowed from the page's **Move to** box, the CLI and `/status`. The funnel uses the furthest stage ever reached, so `interview → rejected` still counts as an interview.

## 7. The Chrome extension

Runs in your Chrome. Every 2 minutes (when enabled), or on **Run now** in the popup:

```mermaid
flowchart TD
    T[Alarm or Run now] --> B{Busy, disabled,<br/>or no token?}
    B -->|yes| STOP[Skip]
    B -->|no| Q[GET /api/extension/queue<br/>with token]
    Q -->|401| LOG1[Log: wrong token]
    Q -->|empty| IDLE[Nothing to do]
    Q -->|items| ONE[Take the oldest one only]
    ONE --> OPEN[Open the form in a new tab<br/>Lever: +/apply · Ashby: +/application]
    OPEN --> LOAD[Wait for load, max 45 s, then 2.5 s]
    LOAD --> CV[Download the PDF via the API]
    CV --> FILL[Inject filler and fill:<br/>profile fields · resume · cover note · answers]
    FILL --> U{Required fields<br/>still empty?}
    U -->|yes| NI[Report needs_input<br/>with the field labels]
    U -->|no| AS{Auto-submit allowed?<br/>dry run off AND<br/>Greenhouse/Lever/Ashby}
    AS -->|no| PRE[Report prefilled<br/>you click Submit]
    AS -->|yes| CLICK[Wait 0.6–1.5 s, click Submit]
    CLICK -->|no button| F1[Report failed]
    CLICK --> CONF[Check every 2 s for 30 s<br/>for a confirmation]
    CONF -->|found| SUB[Report submitted<br/>with confirmation text]
    CONF -->|not found| F2[Report failed<br/>with any page errors]
```

How the filler decides each field:

| Field | How it's matched | What it fills |
| --- | --- | --- |
| Text field already filled | — | Left alone |
| First/last/full name, email, phone, LinkedIn, GitHub, website, location | Label patterns | Profile contact fields |
| File input labelled resume/CV (not cover letter) | Label pattern | The tailored PDF, named `First_Last_CV.pdf` |
| Text field labelled cover letter | Label pattern | The cover note |
| Any other text field | Best answer by similarity ≥ 0.6 | Approved answer or standard answer |
| Select | Best answer, then best option ≥ 0.6 | That option |
| Radio group | Best answer, then best option label ≥ 0.6 | Clicks that option |
| Single checkbox | Best answer; ticked only if it starts with yes/agree/accept/confirm/true | Ticks it |
| Checkbox group | Answer split on `,` or `;`; each part matched to an option | Ticks those |
| Anything else required and still empty | — | Reported as unknown → needs_input |

Similarity: 1 for identical normalised text, 0.9 when one contains the other, otherwise shared words ÷ all words.

## 8. Unknown fields round trip

```mermaid
sequenceDiagram
    participant X as Extension
    participant API as Local app API
    participant DB as SQLite
    actor You
    X->>API: POST result {outcome: needs_input, unknownFields}
    API->>DB: merge questions, add empty answers,<br/>check → stale, approved_at → null,<br/>stage → needs_input
    You->>DB: (on the page) answer, Save and re-check, Approve
    DB-->>X: back in the queue on the next poll
```

## 9. Status sync with Gmail (`/status`)

```mermaid
flowchart TD
    S[/status in Claude Code/] --> L[npm run cli -- apps submitted screen interview prefilled --json]
    L --> G[Search Gmail per company since its submission date<br/>Gmail connector, read-only]
    G --> C{Classify each thread}
    C -->|auto acknowledgement| A1[No change<br/>prefilled → submitted]
    C -->|screen invite| A2[set-status id screen]
    C -->|interview invite| A3[set-status id interview]
    C -->|offer| A4[set-status id offer]
    C -->|rejection| A5[set-status id rejected]
    C -->|unclear| A6[Listed for you; unchanged]
    A2 & A3 & A4 & A5 --> E[Each with one-line evidence: sender, date]
```

Never sends, replies to, labels or deletes mail; never moves an application backwards; stops if the Gmail connector isn't available.

## 10. Learning loop

```mermaid
flowchart LR
    D[Your Gate 1 decisions] --> F[Last 5 approved +<br/>last 8 rejected with reasons]
    F --> P[Added to every scoring prompt]
    P --> S[Scores shift toward your taste]
    S --> D
    O[Outcomes: interviews, rejections] --> W[/weekly review/]
    I[/insights page/] --> W
    W --> CH[Up to 3 suggested changes:<br/>keywords, dealbreakers, watch list, route]
```

## 11. Screen reference

Every page, what it shows, and what each control does. All pages share a sidebar (on a phone, a bottom tab bar with Today, Applications, Shortlist and Pipeline, and the rest under More). Pages are grouped:

| Group | Pages |
| --- | --- |
| Daily | Today, Applications, Pipeline |
| Find jobs | Shortlist, Add a job, Job searches, Sources, Companies |
| You | Master CV, Profile, People you know, Get found by recruiters, Setup guide |
| System | Automation, Engines, Claude vs local, Settings, Overview |

Today (`/today`) is the home page; the Mac app opens on it. The old "Dashboard" is now called Overview and sits under System.

### 11.0 Today (`/today`), the home page

| Element | Shows / does |
| --- | --- |
| Header | A greeting with your first name (from your profile), how many things are waiting on you and how many jobs there are to decide on |
| **Waiting on you** | Up to six things, most urgent first, each with how long it has waited, what to do next and one button: applications to finish, answer, fix, review or tailor; postings that were taken down; follow-ups due a week after applying (with a "Last chance" three days before No response); introductions to chase; a Naukri or LinkedIn profile not updated for four weeks. Worked out in `src/lib/agenda.ts` |
| **Waiting on them** | Applications at offer, interview, recruiter screen, submitted or queued for the extension, furthest along first |
| **Your master CV** | How many points it has, how many lack a number, jobs scored against an older version, and one requirement a good match asked for that the CV doesn't show |
| **Found a job yourself?** | Paste a link; it opens Add a job with the address filled in |
| **Jobs to decide on** | The picks, the minimum score, how many more applications you can send today (counts final approvals at Gate 2, so approving a pick here doesn't use one up), and jobs left out because you couldn't legally take them |
| Last checked | Day and time of the last morning run, new postings, jobs scored, postings taken down, first problem if any, and **Check for new jobs** |
| All / home country / Remote / Abroad | Filters the picks by where they would have you work (`?where=home`, `remote`, `abroad`, `unknown`); shown when there is more than one kind |
| Pick card | Score, title → job detail, company, location, posting age ("Posted 2 days ago", with ": may be filled" past 30 days), **New today**, eligibility, people you know here, **CV: <track>**, how many requirements your CV meets, interview chance, the two strongest reasons and the first red flag; the rest is under **N more points** |
| **Approve** / **Snooze** / reason + **Reject** / Open posting | Same as the shortlist; an approved job leaves the list and its application uses the shown CV track |

### 11.1 Overview (`/`, formerly Dashboard)

| Element | Shows / does |
| --- | --- |
| Example-profile warning | Shown while `profile/profile.json` doesn't exist (under `JOB_HOME` for the Mac app); links to the Setup guide and Profile |
| Closed-posting alert | Red box listing applications in progress whose posting was taken down, with links |
| Stat cards | Waiting to be scored · Scored, awaiting Gate 1 · Applications needing you (drafting, review, needs_input, prefilled, failed) · Rejected · Filtered out by rules · Taken down before you decided |
| Active route card | Preset name (or "Custom route"), primary/fallback/shadow, Claude Code calls today vs cap, *Change* link to `/engines` |
| **Discover new postings** | Runs watch-list discovery (blocks the page until done; `/automation` runs the same steps in the background with progress); message: "Found N new postings, N passed the pre-filter[, N source errors]. [N posting(s) were taken down[, N came back].] [N application(s) in progress are for closed postings: check Applications.]" |
| Number box + **Score pending jobs** | Scores 1–100 jobs (default 10); message: "Scored N, failed N." |

### 11.2 Shortlist (`/shortlist?min=1|3|4`)

| Element | Shows / does |
| --- | --- |
| Filter links | Minimum score 1+, 3+ (default), 4+ |
| Job card | Score (coloured), title → job detail, company · location · source · posting age, people-you-know badge, deciding engine badge, shadow score if any, interview chance, reasons, red flags |
| Skipped-titles banner | Appears when postings were skipped only for matching none of your keywords: their titles with counts, and a link to Profile to add keywords |
| **Approve** | Gate 1 approve → draft application |
| **Snooze** | Hides the job for a week, then it returns to the shortlist |
| Reason box + **Reject** | Rejects; the reason teaches the scorer |
| Open posting | Opens the job URL |

### 11.3 Job detail (`/jobs/[id]`)

Score, engine, status, posting age, people-you-know badge, reject reason, pre-filter reason, and the taken-down date if the posting closed; a table of **every scoring attempt** (engine and model, role, score or "failed", reasons/red flags or error, interview chance, time); the full job description.

### 11.4 Applications (`/applications`)

Groups: **Needs you** (drafting, review, needs_input, prefilled, failed) · **With the extension** (approved) · **In process** (submitted, screen, interview, offer) · **Closed** (rejected, withdrawn). Each row: title → application page, company and source, fit score, stage (with "dry run" when queued in dry-run mode, and a red **Posting closed** badge when the posting was taken down), **channel** (with its note), check status and "flagged", last update. A submitted application with no reply after 7 days shows **Draft a follow-up**; once drafted it shows "Followed up on <date>" and the message to copy. A footer counts every stage.

### 11.5 Application, Gate 2 (`/applications/[id]`)

| Area | Element | Does |
| --- | --- | --- |
| Header | Stage badge, fit score, claim check status, Dry run badge, closed-posting banner, error box | Status at a glance |
| Drafting only | **Tailor with Claude** | Runs §4 (15 s – 3 min) |
| Tailored CV form | **Top of the CV**: headline, summary (one line) | Editable; flags shown under each. The years of experience are added beside the headline when the CV is printed and are not editable here |
| | **Selected impact** | Up to three lines, each with its source achievement; clear a line to remove it. If none of your achievements has a metric, a note says so and links to your profile; nothing is made up. Drafts made before the block existed say "Re-tailor to get one" |
| | **Title shown on this CV** (only for a role that has a market title) | Choose the company title or the market title; nothing else is possible. When the market title is shown, the CV also names the company title |
| | Bullets per profile role | Editable textareas; source achievements printed underneath ("From [a1] …"); red/amber border when flagged; a note when an achievement used has no number ("Adding a real number to a2 would strengthen this, if you have one") |
| | **Message to a recruiter or hiring manager** | The three-sentence outreach message and the one-line follow-up, each with a **Copy** button (copies the saved text, so save edits first). The app never sends them |
| | Skills (comma separated) | Editable; warnings for skills not in your profile |
| | Cover note | Editable |
| | Application questions | One field per question; `*` = required; sources listed. Under an expected-pay question a note says one fixed number on every form costs room to negotiate |
| | **Save edits** | Saves; check becomes stale |
| | **Save and re-check claims** | Saves and re-runs both checks; message "Check passed." or "N claim(s) still need fixing." |
| Header | **CV: <track>** badge | Which CV the application is tailored from |
| Header | **Conventions: <country>** badge | The destination's CV conventions; hover shows spelling, date style, page budget and the work-rights line. Convention warnings (spelling, length, missing languages) appear as amber flags under the field, and never block approval |
| Side panel | CV track select + **Change track**; **Re-tailor with Claude** | Switch track (drafting, review, needs_input), then re-tailor to apply it; re-tailoring replaces the draft and your edits |
| Side panel | Approve to submit | Blockers list, or **Approve application** → PDF + queue; message "Approved. The extension will pick it up on its next poll." |
| | Dry run checkbox + **Save** | Lets the extension click Submit (off) or not (on) |
| | Preview CV | Opens the HTML the PDF is rendered from |
| | Blocking flags box | Count plus flags not tied to a field (e.g. the check failing to run) |
| | Terms from the posting your CV doesn't use | The missing terms, with the percentage used in small print; add one only if an achievement supports it, in a bullet |
| Side panel | **How it came about** | Channel select and note, **Save channel**; the **Company limit** warning and **Apply anyway** form when the limit blocks approval; **I submitted this myself** (channel, then **Mark as submitted**); **Draft a follow-up** (after 7 days with no reply) or the saved follow-up to copy |
| Top of page | **An introduction is pending** warning | When you asked someone at this company for an introduction and have no answer yet; links to that company's asks |
| | **Send back to review** | Shown for approved, prefilled, failed, submitted; clears approval |
| | Move to + note + **Update stage** | Manual stage change |
| | History | Dated notes |

### 11.6 CV preview (`/applications/[id]/cv`)

The exact HTML the PDF is rendered from: name; headline with years of experience; contact line (with your notice period when you turned that on); a one-line summary; **Selected impact**; Experience (roles in profile order with dates; the title is the company title or your market title, with "(company title: …)" when they differ); Skills; Education (under the summary instead, if you chose that in the profile). Single column, no tables or images, A4.

### 11.7 Pipeline (`/insights`, labelled "Pipeline")

| Element | Shows / does |
| --- | --- |
| Lead | What a qualified conversation is (a recruiter screen call, the step your CV controls), and the median days employers take to reply |
| Tiles | Applied · Active · **Qualified conversations** (this week, rate, and a count per channel) · Replies · Interviews · Applied per interview · Offers · Rejected (by employer) · No response (after N days) · Withdrawn. A rate appears only on 30 or more applications; otherwise the tile shows "N of M · too few to read". Under 100 applications a rate is marked "early read". A note under the tiles states the 100 and 30 rules and the typical 2 to 6 in 100 for cold applications |
| Weekly cohorts | Applications by the week they were submitted: applied, replies, recruiter screens, interviews, screen rate, and *Still maturing* for a cohort under 21 days old |
| Recruiters who contacted you | A number you enter for this week (0 to 999) and **Save**; the last 8 weeks and the last-4-weeks total |
| Applications per week | 12-week bar chart; hover a bar for applied, responses and interviews that week; "Show as a table" for all three per week |
| Waiting for a reply | Submitted ≥ 7 days with no reply, oldest first, with channel; a note when it will be marked No response; **Draft a follow-up** (or the date and the message to copy); inline stage select + **Update** |
| What converts | Tables by country (or "Remote from home"), CV track, source, fit score and **channel**: applied, replies, recruiter screens, interviews, screen rate, applied per interview (same 30-application rule) |
| Where rejections happen | Rejected applications by the furthest stage reached: after applying (no call: CV or match), after a recruiter screen (the pitch), after an interview |
| Funnel | Discovered → Offer as bars |
| Does the score predict your decision? | Gate 1 approval rate, edits per application, approval rate by fit score |
| Why you reject jobs | Top Gate 1 reject reasons |
| Claude Code usage | Calls by purpose |

### 11.8 Engines (`/engines`)

Engine status cards (ready or not, model, detail, Claude Code calls today vs cap); preset cards B, C and C-trial with **Use this route** or *Active*; a custom route form (primary, fallback, shadow, daily cap) with **Save route**.

### 11.9 Claude vs local (`/compare`)

Verdict sentence and promotion rule; stat cards (pairs, same score, within one point, mean gap, good jobs local would hide, your approvals local scored low); engine reliability table (calls, errors, average time).

### 11.10 Add a job (`/jobs/new`)

Posting URL, title, company, location, description → **Add job**. The source is detected from the URL. Messages: "Added …", "You've already added that job.", "URL, title and company are required.", "That URL doesn't look valid."

### 11.10a Sources (`/sources`)

- **Visa-sponsor registers:** one row per register with its link, the number of employers, the last update and **Download now**. Below that, an upload form (register, file, "replace even if much shorter", **Upload**) for when a download fails.
- **Look up an employer** (shown once a register is synced): search by name. Shows matches with the register's details (KvK number, permits).
- **Your watch list:** each company checked against each synced register ("✓", the matched name for a partial match, or "not found").
- **Open jobs that need sponsorship:** scored jobs in a register country, with their eligibility reason.
- **Job boards:** the configured boards with what each covers, and **Read boards now**. Each board can be paused or turned back on. Searches and boards your profile calls for but you don't have are listed with **Turn these on**.
- **Messages:**
  - "nl-ind: N employers. M job(s) changed eligibility."
  - "Kept the old list: …"
  - "Couldn't download it (…). Download the file from the register's page and upload it below."
  - "Boards: N postings, … already found elsewhere."

### 11.10b Job searches (`/searches`)

- **Search add-on:** the state in words ("Installed (python-jobspy 1.4.1).", "Not installed yet.", "Python 3.9 is too old (3.10 or newer is needed).", "Python was not found on this Mac.") with the Python found and its version. **Install the add-on**, or **Reinstall the add-on** when it's already ready. If no Python 3.10 or newer is on the Mac, the page says so and shows how to get one instead of the button.
- **Your searches:** one card per saved search, with its title, place, sites, results per site and how recent. Open a card to change any of them, to switch it off with *Include in runs*, to **Save changes**, **Pause** or **Turn on**, or **Remove**. A paused search stays in the file.
- **Suggest searches from my profile:** adds the searches the profile implies (your first title keyword, in your home country's cities or country and in each target country, plus a remote search where you are open to it) and skips any already listed. Nothing is run.
- **Add a search:** the same fields as a card, then **Add search**. Sites are LinkedIn, Indeed and Naukri (checkboxes). The place is a list of Indian cities, **India**, **Remote**, or any city or country typed in *Somewhere else*, which wins over the list.
- **Run now:** runs the switched-on searches in the background, with live progress and a result line per search: found, new, duplicates, filtered out, and any error per site. Disabled until the add-on is installed and one search is on.
- **Messages:** "Added … from your profile", "Everything suggested from your profile is already in the list.", "Pick at least one site to search.", "How many results must be between 1 and 50.", "That search is no longer in the list. Reload the page."

### 11.11 Settings (`/settings`)

Profile status (a problem, example in use, or "N achievements in the bank") with an *Edit profile* link; **Your CVs**: links to the master CV (`/cv/master`) and each track's CV (`/cv/<track id>`), with the title keywords that route jobs to each, plus "Preview the master CV as sent to: <each target>" (`/cv/master?country=<code>`, with that country's conventions and work-rights line); **Guardrails and daily picks**: applications per day, active applications per company, optional cooldown days (off by default), dry-run default, jobs in Today's picks, lowest fit score in Today's picks, days before "No response", with **Save**; **Chrome extension**: setup steps, app address, token, **Create a new token**. The morning schedule is not here; it is on `/automation`.

### 11.11a Setup guide (`/setup`)

The wizard in §0. A numbered list of the seven steps and Done (finished, current and locked steps are marked; finished ones can be reopened) and the current step's form. `?step=<name>` opens a step directly. The import step shows whether Claude Code was found and signed in; the upload accepts a PDF, .docx, .txt or .md file up to 10 MB, or pasted text, and there is a *start blank* option. The Companies step is the same watch-list editor as `/companies`. The last step says what is still missing, if anything.

### 11.11b Profile (`/profile`)

The editor for what the app knows about you, in seven sections: About you, Roles and achievements, Skills and education, Standard answers, What you're looking for, CV tracks, Where you can work (`?tab=` opens one). Each section saves on its own and the whole profile is validated first; a problem is reported in words next to the field ("Achievement a7 › Role: …") and nothing is written. Removing an achievement also removes it from any CV track that led with it, and says so. Links to the master and track CV previews are at the top. With no profile yet, the page points to the Setup guide. If the saved file can't be read, the page shows why, the file's path, and that the version before the last save is next to it as `profile.json.bak`.

### 11.11c Companies (`/companies`)

Your watch list: the companies whose public job boards are read every morning. Add one by pasting a careers-page link (or a Greenhouse, Lever, Ashby, Workday or SmartRecruiters link or board name). For Workday and SmartRecruiters you can also set a country. The app detects the system and board, offers a name, and **checks the board** (it must return jobs) before saving; a board that doesn't answer is refused unless you choose *Add anyway*. Rename or remove companies in place. Until you add one, discovery uses the three example companies that ship with the app. A saved file that can't be read is reported, and adding a company replaces it (the old file is kept as `companies.json.bak`).

### 11.11d Automation (`/automation`)

| Section | Shows / does |
| --- | --- |
| Schedule | A checkbox *Run the morning check automatically*, the time, **Save**, and the next run time (or "Off"). If an older launchd schedule is installed, a warning and **Remove the old schedule** |
| Last run | When it ran, the notification text, new jobs found and scored, and a plain-words list of what went wrong (or "No problems") |
| Run now | **Run the morning check now**, **Find new jobs only**, **Score waiting jobs only**; live progress (phase, jobs scored so far, errors) while a run is active. Only one at a time |
| Health | Claude (where it was found and whether it's signed in), local model (optional), notifications (with **Send test notification**), the job-search add-on for LinkedIn, Indeed and Naukri searches (optional) |
| Chrome extension | The app address and token for the extension popup, with copy buttons |

### 11.13 People you know (`/network`)

| Element | Shows / does |
| --- | --- |
| Follow up today | Asks marked *asked* whose follow-up date (four days after asking) has come, with a nudge to send a short reminder |
| Your asks | Every introduction request: person, role, status (drafted, asked, replied, referred, declined, no reply), the message with its checks, follow-up date and notes. Statuses move forward only: drafted to asked; asked to replied, referred, declined or no reply; replied to referred, declined or no reply; no reply back to asked, replied or referred. *Referred* and *declined* are final. Marking *referred* sets the application's channel to Referral when an application for that job exists |
| Your contacts | Search by name or company; per person, "how you know them" and notes (the only source for any claim about the relationship), and a draft button for a role |
| Draft | Enter the role (title, company, link); one Claude call writes 60 to 100 words. Errors (an invented number or shared history) are shown and block copying until you edit; editing re-runs the checks. The app never sends it |
| Add people | Upload LinkedIn's `Connections.csv` (people with the same profile link, or the same name and company, are updated, not duplicated; your notes are kept), or add one person by hand |
| `?company=<name>` | Only that company's contacts and asks (the link from the "people you know here" badge) |

### 11.14 Get found by recruiters (`/get-found`)

| Element | Shows / does |
| --- | --- |
| Update reminder | A warning when 28 days have passed since the last recorded update of Naukri or LinkedIn |
| **Generate** | One Claude call writes three LinkedIn headlines, an About summary, a skills list, a Naukri resume headline and bullets for your current role, from the achievements bank only. Skills are chosen from your own list; any suggested skill that is not in it is left out and named in a warning with a link to edit your skills. Each line shows its source and its checks |
| Checklist | Eight things recruiters filter on, each with why it matters and a tick |
| Profile freshness | Record "I updated Naukri" or "I updated LinkedIn" with a date; shows the last update, days since, and when the next is due |

### 11.12 Extension popup

App address, token, "Process approved applications every 2 minutes" checkbox, **Save**, **Check connection** ("Connected. N application(s) waiting." / "Wrong token" / "Can't reach the app"), **Run now**, and Recent activity (last 20 results).

## 12. Commands

### 12.1 Claude Code commands (type in Claude Code inside the repo)

| Command | Steps |
| --- | --- |
| `/setup` | The terminal route's guided setup: install, profile from your CV, sources, watch list, service, extension. The in-app Setup guide (§0) does the profile and watch-list parts without Claude Code in a terminal |
| `/daily [limit]` | `health` → `npm run daily -- <limit or 50>` → 5-line summary → points you to `/shortlist`. Never decides Gate 1. |
| `/tailor` | `npm run cli -- tailor drafts` → one line per application (flags, coverage) → points you to `/applications`. Never approves. |
| `/status` | §9 |
| `/weekly` | `insights --json` + `apps --json` → under-15-line review → up to 3 evidence-backed changes. Doesn't edit files. |

### 12.2 CLI (`npm run cli -- <command>`)

| Command | Does |
| --- | --- |
| `morning [limit] [--notify]` | The scheduled run: discover, score up to `limit` (default 100), rank picks, record the run, notify |
| `picks [--json]` | Today's picks in the terminal |
| `daily [limit]` | Discover (watch list, plus portal searches and job boards if configured), pre-filter, score up to `limit` (default 50) |
| `score [limit]` | Score already-discovered jobs |
| `tailor [id\|drafts]` | Tailor one application, or every draft |
| `apps [stage...] [--json]` | List applications, optionally by stage |
| `set-status <id> <stage> [note]` | Manual stage change (submitted, screen, interview, offer, rejected, withdrawn) |
| `insights [--json]` | Funnel and metrics, plus comparison and route |
| `jobspy` | Run the switched-on portal searches (LinkedIn, Indeed, Naukri) only |
| `jobspy status` | Show the add-on's state: Python found and its version, python-jobspy installed and whether it is the tested version |
| `jobspy install` | Build the add-on's Python environment and install the pinned python-jobspy 1.4.1 (replaces an existing environment) |
| `boards` | Job-board discovery only (needs `config/boards.json`) |
| `sources init [--force]` | Write `config/boards.json` and `config/search.json` from your mobility targets; never overwrites without `--force` |
| `sources check` | Fetch every board and register once and report count, a sample and empty fields; saves nothing |
| `sponsors status` | Each register's size and last update, and which ones your targets need |
| `sponsors sync [register] [--force]` | Download the registers your sponsored targets need (or one by ID), then re-check eligibility |
| `sponsors import <register> <file> [--force]` | Load a register file you downloaded (.csv, .xlsx, saved .html), then re-check eligibility |
| `sponsors find <company>` | Is this employer on a register? Shows the match and similar names |
| `route [B\|C\|C-trial]` | Show or switch the scoring route |
| `health` | Check both engines |
| `compare` | Claude-vs-local agreement and engine stats |
| `demo` | Load 5 sample postings (no network) |

### 12.3 Schedule through launchd (`./scripts/service-macos.sh …`, macOS; optional, older route)

The in-app schedule on `/automation` replaces this. Use this only if you run the app from a terminal and want the morning run to happen with the app closed, and don't turn on the in-app schedule as well.

| Command | Does |
| --- | --- |
| `schedule [HH:MM]` | Run the morning job daily at that time (default 07:30); re-run to change the time |
| `unschedule` | Stop the morning job |
| `run-now` | Run the morning job immediately |
| `morning-logs` | Follow the morning job's log |
| `status` | App service status, plus the scheduled time |

## 13. Edge cases and what happens

| Situation | Behaviour |
| --- | --- |
| A company's board is down or misnamed | Recorded as a source error; other companies continue |
| Claude Code not installed or not logged in | Engine shows "Not ready"; Claude scoring attempts fail; fallback runs if set |
| Pro usage limit hit mid-run | That call fails as "unavailable"; fallback runs; tailoring shows the error |
| Daily Claude Code cap reached | Scoring: Claude attempts blocked without calling; tailoring refuses up front; checks add a blocking flag |
| Ollama not running (Scenario C) | Local attempts fail in milliseconds; Claude fallback scores |
| Model returns malformed JSON | Treated as "bad output"; fallback for scoring; error for tailoring |
| Same job discovered again | Ignored |
| Mac asleep, off or the app closed at the scheduled time | The in-app scheduler runs the morning check as soon as the app is running again that day (it only asks "has a run started today?"). With the launchd schedule instead: asleep runs on wake; off skips that day |
| Two morning runs at once (e.g. the schedule and a button, or `run-now` during a scheduled run) | The second one is refused or skipped and recorded as skipped |
| In-app schedule and launchd schedule both on | Two runs a day; `/automation` warns and offers to remove the launchd one |
| Closing the Mac app's window | The window hides; the app keeps running in the menu bar so the schedule still fires. Quit from the menu-bar icon or Cmd+Q |
| Mac app's port 3717 is taken | It uses the next free port; the address on `/automation` is always the current one |
| Setup: CV import can't run (Claude not found or signed out) | The import step says so; you can start blank and type the profile, or fix Claude and retry |
| Setup: a save fails validation | Nothing is written; the message names the field in words |
| A request to start a run comes from another website | Refused with 403 (cross-site guard) |
| A job matches no CV track | Uses the master CV |
| A track is deleted from the profile | Applications using it fall back to the master CV |
| A posting is "Remote, US only" (or any country you can't live in) | Marked not eligible with the reason; left out of Today's picks; still visible on the shortlist |
| A posting in a target country doesn't mention sponsorship | Marked risky ("! Check: visa sponsorship not mentioned"); stays in Today's picks |
| A posting names a country and a region ("Singapore, our APAC hub") | The named country decides |
| No mobility profile | No work-authorization check; everything shows as before |
| A submitted application gets no reply for 21 days | The morning run marks it No response; a later reply still moves it on |
| A posting disappears from its board | Marked taken down; hidden; any application for it is flagged and blocked |
| A taken-down posting comes back | Reopened on the next successful fetch |
| A board's API is down | Nothing on that board is closed; recorded as a source error |
| A job board is down or changed its format | Recorded as a source error, or its jobs arrive with empty fields; `sources check` shows which |
| The same job is on a board and on the watch list | The second one found is skipped as a duplicate |
| A remote board job is "USA only" | Filtered out before scoring (no model call) |
| A sponsor register download fails | Recorded in the morning run's errors; the old list stays; upload the file on `/sources` |
| A downloaded register is less than half its previous size | Refused; the old list is kept (`--force` or the checkbox to accept it) |
| A company's register name differs (e.g. "Koninklijke Philips N.V.") | Exact match fails; a match on the start of the name is tried for names of 4+ characters; otherwise "not on the register" with a hint to check `/sources` |
| Same job approved twice | Same application reused |
| You edit after a passed check | Check becomes stale; Approve blocked until re-checked |
| Daily approval cap reached | Approve blocked with the reason |
| Already two active applications at the company (cold channel) | Approve blocked with the company and titles; set the channel to referral, recruiter, agency or direct, or **Apply anyway** with a reason |
| Optional cooldown on and you applied to the company within it | Approve blocked with the company and title |
| An old settings file with the 30-day cooldown | An untouched 30 is switched off when the app first reads settings; a value you chose is kept |
| Approve clicked on an application that is no longer in review | Refused: "It is already at the <stage> stage." |
| A claim check finishes after you edited the draft | The result is discarded; the draft stays stale |
| The app quits during a morning run | The next run takes over the left-over lock (the process that wrote it is gone) instead of waiting 2 hours; any Claude or Python process it started is stopped on quit |
| A request addressed to another host name (a Tailscale or LAN name not in `REMOTE_HOSTS`) | Refused with 421 |
| A posting tells the model to ignore its instructions or give a score | Fenced as untrusted text; the score and claims are still checked in code (§4) |
| The model's score is higher than its interview chance allows | Lowered to the ceiling: low 3, medium 4, high 5 |
| A posting has no date | No freshness effect and no age shown |
| Fewer achievements with a metric than impact lines | Fewer lines; none if there are none |
| A pasted link is on a look-alike domain (`greenhouse.io.example.com`) | Source is "other", so never auto-submitted |
| You upload an archive that expands past 64 MB, a CV over 10 MB, or a job feed over 25 MB | Refused with a message; nothing is stored |
| `PYTHON_BIN` is set | Searches use it and the add-on page says so; the install button is refused until it is removed |
| The Chrome extension can't reach the app | Its log and popup name the address tried and point to Automation |
| LinkedIn export has a notes preamble, a byte-order mark or reordered columns | Read by column name; a file that is not a connections export is refused |
| You apply cold where you asked for an introduction | A warning on the application page; it does not block |
| Extension token wrong | Every API call returns 401; logged in the popup |
| Form has a question with no answer | needs_input round trip (§8) |
| Form layout not recognised | Fields stay blank → needs_input, or "Couldn't read the form" |
| Submit clicked but no confirmation | Reported as failed with page errors; check the tab before retrying |
| PDF requested before approval | 404 from the CV endpoint |
| Result posted for an application not in `approved` | 409; nothing changes |
| The job-search add-on is missing, or no Python 3.10+ is found | The portal searches stop with one message, shown on Job searches and in the run's errors; the rest of the morning check (watch list, boards, scoring) still runs |
| One site refuses or times out for one search | That error shows on the search; the other sites and searches run |
| A portal posting matches a job already stored from another source (same company, title and city) | Counted as a duplicate and not stored again |
| A portal result with no title, company or link | Dropped |
| You list specific Indian cities and a posting is in another city | Stored as filtered out, with the reason "location … is outside your list" |
| A Workday or SmartRecruiters read is capped or filtered by country | Postings missing from the read are closed only if the site confirms they are gone (§2.1f) |
| A Workday or SmartRecruiters posting answers 404 | Treated as gone when checked; it reopens if it appears in a later read |
| A Workday company's board is not in `tenant.wdN/Site` form | Refused when saved, or the file fails to load with a message that names the field |
