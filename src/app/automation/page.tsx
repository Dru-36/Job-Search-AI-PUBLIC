import type { Metadata } from "next";
import Link from "next/link";
import { existsSync } from "node:fs";
import { getAppSettings } from "@/lib/app-settings";
import { appUrl } from "@/lib/app-url";
import { getDb } from "@/lib/db";
import { claudeAccount } from "@/lib/engines/claude-bin";
import { ClaudeCodeEngine } from "@/lib/engines/claude-code";
import { LocalOllamaEngine } from "@/lib/engines/local-ollama";
import { countByStatus } from "@/lib/jobs";
import { lastMorningRun } from "@/lib/morning";
import { nextRunAt } from "@/lib/scheduler";
import { jobspyConfigured, loadSearches, isEnabled } from "@/lib/sources/jobspy";
import { jobspyStatus } from "@/lib/sources/jobspy-env";
import { Callout, Flash, PageHeader, Pill, Section, SubmitButton } from "../ui";
import { removeLaunchAgentAction, saveScheduleAction, sendTestNotificationAction } from "./actions";
import { CopyButton } from "./CopyButton";
import { hasMorningLaunchAgent } from "./launchd";
import { plainError } from "./plain-errors";
import { RunButtons, RunStatus } from "./RunStatus";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Automation" };

const fmt = (d: Date) =>
  d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Health({ ok, name, children, fix }: { ok: boolean | "optional"; name: string; children: React.ReactNode; fix?: React.ReactNode }) {
  return (
    <div className="form-row" style={{ padding: "12px 16px", alignItems: "flex-start" }}>
      <span>
        <strong>{name}</strong>
        <span className="help">{children}</span>
        {ok !== true && fix && <span className="help" style={{ color: "var(--text)" }}>{fix}</span>}
      </span>
      {ok === true ? <Pill tone="good">✓ Working</Pill> : ok === "optional" ? <Pill>Not set up (optional)</Pill> : <Pill tone="warn">! Needs attention</Pill>}
    </div>
  );
}

export default async function Automation({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const db = getDb();
  const settings = getAppSettings(db);
  const last = lastMorningRun(db);
  const lastStarted = lastMorningRun(db, { startedOnly: true });
  const next = nextRunAt(new Date(), settings, lastStarted);
  const waiting = countByStatus(db).new ?? 0;
  const url = appUrl();

  const claude = new ClaudeCodeEngine();
  const [claudeHealth, bin, local, portal] = await Promise.all([
    claude.health(),
    claude.binPath(),
    new LocalOllamaEngine().health(),
    jobspyStatus(),
  ]);
  const account = claudeHealth.ok ? await claudeAccount(bin) : null;
  const desktop = process.env.JOB_DESKTOP === "1";
  const terminalNotifier = ["/opt/homebrew/bin/terminal-notifier", "/usr/local/bin/terminal-notifier"].some(existsSync);
  const oldSchedule = hasMorningLaunchAgent();

  const jobspyOn = jobspyConfigured();
  const portalSearches = loadSearches().filter(isEnabled).length;
  return (
    <>
      <PageHeader title="Automation" lead="Let the app look for jobs, score them and pick your best ones each morning, and check everything it needs is working." />
      <Flash msg={msg} />

      {oldSchedule && (
        <Callout tone="warn" alert title="An older schedule is still installed on this Mac">
          A launchd job (<code>com.jobsearchai.morning</code>) also runs the morning check. The schedule below replaces it, so with both on you
          would get two runs. Remove the old one to avoid that.
          <form action={removeLaunchAgentAction} style={{ marginTop: 8 }}>
            <SubmitButton size="sm" pendingLabel="Removing">Remove the old schedule</SubmitButton>
          </form>
        </Callout>
      )}

      <Section title="Schedule">
        <form action={saveScheduleAction} className="card">
          <div className="form-rows">
            <label className="form-row" htmlFor="sched-on">
              <span>
                Run the morning check automatically
                <span className="help">Finds new jobs, scores them and picks the best for Today.</span>
              </span>
              <input id="sched-on" type="checkbox" className="toggle" name="enabled" defaultChecked={settings.morningEnabled} />
            </label>
            <label className="form-row" htmlFor="sched-time">
              <span>Time of day</span>
              <input id="sched-time" type="time" name="time" defaultValue={settings.morningTime} required />
            </label>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>
            {settings.morningEnabled && next
              ? `Next run: ${next.getTime() <= Date.now() + 60_000 ? "starting now" : fmt(next)}. If the Mac is asleep or the app is closed at that time, it runs as soon as the app is open again.`
              : "Off. Nothing runs by itself; use the buttons below when you want an update."}
          </p>
          <div className="card-footer">
            <SubmitButton variant="primary" pendingLabel="Saving">Save schedule</SubmitButton>
          </div>
        </form>
      </Section>

      <Section title="Run now">
        <div className="card">
          <RunButtons waiting={waiting} />
          <p className="small muted" style={{ margin: "12px 0 0" }}>
            The morning check finds new jobs, scores them, ranks today&apos;s picks and sends a notification. Finding jobs only
            does the first step; scoring only works through the {waiting} job{waiting === 1 ? "" : "s"} waiting. Scoring takes
            several seconds per job.
          </p>
        </div>
        <div style={{ marginTop: 12 }}><RunStatus /></div>
      </Section>

      <Section title="Last run">
        <div className="card">
          {!last ? (
            <p className="muted" style={{ margin: 0 }}>No morning check has run yet.</p>
          ) : last.skipped ? (
            <p style={{ margin: 0 }}>{fmt(new Date(last.startedAt))}: did not start because {last.skipped}.</p>
          ) : (
            <>
              <p style={{ marginTop: 0 }}>
                <strong>{fmt(new Date(last.startedAt))}</strong>. {last.notification?.title.replace(/^Job Search AI: /, "")}
                {last.notification?.body ? ` ${last.notification.body}` : ""}
              </p>
              <p className="small muted">
                {last.discover?.newJobs ?? 0} new jobs found, {last.score?.scored ?? 0} scored
                {last.score?.failed ? `, ${last.score.failed} could not be scored` : ""}.
              </p>
              {last.errors && last.errors.length > 0 ? (
                <Callout tone="warn" title="What went wrong">
                  <ul className="tight small">{last.errors.slice(0, 8).map((e, i) => <li key={i}>{plainError(e)}</li>)}</ul>
                </Callout>
              ) : (
                <p className="small ok" style={{ margin: 0 }}>✓ No problems.</p>
              )}
            </>
          )}
        </div>
      </Section>

      <Section title="Health">
        <div className="card flush form-rows">
          <Health
            ok={claudeHealth.ok}
            name="Claude"
            fix={<>Install Claude Code and sign in once (run <code>claude</code> and log in), or set <code>CLAUDE_BIN</code> to its full path.</>}
          >
            {claudeHealth.ok
              ? `Found at ${bin}.${account ? (account.loggedIn ? ` Signed in${account.plan ? `, ${account.plan} plan` : ""}.` : " Not signed in: run claude once and log in.") : ""}`
              : claudeHealth.detail}
          </Health>
          <Health ok={local.ok ? true : "optional"} name="Local model (Ollama)" fix={<>Only needed if you route scoring to the local model. Install Ollama and pull the model on the Engines page.</>}>
            {local.detail}
          </Health>
          <Health
            ok={desktop || process.platform === "darwin" ? true : false}
            name="Notifications"
            fix={<>Notifications are only supported on macOS and in the desktop app.</>}
          >
            {desktop
              ? "Shown by the desktop app."
              : terminalNotifier
                ? "Using terminal-notifier; clicking one opens Today."
                : "Using macOS notifications. Install terminal-notifier (brew install terminal-notifier) to make them open Today when clicked."}
            <form action={sendTestNotificationAction} style={{ marginTop: 8 }}>
              <SubmitButton size="sm" pendingLabel="Sending">Send test notification</SubmitButton>
            </form>
          </Health>
          <Health
            ok={portal.ready ? (portalSearches > 0 ? true : "optional") : jobspyOn ? false : "optional"}
            name="LinkedIn, Indeed and Naukri search"
            fix={<>Open <Link href="/searches">Job searches</Link> and press Install; it sets everything up in your data folder.</>}
          >
            {portal.ready
              ? `Installed (python-jobspy ${portal.installedVersion}, Python ${portal.pythonVersion}). ${portalSearches} search${portalSearches === 1 ? " is" : "es are"} switched on${portalSearches ? " and run in the morning check" : ": add one on Job searches"}.`
              : !jobspyOn
                ? `Not set up. ${portal.summary} Set it up on Job searches to find jobs on these portals.`
                : `Searches are saved but the add-on is not ready. ${portal.summary}`}
          </Health>
        </div>
      </Section>

      <Section title="Chrome extension" description="In the extension's popup, paste these two values.">
        <div className="card flush form-rows">
          <div className="form-row" style={{ padding: "12px 16px" }}>
            <span><strong>App address</strong><span className="help" style={{ overflowWrap: "anywhere" }}><code>{url}</code></span></span>
            <CopyButton text={url} />
          </div>
          <div className="form-row" style={{ padding: "12px 16px" }}>
            <span><strong>Token</strong><span className="help" style={{ overflowWrap: "anywhere" }}><code>{settings.extensionToken}</code></span></span>
            <CopyButton text={settings.extensionToken} />
          </div>
        </div>
      </Section>
    </>
  );
}
