import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import {
  ASK_LABEL, ASK_NEXT, companiesMatch, contactCount, dueFollowUps, getContact, isoDate, listAsks, listContacts, relationshipFacts, type ReferralAsk,
} from "@/lib/network";
import { CopyButton } from "../automation/CopyButton";
import { ButtonLink, Callout, EmptyState, Flash, PageHeader, Pill, Section, SubmitButton, type Tone } from "../ui";
import {
  addContactAction, askNotesAction, askStatusAction, deleteAskAction, deleteContactAction, draftAction, followUpAction, importConnectionsAction,
  saveMessageAction, updateContactAction,
} from "./actions";
import s from "./network.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "People you know" };
const PAGE = 25;
const TONE: Record<string, Tone | "neutral"> = { drafted: "neutral", asked: "accent", replied: "good", referred: "good", declined: "bad", no_reply: "warn" };
const nice = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "–");

function AskCard({ ask, company, today }: { ask: ReferralAsk; company?: string; today: string }) {
  const errors = ask.flags.filter((f) => f.severity === "error");
  const overdue = ask.status === "asked" && ask.followUpOn && ask.followUpOn <= today;
  const hidden = <>{company && <input type="hidden" name="company_filter" value={company} />}<input type="hidden" name="id" value={ask.id} /></>;
  return (
    <div className={`card ${s.ask}`} id={`ask-${ask.id}`}>
      <div className={s.head}>
        <strong>{ask.contactName} · {ask.jobTitle} at {ask.company}</strong>
        <Pill tone={TONE[ask.status]}>{ASK_LABEL[ask.status]}</Pill>
      </div>
      <p className="muted small">
        {ask.askedOn ? `Asked ${nice(ask.askedOn)}` : "Not sent yet"}
        {ask.followUpOn && <> · follow up {overdue ? <strong>due {nice(ask.followUpOn)}</strong> : nice(ask.followUpOn)}</>}
        {ask.achievementIds.length > 0 && <> · cites {ask.achievementIds.join(", ")}</>}
      </p>
      {ask.message && (
        <form action={saveMessageAction}>
          {hidden}
          <textarea className={s.msg} name="message" defaultValue={ask.message} aria-label="Message" />
          {ask.flags.map((f) => <p key={f.id} className={`${s.flag} ${s[f.severity]}`}>{f.severity === "error" ? "Problem: " : "Note: "}{f.message}</p>)}
          <div className={s.row}>
            {errors.length === 0 && <CopyButton text={ask.message} label="Copy message" />}
            <SubmitButton size="sm">Save edits</SubmitButton>
            {ask.jobUrl && <a href={ask.jobUrl} target="_blank" rel="noreferrer" className="small">Open role</a>}
          </div>
        </form>
      )}
      <div className={s.row}>
        {ASK_NEXT[ask.status].filter((n) => !(n === "asked" && errors.length > 0 && ask.status === "drafted")).map((n) => (
          <form key={n} action={askStatusAction}>{hidden}<input type="hidden" name="status" value={n} />
            <SubmitButton size="sm" variant={n === "asked" || n === "referred" ? "primary" : "secondary"}>
              {n === "asked" ? (ask.status === "no_reply" ? "Asked again" : "I sent it") : n === "replied" ? "They replied" : n === "referred" ? "Referred me" : n === "declined" ? "Declined" : "No reply"}
            </SubmitButton></form>
        ))}
        {(ask.status === "asked" || ask.status === "no_reply") && (
          <form action={followUpAction} className="inline">{hidden}
            <input type="date" name="date" defaultValue={ask.followUpOn ?? today} aria-label="Follow-up date" />
            <SubmitButton size="sm">Set follow-up</SubmitButton></form>
        )}
        <form action={deleteAskAction}>{hidden}<SubmitButton size="sm" variant="ghost">Delete</SubmitButton></form>
      </div>
      <form action={askNotesAction} className={s.row}>{hidden}
        <input name="notes" defaultValue={ask.notes} placeholder="Notes" aria-label="Notes" style={{ flex: 1, minWidth: 160 }} />
        <SubmitButton size="sm">Save note</SubmitButton></form>
    </div>
  );
}

export default async function NetworkPage({ searchParams }: { searchParams: Promise<{ msg?: string; q?: string; company?: string; ask?: string; page?: string }> }) {
  const { msg, q, company, ask, page } = await searchParams;
  const db = getDb();
  const today = isoDate();
  const total = contactCount(db);
  const due = dueFollowUps(db, today);
  const asks = listAsks(db, { company });
  const pageNo = Math.max(1, Number(page) || 1);
  const people = company
    ? { contacts: (listContacts(db, { limit: 5000 }).contacts).filter((c) => companiesMatch(c.company, company)), total: 0 }
    : listContacts(db, { q, limit: PAGE, offset: (pageNo - 1) * PAGE });
  const shown = company ? people.contacts.length : people.total;
  const target = ask ? getContact(db, Number(ask)) : null;
  const jobs = target
    ? (db.prepare("SELECT id, title, company, url FROM jobs WHERE status != 'rejected' AND lower(company) LIKE ? ORDER BY COALESCE(fit_score, 0) DESC LIMIT 40")
        .all(`${target.company.toLowerCase().split(/\s+/)[0]}%`) as { id: string; title: string; company: string; url: string }[])
        .filter((j) => companiesMatch(j.company, target.company)).slice(0, 15)
    : [];
  const keepCompany = company ? <input type="hidden" name="company_filter" value={company} /> : null;

  return (
    <>
      <PageHeader title="People you know" lead="Referrals convert three to five times better than cold applications. Import your LinkedIn connections, then ask the right person for an introduction. The app only drafts: you send every message yourself." />
      <Flash msg={msg} />
      {due.length > 0 && (
        <Section title="Follow up today" count={due.length} description="You asked, and four days have passed. A short, friendly nudge is normal.">
          {due.map((a) => <AskCard key={a.id} ask={a} company={company} today={today} />)}
        </Section>
      )}

      {target && (
        <Section id="ask-form" title={`Ask ${target.name} for an introduction`}>
          <form action={draftAction} className="card">
            {keepCompany}<input type="hidden" name="contactId" value={target.id} />
            <p className="muted small">How you know them: <strong>{relationshipFacts(target) || "nothing recorded"}</strong>. The message won&apos;t claim more than this.{" "}
              {!target.relationship && "Add it below the contact first if there is more to say."}</p>
            {jobs.length > 0 && (
              <div className="field"><label className="label" htmlFor="jobId">A role the app found at {target.company}</label>
                <select id="jobId" name="jobId" defaultValue={jobs[0].id}>
                  {jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
                  <option value="">Another role (fill in below)</option>
                </select></div>
            )}
            <div className={s.grid2}>
              <div className="field"><label className="label" htmlFor="title">Role title</label><input id="title" name="title" className="wide" /></div>
              <div className="field"><label className="label" htmlFor="company">Company</label><input id="company" name="company" className="wide" defaultValue={target.company} /></div>
            </div>
            <div className="field"><label className="label" htmlFor="url">Link to the role</label><input id="url" name="url" className="wide" placeholder="https://" /></div>
            <div className={s.row}><SubmitButton variant="primary" pendingLabel="Drafting (up to a minute)">Draft with Claude</SubmitButton><ButtonLink href={company ? `/network?company=${encodeURIComponent(company)}` : "/network"} variant="ghost">Cancel</ButtonLink></div>
          </form>
        </Section>
      )}

      <Section title="Your asks" count={asks.length} description={company ? `Only ${company}.` : undefined}>
        {asks.length === 0 ? <EmptyState title="No asks yet">Pick someone below and choose “Ask for an introduction”.</EmptyState>
          : asks.map((a) => <AskCard key={a.id} ask={a} company={company} today={today} />)}
      </Section>

      <Section title={company ? `People you know at ${company}` : "Your contacts"} count={shown}
        actions={company ? <ButtonLink href="/network" size="sm">Show everyone</ButtonLink> : undefined}>
        {!company && (
          <form className="inline" style={{ marginBottom: 8 }}>
            <input name="q" defaultValue={q} placeholder="Search name, company or role" aria-label="Search contacts" />
            <SubmitButton size="sm">Search</SubmitButton>
          </form>
        )}
        {people.contacts.length === 0 ? (
          <EmptyState title={total === 0 ? "No contacts yet" : "Nobody matches"}>{total === 0 ? "Import your LinkedIn export or add someone below." : "Try another search."}</EmptyState>
        ) : (
          <div className="card">
            {people.contacts.map((c) => (
              <div key={c.id} className={s.person}>
                <div className={s.who}>
                  <strong>{c.url ? <a href={c.url} target="_blank" rel="noreferrer">{c.name}</a> : c.name}</strong>
                  <span className="muted small">{[c.position, c.company].filter(Boolean).join(" at ")}</span>
                  <span className="small">{relationshipFacts(c) || <span className="muted">How you know them: not recorded</span>}</span>
                  <details>
                    <summary className="small">Edit</summary>
                    <form action={updateContactAction}>{keepCompany}<input type="hidden" name="id" value={c.id} />
                      <div className="field"><label className="label">How you know them</label><input name="relationship" className="wide" defaultValue={c.relationship} placeholder="e.g. worked together at Acme 2019-2021" /></div>
                      <div className="field"><label className="label">Notes</label><input name="notes" className="wide" defaultValue={c.notes} /></div>
                      <input type="hidden" name="position" value={c.position} />
                      <div className={s.row}><SubmitButton size="sm">Save</SubmitButton></div></form>
                    <form action={deleteContactAction}>{keepCompany}<input type="hidden" name="id" value={c.id} /><SubmitButton size="sm" variant="ghost">Remove contact</SubmitButton></form>
                  </details>
                </div>
                <ButtonLink size="sm" href={`/network?ask=${c.id}${company ? `&company=${encodeURIComponent(company)}` : ""}#ask-form`}>Ask for an introduction</ButtonLink>
              </div>
            ))}
          </div>
        )}
        {!company && people.total > PAGE && (
          <div className={s.row}>
            {pageNo > 1 && <ButtonLink size="sm" href={`/network?page=${pageNo - 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}>Previous</ButtonLink>}
            <span className="muted small">Page {pageNo} of {Math.ceil(people.total / PAGE)}</span>
            {pageNo * PAGE < people.total && <ButtonLink size="sm" href={`/network?page=${pageNo + 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}>Next</ButtonLink>}
          </div>
        )}
      </Section>

      <Section title="Add people" id="add">
        <div className="grid-2">
          <form action={importConnectionsAction} className="card" encType="multipart/form-data">
            <div className="card-title">Import from LinkedIn</div>
            <ol className="small" style={{ margin: "0 0 8px", paddingLeft: 20 }}>
              <li>On LinkedIn, open <strong>Me</strong>, then <strong>Settings &amp; Privacy</strong>, then <strong>Data privacy</strong>.</li>
              <li>Choose <strong>Get a copy of your data</strong>, tick <strong>Connections</strong> (or pick the larger archive, which includes it), and <strong>Request archive</strong>. LinkedIn asks for your password.</li>
              <li>LinkedIn emails you a download link. Preparing it can take some minutes, and for the larger archive up to a day or two, so you can come back later.</li>
              <li>Unzip the download and choose <strong>Connections.csv</strong> below.</li>
            </ol>
            <p className="small muted">Import it again any time: people already here are updated, not duplicated, and what you wrote about them is kept. Some emails are blank because LinkedIn only includes people who allow it. The file is read once and deleted; contacts stay on this Mac. LinkedIn&apos;s layout can change; if the import says it doesn&apos;t recognise the file, add the person by hand below.</p>
            <input type="file" name="file" accept=".csv,text/csv" aria-label="Connections.csv" />
            <div className={s.row}><SubmitButton variant="primary" pendingLabel="Importing">Import connections</SubmitButton></div>
          </form>
          <form action={addContactAction} className="card">
            <div className="card-title">Add one person</div>
            <div className={s.grid2}>
              <div className="field"><label className="label">Name</label><input name="name" className="wide" required /></div>
              <div className="field"><label className="label">Company</label><input name="company" className="wide" required /></div>
              <div className="field"><label className="label">Their role</label><input name="position" className="wide" /></div>
              <div className="field"><label className="label">Profile link or email</label><input name="url" className="wide" placeholder="Optional" /></div>
            </div>
            <div className="field"><label className="label">How you know them</label><input name="relationship" className="wide" placeholder="e.g. we were on the same team at Acme" /></div>
            <div className={s.row}><SubmitButton variant="primary">Save person</SubmitButton></div>
          </form>
        </div>
      </Section>
      {total === 0 && <Callout title="Privacy">Your contacts are stored only in this app&apos;s local database. Nothing is sent anywhere except the one name, role and your achievements Claude sees when you ask for a draft. <Link href="/profile">Your profile</Link> supplies the achievements.</Callout>}
    </>
  );
}
