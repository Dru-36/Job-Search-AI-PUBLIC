import type { Metadata } from "next";
import { importJobAction } from "../../actions";
import Link from "next/link";
import { readPosting, type Posting } from "@/lib/posting";
import { Callout, Flash, PageHeader, SubmitButton } from "../../ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add a job" };

/** The posting behind the link, or why it couldn't be read. Nothing is stored until you press Add. */
async function read(url: string): Promise<{ job: Posting | null; problem: string | null }> {
  try {
    const job = await readPosting(url);
    return { job, problem: null };
  } catch (err) {
    const why = (err as Error).name === "TimeoutError" ? "the site took too long" : (err as Error).message;
    return { job: null, problem: why };
  }
}

export default async function NewJob({ searchParams }: { searchParams: Promise<{ msg?: string; url?: string }> }) {
  const { msg, url: asked } = await searchParams;
  const url = /^https?:\/\//i.test(asked ?? "") ? asked! : "";
  const { job, problem } = url ? await read(url) : { job: null, problem: null };
  const missing = job ? [!job.title && "title", !job.company && "company", !job.description && "description"].filter(Boolean) : [];
  return (
    <>
      <PageHeader
        title="Add a job"
        lead={<>For a job you found outside your <Link href="/companies">watch list</Link>, on LinkedIn or any careers page. Your title and location rules don&apos;t apply to it.</>}
      />
      <Flash msg={msg} />
      <form action="/jobs/new" className="card" style={{ maxWidth: 720 }}>
        <label htmlFor="link" className="label">Link to the posting</label>
        <div className="quick-add">
          <input id="link" name="url" type="url" required defaultValue={url || undefined} placeholder="https://..." autoComplete="off" />
          <button type="submit" className={job ? undefined : "primary"}>Read it</button>
        </div>
        <p className="help" style={{ marginBottom: 0 }}>The app fills in what the page says. Check it below before adding.</p>
      </form>
      {problem && <Callout tone="warn" title="That page couldn't be read">Some sites, Naukri and Indeed among them, block this. Reason: {problem}. Copy the details in below instead.</Callout>}
      {job && missing.length > 0 && <Callout tone="warn" title={`Add the ${missing.join(", ")}`}>The page didn&apos;t say, so please copy {missing.length === 1 ? "it" : "them"} in below.</Callout>}
      <form key={url} action={importJobAction} className="card" style={{ maxWidth: 720 }}>
        <input type="hidden" name="postedAt" value={job?.postedAt ?? ""} />
        <div className="field" style={{ marginTop: 0 }}>
          <label htmlFor="url" className="label">Posting URL</label>
          <input id="url" name="url" type="url" required className="wide" defaultValue={url || undefined} placeholder="https://..." autoComplete="off" />
        </div>
        <div className="grid-2">
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="title" className="label">Job title</label>
            <input id="title" name="title" required className="wide" defaultValue={job?.title} />
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="company" className="label">Company</label>
            <input id="company" name="company" required className="wide" defaultValue={job?.company} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="location" className="label">Location <span className="muted">(optional)</span></label>
          <input id="location" name="location" className="wide" placeholder="e.g. Remote, Bengaluru" defaultValue={job?.location} />
        </div>
        <div className="field">
          <label htmlFor="description" className="label">Job description</label>
          <textarea id="description" name="description" rows={12} placeholder="Paste the full description. Scoring and tailoring read it." defaultValue={job?.description} />
        </div>
        <div className="card-footer"><SubmitButton variant="primary" pendingLabel="Adding">Add job</SubmitButton></div>
      </form>
    </>
  );
}
