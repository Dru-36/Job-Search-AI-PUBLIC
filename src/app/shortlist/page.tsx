import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { decidingScore, listJobs, scoresFor } from "@/lib/jobs";
import { postedAgoText } from "@/lib/picks";
import { loadProfile } from "@/lib/profile";
import { skippedTitleHints } from "@/lib/prefilter";
import { EvidenceLine } from "../cv/evidence";
import { ContactsBadge, IntroNudge } from "../network/contacts-badge";
import { ButtonLink, Callout, EligibilityBadge, EmptyState, EngineBadge, JobDecision, JobWhy, PageHeader, Score, Segmented } from "../ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shortlist" };

export default async function Shortlist({ searchParams }: { searchParams: Promise<{ min?: string }> }) {
  const { min } = await searchParams;
  const minScore = Number(min ?? 3);
  const db = getDb();
  const jobs = listJobs(db, "scored").filter((j) => (j.fitScore ?? 0) >= minScore);
  const skipped = skippedTitleHints(db, loadProfile());

  return (
    <>
      <PageHeader
        title="Shortlist"
        eyebrow="Gate 1: your first decision"
        lead="Your call on every scored job. Approving opens a draft application; nothing is tailored or sent without you."
      />
      {skipped.total > 0 && (
        <Callout tone="accent" title="Some postings were skipped because of their titles">
          {skipped.total} posting{skipped.total === 1 ? " was" : "s were"} skipped because their titles don&apos;t match your keywords:{" "}
          {skipped.titles.map((t) => `${t.title} (${t.count})`).join(", ")}
          {skipped.titles.length < skipped.total ? "…" : ""} <Link href="/profile">Add to your keywords</Link>
        </Callout>
      )}
      <div className="row center" style={{ marginBottom: 16 }}>
        <span className="small muted" id="min-label">Minimum score</span>
        <Segmented label="Minimum score" items={[1, 3, 4].map((m) => ({ href: `/shortlist?min=${m}`, label: `${m}+`, current: m === minScore }))} />
        <span className="small muted">Showing {jobs.length} job{jobs.length === 1 ? "" : "s"} scored {minScore} and up</span>
      </div>
      {jobs.length === 0 && (
        <EmptyState title="Nothing waiting" action={<><ButtonLink href="/automation" variant="primary">Run a check now</ButtonLink> <ButtonLink href="/">Score pending jobs</ButtonLink></>}>
          New jobs appear here once they&apos;re found and scored. Run a check from Automation, or score jobs that are waiting from the Overview.
        </EmptyState>
      )}
      <div className="job-list">
        {jobs.map((job) => {
          const attempts = scoresFor(db, job.id);
          const decider = decidingScore(attempts, job.fitEngine);
          const shadow = attempts.find((a) => a.role === "shadow" && a.score !== null && a.engine !== job.fitEngine);
          return (
            <article key={job.id} className="card job" aria-labelledby={`job-${job.id}`}>
              <div className="job-main">
                <div className="job-score"><Score value={job.fitScore} large /></div>
                <div className="job-head">
                  <Link id={`job-${job.id}`} href={`/jobs/${encodeURIComponent(job.id)}`} className="job-title">{job.title}</Link>
                  <div className="job-meta">
                    <strong className="strong" style={{ color: "var(--text-2)" }}>{job.company}</strong>, {job.location || "location not stated"}
                    {postedAgoText(job.postedAt) && <div>{postedAgoText(job.postedAt)}</div>}
                  </div>
                  <div className="badges">
                    <EligibilityBadge status={job.eligibility} country={job.jobCountry} mode={job.workMode} reason={job.eligibilityReason} />
                    <ContactsBadge company={job.company} />
                    <EngineBadge engine={job.fitEngine} />
                    {shadow && <span className="badge" title="Score from the engine running alongside for comparison">Shadow ({shadow.engine}): {shadow.score}/5</span>}
                  </div>
                </div>
                {decider && <JobWhy evidence={decider.evidence.length ? <EvidenceLine evidence={decider.evidence} /> : null} chance={decider.interviewChance} reasons={decider.reasons} redFlags={decider.redFlags} />}
                <IntroNudge company={job.company} />
              </div>
              <JobDecision jobId={job.id} url={job.url} />
            </article>
          );
        })}
      </div>
    </>
  );
}
