---
description: Run today's job discovery and scoring, then summarise the shortlist
---

Run the daily job pipeline for this repo and report back.

1. Run `npm run cli -- health` and note which scoring engines are up.
2. Run `npm run daily -- <limit>`, where the limit is "$ARGUMENTS" if I gave a number, otherwise 50.
3. Summarise in six lines or fewer: postings found, how many passed the pre-filter, how many were scored and by which engine, postings taken down since the last run, any source or engine errors, and how many Claude Code calls are left today. If any application in progress is for a taken-down posting, list it and suggest I check the posting and move it to Withdrawn.
4. Tell me to open http://localhost:3000/shortlist to approve or reject the new jobs. Don't approve or reject anything yourself: Gate 1 is my decision.
