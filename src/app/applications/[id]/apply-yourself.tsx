import { applyKit, approvedCvFile, UNSENT_STAGES, type Application } from "@/lib/applications";
import type { JobRow, Profile } from "@/lib/types";
import { markAppliedAction } from "../../actions";
import { CopyButton } from "../../automation/CopyButton";
import { SubmitButton } from "../../ui";

const Lines = ({ items }: { items: { label: string; value: string }[] }) => (
  <ul className="copy-list">
    {items.map((x) => (
      <li key={x.label}><span><span className="muted">{x.label}</span><span className="value">{x.value}</span></span><CopyButton text={x.value} name={x.label} /></li>
    ))}
  </ul>
);

/** For sites the extension can't fill (Naukri, LinkedIn, most careers sites): the form, the CV and your answers in one place. */
export function ApplyYourself({ app, job, profile }: { app: Application; job: JobRow; profile: Profile }) {
  if (!UNSENT_STAGES.includes(app.stage) || job.closedAt) return null;
  const { contact, answers } = applyKit(profile, app);
  const pdf = approvedCvFile(app);
  return (
    <section className="card small" aria-labelledby="apply-yourself">
      <h2 id="apply-yourself" className="card-title">Apply yourself</h2>
      <p className="muted">For sites the extension can&apos;t fill, such as Naukri. Copy what the form asks for, then mark it as applied.</p>
      <div className="actions">
        <a href={job.url} target="_blank" rel="noreferrer" className="btn external">Open the job</a>
        {pdf && <a href={`/applications/${app.id}/cv/pdf`} className="btn" download>Download CV</a>}
      </div>
      {!pdf && app.tailored && <p className="muted">{app.approvedAt ? "The PDF of the approved CV isn't on this Mac. Send it back to review and approve it again to make a new one." : "The tailored CV can be downloaded once you approve it."}</p>}
      <details style={{ marginTop: 12 }}>
        <summary>Your details and answers</summary>
        <Lines items={[...contact, ...answers]} />
        {app.coverNote && <div style={{ marginTop: 12 }}><CopyButton text={app.coverNote} label="Copy cover note" /></div>}
      </details>
      <form action={markAppliedAction} style={{ marginTop: 16 }}>
        <input type="hidden" name="appId" value={app.id} />
        <SubmitButton pendingLabel="Saving">I&apos;ve applied</SubmitButton>
      </form>
    </section>
  );
}
