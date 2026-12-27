# Working abroad: targets, routes and how the app handles them

Research snapshot for choosing target countries, and a description of how the app decides whether you could legally take each job. **Immigration rules change often (several changed in 2025–26). Treat every figure here as a starting point and confirm it on the official government site before acting on it.**

As of: 4 November 2026 · Related: PRD F25–F30 · [Setup: mobility profile](SETUP_B.md#53-mobility-where-you-could-work)

---

## 1. The constraint that matters most

Finding jobs abroad isn't the hard part; **work authorization** is. Most postings abroad won't sponsor a visa, and remote roles are often limited to residents of one country ("Remote, US only"). The app's job is to stop you spending applications on roles you couldn't legally take, and to answer visa questions correctly for each destination.

**Citizenship and an Indian passport.** India doesn't allow dual citizenship. Taking another country's citizenship means renouncing Indian citizenship and surrendering the passport, after which you can apply for an OCI card, a lifetime visa rather than citizenship. Travelling on an Indian passport more than three months after acquiring foreign citizenship is an offence. Permanent residence (PR) abroad doesn't require any of this. India's Citizenship (Amendment) Rules 2026 revised parts of the OCI rules; check the current text before planning. Sources: Indian missions in [Copenhagen](https://www.indianembassycopenhagen.gov.in/eoi.php?id=pio), [Stockholm](https://www.indembassysweden.gov.in/page/points-to-note/), [Milan](https://cgimilan.gov.in/page/oci-card); [All India Radio on the 2026 rules](https://www.newsonair.gov.in/govt-notifies-citizenship-amendment-rules-2026-introducing-revised-provisions-related-to-oci-cardho).

## 2. Country comparison

"Work route" is the usual permit for a sponsored senior PM role. Years to citizenship are typical minimums of legal residence and exclude language and civics tests.

| Country | Work route | English at work | Path to permanence | Years to citizenship | Notes |
| --- | --- | --- | --- | --- | --- |
| **Netherlands** | Highly skilled migrant permit (employer must be a recognised sponsor); EU Blue Card | Very high | PR after 5 years | 5 | Salary thresholds reported around €5,000/month under 30 and €6,100 at 30+ for 2026; 30% tax ruling for eligible migrants. Recognised sponsors are listed publicly by the IND |
| **Germany** | EU Blue Card; Opportunity Card to job-hunt in person | Good in tech and research, weaker elsewhere | Settlement permit; faster with Blue Card and German | 5 (the 3-year fast track was removed) | Largest EU job market for non-EU hires; dual citizenship allowed for Germans, but India still requires you to renounce |
| **Ireland** | Critical Skills Employment Permit | Native | Stamp 4 after the permit period | 5 (a proposal to raise it to 8 is not yet law) | English-speaking; strong for tech and pharma |
| **Singapore** | Employment Pass (COMPASS points framework) | Native | PR is discretionary and has become selective | Discretionary after PR | EP minimum fixed salary reported around S$5,600/month for new applications, rising with age; S$22,500+ exempt from COMPASS |
| **Australia** | Skills in Demand visa (subclass 482); skilled independent visas if you qualify on points | Native | Employer-nominated PR (subclass 186) after about 2 years on the 482 | Typically 4 years of residence including 1 as a PR (confirm current rule) | Salary thresholds change every 1 July; age limits apply to PR |
| Sweden | Work permit / EU Blue Card | Very high | PR | Reported raised to 8 in 2026, plus an income test | Conflicting sources: verify |
| Portugal | Highly qualified activity visa / Blue Card | Moderate | PR | Raised to 10 for most non-EU nationals from May 2026 | No longer a fast citizenship route |

Sources: [Netherlands, Ireland, Germany routes (Europe Compass)](https://europecompass.com/eu-blue-card-countries-compared) · [EU routes for non-EU workers](https://europecompass.com/visa-routes-europe) · [EU citizenship timelines 2026 (VisaPro)](https://visaproadviser.com/en/eu-citizenship-timeline-by-country/) · [Ireland citizenship reform proposal (Irish Examiner)](https://www.irishexaminer.com/news/spotlight/arid-41930841.html) · [EU citizenship changes, incl. Portugal](https://immigrantinvest.com/insider/eu-citizenship-rules-changes/) · [Singapore EP and COMPASS 2026](https://www.pilotoasia.com/guide/singapore-employment-pass) · [Australia 482 to PR via 186](https://www.desiremigration.com.au/blog/skills-in-demand-visa-to-pr-186-trt-2026) · [Australia 482 overview](https://expatsi.com/visas/australia/skills-in-demand-482). Singapore's PR and citizenship rows are from general knowledge, not from these sources: confirm with ICA.

## 3. How the example targets compare

The example profile lists five common destinations. In short:

1. **Singapore:** closest time zone and travel to India, many companies run their APAC hub there, straightforward Employment Pass for senior roles. Weakest on long-term citizenship.
2. **Netherlands:** the most English-friendly EU option, a clear sponsored route, a 5-year citizenship timeline, and a public list of recognised sponsors the app uses as evidence (§5.1).
3. **Australia:** strong standard of living, a clear employer-sponsored route to PR; employer sponsorship is the main hurdle.
4. **Ireland:** English-speaking with a clean skilled-worker permit; watch the citizenship reform.
5. **Germany:** the biggest market and the Opportunity Card, but German matters more outside tech.

Change the priorities in your profile at any time; the app uses them to decide which country an EU-wide posting maps to.

**The internal-transfer route.** Moving within a multinational with hubs in India and Singapore or Europe is often easier than a fresh sponsored hire. Prioritise those companies on your watch list.

## 4. How the app decides

The scorer (Claude or the local model) reads each posting and records:

| Field | Values | Example |
| --- | --- | --- |
| Arrangement | remote, hybrid, onsite, unclear | "3 days a week in Amsterdam" → hybrid |
| Countries | ISO codes where you must be based | "Remote, US only" → US |
| Regions | worldwide, EU, Europe, EMEA, APAC, Americas | "hiring worldwide" → worldwide |
| Sponsorship | offered, not offered, not mentioned | "must have Australian working rights" → not offered |
| Relocation support | yes, no, not mentioned | "relocation package" → yes |

Then a fixed rule decides, using your mobility profile:

| Situation | Result |
| --- | --- |
| Job in your home country | Eligible (home) |
| Remote and open to your home country (named, or a covering region like worldwide/APAC) | Eligible (remote from home) |
| Remote with no location stated | Risky |
| Remote limited to countries you can't live in | **Not eligible** |
| Remote limited to a country where you have your own visa | Eligible (relocate, own visa) |
| In a target country where you have your own visa | Eligible |
| In a sponsored target country, sponsorship offered | Eligible (relocate, visa sponsored) |
| In a sponsored target country, sponsorship not mentioned | Risky |
| In a sponsored target country, sponsorship refused or existing work rights required | **Not eligible** |
| In a country outside your targets | **Not eligible** |
| Location not stated | Risky |

Named countries always beat regions: "Singapore, our APAC hub" means Singapore. This rule came from a real test where it mattered.

- Not-eligible jobs are left out of Today's picks (the shortlist still shows them with the reason). Risky jobs stay in with a warning badge.
- When you approve a job, its country and mode are copied to the application. **Tailoring** is told where the job would put you. **Visa questions** use that destination's answers (`answersByCountry`). The **CV** location reads "Mumbai, India (relocating to Singapore)". The **extension** fills the same per-destination answers.

Tested on real Claude output: of seven postings, a US-only remote role and a Sydney role requiring Australian work rights were excluded; Singapore and Amsterdam roles with sponsorship were eligible; a worldwide remote role and an India-remote role were eligible as remote from home.

## 5. Sponsor registers and job boards

### 5.1 Which countries publish sponsor lists

| Country | Public list? | What it means | In the app |
| --- | --- | --- | --- |
| Netherlands | Yes: [IND public register of recognised sponsors](https://ind.nl/en/public-register-recognised-sponsors/public-register-regular-labour-and-highly-skilled-migrants) | Only recognised sponsors can apply for a highly skilled migrant permit. Not on the list = they can't sponsor that permit today | `nl-ind` |
| Ireland | Yes: [DETE employment permit statistics](https://enterprise.gov.ie/en/publications/employment-permit-statistics-2026.html), "permits issued to companies" | Employers that received permits this year. Not on it says little | `ie-dete` |
| United Kingdom | Yes (register of licensed sponsors) | Not one of your targets, so not wired in | — |
| Singapore | No | The employer applies for the Employment Pass; no register | Posting text only |
| Australia | No public list of approved sponsors | | Posting text only |
| Germany | No | The EU Blue Card needs no employer registration | Posting text only |

How the evidence is used:

- Only for a sponsored target where the posting doesn't mention sponsorship.
- On the IND register: risky becomes eligible ("…sponsorship not mentioned, but Adyen is an IND recognised sponsor").
- Not on the IND register: the job stays risky with a warning. Registers list legal names, so check on `/sources` before ruling a company out.
- Ireland works the same way, with the number of permits issued.
- A posting that says it doesn't sponsor always wins. Being on a register means the employer *can* sponsor, not that it will for this role.

### 5.2 Job boards

| Board | Use it for | Notes |
| --- | --- | --- |
| [MyCareersFuture](https://www.mycareersfuture.gov.sg) | Singapore | Government portal. Under the Fair Consideration Framework most employers must advertise here before hiring an Employment Pass holder (there are exemptions, such as very high salaries), so most Singapore roles appear. The feed is the one the site itself uses, not a documented public API |
| [Arbeitnow](https://www.arbeitnow.com/blog/job-board-api) | Germany | Many English-speaking roles. Its own "visa sponsorship" filter is unreliable, so the scorer reads each description |
| [Remotive](https://github.com/remotive-com/remote-jobs-api) | Remote | Each job states where candidates must be based. Remotive asks API users to keep requests to a few a day; the app makes one per morning |
| [Himalayas](https://himalayas.app/jobs/api) | Remote | Country restrictions per job (empty = worldwide), with time zones. The app asks only for jobs open to people in your home country |
| [We Work Remotely](https://weworkremotely.com/remote-job-rss-feed) | Remote | RSS by category, with a region per job |
| [Remote OK](https://remoteok.com/api) | Remote | Latest ~100 jobs. Its feed asks you to link back to Remote OK; the app links to the Remote OK page |
| Seek (Australia) | — | Not built: no public API, and its terms forbid scraping. Use the LinkedIn/Indeed Australia search (`sources init` adds it), or paste URLs |
| EURES | — | Not built: no simple public feed. Use the LinkedIn/Indeed searches per EU country |

Remote jobs whose board says "USA only" or "Europe" are dropped before scoring when you can't work from there, which saves Claude usage. "Worldwide", "APAC" or "India" pass. The same goes for a watch-list company's "Remote - USA"; a plain "Remote" is kept for the scorer to read.

**Checked live on 25 December 2026:** all six boards answered with usable jobs. If one stops working, run `npm run cli -- sources check`:

- `OK` lines show the count and a sample job.
- "empty fields" means a feed changed shape.
- `FAIL` lines name the host and the manual alternative.

## 6. Country CV conventions

Each application's CV follows the conventions of the country the job would put you in. Remote jobs use an international default. Jobs in your home country do too, except in India, which has its own convention (the India row below). Full requirement: PRD F30.

| Destination | Spelling | Dates | Length | Work-rights line | Languages | Why |
| --- | --- | --- | --- | --- | --- | --- |
| Singapore | British | Apr 2023 | 2 pages | Yes | — | TAFEP's fair-employment guidelines treat age, nationality, marital status and similar as discriminatory criteria, and guides advise leaving them and photos off |
| Australia | British | Apr 2023 | 2–3 pages | Yes | — | Guides agree on no photo or date of birth, and 2–3 pages. They disagree on stating visa status: some recommend a line like "Valid work visa (subclass 482)", one says leave it off unless asked |
| Netherlands | British | Apr 2023 | 2 pages | Yes | Expected | About two pages. Photos are optional and increasingly left off |
| Ireland | British | Apr 2023 | 2 pages | Yes | — | UK-style CV; photos unusual |
| Germany | British | 04/2023 | 2 pages | Yes | Expected | The anti-discrimination law (AGG) means no photo is required. A traditional Lebenslauf still often has a photo and date of birth, but international companies accept an English CV without them |
| India (jobs in your home country) | As in your bank | Apr 2023 | 2 pages at most | No | — | Indian product and tech employers read a one to two page CV that leads with scope, ownership and results. The CV never shows a photo, date of birth, marital status, family, religion, caste, passport number or home address, and never shows pay, notice period or reasons for leaving: those belong in the application form answers, from your standard answers only |
| Remote / home | As in your bank | Apr 2023 | 2 pages | No | — | The employer's country is unknown |

**What the app never does, in any country:** add a photo, date of birth, marital status, nationality or religion. A German *Lebenslauf* traditionally has some of these, but leaving them off is accepted at the international companies you're targeting, and it's the only safe choice for Singapore and Australia.

**The work-rights line** is built from your own mobility settings, never assumed:

| Your mode | Line |
| --- | --- |
| Sponsored | "Relocating to Singapore; requires sponsorship for an Employment Pass" |
| Own visa | "Full right to work in Australia" |

Guides disagree on whether to show visa status, so you control it per country in `answersByCountry`:

```json
"SG": { "cv_work_rights": "Eligible for an Employment Pass; available to relocate within 60 days" },
"AU": { "cv_work_rights": "" }
```

An empty string hides the line for that country.

**Languages:** add `"languages": [{ "language": "English", "level": "C2" }]` to your profile. Dutch and German employers expect this section (levels on the CEFR scale A1–C2, or "native"). Without it, a German or Dutch application gets a warning at Gate 2.

**Checks:** spelling the other way, a CV longer than the page budget, and a missing languages section show as amber warnings at Gate 2. They never block approval. Preview each target's version from Settings.

**Sources** (mostly career guides, so treat as defaults, not rules):

| Country | Sources |
| --- | --- |
| Singapore | [TAFEP Tripartite Guidelines](https://www.tal.sg/tafep/getting-started/fair/tripartite-guidelines) · [JobStreet on photos](https://sg.jobstreet.com/career-advice/article/does-your-resume-need-a-photo) |
| Australia | [University of Queensland resume fact sheet](https://employability.uq.edu.au/files/176803/Resume%20Fact%20Sheet%20%26%20Example.pdf) · [ResumeGeni on visa lines](https://resumegeni.com/blog/how-to-write-resume-australia) |
| Germany | [Leuphana University on photos and the AGG](https://www.leuphana.de/en/services/career-service/application/the-written-application/cover-sheet-and-picture.html) · [Fintiba German CV guide](https://fintiba.com/germany/working/german-cv) · [TU Ilmenau CV checklist](https://www.tu-ilmenau.de/fileadmin/Bereiche/International/Dateien/01.08.2025_CV_Checklist.pdf) |
| Netherlands | [YoungCapital Dutch CV guide](https://www.youngcapital.nl/immigration-netherlands/working-in-the-netherlands/dutch-cv) · [NLnest](https://nlnest.com/en/blog/dutch-cv-cover-letter-guide) |

## 7. Not built yet (next steps)

- A relocation-readiness checklist per country (language tests, skills assessments, documents).
