---
description: Tailor every approved draft application, then list what needs review
---

1. Run `npm run -s cli -- tailor drafts`. Each application takes one to three minutes on Claude Code.
2. Summarise each result in one line: company, title, number of blocking claim flags, and keyword coverage (only a hint now: a missing term belongs on the CV only where an achievement supports it).
3. Tell me to review them at http://localhost:3000/applications. Don't approve anything: Gate 2 is my decision.
