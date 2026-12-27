# Documentation

| Document | Answers | Read it when |
| --- | --- | --- |
| [TRD.md](TRD.md) | How it's built: architecture, modules, model interfaces and prompts, router algorithm, HTTP API, extension internals, config, security, tests, how to extend | Changing code or debugging |
| [APP_FLOW.md](APP_FLOW.md) | What happens when: the end-to-end loop, every flow as a diagram, the stage state machine, every screen and button, commands, edge cases | Using the app, or tracing a behaviour |
| [../desktop/README.md](../desktop/README.md) | The Mac app: what it is, build and install, where its files and logs live, reset, troubleshooting | Running the app as a normal Mac application |
| [SETUP_B.md](SETUP_B.md) | Approach B, step by step (the terminal route; the Mac app's Setup guide replaces much of it): install and log in to Claude Code, install the app, fill the profile and watch list, run it as a service, load the extension, first end-to-end run, routine, Pro usage, troubleshooting | Setting up for the first time |
| [SETUP_C.md](SETUP_C.md) | Approach C: whether your Mac is suitable, installing Ollama and a model, pointing the app at it, the phased rollout (C-trial → promotion rule → switch → monitor), tuning, rollback | Adding free local scoring on top of B |
| [ABROAD.md](ABROAD.md) | Working abroad: target countries compared (routes, citizenship timelines, sources, as-of date), India's no-dual-citizenship rule, exactly how the app decides whether you could legally take a job, which countries publish sponsor registers, the job boards it reads, and each country's CV conventions | Choosing countries, or understanding an eligibility badge |
| [SCHEMA.md](SCHEMA.md) | What is stored: every table and column, JSON shapes, event catalogue, config file schemas, extension storage, metric queries | Querying data or changing storage |
| [PRODUCT_GUIDE.md](PRODUCT_GUIDE.md) | How to use the app day to day, task by task: review picks, tailor, fix flags, approve, submit, track; what it will never do; what to do when something looks wrong; running portal searches on LinkedIn, Indeed and Naukri; jobs from India portals that can't be automated | Using the app |
| [TECH_STACK.md](TECH_STACK.md) | What it's built with and why, what was deliberately left out, external services, environment variables | A quick technical overview |
| [REMOTE_ACCESS.md](REMOTE_ACCESS.md) | Using the app from your phone and other devices: Tailscale on the Mac and phone, `remote on`, keeping the Mac awake, security, troubleshooting | Setting up daily use away from your desk |

Requirement IDs (F1, F2, ...) mean the same thing in every document. "PRD" in these documents and in code comments means an internal requirements document that isn't part of this repo.

**Keeping these accurate:** when you ask Claude Code to change the app, ask it to update the affected document in the same commit. A good prompt is "make the change, then update docs/ wherever it's described".
