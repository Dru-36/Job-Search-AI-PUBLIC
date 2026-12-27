# Product guide: using Job Search AI day to day

For the person who runs the app: you have already installed it and want to know what to click each day, what each page is for and what to do when something looks off. It is organised by what you are trying to do. To install, see [SETUP_B.md](SETUP_B.md). For requirements and the reasoning behind them, see PRD.md. For every screen, state and error path, see [APP_FLOW.md](APP_FLOW.md).

## Contents

1. [What the app does for you](#1-what-the-app-does-for-you)
2. [Your day in 10 minutes](#2-your-day-in-10-minutes)
3. [Your week](#3-your-week)
4. [Tasks: "I want to…"](#4-tasks-i-want-to)
5. [Page-by-page quick reference](#5-page-by-page-quick-reference)
6. [Using it from your phone](#6-using-it-from-your-phone)
7. [What the app will never do](#7-what-the-app-will-never-do)
8. [When something looks wrong](#8-when-something-looks-wrong)
9. [Glossary](#9-glossary)

The app runs on your Mac: as the **Mac app** (open it from Applications; it lives in the menu bar and its address is shown on the **Automation** page, `http://127.0.0.1:3717` by default), or as a local web app at http://localhost:3000 if you set it up from a terminal (the service keeps it running). Pages are in the sidebar, in four groups. **Daily:** Today, Applications, Pipeline. **Find jobs:** Shortlist, Add a job, Job searches, Sources, Companies. **You:** Master CV, Profile, People you know, Get found by recruiters, Setup guide. **System:** Automation, Engines, Claude vs local, Settings, Overview. On a phone the bottom bar has Today, Applications, Shortlist and Pipeline, with the rest under More.

First time? Open the **Setup guide** and follow its seven steps: import your CV, check what Claude drafted, say what you're looking for, where you can work, your standard answers, the companies to watch and where else to look. Then turn on the morning schedule on **Automation**.

Several features have only been tested on sample data and fixtures, not on live sites: dry runs against real Greenhouse, Lever and Ashby forms, the sponsor registers, the LinkedIn, Indeed and Naukri searches, and the Workday and SmartRecruiters company boards. The scoring rules for Indian postings have been checked on sample text, not against the live scoring model. Where a section depends on one of these, it says so. Treat your first real dry runs and your first real searches as testing.

## 1. What the app does for you

Every morning it checks your target companies' job boards (and any boards and searches you set up), drops postings that fail your free rules, and scores the rest from 1 to 5. If you have a mobility profile, it also leaves out jobs you couldn't legally take. It puts the best 15 on **Today's picks** and sends a notification. For each job you approve, it drafts a CV, cover note and screening answers using only the facts in your achievements bank, and checks every claim against its source. After you approve the draft, a Chrome extension fills the employer's form and, only if you allow it, submits.

It leaves two decisions to you:

- **Gate 1: which jobs to apply to.** You approve, snooze or reject each pick on **Today** or **Shortlist**.
- **Gate 2: exactly what gets sent.** You read the tailored CV, fix anything flagged, and approve it on the application page.

## 2. Your day in 10 minutes

| # | Do | Where |
| --- | --- | --- |
| 1 | Click the morning notification, or open the app. If there is no notification, check the line "Last checked" above the jobs, or press **Check for new jobs** beside it. | **Today** (`/today`) |
| 2 | Read each pick: score, reasons, red flags, the eligibility badge and the **CV:** badge. Open **Open posting** for anything you are unsure about. | **Today** |
| 3 | **Approve** the jobs worth an application. **Reject** the rest and type a reason. **Snooze** the ones you want to see later. | **Today** |
| 4 | For each approved job, open it and click **Tailor with Claude**. It takes 15 seconds to 3 minutes. (Or run `/tailor` in Claude Code to do every draft.) | **Applications** → the job |
| 5 | Fix red-bordered fields, click **Save and re-check claims**, then **Approve application**. | The application page (Gate 2) |
| 6 | Later in the day, with Chrome open on the Mac, the extension fills the form. Anything in "Pre-filled: you submit" needs you to check the tab and click Submit. | **Applications**, group **Needs you** |
| 7 | Answer anything in "Needs your input", then approve again. | The application page |

Steps 1 to 3 take about 5 to 10 minutes. Steps 4 to 7 take about 2 minutes per application.

## 3. Your week

| When | Do | Where |
| --- | --- | --- |
| Once a week | Run `/status` in Claude Code. It reads recruiter replies through the Gmail connector (read-only) and moves clear cases to Recruiter screen, Interview, Offer or Rejected, with a line of evidence each. Unclear ones are listed for you and left unchanged. | Claude Code, then **Applications** |
| Once a week | Open **Pipeline**. Look at **Qualified conversations** (recruiter screen calls), **Waiting for a reply** (send the one follow-up where it is offered), and the split by **channel**. Enter how many recruiters contacted you this week. There is no target: with fewer than 30 applications the page shows counts, not rates. | **Pipeline** (`/insights`) |
| Every few weeks | Update your Naukri and LinkedIn profiles, record it, and tick the checklist. After four weeks without a recorded update the page reminds you. | **Get found by recruiters** (`/get-found`) |
| Once a week | Run `/weekly`. It gives a review of under 15 lines and up to 3 changes to try. It doesn't edit any files. | Claude Code |

`/status` never sends, replies to, labels or deletes mail and never moves an application backwards.

## 4. Tasks: "I want to…"

### View and improve your master CV

Open **Master CV**. It holds your roles, points, skills and education, and it is the base for scoring, tailoring and the claim check.

- **Add a point** under a role, or **Edit** and **Remove** one. Points with a number are the strongest.
- Each point shows how many open jobs it supports. When good matches ask for something your CV doesn't show, the page lists it: add a point if you have done it, and leave it if you haven't.
- Scores don't change by themselves. After editing, press **Re-score** (one Claude call per job), or **Score again** on a single job.
- Each job's page has a table of what the job asks for, whether your CV shows it, and which points support it.

### Review today's picks

Open **Today**. The top lists what is **waiting on you** (applications to finish, follow-ups and introductions that are due) and what is **waiting on them**. Below, **Jobs to decide on** has the picks and says how many more applications you can send today. Use **India**, **Remote** and **Abroad** to see one kind at a time. Picks are ranked by score, with newer postings first within a score (a posting under a week old counts a little higher, one over a month old a little lower, but never enough to put a 4 above a 5), then by whether it was first seen today. A pick shows its score, a **New today** badge if it was first seen today, how old the posting is ("Posted 2 days ago"; past 30 days it says "may be filled"), a **CV:** badge, an eligibility badge, its **interview chance**, the strongest reasons and the first red flag; **N more points** opens the rest. If you have contacts at the company, it also says "N people you know here": click it to ask one of them for an introduction (see "Ask someone you know for an introduction"). Click the title to see every scoring attempt and the full description.

**Interview chance** (low, medium or high, with a one-line reason) is the scorer's view of whether a recruiter would shortlist you on the experience in your profile, compared with what the posting asks for. It also caps the score: a job rated low is never above 3, medium never above 4. A low rating means the posting asks for something your profile does not show, which is a reason to look at it before spending an application.

Jobs marked not eligible are left out of Today, and the line above the picks says how many. They are still on **Shortlist**, with the reason. For a wider list, open **Shortlist** and use the **1+**, **3+** and **4+** links.

### See which postings were skipped for their titles

A note on **Shortlist** ("Some postings were skipped because of their titles") lists postings that matched none of your title keywords but look like your kind of role, with how many there were. If one is a role you would take, add its words to your keywords on **Profile**. Nothing is changed for you. Title words you excluded now match whole words, so excluding "intern" no longer hides "Internal Tools Product Manager", and a word that only says what the product is for ("Product Manager, Sales Platform" with "sales" excluded) no longer hides the job.

### Reject well

Type a reason in the box ("Why not? (teaches the scorer)") before you click **Reject**. The last 8 rejections with reasons and the last 5 approvals are added to every scoring prompt, so your reasons shift future scores toward your taste. A blank reason teaches nothing. Be specific and short: "needs people management", "Series A, too early", "on-site five days". **Pipeline** shows your most common reasons under **Why you reject jobs**.

### Add a job from any site

Open **Add a job**, paste the link and press **Read it**: the app fills in the title, company, location and description where the site allows it (Greenhouse, Lever, Ashby, SmartRecruiters and public LinkedIn pages; Indeed and We Work Remotely refuse). Check what it found, or fill in **Posting URL**, **Job title** and **Company** (required), optionally **Location**, and paste the full **Job description**, because scoring and tailoring read it. Click **Add job**. If the app already knows the job, it opens that one instead. The job skips the pre-filter. The app picks the source from the URL. You'll see "Added … Score it from the dashboard.": click **Score pending jobs** on **Overview**, or let the next morning run score it. LinkedIn, Indeed, Naukri, Workday and anything from an unrecognised site are never auto-submitted: the extension may pre-fill the form, and you click Submit yourself.

### Search LinkedIn, Indeed and Naukri

Open **Job searches**. A search is a job title and a place, for example "product manager" in Bengaluru. Each search runs on the sites you tick (LinkedIn, Indeed, Naukri), asks for up to 50 results per site, and keeps only postings newer than the period you choose under **How recent**. 
The search add-on is a separate program the app uses to reach these sites. Press **Install the add-on** once. It needs **Python 3.10 or newer**. Apple's built-in Python is version 3.9 and is too old. To get a current one, open python.org/downloads, install the latest Python 3 (open the downloaded file and click through it), then press the button again. The app builds its own private Python environment in your data folder and installs python-jobspy 1.4.1 there. The page says "Ready" when it's done. Press **Reinstall the add-on** to rebuild it.

Then press **Run these searches now**, or let the morning check run the switched-on searches. **Pause** stops a search without deleting it. For each site, the result line shows how many postings were found, how many are new, how many were skipped as duplicates, and how many your title and location rules dropped:

- A posting already saved from another source, with the same company, title and city, is counted as a duplicate and stored once.
- Each site is asked on its own, with a few seconds between sites. If LinkedIn refuses a request, that search shows the message and the other sites still run.
- The app never auto-submits jobs from these sites. The extension may pre-fill the form; whether it fills a Naukri form correctly has not been tested on the live site, so check the form before you click Submit.

Keep it to a handful of searches a day. LinkedIn limits automated searching and can block a connection that searches a lot; three to five searches a day is plenty.

Not yet tested against the live sites. The first run on your Mac is the real test.

### Find jobs on India portals that can't be automated

The app does not read these job sites: Instahyre, Cutshort, Hirist, iimjobs, Wellfound, Foundit, Internshala, Shine, TimesJobs, Work at a Startup and the National Career Service portal. Each one has no public feed the app can use, or forbids automated access. For them, use the sites' own email job alerts:

1. Set up an alert on each site for your job titles and cities. Its emails arrive in your inbox.
2. When an alert shows a job worth a look, open the posting and click **Add a job**. Paste the posting's link, title, company and the full description, because scoring reads the description.
3. Score it from **Overview**, or let the next morning check do it. Gate 1 and Gate 2 work the same as for any other job.

The app does not check whether a posting added this way is still open. Taken-down postings are detected only on the company boards it reads.

### Tailor an application

Approving at Gate 1 creates a draft on **Applications**, group **Needs you**. Open it and click **Tailor with Claude**. It builds the CV from the job's CV track, writes a cover note, a short message you can send a recruiter yourself, and answers the form's questions, then runs the claim check. The top of the CV is built for a recruiter's first ten seconds: your title with your years of experience, a one-line summary, and up to three **Selected impact** lines, each from an achievement of yours that has a real number. If none of your achievements has a number, the block is left empty rather than invented; add real numbers on **Profile** to fill it. If you gave a role a **market title** on **Profile** (the title the market uses for the job, at the same level), the application page lets you choose it or your company title for each role. When it finishes, the stage becomes "Gate 2: your review". If it fails, the error shows on the page and the stage stays "Drafting". If you hit your Claude Code cap, it refuses up front (see "Change the daily cap and the company limit").

### Read and fix claim-check flags

Two checks run: rules (a number that isn't in the cited achievement, a missing citation, an unanswered required question) and a Claude review of every bullet, answer, headline, summary and cover note against its sources.

- A red-bordered field with **Fix:** is an error. It blocks approval. Rewrite the text to match the source shown under the bullet ("From [a1] …"), or empty a bullet to delete it.
- An amber field with **Check:** is a warning. It doesn't block approval. Read it. Convention warnings (British or American spelling, likely too long, no Languages section) are warnings.
- Each flag says whether it came from a rule or Claude.
- **Save edits** stores your change and marks the check stale. **Save and re-check claims** saves, re-runs both checks and tells you "Check passed." or "N claim(s) still need fixing."
- A flag in the **blocking flags** box on the side is about something not tied to a field. The usual one is "Claude's claim check didn't run": click **Save and re-check claims** again.

The side panel lists terms from the posting that your CV does not use. This is a hint, not a score to push up: add a term only if one of your achievements truly supports it, and put it in a bullet rather than the skills line. If a fact isn't in your bank, add it to your profile first. A note under a bullet that says an achievement "would be stronger with a real number" means that achievement has no number in your profile: add one if you have it; the app never estimates one.

### Send a message to the recruiter yourself

The application page has **Message to a recruiter or hiring manager**: a three-sentence message and a one-line follow-up for a week later, each with a **Copy** button. Save your edits first, because the buttons copy the saved text. The message is checked like the CV. **The app never sends it**: paste it into LinkedIn or an email yourself.

### Record how an application came about

(In the working tree, not yet committed, **How?** beside Approve on Today and Shortlist offers the same choice at approval; skip it and the application is cold.) On the application page, **How it came about** sets the **channel**: cold (you applied to a posting), referral, recruiter approached me, agency, or messaged the hiring manager directly. Add a note such as who referred you. If you submitted by hand, use **I submitted this myself** there, pick the channel and click **Mark as submitted**. The channel matters for two reasons: **Pipeline** measures each channel apart, and anything other than cold skips the company limit below.

### Ask someone you know for an introduction

Open **People you know**. Upload your own LinkedIn connections export (on LinkedIn: Settings, Data privacy, Get a copy of your data, Connections; you get a file called `Connections.csv`), or add a person by hand. The app reads no LinkedIn page and contacts no one, and the contacts stay in the app's database on your Mac. For each person you can write down **how you know them**: a drafted message may say nothing about your shared history except what you wrote there.

To ask for an introduction, open a person (or follow "N people you know here" from a job), enter the role and its link, and click the draft button. Claude writes 60 to 100 words that ask for an introduction rather than "a referral", mention one of your achievements, and make it easy to say no. If the check finds an invented number or an invented shared history, the message is blocked from copying until you edit it. Copy it and send it yourself, then mark the ask **Asked**: four days later it appears under **Follow up today**. Mark it **Replied**, **Referred**, **Declined** or **No reply** as things happen; marking it **Referred** sets the application's channel to Referral. If you open an application at a company where an introduction is still pending, a warning suggests waiting, because a referred application is read first. It does not block you.

### Follow up on an application

A submitted application with no reply after 7 days shows **Draft a follow-up** (on **Pipeline** under Waiting for a reply, on **Applications**, and on the application page). Claude writes two or three sentences that mention one result from the CV you sent. You get one follow-up per application. A draft that mentions a number that is not in your CV is thrown away and you can try again. Copy it and send it yourself.

### Get found by recruiters

Many senior roles in India are filled by recruiters searching Naukri and LinkedIn, so you never apply. Open **Get found by recruiters** and click to generate text for your own profiles: three LinkedIn headlines, an About summary, a skills list, a Naukri resume headline and bullets for your current role. It uses only your achievements bank and your own skills list; a skill Claude suggests that is not in your list is left out and named in a warning. Copy what you want into the sites yourself. Tick through the checklist of what recruiters filter on (notice period, CTC, locations, experience, "open to work" visible to recruiters only, photo, title, resume), and record each time you update a profile. On **Pipeline**, **Recruiters who contacted you** is a number you enter each week, so you can see whether profile changes move it.

### Understand the eligibility badge

Only shown when your profile has a mobility section. It says whether you could legally take the job:

| Badge | Meaning | What happens |
| --- | --- | --- |
| **✓ Singapore · Relocate, visa sponsored** (a place and mode) | Eligible: home country, remote from home, or a target country where you have your own visa or the posting offers sponsorship | Stays in Today's picks |
| **! Check: …** | Risky: usually the posting doesn't mention sponsorship, or doesn't say where you must be based | Stays in Today's picks with the warning. Read the posting. |
| **✗ Not eligible: …** | Not eligible: for example remote for US residents only, a country outside your targets, or sponsorship refused | Left out of Today's picks. Still on **Shortlist**. |

For a risky job in the Netherlands or Ireland, the app checks the sponsor register (see "Check the sponsor registers"). The full rule table is in [ABROAD.md §4](ABROAD.md#4-how-the-app-decides). The badge is the app's reading of the posting, so open the posting before you rely on it.

### Change the CV track

Every approved job is matched to a CV track by its title keywords, or to your master CV if none match. The **CV:** badge shows which. To change it, open the application while it is in Drafting, Gate 2 review or Needs your input, choose a track (or **Master CV**) in the side panel and click **Change track**. You'll see "CV track changed. Re-tailor to apply it." Then click **Re-tailor with Claude**, which replaces the current draft and any edits you made. To see what each track looks like, open **Settings** → **Your CVs**.

### Approve, and what blocks approval

On the application page, **Approve application** appears under **Approve to submit** when nothing blocks it. It renders the PDF and queues the application for the extension. If something blocks it, the panel lists the reasons instead:

| Message | What to do |
| --- | --- |
| The posting was taken down on DATE | Check the posting. If it's gone, move the application to **Withdrawn**. |
| Not tailored yet. | Click **Tailor with Claude**. |
| Run the claim check on the current text. | Click **Save and re-check claims**. |
| Your master CV changed after this draft was checked. | You corrected or removed a fact. Click **Tailor with Claude** to use the new wording, or **Save and re-check claims**. |
| N flagged claim(s) to fix. | Fix the red-bordered fields, then re-check. |
| Daily cap reached: N applications today. | Wait until tomorrow, or raise **Applications per day** in **Settings**. |
| You already have N active application(s) at COMPANY …; the limit is M. | Set the channel to referral, recruiter, agency or direct if one applies (they skip the limit), type a reason under **Apply anyway**, or skip it. |
| You applied to COMPANY (TITLE) within the last N days. | Only if you turned on the optional cooldown in **Settings**. Skip it, or lower the cooldown. |
| It is already at the … stage. | The application is no longer in review (it was already approved or sent). Use **Send back to review** if you really need to change it. |

The daily cap counts Gate 2 approvals since midnight, not submissions. The "You can send N more applications today" line on **Today** counts the same thing, so approving at Gate 1 does not use one up; the cap is enforced when you approve here.

### Do a dry run

Dry run is on by default for new applications. The extension opens the form, fills it, and stops. You'll see the stage "Pre-filled: you submit". Open the tab, check every field against your CV and answers, fix anything wrong, click Submit yourself, then set the stage to **Submitted** with **Update stage**. The **Dry run** checkbox is on the application page ("Dry run: fill the form, never click Submit"). Change it, then click **Save** beside it. The default for new applications is in **Settings**. Do several dry runs on each site you use before turning it off. Dry runs against real Greenhouse, Lever and Ashby forms have not been verified yet, so this is where you find out.

### Let the extension submit

Auto-submit happens only when all of these are true: the application's dry run is off, the site is Greenhouse, Lever or Ashby, no required field is unknown, and Chrome is open with the extension enabled. It then waits briefly, clicks Submit and looks for a confirmation for up to 30 seconds. With a confirmation the stage becomes **Submitted**. Without one it becomes "Extension failed" with any page errors, and you should check the tab before retrying. The extension handles one application at a time, checks every 2 minutes, or when you click **Run now** in its popup. Workday, SmartRecruiters, LinkedIn, Indeed, Naukri, job boards and other sites are always fill-only.

### Apply on the site yourself

For Naukri, LinkedIn and careers sites the extension can't fill, use **Apply yourself** on the application page. **Open the job** opens the posting, **Download CV** gives you the approved PDF, and **Your details and answers** has a Copy button for each thing a form asks. When you've sent it, press **I've applied** and the app moves it to **Submitted** and starts tracking the reply.

If you applied before the app knew about it, press **Already applied** on the job in **Today** or **Shortlist**.

### Handle "needs input"

If the form asks a required question the app has no answer for, the extension doesn't guess. It sends the application back with the stage "Needs your input", an empty answer for each new question, and the approval cleared. Open the application, write each answer under **Application questions**, click **Save and re-check claims**, then **Approve application**. If every application comes back needing input, a standard answer is missing from your profile (`standardAnswers`). Add it once and the problem stops.

### Update a stage by hand

Open the application, find **Move to** in the side panel, choose a stage (Submitted, Recruiter screen, Interview, Offer, Rejected, No response, Withdrawn), add an optional note, and click **Update stage**. On **Pipeline**, **Waiting for a reply** has the same control inline. Use this after you click Submit on a pre-filled form, or when a reply arrives that `/status` didn't catch. **Send back to review** clears approval and returns an approved, pre-filled, failed or submitted application to Gate 2. An application you leave in Submitted for 21 days (the default) is marked **No response** by the morning run, and a later reply still moves it on.

### See what is converting

Open **Pipeline**. The first number to watch is **Qualified conversations**: applications that got a recruiter screen call or better, which is the step your CV controls. There is no fixed target. The tiles also show Applied, Active, Replies, Interviews, Applied per interview, Offers, Rejected, No response and Withdrawn. A rate appears only when it rests on 30 or more applications; below that you see counts and "too few to read". Rates start to mean something around 100 applications overall and 30 or more in any group you compare. For cold applications a recruiter call on roughly 2 to 6 in 100 is a typical result (a recruiter's estimate, not a target). **Weekly cohorts** group applications by the week you submitted them; replies take one to four weeks, so a cohort under three weeks old is marked *still maturing*. **Where rejections happen** shows how far applications got before a rejection. **What converts** breaks applications down by country, CV track, source, fit score and channel. **Does the score predict your decision?** shows your Gate 1 approval rate (a healthy range is 40 to 70%). Rates swing a lot on small numbers, so don't change course on a handful.

### Switch the scoring engine, and what the presets mean

Open **Engines**. Tailoring and claim checks always run on Claude. Only scoring can move.

| Preset | What it does | Use when |
| --- | --- | --- |
| **Scenario B: Claude Code on Pro** | Claude scores every job. Best quality; uses Pro usage. | Default |
| **Trial: Claude decides, local model shadows** | Claude still decides your shortlist. The local model scores the same jobs on the side. | You have set up the local model and want to compare |
| **Scenario C: local model, Claude as fallback** | The local model scores every job for free. Claude takes over only if it is down. | Only after **Claude vs local** says it is safe |

**Claude vs local** recommends the local model only after at least 100 jobs scored by both, with no more than 5% of Claude's 4+ jobs hidden, and none of your approved jobs scored low. Click **Use this route** on a preset. The **Custom route** form sets primary, fallback and shadow separately. Setup for the local model is in [SETUP_C.md](SETUP_C.md).

### Check the sponsor registers

Open **Sources**. Each register row shows its number of employers, when it was updated and **Download now**. If a download fails, save the list from the register's page and use the upload form ("If the download fails, save the list yourself and upload it"). Once a register is loaded, **Look up an employer** searches by name, and **Your watch list** shows which of your companies appear. Registers use legal names, so "not found" can mean a different name. Singapore, Australia and Germany have no register. The morning run refreshes the registers you need once a week. These registers have not been verified against the live sites yet: if a number looks wrong, check the register's own page. **Job boards** on the same page has **Read boards now**, a pause button per board, and **Turn these on** when your profile calls for boards or searches you don't have.

### Change the daily cap and the company limit

There are three different limits:

| Cap | Where | Default | What it limits |
| --- | --- | --- | --- |
| **Applications per day** | **Settings** → Guardrails and daily picks | 5 | Gate 2 approvals per day |
| **Active applications per company** | **Settings** | 2 | Approving a third cold application at a company where two are already approved, pre-filled, submitted, at a recruiter screen or at an interview. Referrals, recruiter conversations, agencies and direct messages skip it, and so can **Apply anyway** with a reason |
| **Days before applying to the same company again** | **Settings** | 0 (off) | An optional second rule: approving another application to a company you submitted to within this many days. It was 30 before the company limit existed; a 30 you never changed is switched off |
| **Daily cap on Claude Code calls** | **Engines** → Custom route | 150 | Scoring, tailoring and claim-check calls on your Pro plan |

Change a number and click **Save** (or **Save route**). The same **Settings** section holds the dry-run default, **Jobs in Today's picks**, **Lowest fit score in Today's picks** and the days before No response.

## 5. Page-by-page quick reference

| Page | URL | What it is for |
| --- | --- | --- |
| **Today** | `/today` | The home page: what is waiting on you, what employers have, your CV's state, and the jobs to decide on. |
| **Overview** (formerly Dashboard) | `/` | Counts, the active scoring route, Claude Code calls today. **Discover new postings** and **Score pending jobs** on demand. Alerts for applications on taken-down postings. |
| **Setup guide** | `/setup` | Import your CV and set up your profile and watch list step by step; resume any time. |
| **Master CV** | `/cv` | View your CV, add, edit or remove points, change skills, see what good matches ask for that it doesn't show, and re-score jobs after a change. |
| **Profile** | `/profile` | Edit your roles, achievements bank, skills, standard answers, targeting, CV tracks and where you can work. Each section saves on its own. |
| **Job searches** | `/searches` | Install the LinkedIn, Indeed and Naukri add-on, then add, edit, pause or run the searches (title, place, sites, results, how recent). |
| **Companies** | `/companies` | Your watch list: add a company from a careers-page link (Greenhouse, Lever, Ashby, Workday or SmartRecruiters), check its board, or remove it. |
| **Automation** | `/automation` | Turn the morning check on and set its time, see the last run and what went wrong, run it now with live progress, check that Claude and notifications work, and copy the extension's address and token. |
| **Shortlist** | `/shortlist` | Gate 1 for every scored job, with a minimum-score filter and a note about postings skipped for their titles. |
| **Applications** | `/applications` | Every application grouped as Needs you, With the extension, In process, Closed. |
| Application page | `/applications/<id>` | Gate 2: edit, check, approve, dry run, track, channel, stage and history, and the message to send a recruiter. **Preview CV** opens `/applications/<id>/cv`. |
| **Pipeline** | `/insights` | Qualified conversations, replies, interviews, offers; weekly trend and cohorts; what converts, including by channel; where rejections happen; recruiters who contacted you; follow-up drafts; funnel; reject reasons. |
| **People you know** | `/network` | Import your LinkedIn connections, see who you know at a company, draft and track introduction requests. |
| **Get found by recruiters** | `/get-found` | Text for your Naukri and LinkedIn profiles, a checklist of what recruiters filter on, and a profile-update reminder. |
| **Engines** | `/engines` | Engine health, presets, custom route, Claude Code daily cap. |
| **Claude vs local** | `/compare` | Whether the local model is safe to promote. |
| **Sources** | `/sources` | Visa-sponsor registers, employer look-up, watch-list coverage, job boards. |
| **Add a job** | `/jobs/new` | Add a posting from any site. |
| **Settings** | `/settings` | Profile status, **Your CVs** (master and tracks), guardrails, Today's picks size, extension token. The morning schedule is on **Automation**, not here. |
| Job detail | `/jobs/<id>` | What the job asks for against your master CV, every scoring attempt and the full description. Reached by clicking a job title. |

## 6. Using it from your phone

The app stays on your Mac. Tailscale gives your phone private HTTPS access to it at the Mac's Tailscale name. Nothing is put on the public internet. Turn it on from a terminal on the Mac:

```bash
./scripts/service-macos.sh remote on
```

The full steps (installing Tailscale on both devices, finding your Mac's name, turning it off) are in [REMOTE_ACCESS.md](REMOTE_ACCESS.md).

| From your phone you can | Still needs the Mac |
| --- | --- |
| Review Today's picks, approve, snooze or reject | Filling forms and submitting happen in Chrome on the Mac |
| Edit and approve applications at Gate 2 | Approved applications wait until Chrome on the Mac is open with the extension on |
| Read **Pipeline** | Scoring and tailoring run on the Mac through your Claude Code login |

The Mac must be awake. If it is asleep or off, the page won't load. With the in-app schedule, the morning check runs as soon as the app is running again that day; with the launchd schedule it runs on wake, or is skipped for that day if the Mac was off at the scheduled time. Remote access with the Mac app needs a few manual steps: see [REMOTE_ACCESS.md](REMOTE_ACCESS.md#4a-with-the-mac-app). The Profile, Companies, Setup guide and Automation pages also work from the phone.

## 7. What the app will never do

- **Invent facts.** Tailoring may use only your achievements bank, and every bullet cites its sources. A number that isn't in the cited achievement blocks approval.
- **Approve for you.** Only you decide at Gate 1 and Gate 2. Commands like `/daily` and `/tailor` never approve anything.
- **Let you approve an unchecked draft.** Any edit invalidates the last check. If the claim check can't run, approval stays blocked.
- **Guess an answer.** If a required field has no answer, the application comes back to you as "Needs your input".
- **Send more than your daily cap.** At most 5 approvals a day and two active applications per company, unless you change them (or a referral or recruiter route exempts one).
- **Contact anyone.** Introduction requests, recruiter messages and follow-ups are drafts for you to copy and send. The app sends nothing and reads no LinkedIn page.
- **Submit by surprise.** Dry run is on by default. Auto-submit happens only on Greenhouse, Lever and Ashby, with dry run off, one application at a time at a human pace. Workday, SmartRecruiters, LinkedIn, Indeed, Naukri and job boards stay fill-only.
- **Touch your email.** `/status` only reads Gmail, never sends, replies, labels or deletes, and never moves a stage backwards.
- **Send an application for a closed posting.** A posting that was taken down blocks approval and the extension skips it.
- **Put your data elsewhere.** Your data stays on your Mac (in `data/` for the terminal route; in `~/Library/Application Support/Job Search AI` for the Mac app). The app listens on `127.0.0.1` only, refuses any request addressed to another host name, and the extension API needs a token. Phone access goes through Tailscale, not the open internet.
- **Spend API money.** It uses your Claude plan through Claude Code and removes `ANTHROPIC_API_KEY` when it calls it.

## 8. When something looks wrong

| Symptom | Meaning | What to do |
| --- | --- | --- |
| **Today** says "No automatic check has run yet" | The morning schedule isn't on | Turn it on at **Automation** and press **Run the morning check now**. (Terminal route alternative: `./scripts/service-macos.sh schedule 07:30`, then `run-now`.) |
| No notification in the morning | Mac was off or the app was closed, notifications blocked or Focus mode on, or no schedule | Check **Automation**: schedule on, last run, and **Send test notification**. Mac app: make sure it is running (menu-bar icon; *Open at login* helps). Launchd route: `./scripts/service-macos.sh status`, then `morning-logs` |
| **Today** shows "fetch failed" errors | A company's board is misnamed, or there was no network | Check that company's board URL. The next run retries. |
| **Today** says "(skipped: …)" | Another run held the lock | Nothing to do. |
| Engines: Claude Code "Not ready" | The service can't find or log in to `claude` | Run `claude` in a terminal and log in. If "CLI not found", see [SETUP_B.md §13](SETUP_B.md#13-troubleshooting). |
| Scoring or tailoring fails with a usage-limit message | Pro's 5-hour or weekly limit | Wait for the window to reset, or lower the daily cap |
| "The daily Claude Code cap (N) would be exceeded." | The app's own cap is reached. CV import, follow-ups, introduction requests and the profile pack count against it too | Raise it on **Engines**, or try tomorrow |
| A page or button answers "Refused: this app only answers on 127.0.0.1, localhost or a host listed in REMOTE_HOSTS." (HTTP 421) | You opened the app under a name it does not know, for example your Mac's Tailscale name or its address on your network | Add that name to `REMOTE_HOSTS` (see [REMOTE_ACCESS.md](REMOTE_ACCESS.md)), or open the app at `http://127.0.0.1:3717` (Mac app) or `http://localhost:3000` |
| "The draft changed during the check: re-check it." | You edited while the claim check was running, so its result was thrown away | Click **Save and re-check claims** again |
| "The draft was thrown away because …" (follow-up) | The follow-up mentioned a number that is not in the CV you sent | Click **Draft a follow-up** again; the one follow-up is not used up |
| Approve is missing and reasons are listed | A blocker (section 4) | Follow the message |
| Red **Posting closed** badge on an application | The posting disappeared from its board | Open the posting. If it's gone, move the application to **Withdrawn**. Closed postings can't be approved or sent. |
| Overview alert about postings taken down | The same, for applications in progress | Same |
| "Claude's claim check didn't run" | The check call failed | **Save and re-check claims** again |
| "Tailoring failed: …" or an error box on the application | The model call failed or returned bad output | Click **Tailor with Claude** again. The stage stays "Drafting". |
| Stage "Needs your input" | A required form question has no answer | Answer it, re-check, approve again |
| Every application comes back "Needs your input" | Standard answers missing from your profile | Add them to `standardAnswers` |
| Stage "Extension failed" | Submit was clicked but no confirmation appeared, or the button wasn't found | Check the tab. If it didn't send, **Send back to review** and retry. If it did, set **Submitted**. |
| Stage stays "Queued for the extension" | Chrome is closed, the extension is off, or the app address is wrong | Open Chrome, tick **Process approved applications every 2 minutes**, click **Run now** |
| Extension: "Wrong token" | The token changed | Copy it again from **Automation** or **Settings** |
| Extension: "Can't reach the app at …" | The app isn't running, or the address is wrong. The extension's default is now `http://127.0.0.1:3717` | Mac app: open it and copy its address from **Automation** (it can change if its usual port was busy; the app tells you when it does). Service: `./scripts/service-macos.sh status`, address `http://127.0.0.1:3000`. |
| PDF fails at approval | Chromium missing | `npx playwright install chromium` |
| A Dutch or Irish employer you know sponsors shows "not on the register" | Registers use legal names | Search on **Sources**. The posting's own wording still decides. |
| Sponsor download "Kept the old list" | The new file was less than half the old size | Check the page. If the new list is right, tick "replace even if much shorter" on upload. |
| **Profile** or **Settings**: "profile.json has a problem" | Invalid JSON or a validation error | Fix what the message names, on **Profile** or in the file. The version before your last save is next to it as `profile.json.bak` |
| Page says "Using the example profile" | Your own `profile.json` doesn't exist yet | Open the **Setup guide**, or see [SETUP_B.md §5](SETUP_B.md#5-fill-in-your-profile-and-watch-list) |
| Setup guide: CV import fails | Claude Code isn't found or isn't signed in, or the file is over 10 MB | Check the message on the import step and the Claude row on **Automation**; start blank and type it if needed |
| Mac app shows "could not start" | The bundled server failed to start | Read the log lines on the screen, press Retry, and see `~/Library/Logs/Job Search AI/server.log` |
| **Job searches**: "Python 3.10 or newer is needed" | This Mac has no current Python; Apple's built-in Python is 3.9 | Install the latest Python 3 from python.org/downloads, then press **Install the add-on** again |
| **Job searches**: "PYTHON_BIN is in use" | The `PYTHON_BIN` setting points searches at one Python and the page's install button is refused | Remove `PYTHON_BIN` to use the add-on environment the page builds, or install python-jobspy into that Python yourself |
| **Job searches**: "Needs update" | The add-on is installed at a different version than the tested one | Press **Update the add-on**. It usually still works meanwhile |
| **Job searches**: "python-jobspy is not installed" when running a search | The add-on isn't installed, or was removed | Press **Install the add-on** on the Job searches page |
| A search result line shows an error for one site | That site refused or timed out (LinkedIn can rate-limit a busy connection) | Wait and run the search again later, with fewer results or fewer searches. The other sites in the same run are not affected. |
| An Indian posting you expected is missing from Today | Your listed cities don't include its city, and the posting doesn't say "India" or "Remote" | Add the city to **Profile → What you're looking for** if you'd take the job. Otherwise it is correctly left out. |

## 9. Glossary

Terms such as achievements bank, Gate 1, Gate 2, dry run, pre-filter, router, flag and north star are defined in PRD.md §13.
