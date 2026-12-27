import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { listApplications, STAGE_LABEL, type Stage } from "@/lib/applications";
import { CHANNEL_SHORT } from "@/lib/channels";
import { followUpState } from "@/lib/followup";
import { ButtonLink, EmptyState, Flash, PageHeader, Score, Section, SubmitButton } from "../ui";
import { draftFollowUpAction } from "../insights/actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Applications" };

const GROUPS: { title: string; stages: Stage[]; note: string }[] = [
  { title: "Needs you", stages: ["drafting", "review", "needs_input", "prefilled", "failed"], note: "Tailor, review, answer new questions, or click Submit yourself." },
  { title: "With the extension", stages: ["approved"], note: "Approved at Gate 2, waiting for the extension's next poll." },
  { title: "In process", stages: ["submitted", "screen", "interview", "offer"], note: "Update these from employer replies on each application, or type /status in Claude Code to read them from your Gmail." },
  { title: "Closed", stages: ["rejected", "no_response", "withdrawn"], note: "" },
];

const CHECK = { pending: "Not checked yet", passed: "Passed", flagged: "Read the notes", stale: "Check again" } as const;

export default async function Applications({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const apps = listApplications(getDb());

  const needsYou = apps.filter((a) => GROUPS[0].stages.includes(a.stage)).length;

  return (
    <>
      <PageHeader
        title="Applications"
        lead={<>Every job you approved at Gate 1, from draft to offer.{needsYou > 0 && <> <strong>{needsYou} need{needsYou === 1 ? "s" : ""} you.</strong></>}</>}
      />
      <Flash msg={msg} />
      {apps.length === 0 && (
        <EmptyState title="No applications yet" action={<ButtonLink href="/today" variant="primary">See today&apos;s picks</ButtonLink>}>
          Approve a job on Today or the <Link href="/shortlist">shortlist</Link> and its draft application shows up here.
        </EmptyState>
      )}
      {GROUPS.map((g) => {
        const rows = apps.filter((a) => g.stages.includes(a.stage));
        if (!rows.length) return null;
        return (
          <Section key={g.title} title={g.title} count={rows.length} description={g.note || undefined}>
            <div className="card flush table-wrap">
              <table className="stack">
                <thead><tr><th>Job</th><th>Fit</th><th>Stage</th><th>Channel</th><th>Check</th><th>Updated</th></tr></thead>
                <tbody>
                  {rows.map((a) => {
                    const flagged = a.flags.some((f) => f.severity === "error");
                    return (
                      <tr key={a.id}>
                        <td className="primary-cell">
                          <Link href={`/applications/${a.id}`} className="strong">{a.job.title}</Link>
                          <div className="small muted">{a.job.company}</div>
                        </td>
                        <td data-label="Fit"><Score value={a.job.fitScore} /></td>
                        <td data-label="Stage">
                          <span className="badges">
                            <span className="badge stage">{STAGE_LABEL[a.stage]}</span>
                            {a.job.closedAt && <span className="badge down">✗ Posting closed</span>}
                            {a.dryRun && a.stage === "approved" && <span className="badge">dry run</span>}
                          </span>
                        </td>
                        <td data-label="Channel" className="small">
                          <span>{CHANNEL_SHORT[a.channel]}{a.channelNote ? <span className="muted"> · {a.channelNote}</span> : null}</span>
                          {followUpState(a) === "eligible" && (
                            <form action={draftFollowUpAction} style={{ marginTop: 6 }}>
                              <input type="hidden" name="appId" value={a.id} />
                              <input type="hidden" name="returnTo" value="/applications" />
                              <SubmitButton size="sm" pendingLabel="Drafting">Draft a follow-up</SubmitButton>
                            </form>
                          )}
                          {a.followedUpAt && (
                            <div className="muted">
                              Followed up on {a.followedUpAt.slice(0, 10)}
                              {a.followupText && (
                                <details>
                                  <summary>Show the message</summary>
                                  <textarea readOnly rows={4} defaultValue={a.followupText} aria-label="Follow-up message to copy" style={{ marginTop: 6 }} />
                                </details>
                              )}
                            </div>
                          )}
                        </td>
                        <td data-label="Check" className="small">
                          <span>{flagged ? <strong className="down">Claims to fix</strong> : CHECK[a.checkStatus]}</span>
                        </td>
                        <td data-label="Updated" className="small muted nowrap">{a.updatedAt.slice(0, 10)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Section>
        );
      })}
    </>
  );
}
