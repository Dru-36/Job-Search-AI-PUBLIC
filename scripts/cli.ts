import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getDb } from "../src/lib/db";
import { defaultEngines, discover, discoverBoards, discoverJobspy, scorePending } from "../src/lib/pipeline";
import { ADAPTERS, BOARD_INFO, BOARDS_CONFIG, BoardConfigSchema, boardsConfigured, defaultTextFetcher, loadBoards, missingFields } from "../src/lib/sources/boards";
import { planBoards, planJobspySearches } from "../src/lib/sources/plan";
import { JOBSPY_CONFIG } from "../src/lib/sources/jobspy";
import {
  defaultBinaryFetcher, findSponsor, importRegister, reevaluateEligibility, REGISTERS, registersFor, registerStatus, searchSponsors, syncRegister,
} from "../src/lib/sponsors";
import type { BoardSource } from "../src/lib/types";
import { loadCompanies, loadProfile } from "../src/lib/profile";
import { applyPreset, getRouting } from "../src/lib/settings";
import { PRESETS, presetFor, type PresetId } from "../src/lib/engines/router";
import { agreement, engineStats, insights } from "../src/lib/metrics";
import { callsToday, insertJob } from "../src/lib/jobs";
import { prefilter } from "../src/lib/prefilter";
import { jobspyConfigured } from "../src/lib/sources/jobspy";
import { ClaudeCodeEngine } from "../src/lib/engines/claude-code";
import { listApplications, MANUAL_STAGES, setStage, STAGES, tailorApplication, type Stage } from "../src/lib/applications";
import { DEMO_JOBS } from "./demo-jobs";
import { macNotifier, runMorning } from "../src/lib/morning";
import { todaysPicks } from "../src/lib/picks";
import { getAppSettings } from "../src/lib/app-settings";
import { userPath } from "../src/lib/paths";

// Same settings file the web app reads (Next.js loads .env.local itself), so the CLI and the app agree.
for (const file of [".env.local", ".env"]) if (existsSync(file)) process.loadEnvFile(file);

const [command = "help", ...rest] = process.argv.slice(2);
const json = rest.includes("--json");
const args = rest.filter((a) => a !== "--json");
const db = getDb();
const log = (msg: string) => console.log(msg);

async function main() {
  switch (command) {
    case "daily": {
      const limit = Number(args[0] ?? 50);
      const profile = loadProfile();
      const routing = getRouting(db);
      log(`Route: ${presetFor(routing) ?? "custom"} (primary ${routing.scoring.primary}, fallback ${routing.scoring.fallback}, shadow ${routing.scoring.shadow})`);
      const found = await discover(db, loadCompanies(), profile);
      log(`Watch list: ${found.fetched} postings, ${found.newJobs} new, ${found.passedPrefilter} passed the pre-filter, ${found.closed} taken down, ${found.reopened} back.`);
      for (const e of found.errors) log(`  source error: ${e.company}: ${e.error}`);
      for (const a of found.closedApplications) log(`  closed posting: application #${a.applicationId} (${a.stage}) ${a.company} – ${a.title}, taken down ${a.closedAt.slice(0, 10)}`);
      if (jobspyConfigured()) {
        const js = await discoverJobspy(db, profile);
        log(`LinkedIn/Indeed/Naukri (JobSpy): ${js.fetched} postings, ${js.newJobs} new, ${js.duplicates} duplicates, ${js.passedPrefilter} passed the pre-filter.`);
        for (const e of js.errors) log(`  source error: ${e.company}: ${e.error}`);
      }
      if (boardsConfigured()) {
        const b = await discoverBoards(db, profile);
        log(`Job boards: ${b.fetched} postings, ${b.newJobs} new, ${b.passedPrefilter} passed the pre-filter, ${b.duplicates} already found elsewhere.`);
        for (const e of b.errors) log(`  source error: ${e.company}: ${e.error}`);
      }
      const scored = await scorePending(db, profile, { limit, onProgress: (m) => log(`  ${m}`) });
      log(`Scored ${scored.scored}, failed ${scored.failed}. Claude Code calls today: ${callsToday(db, "claude-code")}/${routing.limits.claudeCodeDailyMax}.`);
      break;
    }
    case "morning": {
      // The scheduled run: discover, score, rank Today's picks, notify. --notify sends a macOS notification.
      const run = await runMorning(db, {
        profile: loadProfile(),
        companies: loadCompanies(),
        scoreLimit: Number(args[0] ?? 100),
        notify: rest.includes("--notify") ? macNotifier() : undefined,
      });
      if (run.skipped) {
        log(`Skipped: ${run.skipped}.`);
        break;
      }
      log(`${run.startedAt} → ${run.finishedAt}`);
      log(`Discovered ${run.discover?.newJobs ?? 0} new (${run.discover?.closed ?? 0} taken down)${run.jobspy ? `, JobSpy ${run.jobspy.newJobs} new` : ""}; scored ${run.score?.scored ?? 0}.`);
      log(`${run.notification?.title}: ${run.notification?.body}`);
      for (const e of run.errors ?? []) log(`  ${e}`);
      break;
    }
    case "picks": {
      const t = todaysPicks(db, getAppSettings(db), loadProfile());
      if (json) log(JSON.stringify(t.picks.map((p) => ({ rank: p.rank, score: p.job.fitScore, title: p.job.title, company: p.job.company, new: p.isNew, track: p.track?.name ?? "Master", url: p.job.url, id: p.job.id })), null, 2));
      else {
        log(`${t.picks.length} picks (${t.eligible} eligible); ${t.approvalsLeft} approvals left today.`);
        for (const p of t.picks) log(`#${String(p.rank).padStart(2)}  ${p.job.fitScore}/5  ${p.isNew ? "NEW " : "    "}${p.job.company} – ${p.job.title}  [${p.track?.name ?? "Master"}]`);
      }
      break;
    }
    case "score": {
      const scored = await scorePending(db, loadProfile(), { limit: Number(args[0] ?? 50), onProgress: (m) => log(`  ${m}`) });
      log(`Scored ${scored.scored}, failed ${scored.failed}.`);
      break;
    }
    case "tailor": {
      // tailor <applicationId> | tailor drafts
      const profile = loadProfile();
      const model = new ClaudeCodeEngine();
      const targets = args[0] === "drafts" || !args[0]
        ? listApplications(db, ["drafting"]).map((a) => a.id)
        : [Number(args[0])];
      if (!targets.length) log("No drafts waiting to be tailored.");
      for (const id of targets) {
        let app;
        try {
          app = await tailorApplication(db, id, profile, { model });
        } catch (err) {
          log(`#${id}: ${(err as Error).message}`);
          continue;
        }
        const errors = app.flags.filter((f) => f.severity === "error").length;
        log(`#${id}: ${app.error ?? `stage ${app.stage}, ${errors} blocking flag(s), keyword coverage ${Math.round((app.keywords?.coverage ?? 0) * 100)}%`}`);
      }
      break;
    }
    case "apps": {
      const stages = args.filter((a): a is Stage => (STAGES as readonly string[]).includes(a));
      const apps = listApplications(db, stages.length ? stages : undefined).map((a) => ({
        id: a.id, company: a.job.company, title: a.job.title, stage: a.stage, source: a.job.ats,
        submittedAt: a.submittedAt, updatedAt: a.updatedAt, url: a.job.url,
      }));
      if (json) log(JSON.stringify(apps, null, 2));
      else for (const a of apps) log(`#${a.id}  ${a.stage.padEnd(12)} ${a.company} – ${a.title}${a.submittedAt ? ` (submitted ${a.submittedAt.slice(0, 10)})` : ""}`);
      break;
    }
    case "set-status": {
      const [id, stage, ...note] = args;
      if (!MANUAL_STAGES.includes(stage as Stage)) throw new Error(`Stage must be one of: ${MANUAL_STAGES.join(", ")}`);
      const app = setStage(db, Number(id), stage as Stage, note.join(" ") || undefined);
      log(`#${app.id} is now ${app.stage}.`);
      break;
    }
    case "insights": {
      const data = { ...insights(db), compare: agreement(db), route: presetFor(getRouting(db)) };
      log(json ? JSON.stringify(data, null, 2) : data.funnel.map((f) => `${f.label}: ${f.count}`).join("\n"));
      break;
    }
    case "jobspy": {
      if (args[0] === "status" || args[0] === "install") {
        const { installJobspy, jobspyStatus } = await import("../src/lib/sources/jobspy-env");
        if (args[0] === "install") await installJobspy({ onProgress: (m) => log(m) });
        const st = await jobspyStatus();
        log(`Python: ${st.python ?? "not found"}${st.pythonVersion ? ` (${st.pythonVersion})` : ""}. python-jobspy: ${st.installedVersion ?? "not installed"} (pinned ${st.pinned}). ${st.summary}`);
        break;
      }
      const r = await discoverJobspy(db, loadProfile(), undefined, { onProgress: (p) => log(`  [${p.done}/${p.total}] ${p.message}`) });
      for (const s of r.searches) {
        log(`"${s.term}" in ${s.location || "anywhere"}: ${s.found} found, ${s.newJobs} new, ${s.duplicates} duplicates, ${s.filteredOut} filtered out${s.errors.length ? `; ${s.errors.join("; ")}` : ""}`);
      }
      log(`JobSpy: ${r.fetched} postings, ${r.newJobs} new, ${r.duplicates} duplicates, ${r.passedPrefilter} passed the pre-filter.${r.searches.length === 0 && r.errors.length ? ` Error: ${r.errors[0].error}` : ""}`);
      break;
    }
    case "boards": {
      if (!boardsConfigured()) throw new Error(`No ${BOARDS_CONFIG}. Run: npm run cli -- sources init`);
      const b = await discoverBoards(db, loadProfile());
      log(`Job boards: ${b.fetched} postings, ${b.newJobs} new, ${b.passedPrefilter} passed the pre-filter, ${b.duplicates} already found elsewhere.`);
      for (const e of b.errors) log(`  source error: ${e.company}: ${e.error}`);
      break;
    }
    case "sources": {
      const sub = args[0] ?? "check";
      if (sub === "init") {
        // Writes config/boards.json and config/search.json from your mobility profile (never overwrites without --force).
        const profile = loadProfile();
        const force = rest.includes("--force");
        const write = (file: string, data: unknown) => {
          const target = userPath(file);
          if (existsSync(target) && !force) return log(`${target} already exists; left it alone (--force to replace).`);
          mkdirSync(path.dirname(target), { recursive: true });
          writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`);
          log(`Wrote ${target}.`);
        };
        const boards = planBoards(profile);
        write(BOARDS_CONFIG, { boards });
        const searches = planJobspySearches(profile);
        write(JOBSPY_CONFIG, { searches });
        log(`Boards: ${boards.map((b) => BOARD_INFO[b.source].label).join(", ") || "none"}.`);
        log(`JobSpy searches: ${searches.map((s) => `"${s.term}" in ${s.location}`).join("; ")}.`);
        log("Portal search needs an add-on: open Job searches in the app and press Install, or run: npm run cli -- jobspy install");
        break;
      }
      if (sub !== "check") throw new Error("Usage: sources check | sources init [--force]");
      // Fetches every board once (configured ones, or all with defaults) and every register you need; saves nothing.
      const configured = loadBoards();
      const boards = configured.length
        ? configured
        : (Object.keys(ADAPTERS) as BoardSource[]).map((source) => BoardConfigSchema.parse({ source, search: "product manager" }));
      for (const cfg of boards) {
        const info = BOARD_INFO[cfg.source];
        try {
          const jobs = await ADAPTERS[cfg.source](cfg, defaultTextFetcher);
          const missing = missingFields(jobs);
          const sample = jobs[0];
          log(`OK   ${info.label}: ${jobs.length} postings${Object.keys(missing).length ? `; empty fields: ${Object.entries(missing).map(([f, n]) => `${f} ×${n}`).join(", ")}` : ""}`);
          if (sample) log(`       e.g. ${sample.company} – ${sample.title} [${sample.location}] ${sample.url}`);
        } catch (err) {
          log(`FAIL ${info.label}: ${(err as Error).message} (allow ${info.hosts.join(", ")}; docs ${info.docs})`);
        }
      }
      const profile = loadProfile();
      const registers = registersFor(profile.mobility).length ? registersFor(profile.mobility) : Object.values(REGISTERS);
      for (const r of registers) {
        try {
          const entries = await r.fetch(defaultBinaryFetcher);
          log(`OK   ${r.id}: ${entries.length} employers${entries[0] ? `, e.g. ${entries[0].name}` : ""}`);
        } catch (err) {
          log(`FAIL ${r.id}: ${(err as Error).message} (download it by hand from ${r.pageUrl}, then: npm run cli -- sponsors import ${r.id} <file>)`);
        }
      }
      break;
    }
    case "sponsors": {
      const sub = args[0] ?? "status";
      const force = rest.includes("--force");
      const profile = loadProfile();
      if (sub === "status") {
        for (const s of registerStatus(db)) log(`${s.register.id.padEnd(8)} ${s.register.country}  ${String(s.count).padStart(6)} employers  ${s.updatedAt ? `updated ${s.updatedAt.slice(0, 10)}` : "never synced"}  ${s.register.label}`);
        const needed = registersFor(profile.mobility).map((r) => r.id);
        log(needed.length ? `Your sponsored targets use: ${needed.join(", ")}.` : "None of your sponsored targets has a published register (Singapore, Australia and Germany don't publish one).");
      } else if (sub === "sync") {
        const ids = args[1] && args[1] !== "--force" ? [args[1]] : registersFor(profile.mobility).map((r) => r.id);
        if (!ids.length) log("Nothing to sync: none of your sponsored targets has a published register. Name one: sponsors sync nl-ind");
        for (const id of ids) {
          const register = REGISTERS[id];
          if (!register) throw new Error(`Unknown register "${id}". Use one of: ${Object.keys(REGISTERS).join(", ")}`);
          try {
            const r = await syncRegister(db, register, defaultBinaryFetcher, { force });
            log(r.refused ? `${id}: refused: ${r.refused}` : `${id}: ${r.count} employers (was ${r.previous}).`);
          } catch (err) {
            log(`${id}: ${(err as Error).message}. Download it from ${register.pageUrl} and run: npm run cli -- sponsors import ${id} <file>`);
          }
        }
        const re = reevaluateEligibility(db, profile);
        log(`Re-checked ${re.checked} scored jobs; ${re.changed} changed.`);
      } else if (sub === "import") {
        const [, id, file] = args;
        if (!id || !file) throw new Error("Usage: sponsors import <nl-ind|ie-dete> <file.csv|file.xlsx|page.html> [--force]");
        const r = importRegister(db, id, readFileSync(file), file, { force });
        log(r.refused ? `Refused: ${r.refused}` : `${id}: ${r.count} employers (was ${r.previous}).`);
        const re = reevaluateEligibility(db, profile);
        log(`Re-checked ${re.checked} scored jobs; ${re.changed} changed.`);
      } else if (sub === "find") {
        const q = args.slice(1).join(" ");
        if (!q) throw new Error("Usage: sponsors find <company name>");
        for (const country of ["NL", "IE"]) {
          const m = findSponsor(db, q, country);
          if (m) log(`${country}: match (${m.kind}) "${m.name}" in ${m.registerId}${Object.keys(m.details).length ? ` ${JSON.stringify(m.details)}` : ""}`);
        }
        const similar = searchSponsors(db, q, 10);
        if (similar.length) log(`Similar names:\n${similar.map((x) => `  ${x.country} ${x.name}`).join("\n")}`);
        else log("Not found in any synced register.");
      } else throw new Error("Usage: sponsors status | sync [register] [--force] | import <register> <file> [--force] | find <company>");
      break;
    }
    case "route": {
      const preset = args[0] as PresetId | undefined;
      if (preset) {
        if (!(preset in PRESETS)) throw new Error(`Unknown preset "${preset}". Use one of: ${Object.keys(PRESETS).join(", ")}`);
        applyPreset(db, preset);
      }
      const r = getRouting(db);
      log(JSON.stringify({ preset: presetFor(r), ...r }, null, 2));
      break;
    }
    case "health": {
      for (const engine of Object.values(defaultEngines())) {
        const h = await engine.health();
        log(`${h.ok ? "OK  " : "DOWN"} ${engine.label} [${engine.model}]: ${h.detail}`);
      }
      break;
    }
    case "compare": {
      log(JSON.stringify({ engines: engineStats(db), agreement: agreement(db) }, null, 2));
      break;
    }
    case "demo": {
      const profile = loadProfile();
      let added = 0;
      for (const job of DEMO_JOBS) {
        const v = prefilter(job, profile);
        if (insertJob(db, job, v.pass, v.reason)) added += 1;
      }
      log(`Loaded ${added} demo postings (no network needed). Now run: npm run cli -- score 3`);
      break;
    }
    default:
      log(`Usage: npm run cli -- <command>
  morning [limit] [--notify]  the scheduled run: discover, score up to [limit] (default 100), rank Today's picks, notify
  picks [--json]           Today's picks (top jobs to review today)
  daily [limit]            discover (watch list + JobSpy if configured), pre-filter, score up to [limit] jobs
  score [limit]            score jobs already discovered
  tailor [id|drafts]       tailor one application, or every draft, on Claude Code
  apps [stage...] [--json] list applications, optionally by stage
  set-status <id> <stage> [note]   ${MANUAL_STAGES.join(" | ")}
  insights [--json]        funnel, interview rate, Gate 1 approval, reject reasons
  jobspy                   LinkedIn/Indeed discovery only (needs config/search.json and python-jobspy)
  boards                   job boards only: remote boards, MyCareersFuture, Arbeitnow (needs config/boards.json)
  sources init [--force]   write config/boards.json and config/search.json from your mobility targets
  sources check            fetch every board and sponsor register once and report what came back (saves nothing)
  sponsors status          visa-sponsor registers: size and last update
  sponsors sync [id] [--force]      download the registers for your sponsored targets (nl-ind, ie-dete)
  sponsors import <id> <file>       load a register you downloaded yourself (.csv, .xlsx or saved .html)
  sponsors find <company>  is this employer on a register?
  route [B|C|C-trial]      show or switch the scoring route
  health                   check both engines
  compare                  agreement between Claude and the local model
  demo                     load sample postings to try the app without network access`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
