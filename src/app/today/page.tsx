import type { Metadata } from "next";
import Link from "next/link";
import { agenda } from "@/lib/agenda";
import { listApplications, STAGE_LABEL } from "@/lib/applications";
import { getAppSettings } from "@/lib/app-settings";
import { getDb } from "@/lib/db";
import { cvUsage, staleJobs } from "@/lib/master-cv";
import { countryName, PLACES, placeOf, type Place } from "@/lib/mobility";
import { lastMorningRun } from "@/lib/morning";
import { todaysPicks } from "@/lib/picks";
import { loadProfile } from "@/lib/profile";
import { getSetupStatus } from "@/lib/profile-store";
import { shortPlace } from "@/lib/text";
import { EvidenceLine } from "../cv/evidence";
import { CheckNow } from "../automation/RunStatus";
import { ContactsBadge, IntroNudge } from "../network/contacts-badge";
import { ButtonLink, EligibilityBadge, EmptyState, Flash, JobDecision, JobWhy, PageHeader, Score, Section, Segmented } from "../ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Today" };

const AGENDA_SHOWN = 6;
const STANDING_SHOWN = 5;
/** Stages where the employer has the next move, furthest along first. */
const WITH_THEM = ["offer", "interview", "screen", "submitted", "approved"] as const;

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const greeting = (hour: number) => (hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

export default async function Today({ searchParams }: { searchParams: Promise<{ msg?: string; where?: string }> }) {
  const { msg, where } = await searchParams;
  const db = getDb();
  const settings = getAppSettings(db);
  const profile = loadProfile();
  const { picks, eligible, excludedIneligible, approvalsLeft } = todaysPicks(db, settings, profile);
  const run = lastMorningRun(db);
  // "cached": never waits on the Claude CLI.
  const setup = await getSetupStatus({ claude: "cached" });
  const required = setup.steps.filter((x) => x.required);
  const doneCount = required.filter((x) => x.done).length;

  const todo = agenda(db, settings);
  const underway = listApplications(db, [...WITH_THEM]).sort((a, b) => WITH_THEM.indexOf(a.stage as (typeof WITH_THEM)[number]) - WITH_THEM.indexOf(b.stage as (typeof WITH_THEM)[number]));
  const stale = setup.profile.exists ? staleJobs(db, profile).length : 0;
  const { gaps } = cvUsage(db, 1);
  const noNumber = profile.achievements.filter((a) => !a.metric).length;

  // Your order of preference: home, remote from home, then moving abroad. Shown only when there is a choice to make.
  const home = profile.mobility?.homeCountry;
  const placed = picks.map((p) => ({ ...p, place: placeOf(p.job, home) }));
  const placeName: Record<Place, string> = { home: countryName(home) || "Home", remote: "Remote", abroad: "Abroad", unknown: "Unclear" };
  const places = PLACES.filter((p) => placed.some((x) => x.place === p));
  const chosen = places.find((p) => p === where);
  const shown = chosen ? placed.filter((p) => p.place === chosen) : placed;

  const first = setup.profile.exists ? profile.contact.firstName.trim() : "";
  const newCount = picks.filter((p) => p.isNew).length;

  return (
    <>
      <PageHeader
        title={first ? `${greeting(new Date().getHours())}, ${first}` : "Today"}
        lead={!setup.complete && todo.length === 0 ? "Finish setting up first. After that, this page tells you what to do each day." : <>
          {todo.length === 0 ? "Nothing is waiting on you" : <><strong>{plural(todo.length, "thing")}</strong> {todo.length === 1 ? "is" : "are"} waiting on you</>}
          {picks.length > 0 ? <>, and there {picks.length === 1 ? "is" : "are"} <strong>{plural(picks.length, "job")}</strong> to decide on{newCount > 0 ? `, ${newCount} new today` : ""}.</> : "."}
        </>}
      />
      <Flash msg={msg} />

      {!setup.complete && setup.next && (
        <section className="card setup-panel" aria-labelledby="finish-setup">
          <div className="setup-panel-head">
            <div>
              <h2 id="finish-setup" className="card-title" style={{ fontSize: 17, marginBottom: 2 }}>Finish setting up</h2>
              <p className="small muted" style={{ margin: 0 }}>
                {doneCount} of {required.length} steps done.{!setup.profile.exists && " Until you set up your profile, the app runs on an example one, so these picks aren't tailored to you."}
              </p>
            </div>
            <ButtonLink href={setup.next.id === "claude" ? setup.next.href : "/setup"} variant="primary">
              {doneCount === 0 ? "Start setup" : "Continue setup"}
            </ButtonLink>
          </div>
          <div className="progress" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={required.length} aria-valuenow={doneCount}><span style={{ transform: `scaleX(${doneCount / Math.max(1, required.length)})` }} /></div>
          <ul className="setup-steps">
            {required.map((x) => (
              <li key={x.id} className={x.done ? "done" : undefined}>
                <span className="mark" aria-hidden="true">{x.done ? "✓" : "○"}</span>
                {x.done ? <>{x.label}<span className="visually-hidden"> (done)</span></> : <Link href={x.href}>{x.label}<span className="visually-hidden"> (to do)</span></Link>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="hub">
        <section aria-labelledby="needs-you">
          <div className="section-header"><h2 id="needs-you">Waiting on you</h2></div>
          {todo.length === 0 ? (
            <p className="muted">You&apos;re up to date. Applications to finish and follow-ups that are due show up here.</p>
          ) : (
            <ul className="agenda">
              {todo.slice(0, AGENDA_SHOWN).map((t) => (
                <li key={t.id}>
                  <div>
                    <div className="when"><mark className={t.tone === "accent" ? undefined : t.tone}>{t.when}</mark></div>
                    <Link href={t.href} className="what">{t.title}</Link>
                    <p className="next">{t.next}</p>
                  </div>
                  <ButtonLink href={t.href}>{t.action}</ButtonLink>
                </li>
              ))}
            </ul>
          )}
          {todo.length > AGENDA_SHOWN && <p style={{ marginTop: 20 }}><Link href="/applications">{todo.length - AGENDA_SHOWN} more on Applications</Link></p>}
        </section>

        <div className="hub-side">
          <section aria-labelledby="with-them">
            <h2 id="with-them">Waiting on them</h2>
            {underway.length === 0 ? <p className="muted">No applications are out yet.</p> : (
              <ul className="standing">
                {underway.slice(0, STANDING_SHOWN).map((a) => (
                  <li key={a.id}><span className="stage">{STAGE_LABEL[a.stage]}</span><Link href={`/applications/${a.id}`}>{a.job.title} at {a.job.company}</Link></li>
                ))}
              </ul>
            )}
            {underway.length > STANDING_SHOWN && <p style={{ marginTop: 10 }}><Link href="/insights">See all {underway.length} in Pipeline</Link></p>}
          </section>

          <section aria-labelledby="cv-now">
            <h2 id="cv-now">Your master CV</h2>
            {setup.profile.exists ? (
              <>
                <p>
                  {plural(profile.achievements.length, "point")}{noNumber > 0 ? `, ${noNumber} without a number.` : ", all with a number."}
                  {stale > 0 && ` ${plural(stale, "job")} still scored against an older version.`}
                </p>
                {gaps[0] && <p className="muted">A good match asked for this and your CV doesn&apos;t show it: <span className="strong">{gaps[0].requirement}</span></p>}
                <ButtonLink href="/cv" size="sm">{stale > 0 ? "Update scores" : "Add a point"}</ButtonLink>
              </>
            ) : <><p className="muted">Not imported yet.</p><ButtonLink href="/setup" size="sm">Import your CV</ButtonLink></>}
          </section>

          <section aria-labelledby="found-one">
            <h2 id="found-one">Found a job yourself?</h2>
            <form action="/jobs/new" className="quick-add">
              <input type="url" name="url" required placeholder="Paste its link" aria-label="Link to the job posting" autoComplete="off" />
              <button type="submit">Add</button>
            </form>
          </section>
        </div>
      </div>

      <Section
        id="picks"
        title="Jobs to decide on"
        count={picks.length}
        description={<>
          The best {settings.dailyPicks} you haven&apos;t decided on, scored {settings.minPickScore} or higher{eligible > picks.length ? `, out of ${eligible}` : ""}. You can send {approvalsLeft === 0 ? "no more applications today" : `${plural(approvalsLeft, "more application")} today`}.
          {excludedIneligible > 0 && <> {excludedIneligible === 1 ? "1 job was" : `${excludedIneligible} jobs were`} left out because you couldn&apos;t legally take {excludedIneligible === 1 ? "it" : "them"}.</>}
        </>}
        actions={<ButtonLink href="/shortlist?min=1" size="sm">Full shortlist</ButtonLink>}
      >
        <div className="check-line">
          <p className="small muted">
            {!run ? <>No automatic check has run yet. <Link href="/automation">Turn on the morning schedule</Link></> : <>
              Last checked {time(run.finishedAt)}: {run.skipped ? `skipped, ${run.skipped}` : `${run.discover?.newJobs ?? 0} new, ${run.score?.scored ?? 0} scored${run.discover?.closed ? `, ${run.discover.closed} taken down` : ""}`}.{" "}
              {run.errors?.length ? <><strong className="down">{plural(run.errors.length, "problem")}: {run.errors[0]}</strong> <Link href="/automation">See details</Link></> : <Link href="/automation">Schedule</Link>}
            </>}
          </p>
          <CheckNow label="Check for new jobs" />
        </div>

        {places.length > 1 && (
          <div style={{ marginBottom: 14 }}>
            <Segmented label="Where the job is" items={[
              { href: "/today#picks", label: `All ${picks.length}`, current: !chosen },
              ...places.map((p) => ({ href: `/today?where=${p}#picks`, label: `${placeName[p]} ${placed.filter((x) => x.place === p).length}`, current: chosen === p })),
            ]} />
          </div>
        )}

        {picks.length === 0 && (
          <EmptyState title="No jobs to decide on" action={<ButtonLink href="/shortlist?min=1">Open the full shortlist</ButtonLink>}>
            {run ? "The next check will add new jobs. " : ""}Every scored job, including lower scores, is on the shortlist.
          </EmptyState>
        )}

        <div className="job-list">
          {shown.map(({ rank, job, isNew, track, reasons, redFlags, interviewChance, evidence, postedAgo }) => (
            <article key={job.id} className="card job" aria-labelledby={`job-${rank}`}>
              <div className="job-main">
                <div className="job-score"><Score value={job.fitScore} large /></div>
                <div className="job-head">
                  <Link id={`job-${rank}`} href={`/jobs/${encodeURIComponent(job.id)}`} className="job-title">{job.title}</Link>
                  <div className="job-meta">
                    <strong className="strong" style={{ color: "var(--text-2)" }}>{job.company}</strong>, {shortPlace(job.location) || "location not stated"}
                    {postedAgo && <div>{postedAgo}</div>}
                  </div>
                  <div className="badges">
                    {isNew && <span className="badge cc">New today</span>}
                    <EligibilityBadge status={job.eligibility} country={job.jobCountry} mode={job.workMode} reason={job.eligibilityReason} />
                    <ContactsBadge company={job.company} />
                    {track && <span className="badge">CV: {track.name}</span>}
                  </div>
                </div>
                <JobWhy evidence={evidence.length ? <EvidenceLine evidence={evidence} /> : null} chance={interviewChance} reasons={reasons} redFlags={redFlags} />
                <IntroNudge company={job.company} />
              </div>
              <JobDecision jobId={job.id} url={job.url} />
            </article>
          ))}
        </div>
      </Section>
    </>
  );
}
