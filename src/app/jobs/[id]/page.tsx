import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getApplicationByJob } from "@/lib/applications";
import { shortPlace } from "@/lib/text";
import { getDb } from "@/lib/db";
import { decidingScore, getJob, scoresFor } from "@/lib/jobs";
import { postedAgoText } from "@/lib/picks";
import { cvHash } from "@/lib/master-cv";
import { loadProfile } from "@/lib/profile";
import { rescoreJobAction } from "../../cv/actions";
import { EvidenceTable } from "../../cv/evidence";
import { ContactsBadge } from "../../network/contacts-badge";
import { EligibilityBadge, EmptyState, EngineBadge, Flash, JobDecision, PageHeader, Score, Section, SubmitButton } from "../../ui";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const job = getJob(getDb(), decodeURIComponent((await params).id));
  return { title: job ? `${job.title} at ${job.company}` : "Job not found" };
}

export default async function JobDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  const { id } = await params;
  const { msg } = await searchParams;
  const db = getDb();
  const job = getJob(db, decodeURIComponent(id));
  if (!job) notFound();
  const attempts = scoresFor(db, job.id);
  const profile = loadProfile();
  const evidence = decidingScore(attempts, job.fitEngine)?.evidence ?? [];
  const undecided = job.status === "scored" || job.status === "new";
  const application = getApplicationByJob(db, job.id);
  const outdated = job.status === "scored" && job.cvHash !== cvHash(profile);

  return (
    <>
      <PageHeader
        back={{ href: "/shortlist?min=1", label: "Shortlist" }}
        title={job.title}
        lead={<>{job.company}, {shortPlace(job.location) || "location not stated"}. <a href={job.url} target="_blank" rel="noreferrer" className="external">Open posting</a></>}
      />
      <Flash msg={msg} />
      <div className="card status-strip">
        <div className="badges">
          <Score value={job.fitScore} large /> <EngineBadge engine={job.fitEngine} />
          <EligibilityBadge status={job.eligibility} country={job.jobCountry} mode={job.workMode} reason={job.eligibilityReason} />
          <ContactsBadge company={job.company} />
          {job.closedAt && <span className="badge down">✗ Taken down from the board on {job.closedAt.slice(0, 10)}</span>}
        </div>
        <div className="facts">
          <span>Status: <strong>{job.status}</strong>{job.rejectReason ? ` (${job.rejectReason})` : ""}</span>
          {postedAgoText(job.postedAt) && <span>{postedAgoText(job.postedAt)}</span>}
          <span>Pre-filter: <strong>{job.prefilterReason}</strong></span>
        </div>
        {job.workAuth && (
          <p className="small muted" style={{ margin: 0 }}>
            Read from the posting: {job.workAuth.arrangement}
            {job.workAuth.countries.length ? ` · ${job.workAuth.countries.join(", ")}` : ""}
            {job.workAuth.regions.length ? ` · ${job.workAuth.regions.join(", ")}` : ""} · sponsorship {job.workAuth.sponsorship.replace("_", " ")} · relocation support {job.workAuth.relocationSupport.replace("_", " ")}
          </p>
        )}
      </div>

      {(undecided || application) && (
        <div className="card">
          {application
            ? <p style={{ margin: 0 }}>You have an application for this job. <Link href={`/applications/${application.id}`}>Open it</Link></p>
            : !job.closedAt && <JobDecision jobId={job.id} url={job.url} />}
        </div>
      )}

      <Section
        title="Your master CV against this job"
        description={outdated ? "This score was worked out from an earlier version of your master CV." : undefined}
        actions={undecided && (
          <form action={rescoreJobAction}>
            <input type="hidden" name="id" value={job.id} />
            <SubmitButton variant={outdated ? "primary" : undefined} size="sm" pendingLabel="Scoring, about 20 seconds">{job.status === "new" ? "Score now" : "Score again"}</SubmitButton>
          </form>
        )}
      >
        {evidence.length ? <EvidenceTable evidence={evidence} profile={profile} /> : <EmptyState title="No requirement check yet">Score this job to see which points on your CV match what it asks for.</EmptyState>}
      </Section>

      <Section title="Every scoring attempt" count={attempts.length}>
        {attempts.length === 0 ? (
          <EmptyState title="Not scored yet" />
        ) : (
          <div className="card flush table-wrap">
            <table className="stack">
              <thead>
                <tr><th>Engine</th><th>Role</th><th>Score</th><th>Reasons and red flags</th><th className="num">Time</th></tr>
              </thead>
              <tbody>
                {attempts.map((a, i) => (
                  <tr key={i}>
                    <td className="primary-cell"><EngineBadge engine={a.engine} /> <span className="small muted">{a.model}</span></td>
                    <td data-label="Role">{a.role}</td>
                    <td data-label="Score">{a.score !== null ? <Score value={a.score} /> : <span className="down">✗ failed</span>}</td>
                    <td className="small" data-label="Why">
                      {a.error ? <span className="down">{a.error}</span> : (
                        <ul className="tight" style={{ textAlign: "left" }}>
                          {a.interviewChance && <li><span><strong>Interview chance: {a.interviewChance.level}</strong>{a.interviewChance.reason ? `: ${a.interviewChance.reason}` : ""}</span></li>}
                          {a.reasons.map((r) => <li key={r}>{r}</li>)}
                          {a.redFlags.map((r) => <li key={r}><strong className="down">Red flag:</strong> {r}</li>)}
                        </ul>
                      )}
                    </td>
                    <td className="small num" data-label="Time">{(a.latencyMs / 1000).toFixed(1)} s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Job description">
        <div className="card"><pre className="jd">{job.description || "No description provided."}</pre></div>
      </Section>
    </>
  );
}
