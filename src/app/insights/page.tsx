import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { getAppSettings } from "@/lib/app-settings";
import { CHANNEL_SHORT } from "@/lib/channels";
import { insights, MATURE_AFTER_DAYS, MIN_RATE_SAMPLE, pipeline, READABLE_OVERALL, readRate, type BreakdownRow, type WeekRow } from "@/lib/metrics";
import { countryName, MODE_LABEL } from "@/lib/mobility";
import { loadProfile } from "@/lib/profile";
import { trackById } from "@/lib/tracks";
import { setStageAction } from "../actions";
import { EmptyState, Flash, PageHeader, pct, Pill, Section, StatCard, SubmitButton } from "../ui";
import { draftFollowUpAction, saveInboundContactsAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pipeline" };

/**
 * A rate, or when it rests on too few applications, the counts and "too few to read" instead of a percentage.
 * With `overall`, a readable rate under about 100 applications is still marked as an early read.
 */
function Rate({ count, of, overall }: { count: number; of: number; overall?: boolean }) {
  if (of === 0) return <span className="muted">none yet</span>;
  const r = readRate(count, of);
  if (r.rate === null) return <span>{count} of {of}<span className="muted small">, too few to read</span></span>;
  return <span>{pct(r.rate)}<span className="muted small"> ({count} of {of}){overall && of < READABLE_OVERALL ? ", early read" : ""}</span></span>;
}

const day = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return y ? `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].at(m - 1)} ${d}` : iso;
};

/** Applications submitted per week: one bar a week with its number on top; replies and interviews are in the table below. */
function WeeklyChart({ weeks }: { weeks: WeekRow[] }) {
  const max = Math.max(4, ...weeks.map((w) => w.applied));
  return (
    <ul className="weeks" aria-label="Applications submitted per week, last 12 weeks">
      {weeks.map((w, i) => (
        <li key={w.week} className={w.applied ? undefined : "zero"} title={`Week of ${day(w.week)}: ${w.applied} applied, ${w.responses} responses, ${w.interviews} interviews`}>
          <span className="visually-hidden">Week of {day(w.week)}: {w.applied}</span>
          <div className="plot" aria-hidden="true">
            {w.applied > 0 && <span className="n">{w.applied}</span>}
            {/* 80% leaves room for the number above the tallest bar */}
            <span className="col" style={w.applied ? { height: `${(80 * w.applied) / max}%` } : undefined} />
          </div>
          {/* Every third label, ending on the current week, so they fit on a phone */}
          <span className="when" aria-hidden="true">{(weeks.length - 1 - i) % 3 === 0 ? day(w.week) : ""}</span>
        </li>
      ))}
    </ul>
  );
}

function Breakdown({ title, rows }: { title: string; rows: BreakdownRow[] }) {
  const col = title.replace("By ", "").replace(/^./, (c) => c.toUpperCase());
  return (
    <div className="card flush table-wrap">
      <strong className="table-title">{title}</strong>
      {rows.length === 0 ? (
        <p className="small muted" style={{ padding: "0 16px 12px", margin: 0 }}>No applications yet.</p>
      ) : (
        <table className="stack">
          <thead><tr><th>{col}</th><th className="num">Applied</th><th className="num">Replies</th><th className="num">Recruiter screens</th><th className="num">Interviews</th><th className="num">Screen rate</th><th className="num">Applied per interview</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="primary-cell strong">{r.key}</td>
                <td className="num" data-label="Applied">{r.applied}</td>
                <td className="num" data-label="Replies">{r.responses}</td>
                <td className="num" data-label="Recruiter screens">{r.screens}</td>
                <td className="num" data-label="Interviews">{r.interviews}</td>
                <td className="num" data-label="Screen rate"><Rate count={r.screens} of={r.applied} /></td>
                <td className="num" data-label="Applied per interview">{r.interviews && r.applied >= MIN_RATE_SAMPLE ? (r.applied / r.interviews).toFixed(1) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** The one follow-up: a button to draft it, or the date it was drafted and the text to copy. */
function FollowUp({ id, followedUpAt, text, returnTo }: { id: number; followedUpAt: string | null; text: string | null; returnTo: string }) {
  if (followedUpAt) {
    return (
      <div className="small">
        <span>Followed up on {followedUpAt.slice(0, 10)}</span>
        {text && (
          <details>
            <summary>Show the message</summary>
            <textarea readOnly rows={4} defaultValue={text} aria-label="Follow-up message to copy" style={{ marginTop: 6 }} />
            <span className="help muted">Copy it and send it yourself; the app never sends anything.</span>
          </details>
        )}
      </div>
    );
  }
  return (
    <form action={draftFollowUpAction} className="inline">
      <input type="hidden" name="appId" value={id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <SubmitButton pendingLabel="Drafting">Draft a follow-up</SubmitButton>
    </form>
  );
}

export default async function Pipeline({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const db = getDb();
  const settings = getAppSettings(db);
  const profile = loadProfile();
  const p = pipeline(db, {
    trackName: (id) => trackById(profile, id)?.name ?? "Master CV",
    countryName: (c, m) => (m === "remote_from_home" ? MODE_LABEL.remote_from_home : m === "home" ? `${countryName(c)} (home)` : c ? countryName(c) : "Not checked"),
  });
  const i = insights(db);
  const t = p.tiles;
  const top = Math.max(1, ...i.funnel.map((f) => f.count));

  const q = p.qualified;
  const byChannel = q.byChannel.map((c) => `${CHANNEL_SHORT[c.channel]} ${c.count}`).join(" · ");
  const tiles = [
    { n: t.applied, l: "Applied", note: "submitted, by you or the extension" },
    { n: q.total, l: "Qualified conversations", note: <>{q.thisWeek} this week, <Rate count={q.total} of={t.applied} overall />{byChannel && <><br />{byChannel}</>}</> },
    { n: t.active, l: "Active", note: "submitted, screen or interview" },
    { n: t.responses, l: "Replies", note: <>any reply, <Rate count={t.responses} of={t.applied} overall /></> },
    { n: t.interviews, l: "Interviews", note: <Rate count={t.interviews} of={t.applied} overall /> },
    { n: p.applicationsPerInterview ?? "–", l: "Applied per interview", note: p.applicationsPerInterview === null ? `${t.applied} applied, ${t.interviews} interview${t.interviews === 1 ? "" : "s"}: too few to read` : "lower is better" },
    { n: t.offers, l: "Offers", note: <Rate count={t.offers} of={t.applied} overall /> },
    { n: t.rejected, l: "Rejected", note: "by the employer" },
    { n: t.noResponse, l: "No response", note: `after ${settings.noResponseDays} days` },
    { n: t.withdrawn, l: "Withdrawn", note: "by you" },
  ];
  const ra = p.rejectedAfter;

  return (
    <>
      <PageHeader
        title="Pipeline"
        lead={<>Every application from submission to offer. The first win is a <strong>qualified conversation</strong>: a recruiter screen call, which is the step your CV controls.
          {p.medianDaysToResponse !== null && <> Employers take a median of <strong>{p.medianDaysToResponse} days</strong> to reply.</>}</>}
      />
      <Flash msg={msg} />

      <div className="grid">
        {tiles.map((x) => <StatCard key={x.l} value={x.n} label={x.l} note={x.note} tone={x.l === "Qualified conversations" && Number(x.n) > 0 ? "accent" : x.l === "Offers" && Number(x.n) > 0 ? "good" : undefined} />)}
      </div>
      <p className="small muted">
        Rates become readable around {READABLE_OVERALL} applications overall, and {MIN_RATE_SAMPLE}+ in any group you compare. Below {MIN_RATE_SAMPLE} you see the counts and &quot;too few to read&quot;, never a bare percentage.
        Replies take 1 to 4 weeks, so the latest weeks always look worse than they are.
        {t.applied < READABLE_OVERALL && <> {t.applied} applied so far.</>}
        {" "}For cold applications, a recruiter call on roughly 2 to 6 in 100 is a typical result (a recruiter&apos;s estimate, not a target).
      </p>

      <Section title="Applications per week">
        <div className="card chart">
          <WeeklyChart weeks={p.weeks} />
          <details className="small">
            <summary>Show as a table (responses and interviews per week too)</summary>
            <div className="table-wrap">
              <table className="stack">
                <thead><tr><th>Week of</th><th className="num">Applied</th><th className="num">Responses</th><th className="num">Interviews</th></tr></thead>
                <tbody>
                  {[...p.weeks].reverse().map((w) => (
                    <tr key={w.week}><td className="primary-cell strong">{day(w.week)}</td><td className="num" data-label="Applied">{w.applied}</td><td className="num" data-label="Responses">{w.responses}</td><td className="num" data-label="Interviews">{w.interviews}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      </Section>

      <Section
        title="Weekly cohorts"
        description={<>Applications grouped by the week you submitted them, with replies counted as of today. A cohort younger than {MATURE_AFTER_DAYS} days is <strong>still maturing</strong>: its numbers will grow.</>}
      >
        {p.cohorts.length === 0 ? (
          <EmptyState title="No submissions in the last 12 weeks" />
        ) : (
          <div className="card flush table-wrap">
            <table className="stack">
              <thead><tr><th>Submitted week of</th><th className="num">Applied</th><th className="num">Replies</th><th className="num">Recruiter screens</th><th className="num">Interviews</th><th className="num">Screen rate</th><th>Status</th></tr></thead>
              <tbody>
                {p.cohorts.map((c) => (
                  <tr key={c.week}>
                    <td className="primary-cell strong">{day(c.week)}</td>
                    <td className="num" data-label="Applied">{c.applied}</td>
                    <td className="num" data-label="Replies">{c.responses}</td>
                    <td className="num" data-label="Recruiter screens">{c.screens}</td>
                    <td className="num" data-label="Interviews">{c.interviews}</td>
                    <td className="num" data-label="Screen rate"><Rate count={c.screens} of={c.applied} /></td>
                    <td data-label="Status">{c.maturing ? <Pill tone="warn">Still maturing</Pill> : <span className="small muted">Matured</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        title="Recruiters who contacted you"
        description="Count each week how many recruiters reached out first (Naukri, LinkedIn, email). Change your profile, then watch whether this number moves."
      >
        <div className="card">
          <form action={saveInboundContactsAction} className="inline" style={{ flexWrap: "wrap" }}>
            <input type="hidden" name="week" value={p.inbound.weeks.at(-1)!.week} />
            <label htmlFor="inbound-count">This week (from {day(p.inbound.weeks.at(-1)!.week)})</label>
            <input id="inbound-count" type="number" name="count" min={0} max={999} defaultValue={p.inbound.thisWeek ?? ""} placeholder="0" style={{ width: 80, textAlign: "right" }} />
            <SubmitButton pendingLabel="Saving">Save</SubmitButton>
          </form>
          <p className="small muted" style={{ margin: "10px 0 0" }}>
            {p.inbound.weeks.some((w) => w.count !== null)
              ? <>Recorded so far: {p.inbound.weeks.filter((w) => w.count !== null).map((w) => `${day(w.week)}, ${w.count}`).join("; ")}. Last 4 weeks: <strong>{p.inbound.last4}</strong> in total.</>
              : "Nothing recorded in the last 8 weeks."}
          </p>
        </div>
      </Section>

      <Section title="Waiting for a reply" count={p.ageing.length} description={<>Update these when an employer replies, or type <code>/status</code> in Claude Code to read replies from your Gmail.</>}>
        {p.ageing.length === 0 ? (
          <EmptyState title="Nothing has been waiting more than a week" />
        ) : (
          <div className="card flush table-wrap">
            <table className="stack">
              <thead><tr><th>Application</th><th>Submitted</th><th>Waiting</th><th>Follow up</th><th>Update</th></tr></thead>
              <tbody>
                {p.ageing.map((a) => (
                  <tr key={a.applicationId}>
                    <td className="primary-cell"><Link href={`/applications/${a.applicationId}`} className="strong">{a.title}</Link><div className="small muted">{a.company} · {CHANNEL_SHORT[a.channel]}</div></td>
                    <td className="small nowrap" data-label="Submitted">{a.submittedAt.slice(0, 10)}</td>
                    <td className="small" data-label="Waiting"><span>{a.daysWaiting} days{a.daysWaiting >= settings.noResponseDays
                      ? <span className="muted"> · will be marked No response on the next morning run</span>
                      : a.daysWaiting >= settings.noResponseDays - 3
                        ? <span className="muted"> · marked No response at {settings.noResponseDays} days</span>
                        : ""}</span></td>
                    <td data-label="Follow up"><FollowUp id={a.applicationId} followedUpAt={a.followedUpAt} text={a.followupText} returnTo="/insights" /></td>
                    <td data-label="Update">
                      <form action={setStageAction} className="inline">
                        <input type="hidden" name="appId" value={a.applicationId} />
                        <select name="stage" defaultValue="screen" aria-label="New stage">
                          <option value="screen">Recruiter screen</option>
                          <option value="interview">Interview</option>
                          <option value="rejected">Rejected</option>
                          <option value="no_response">No response</option>
                          <option value="withdrawn">Withdrawn</option>
                        </select>
                        <SubmitButton>Update</SubmitButton>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="What converts">
        <div className="vstack" style={{ gap: 12 }}>
          <Breakdown title="By channel" rows={p.byChannel} />
          <Breakdown title="By country" rows={p.byCountry} />
          <Breakdown title="By CV track" rows={p.byTrack} />
          <Breakdown title="By source" rows={p.bySource} />
          <Breakdown title="By fit score" rows={p.byScore} />
        </div>
      </Section>

      <Section title="Where rejections happen" description="The furthest stage an application reached before the employer rejected it. Early rejections point at the CV or the match, after a screen at the pitch, after an interview at the interview itself.">
        <div className="grid">
          <StatCard value={ra.application} label="After applying" note="no call: CV or match" />
          <StatCard value={ra.screen} label="After a recruiter screen" note="the pitch" />
          <StatCard value={ra.interview} label="After an interview" note="interview or later" />
        </div>
      </Section>

      <Section title="Funnel">
        <div className="card">
          {i.funnel.map((f) => (
            <div key={f.label} className="meter-row">
              <span>{f.label}</span>
              <div className="bar"><span style={{ width: `${(100 * f.count) / top}%` }} /></div>
              <strong>{f.count}</strong>
            </div>
          ))}
        </div>
      </Section>

      <div className="grid-2" style={{ marginTop: 28 }}>
        <section className="card flush table-wrap" aria-labelledby="predict-title">
          <h2 id="predict-title" className="table-title" style={{ margin: 0 }}>Does the score predict your decision?</h2>
          <p className="small" style={{ margin: "0 16px 12px" }}>Gate 1 approval rate: <strong>{pct(i.gate1ApprovalRate)}</strong> (healthy: 40 to 70%) · your edits per tailored application: <strong>{i.editsPerApplication ?? "–"}</strong></p>
          <table className="stack">
            <thead><tr><th>Fit score</th><th className="num">You approved</th><th className="num">Approval rate</th></tr></thead>
            <tbody>
              {i.approvalByScore.length === 0 && <tr><td colSpan={3} className="muted">Decide on a few jobs at Gate 1 first.</td></tr>}
              {i.approvalByScore.map((r) => (
                <tr key={r.score}><td className="primary-cell strong">{r.score}/5</td><td className="num" data-label="You approved">{r.approved} of {r.decided}</td><td className="num" data-label="Approval rate">{pct(r.approved / r.decided)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>

        <div className="vstack" style={{ gap: 12 }}>
          <section className="card" aria-labelledby="why-title" style={{ margin: 0 }}>
            <h2 id="why-title" className="card-title">Why you reject jobs</h2>
            {i.topRejectReasons.length === 0 ? <span className="muted small">No reasons yet. Typing one when you reject teaches the scorer.</span> : (
              <ul className="tight">{i.topRejectReasons.map((r) => <li key={r.reason}>{r.reason} <span className="muted">×{r.count}</span></li>)}</ul>
            )}
          </section>
          <section className="card small" aria-labelledby="usage-title" style={{ margin: 0 }}>
            <h2 id="usage-title" className="card-title">Claude Code usage</h2>
            {i.claudeCallsByPurpose.length === 0 ? <span className="muted">No calls yet.</span> : i.claudeCallsByPurpose.map((x) => `${x.purpose}: ${x.calls}`).join(" · ")}
          </section>
        </div>
      </div>
    </>
  );
}
