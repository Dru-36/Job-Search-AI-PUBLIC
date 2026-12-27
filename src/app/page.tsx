import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { applicationsOnClosedJobs, callsToday, countByStatus } from "@/lib/jobs";
import { listApplications } from "@/lib/applications";
import { usingExampleProfile } from "@/lib/profile";
import { getRouting } from "@/lib/settings";
import { PRESETS, presetFor } from "@/lib/engines/router";
import { RunButtons, RunStatus } from "./automation/RunStatus";
import { ButtonLink, Callout, ENGINE_LABEL, Flash, PageHeader, StatCard } from "./ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "Overview | Job Search AI" } };

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const db = getDb();
  const counts = countByStatus(db);
  const routing = getRouting(db);
  const preset = presetFor(routing);
  const used = callsToday(db, "claude-code");
  const needsYou = listApplications(db, ["drafting", "review", "needs_input", "prefilled", "failed"]).length;
  const onClosed = applicationsOnClosedJobs(db);

  const stats = [
    { n: counts.new ?? 0, l: "Waiting to be scored" },
    { n: counts.scored ?? 0, l: "Scored, awaiting Gate 1" },
    { n: needsYou, l: "Applications needing you" },
    { n: counts.rejected ?? 0, l: "Rejected" },
    { n: counts.filtered_out ?? 0, l: "Filtered out by rules" },
    { n: counts.closed ?? 0, l: "Taken down before you decided" },
  ];

  return (
    <>
      <PageHeader
        title="Overview"
        lead="Find new postings, filter them with free rules, then score them through the active route."
        actions={<ButtonLink href="/today" variant="primary">Today&apos;s picks</ButtonLink>}
      />
      <Flash msg={msg} />
      {usingExampleProfile() && (
        <Callout tone="warn" title="You're using the example profile">
          Add your real roles and achievements before tailoring anything: <Link href="/setup">open the setup guide</Link> or <Link href="/profile">edit your profile</Link>.
        </Callout>
      )}

      {onClosed.length > 0 && (
        <Callout tone="bad" alert title={`${onClosed.length} application${onClosed.length > 1 ? "s are" : " is"} for postings that were taken down:`}>
          <ul className="tight">
            {onClosed.map((a) => (
              <li key={a.applicationId}>
                <Link href={`/applications/${a.applicationId}`}>{a.title}, {a.company}</Link> (taken down {a.closedAt.slice(0, 10)})
              </li>
            ))}
          </ul>
        </Callout>
      )}

      <div className="grid">
        {stats.map((s, i) => <StatCard key={s.l} value={s.n} label={s.l} tone={i === 2 && s.n > 0 ? "accent" : undefined} />)}
      </div>

      <div className="grid-2" style={{ marginTop: 28 }}>
        <section className="card" aria-labelledby="run-title">
          <h2 id="run-title" className="card-title">Run now</h2>
          <p className="small muted">These run in the background: you can leave this page and the numbers update when they finish. Scoring takes several seconds per job; for big batches, let the <Link href="/automation">morning schedule</Link> do it.</p>
          <div className="vstack">
            <RunButtons waiting={counts.new ?? 0} withLimit morning={false} />
            <RunStatus compact />
          </div>
        </section>

        <section className="card" aria-labelledby="route-title">
          <h2 id="route-title" className="card-title">
            <span>Active route: {preset ? PRESETS[preset].label : "Custom route"}</span>
            <Link href="/engines" className="small">Change</Link>
          </h2>
          <ul className="plain small vstack" style={{ gap: 4 }}>
            <li><span className="muted">Primary:</span> {ENGINE_LABEL[routing.scoring.primary]}</li>
            <li><span className="muted">Fallback:</span> {ENGINE_LABEL[routing.scoring.fallback]}</li>
            <li><span className="muted">Shadow:</span> {ENGINE_LABEL[routing.scoring.shadow]}</li>
          </ul>
          <p className="small" style={{ marginTop: 12 }}>Claude Code calls today: <strong>{used}</strong> of {routing.limits.claudeCodeDailyMax}</p>
          <div className="bar" role="img" aria-label={`${used} of ${routing.limits.claudeCodeDailyMax} calls used`}>
            <span style={{ width: `${Math.min(100, (100 * used) / Math.max(1, routing.limits.claudeCodeDailyMax))}%` }} />
          </div>
        </section>
      </div>
    </>
  );
}
