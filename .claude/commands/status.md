---
description: Read recruiter replies in Gmail and update application stages
---

Update my application stages from recruiter emails. Read-only on Gmail: never send, reply, label, archive or delete anything.

1. Run `npm run -s cli -- apps submitted screen interview prefilled --json` to get the open applications (company, title, submission date).
2. For each company, search my Gmail with the Gmail connector for messages since the submission date, e.g. `from:(<company domain or ATS>) OR subject:(<company>)`, also covering greenhouse.io, lever.co, ashbyhq.com and myworkdayjobs.com senders that mention the company.
3. Classify each relevant thread:
   - automatic "we received your application" → no change (and confirms a `prefilled` application was submitted: set it to `submitted`)
   - invitation to a recruiter or phone screen → `screen`
   - invitation to an interview with the hiring manager or a panel → `interview`
   - offer → `offer`
   - rejection → `rejected`
4. Only for clear signals, run `npm run -s cli -- set-status <id> <stage> "<one-line evidence: sender, date>"`. Never move an application backwards (e.g. interview → screen).
5. Report a short table: application, old stage, new stage, evidence. List anything ambiguous separately and leave it unchanged for me to decide.

If the Gmail connector isn't available in this session, say so and stop; don't guess stages.
