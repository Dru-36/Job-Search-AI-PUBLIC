import type { Metadata } from "next";
import Link from "next/link";
import { experienceYears } from "@/lib/cv";
import { getDb } from "@/lib/db";
import { cvUsage, staleJobs } from "@/lib/master-cv";
import { readOwnProfile } from "@/lib/profile-store";
import { rolesByRecency } from "@/lib/tracks";
import type { Achievement, Role } from "@/lib/types";
import { ButtonLink, Callout, EmptyState, Flash, PageHeader, Section, SubmitButton } from "../ui";
import { addPointAction, removePointAction, saveSkillsAction, updatePointAction } from "./actions";
import { RescoreAll } from "./rescore";
import styles from "./cv.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Master CV" };

export default async function MasterCv({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const own = readOwnProfile();
  if (!own.exists) {
    return (
      <>
        <PageHeader title="Master CV" />
        <EmptyState title="No master CV yet" action={<ButtonLink href="/setup" variant="primary">Import your CV</ButtonLink>}>
          Import your CV once in the Setup guide. After that you view it, change it and add points to it here.
        </EmptyState>
      </>
    );
  }
  if ("error" in own) {
    return (
      <>
        <PageHeader title="Master CV" />
        <Callout tone="bad" alert title="Your master CV can't be opened">{own.error}</Callout>
        <p><Link href="/profile">See the details on Profile</Link></p>
      </>
    );
  }

  const profile = own.value;
  const db = getDb();
  const { used, gaps } = cvUsage(db);
  const stale = staleJobs(db, profile).length;
  const roles = rolesByRecency(profile);
  const known = new Set(roles.map((r) => r.id));
  const other = profile.achievements.filter((a) => !a.roleId || !known.has(a.roleId));
  const years = experienceYears(profile);
  const noNumber = profile.achievements.filter((a) => !a.metric).length;
  const points = (list: Achievement[]) => (
    <ul className={styles.points}>{list.map((a) => <Point key={a.id} point={a} roles={roles} used={used.get(a.id) ?? 0} />)}</ul>
  );

  return (
    <>
      <PageHeader
        title="Master CV"
        lead="The base for everything: each job is scored against all of this, and a tailored CV can only use what is here."
        actions={<ButtonLink href="/cv/master" external size="sm">View as a document</ButtonLink>}
      />
      <Flash msg={msg} />
      {stale > 0 && (
        <Callout tone="warn" title={`${stale} undecided job${stale === 1 ? " was" : "s were"} scored against an earlier version`}>
          Scores don&apos;t change by themselves when you edit your CV. When you&apos;ve finished editing, score them again. Each job is one call on your Claude plan.
        </Callout>
      )}
      <RescoreAll count={stale} />

      <section className="card" aria-labelledby="cv-name">
        <div className={styles.head}>
          <div>
            <h2 id="cv-name" className="card-title">{profile.name}</h2>
            <p className={styles.headline}>{profile.headline}{years ? <span className="muted">, {years}</span> : null}</p>
          </div>
          <ButtonLink href="/profile?tab=about" size="sm">Edit details</ButtonLink>
        </div>
        {profile.summary ? <p className="quote">{profile.summary}</p> : <p className="muted">No summary yet.</p>}
      </section>

      <Section
        title="Experience"
        count={profile.achievements.length}
        description={noNumber ? `${noNumber} of ${profile.achievements.length} points have no number. A number (users, revenue, time saved, team size) is what recruiters read first.` : undefined}
        actions={<ButtonLink href="/profile?tab=experience" size="sm">Edit roles</ButtonLink>}
      >
        <div className="vstack">
          {roles.map((r) => (
            <section key={r.id} className="card" aria-label={`${r.title}, ${r.company}`}>
              <div className={styles.head}>
                <h3 className={styles.role}>{r.title}, {r.company}</h3>
                <span className="small muted nowrap">{r.start} to {r.end ?? "present"}</span>
              </div>
              {points(profile.achievements.filter((a) => a.roleId === r.id))}
              <details className={styles.add}>
                <summary>Add a point</summary>
                <PointForm action={addPointAction} roles={roles} roleId={r.id} button="Add point" />
              </details>
            </section>
          ))}
          <section className="card" aria-label="Points not tied to a role">
            <h3 className={styles.role}>Not tied to a role</h3>
            {other.length > 0 ? points(other) : <p className="small muted">Side projects, awards or talks go here.</p>}
            <details className={styles.add}>
              <summary>Add a point</summary>
              <PointForm action={addPointAction} roles={roles} button="Add point" />
            </details>
          </section>
        </div>
      </Section>

      {gaps.length > 0 && (
        <Section title="What good matches ask for that your CV doesn't show" description="From the open jobs scored so far. If you have done one of these, add a point for it above. If you haven't, leave it.">
          <ul className="card tight">
            {gaps.map((g, i) => <li key={i}>{g.requirement} <span className="small muted">· <Link href={`/jobs/${encodeURIComponent(g.jobId)}`}>{g.title}, {g.company}</Link></span></li>)}
          </ul>
        </Section>
      )}

      <Section title="Skills" count={profile.skills.length} description="A skill counts for more when a point above shows you using it.">
        <form action={saveSkillsAction} className="card" key={profile.skills.join()}>
          <label htmlFor="skills">Separate skills with commas</label>
          <textarea id="skills" name="skills" rows={3} defaultValue={profile.skills.join(", ")} />
          <div className="actions"><SubmitButton>Save skills</SubmitButton></div>
        </form>
      </Section>

      <Section title="Education and languages" actions={<ButtonLink href="/profile?tab=skills" size="sm">Edit</ButtonLink>}>
        <div className="card">
          {profile.education.map((e, i) => <div key={i}>{e.degree}, {e.school}{e.year ? ` (${e.year})` : ""}</div>)}
          {profile.languages?.length ? <div className="muted">{profile.languages.map((l) => `${l.language} (${l.level})`).join(", ")}</div> : null}
          {!profile.education.length && !profile.languages?.length && <span className="muted">Nothing added yet.</span>}
        </div>
      </Section>
    </>
  );
}

function Point({ point, roles, used }: { point: Achievement; roles: Role[]; used: number }) {
  return (
    <li>
      <div>{point.text}</div>
      <div className="badges">
        {point.metric ? <span className="badge ok-badge">{point.metric}</span> : <span className="badge">No number</span>}
        {used > 0 && <span className="badge cc">Supports {used} open job{used === 1 ? "" : "s"}</span>}
      </div>
      {/* Keyed by content, so a saved edit closes the form and shows the saved text. */}
      <details key={`${point.text}|${point.metric}|${point.roleId}`}>
        <summary aria-label={`Edit: ${point.text.slice(0, 60)}`}>Edit</summary>
        <PointForm action={updatePointAction} roles={roles} roleId={point.roleId} point={point} button="Save point" />
        <form action={removePointAction}>
          <input type="hidden" name="id" value={point.id} />
          <SubmitButton variant="danger" size="sm">Remove this point</SubmitButton>
        </form>
      </details>
    </li>
  );
}

function PointForm({ action, roles, roleId, point, button }: { action: (f: FormData) => Promise<void>; roles: Role[]; roleId?: string; point?: Achievement; button: string }) {
  return (
    <form action={action} className={styles.form}>
      {point && <input type="hidden" name="id" value={point.id} />}
      <label>What you did and what came of it
        <textarea name="text" rows={3} maxLength={600} required defaultValue={point?.text} placeholder="Launched an AI assistant for field teams, used in 4 states" />
      </label>
      <div className={styles.pair}>
        <label>The number (optional)
          <input name="metric" defaultValue={point?.metric} placeholder="cut report time 35%" autoComplete="off" />
        </label>
        <label>Role
          <select name="roleId" defaultValue={roleId ?? ""}>
            <option value="">Not tied to a role</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.title}, {r.company}</option>)}
          </select>
        </label>
      </div>
      <div className="actions"><SubmitButton variant="primary">{button}</SubmitButton></div>
    </form>
  );
}
