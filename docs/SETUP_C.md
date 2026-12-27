# Approach C: deploy and use a local model for scoring

Approach C moves **job scoring** from Claude to a free, private model running on your Mac through [Ollama](https://ollama.com). Everything else stays on Claude: tailoring, the claim check, and the fallback whenever the local model can't answer.

> **C is a layer on top of B, not a replacement.** Set up [approach B](SETUP_B.md) first and keep it working. C needs Claude Code for tailoring and checks, and C's safe rollout (C-trial) uses Claude to grade the local model.

**Why C:** it saves Pro usage on the biggest volume of work (about 100 scoring calls a week), and job descriptions never leave your Mac for scoring.

**The risk:** a weaker scorer fails silently. A good job scored too low never reaches your shortlist, so you never see the miss. This guide deploys C in phases that measure that risk before you rely on it.

Related: [Approach B](SETUP_B.md) · PRD F19–F20 · [TRD §6.3](TRD.md#63-local-engine-engineslocal-ollamats)

---

## Contents

1. [Is your Mac suitable?](#1-is-your-mac-suitable)
2. [Install and run Ollama](#2-install-and-run-ollama)
3. [Pull a model](#3-pull-a-model)
4. [Point the app at the model](#4-point-the-app-at-the-model)
5. [Deploy in phases](#5-deploy-in-phases)
6. [Using the app with C](#6-using-the-app-with-c)
7. [Tuning](#7-tuning)
8. [Troubleshooting](#8-troubleshooting)
9. [Rolling back and uninstalling](#9-rolling-back-and-uninstalling)

---

## 1. Is your Mac suitable?

The model must fit in memory alongside everything else you run. Check yours: Apple menu → About This Mac → Memory.

| Your Mac's memory | Suggested model | Notes |
| --- | --- | --- |
| 24 GB or more | `gpt-oss:20b` (the app's default) | About a 14 GB download; plan for roughly 17–20 GB of memory while it runs |
| 16 GB | A smaller model, e.g. `qwen3:8b` | `gpt-oss:20b` technically fits in 16 GB but leaves little for Chrome and the app; expect slowdowns |
| 8 GB | Don't use C | Stay on approach B |

Apple Silicon (M1 or later) is strongly recommended. Model sizes and names change: check [ollama.com/library](https://ollama.com/library) and each model's page for its download size before pulling. Whichever model you choose, the C-trial in step 5 decides whether it's good enough. Don't trust a model because of its size or reputation.

## 2. Install and run Ollama

**Option 1, the Ollama app (simplest):** download it from [ollama.com/download](https://ollama.com/download), drag it to Applications and open it. It runs in the menu bar and serves on `http://127.0.0.1:11434`. To keep it available, make sure it opens at login (System Settings → General → Login Items).

**Option 2, Homebrew as a background service:**

```bash
brew install ollama
```

```bash
brew services start ollama
```

Check it's running:

```bash
curl -s http://127.0.0.1:11434/api/tags
```

Any JSON reply (even `{"models":[]}`) means Ollama is up. The app relies on Ollama's **structured outputs** (a JSON schema in the `format` field), so keep Ollama updated.

## 3. Pull a model

Pull the model you chose in step 1 (examples below; use one):

```bash
ollama pull gpt-oss:20b
```

```bash
ollama pull qwen3:8b
```

Check it's listed and answers:

```bash
ollama list
```

```bash
ollama run qwen3:8b "Reply with the word ready"
```

The first answer after a restart is slow while the model loads into memory.

## 4. Point the app at the model

Create `.env.local` in the repo if you haven't (it's git-ignored and read by the app, the service and the CLI):

```bash
cp .env.example .env.local
```

Uncomment and set the model you pulled:

```
LOCAL_SCORING_MODEL=qwen3:8b
# OLLAMA_URL=http://127.0.0.1:11434   # only if Ollama runs elsewhere
# LOCAL_NUM_CTX=8192                  # context window; see §7
```

Restart the app so it reads the file:

```bash
./scripts/service-macos.sh restart
```

**Using the Mac app?** Put the same lines in `~/Library/Application Support/Job Search AI/.env.local` (one `KEY=value` per line; there is no `.env.example` copy step) and quit and reopen the app from its menu-bar icon. The Mac app's Engines page and Automation page show the local model's status the same way.

Check both engines:

```bash
npm run cli -- health
```

Expected:

```
OK   Claude Code (Pro plan) [sonnet]: ...
OK   Local model (Ollama) [qwen3:8b]: qwen3:8b ready at http://127.0.0.1:11434
```

The **Engines** page in the app shows the same.

## 5. Deploy in phases

Don't switch straight to C. Run three phases, and let the data decide.

```mermaid
flowchart LR
    A[Phase 1<br/>C-trial] -->|100+ jobs scored by both| B{Promotion rule met?}
    B -->|no| S[Stay on B<br/>or try another model]
    S --> A
    B -->|yes| C[Phase 2<br/>Switch to C]
    C --> D[Phase 3<br/>Monitor]
    D -->|monthly, or after<br/>changing the model| A
```

### Phase 1: C-trial (Claude decides, local model is graded)

```bash
npm run cli -- route C-trial
```

Or on the **Engines** page, click **Use this route** on "Trial: Claude decides, local model shadows".

What happens on every scoring run:

- Claude scores each job, and **Claude's score drives your shortlist**. Nothing about your results changes.
- The local model scores the same job at the same time, for comparison only.
- If Claude can't score (usage limit, daily cap), the local model's answer is used as a fallback.

Keep using the app normally, **including Gate 1 decisions**: the trial also checks the local model against your approvals. At about 10 scored jobs a day, 100 comparisons take around 10 days. During the trial, scoring still uses Claude, so Pro usage doesn't drop yet.

### Reading the results

Open **Claude vs local** (`/compare`), or run:

```bash
npm run cli -- compare
```

| Measure | Meaning | What you want |
| --- | --- | --- |
| Jobs scored by both | Comparisons so far | ≥ 100 |
| Same score / within one point | Overall agreement | High, but this isn't what decides it |
| **Good jobs local would hide** | Claude scored 4+, local scored below 4: jobs that would vanish from a 4+ shortlist | **≤ 5%** of comparisons |
| **Your approvals local scored low** | Jobs you approved at Gate 1 that local scored below 4 | **0** |
| Engine reliability | Calls, errors and average time per engine | Few local errors |

**Promotion rule:** at least 100 comparisons, at most 5% good jobs hidden, and none of your approvals scored low. The page tells you which verdict applies: keep the trial running, safe to promote, or keep Claude.

If the rule isn't met, stay on B, or try a different model (pull it, change `LOCAL_SCORING_MODEL`, restart) and run the trial again. Comparisons from different models are all counted together, so the cleanest re-trial starts with a fresh comparison window. See §7.

### Phase 2: switch to C

```bash
npm run cli -- route C
```

Or **Use this route** on "Scenario C: local model, Claude as fallback". From now on:

- The local model scores every job, and its score drives the shortlist.
- Claude only scores a job when the local model can't (Ollama stopped, model missing, invalid output). The job card then shows a **Claude Code** badge instead of **Local model**.
- Tailoring and claim checks still use Claude, exactly as before.

### Phase 3: monitor

- Glance at the engine badges on `/shortlist`. Many "Claude Code" badges under route C mean the local model keeps failing (see §8).
- Keep an eye on `/insights` → "Does the score predict your decision?". If 3s start getting approved as often as 4s and 5s, the scorer is drifting from your taste.
- Re-run a C-trial for a few days **monthly**, and **always after changing the model**.

## 6. Using the app with C

Nothing in your routine changes: `/daily`, Gate 1, `/tailor`, Gate 2, the extension, `/status`, `/weekly`.

| Situation | What happens |
| --- | --- |
| Mac awake, Ollama running | Local model scores; no Claude usage for scoring |
| Ollama quit, or the Mac was asleep when `/daily` ran | Each local attempt fails in milliseconds; Claude scores instead (fallback) and uses Pro calls |
| Daily Claude Code cap reached and Ollama down | The job stays unscored and is retried on the next run |
| Local model returns invalid output | Counted as a local error; Claude scores that job |

Scoring speed depends on your Mac and model. Expect a few seconds to a few tens of seconds per job, and a slow first job while the model loads. Each local call times out after 3 minutes.

## 7. Tuning

| Setting | Where | Default | Notes |
| --- | --- | --- | --- |
| Model | `LOCAL_SCORING_MODEL` in `.env.local` | `gpt-oss:20b` | Re-run the trial after any change |
| Context window | `LOCAL_NUM_CTX` | `8192` tokens | Ollama's own default is 4,096, which can silently cut long job descriptions; the app raises it. Increase if your profile is long; lower only if memory is tight |
| Server | `OLLAMA_URL` | `http://127.0.0.1:11434` | Change only if Ollama runs on another port or machine |
| Temperature | Fixed at 0 | — | Same job, same score |
| Prompt | Shared with Claude (`src/lib/engines/prompt.ts`) | — | Both engines get identical instructions, so comparisons are fair |
| Route | Engines page → Custom route | — | A custom route like "primary local, fallback none" removes the safety net; not recommended |

**A clean re-trial with a new model:** the comparison page counts every job ever scored by both engines. To judge a new model on its own, back up and then start a new database for the trial period (`JOB_DB_PATH` in `.env.local`), or note the date you switched and compare only jobs scored after it.

## 8. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Engines page: "No Ollama server at …" | Ollama not running | Open the Ollama app, or `brew services start ollama` |
| "Ollama is running but X isn't pulled" | Model name in `.env.local` differs from what's installed | `ollama list`; pull it, or fix `LOCAL_SCORING_MODEL` (include the tag, e.g. `qwen3:8b`), then restart the service |
| Health still shows the old model after editing `.env.local` | App not restarted | `./scripts/service-macos.sh restart` (Mac app: quit from the menu-bar icon and reopen it) |
| Many local errors on `/compare`, or "unparseable score" | The model ignores the output format | Update Ollama; try another model. Errors are safe (Claude takes over), but they cost Pro calls |
| Very slow scoring, Mac sluggish | Model too big for your memory | Use a smaller model (§1); close heavy apps |
| Promotion rule never met | The model's taste differs from Claude's and yours | Stay on B, or try a stronger model |
| Route C but every badge says Claude Code | Local model failing every time | Check Engines status and `./scripts/service-macos.sh logs` |

## 9. Rolling back and uninstalling

Back to approach B at any time (instant, no data lost):

```bash
npm run cli -- route B
```

Remove Ollama models you no longer need:

```bash
ollama rm qwen3:8b
```

To uninstall Ollama, quit the app and delete it from Applications (or `brew services stop ollama` and `brew uninstall ollama`). The job-search app keeps working on approach B.

---

Sources for installation details: [Ollama download](https://ollama.com/download) · [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs) · [gpt-oss:20b on Ollama](https://ollama.com/library/gpt-oss:20b) · [gpt-oss model card (16 GB guidance)](https://github.com/openai/gpt-oss)
