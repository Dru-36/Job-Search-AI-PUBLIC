import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { agreement, engineStats } from "@/lib/metrics";
import { Callout, PageHeader, Section, StatCard } from "../ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Claude vs local" };

const MIN_PAIRS = 100;
const MAX_HIDE_RATE = 0.05;

function pct(n: number, d: number) {
  return d ? `${Math.round((100 * n) / d)}%` : "–";
}

export default async function Compare() {
  const db = getDb();
  const a = agreement(db);
  const stats = engineStats(db);
  const hideRate = a.pairs ? a.localWouldHide / a.pairs : 0;
  const ready = a.pairs >= MIN_PAIRS && hideRate <= MAX_HIDE_RATE && a.approvedButLocalLow === 0;

  let verdict: string;
  if (a.pairs === 0) verdict = "No comparisons yet. Switch to the trial route so both engines score the same jobs.";
  else if (a.pairs < MIN_PAIRS) verdict = `Keep the trial running: ${a.pairs} of ${MIN_PAIRS} comparisons so far.`;
  else if (ready) verdict = "The local model is safe to promote: it hides almost no jobs Claude rates highly, and none you approved.";
  else verdict = "Keep Claude as primary: the local model hides too many good jobs.";

  return (
    <>
      <PageHeader
        title="Claude vs local model"
        lead="The test for switching scoring to the free local model (Scenario C). A cheap scorer is only safe if it rarely scores good jobs too low, because those never reach your shortlist and you never see the miss."
      />

      <Callout tone={ready ? "good" : a.pairs === 0 ? "accent" : "warn"} title={verdict}>
        <span className="small">
          Promotion rule: at least {MIN_PAIRS} jobs scored by both, at most {MAX_HIDE_RATE * 100}% hidden, and none of your approved jobs
          scored below {a.threshold} by the local model. {!ready && <Link href="/engines">Run the trial route</Link>}
        </span>
      </Callout>

      <div className="grid">
        <StatCard value={a.pairs} label="Jobs scored by both" />
        <StatCard value={pct(a.exact, a.pairs)} label="Same score" />
        <StatCard value={pct(a.withinOne, a.pairs)} label="Within one point" />
        <StatCard value={a.meanAbsDiff ?? "–"} label="Mean gap, points" />
        <StatCard value={a.localWouldHide} label={<>Good jobs local would hide ({pct(a.localWouldHide, a.pairs)})</>} tone={a.localWouldHide ? "warn" : undefined} />
        <StatCard value={<>{a.approvedButLocalLow} / {a.approvedWithLocalScore}</>} label="Your approvals local scored low" tone={a.approvedButLocalLow ? "bad" : undefined} />
      </div>

      <Section title="Engine reliability">
        <div className="card flush table-wrap">
          <table className="stack">
            <thead><tr><th>Engine</th><th className="num">Calls</th><th className="num">Errors</th><th className="num">Average time</th></tr></thead>
            <tbody>
              {stats.length === 0 && <tr><td colSpan={4} className="muted primary-cell">No calls yet.</td></tr>}
              {stats.map((s) => (
                <tr key={s.engine}>
                  <td className="primary-cell strong">{s.engine}</td>
                  <td className="num" data-label="Calls">{s.calls}</td>
                  <td className="num" data-label="Errors">{s.errors} ({pct(s.errors, s.calls)})</td>
                  <td className="num" data-label="Average time">{(s.avgLatencyMs / 1000).toFixed(1)} s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
