---
description: Set up Job Search AI on this computer, fill the profile, and keep the app running
---

Set up Job Search AI on this computer, step by step, using the terminal route (a background service on port 3000). Stop and tell me plainly if a step fails; don't work around it silently.

Note for me: on an Apple Silicon Mac there is also the Mac app (`desktop/README.md`), and both routes have an in-app **Setup guide** (`/setup`) that does the profile and watch-list steps (2 and 4 below) in the browser: CV import, a review of the achievements bank, targeting, mobility, standard answers and companies. If I'd rather use that, say so and skip to step 5. This command writes the same files (`profile/profile.json`, `config/companies.json`), so the two can be mixed. Never commit or push `profile/profile.json`, `config/companies.json`, `config/search.json`, `config/boards.json` or anything in `data/`.

1. **Install.** Run `./scripts/setup.sh`. If it stops on Node, tell me the exact install command for this OS (on macOS: `brew install node`), and wait for me. If Claude Code is reported missing in the shell, say that scoring and tailoring need it.

2. **Profile.** Check whether `profile/profile.json` still contains the example placeholders ("Replace with", "Your Name"). If it does, ask me for my CV (a file path or pasted text). Then draft `profile/profile.json` from it:
   - Contact, headline, summary, roles with `YYYY-MM` dates, skills, education.
   - An **achievements bank**: one entry per concrete accomplishment, with `roleId` and the metric only if the CV states it. Never invent or round up numbers.
   - Standard answers (work authorization, sponsorship, notice period, salary expectation, relocation): ask me for anything the CV doesn't say.
   - Targeting rules: confirm the title keywords, locations and dealbreakers with me.
   - **CV tracks:** ask which kinds of role I'm applying for, and for my role-specific CVs if I have them. Create one entry in `tracks` per kind of role: `titleKeywords` that identify it in job titles, a headline and summary taken from that CV, `leadAchievementIds` (the bank achievements that CV leads with, in order) and its skills order. Tracks only choose and order facts from the bank; if a role-specific CV contains a fact that isn't in the bank, add it to the bank (asking me first) rather than to the track.

   - **Mobility:** ask where I'd move and how (sponsored, or with my own visa), and whether I'm open to remote roles from home. Write the `mobility` section (see docs/SETUP_B.md §5.3 and docs/ABROAD.md), including `answersByCountry` for each target plus `"remote"` and `"home"`. Ask me for each answer; never assume my visa status. Ask which languages I speak and at what level (CEFR A1–C2 or native) and write `languages`; ask whether I want the CV's work-rights line for each target as generated, reworded (`cv_work_rights`) or hidden (empty string).

   Show me the achievements bank and ask me to confirm it before saving. Then run `npm run -s cli -- health` to confirm the profile validates.

3. **Abroad sources** (only if the profile has `mobility`). Run `npm run cli -- sources init`, show me the boards and searches it chose, and offer `pip install python-jobspy` for the LinkedIn/Indeed searches. Run `npm run cli -- sources check` and report each OK/FAIL line in plain words; if a board shows empty fields, say so (its feed changed). Then `npm run cli -- sponsors sync`; if a register fails to download, give me its page link and the exact `sponsors import` command for the file I save.

4. **Watch list.** Ask which companies I'm targeting. For each one, work out its ATS and board name from its careers page (Greenhouse board token, Lever slug or Ashby job-board name), and open the public board URL to confirm it returns jobs. Write `config/companies.json`. Leave out companies on other ATSs and list them for me, since I can add those jobs by URL.

5. **Run it.** On macOS, run `./scripts/service-macos.sh install`, then `./scripts/service-macos.sh status`. For the morning run, tell me I can turn it on in the app at http://localhost:3000/automation (the in-app schedule; it also shows progress and errors), or use `./scripts/service-macos.sh schedule 07:30` (ask me which, and for a time) so new jobs are found and scored every morning. Never turn on both, or the check runs twice a day. Suggest `brew install terminal-notifier` so the morning notification opens Today's picks when clicked. On other systems, tell me to run `npm run start` in a terminal I keep open and to schedule `npm run cli -- morning` with cron. Confirm http://localhost:3000/api/health answers, and show me the CV previews at http://localhost:3000/settings.

6. **Extension.** Tell me how to load it: `chrome://extensions` → Developer mode → Load unpacked → the `extension/` folder of this repo. Then: open the popup, paste `http://127.0.0.1:3000` and the token shown on the app's Automation or Settings page, and click *Check connection*. Remind me that dry run stays on until a few dry runs fill real forms correctly.

7. **First run.** Offer to run `/daily` now.

Finish with a five-line summary: what's set up, what's still a placeholder, and the daily routine (morning notification → `/today` → approve up to 5 → `/tailor` → Gate 2 on `/applications` → `/status` weekly).
