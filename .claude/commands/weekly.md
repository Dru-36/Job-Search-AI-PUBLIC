---
description: Weekly review of the job search funnel with concrete changes to try
---

Give me a weekly review of my job search. Don't edit any file without asking.

1. Run `npm run -s cli -- insights --json` and `npm run -s cli -- apps --json`.
2. Report in under 15 lines:
   - Qualified conversations: applications that reached a recruiter screen or beyond (the "Recruiter screen" count in the funnel, out of `submitted`), then interviews (`interviews`, `interviewRate`). There is no target. Give the counts first, and quote a rate only if `submitted` is 30 or more; say plainly that rates are not readable until about 100 applications overall and 30 or more in any group. The channel split (cold, referral, recruiter, agency, direct), weekly cohorts and where rejections happen are on the Pipeline page (`/insights`), not in this output: point me there rather than guessing.
   - Gate 1 approval rate (healthy band 40–70%) and whether higher fit scores actually got approved more often.
   - The top reject reasons and what they say about my targeting.
   - Applications stuck for more than 7 days in drafting, review, needs_input or prefilled.
   - If the route is C-trial, the Claude-vs-local agreement and whether it meets the promotion rule (100 pairs, at most 5% of good jobs hidden, none of my approvals scored low).
3. Propose at most three specific changes, each with the evidence behind it, for example a keyword to add to `excludeTitleKeywords`, a dealbreaker to add to my profile, a company to drop from the watch list, or switching the scoring route.
