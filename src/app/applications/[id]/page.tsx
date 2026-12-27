import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { getAppSettings } from "@/lib/app-settings";
import { approvalBlockers, getApplication, MANUAL_STAGES, STAGE_LABEL, type Stage } from "@/lib/applications";
import { getJob } from "@/lib/jobs";
import { loadProfile } from "@/lib/profile";
import type { ClaimFlag } from "@/lib/claims";
import {
  approveSubmitAction, dryRunAction, saveAndCheckAction, saveEditsAction, sendBackAction, setStageAction, setTrackAction, tailorAction,
} from "../../actions";
import { allowedTitles, chooseTitle, metricAchievements, trackById } from "@/lib/tracks";
import { isExpectedPayQuestion } from "@/lib/india";
import { CopyButton } from "../../automation/CopyButton";
import { shortPlace } from "@/lib/text";
import { ApplyYourself } from "./apply-yourself";
import { ChannelPanel } from "./channel";
import { pendingReferralFor } from "@/lib/network";
import { conventionFor, formatCvDate, workRightsLine } from "@/lib/conventions";
import { Callout, EligibilityBadge, Flash, PageHeader, pct, Score, Stepper, SubmitButton } from "../../ui";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const db = getDb();
  const app = getApplication(db, Number((await params).id));
  const job = app && getJob(db, app.jobId);
  return { title: job ? `${job.title} at ${job.company}` : "Application not found" };
}

function Issues({ flags }: { flags: ClaimFlag[] }) {
  if (!flags.length) return null;
  return (
    <ul className="issues">
      {flags.map((f) => (
        <li key={f.id} className={f.severity}>
          <span className="tag">{f.severity === "error" ? "Fix" : "Check"}<span className="visually-hidden">:</span></span>
          <span><span className="msg">{f.message}</span> <span className="muted">({f.source === "claude" ? "Claude" : "rule"})</span></span>
        </li>
      ))}
    </ul>
  );
}

/** Where the application sits on the way to an offer. Side stages stop the line at the point they happened. */
const FLOW: { stage: Stage; label: string }[] = [
  { stage: "drafting", label: "Draft" }, { stage: "review", label: "Your review" }, { stage: "approved", label: "Queued" },
  { stage: "submitted", label: "Submitted" }, { stage: "screen", label: "Screen" }, { stage: "interview", label: "Interview" }, { stage: "offer", label: "Offer" },
];
function flowSteps(stage: Stage, submitted: boolean) {
  const at: Partial<Record<Stage, number>> = { needs_input: 1, prefilled: 2, failed: 2, rejected: submitted ? 3 : 1, no_response: 3, withdrawn: submitted ? 3 : 1 };
  const idx = at[stage] ?? FLOW.findIndex((f) => f.stage === stage);
  const stopped = ["failed", "rejected", "no_response", "withdrawn"].includes(stage);
  return FLOW.map((f, i) => ({
    label: i === idx && f.stage !== stage ? STAGE_LABEL[stage] : f.label,
    state: (i < idx ? "done" : i === idx ? (stopped ? "stopped" : "current") : "todo") as "done" | "current" | "todo" | "stopped",
  })).filter((_, i) => !stopped || i <= idx);
}

const fieldClass = (flags: ClaimFlag[]) =>
  `field${flags.some((f) => f.severity === "error") ? " has-error" : flags.length ? " has-warning" : ""}`;

export default async function Gate2({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  const { id } = await params;
  const { msg } = await searchParams;
  const db = getDb();
  const app = getApplication(db, Number(id));
  if (!app) notFound();
  const job = getJob(db, app.jobId)!;
  const pendingAsk = pendingReferralFor(db, job.company);
  const profile = loadProfile();
  const settings = getAppSettings(db);
  const flagsFor = (target: string) => app.flags.filter((f) => f.target === target);
  const blockers = approvalBlockers(db, app, settings, profile);
  const editable = ["review", "needs_input", "drafting"].includes(app.stage) && app.tailored;
  const errors = app.flags.filter((f) => f.severity === "error");
  const otherFlags = app.flags.filter((f) => !/^(bullet|answer|headline|summary|cover|impact|title|outreach)/.test(f.target));
  const needsMetric = new Set(app.tailored?.needsMetric ?? []);
  const impact = app.tailored?.impact ?? [];
  const outreach = app.tailored?.outreach;
  const sourceList = (ids: string[]) => (
    <div className="src sources">
      <span>From</span>
      {ids.map((aid) => {
        const a = achievement(aid);
        return (
          <span key={aid} className="source-line">
            <span className="source-id">{aid}</span> {a ? `${a.text}${a.metric ? ` (${a.metric})` : ""}` : "unknown"}
          </span>
        );
      })}
    </div>
  );
  const achievement = (aid: string) => profile.achievements.find((a) => a.id === aid);
  const track = trackById(profile, app.trackId);
  const convention = conventionFor(app.country, app.workMode);
  const workRights = workRightsLine(profile, app.country, app.workMode);

  const warnings = app.flags.filter((f) => f.severity === "warning");
  const conventionTitle = `${convention.spelling ? `${convention.spelling} spelling · ` : ""}dates as ${formatCvDate("2023-04", convention.dateStyle)} · up to ${convention.maxPages} pages${workRights ? ` · work rights: ${workRights}` : ""}`;

  const stageForm = (
    <form action={setStageAction} className="card small">
      <input type="hidden" name="appId" value={app.id} />
      <div className="card-title">Update the stage</div>
      <label htmlFor="stage" className="label">Move to</label>
      <select id="stage" name="stage" defaultValue={MANUAL_STAGES.includes(app.stage) ? app.stage : "submitted"} style={{ width: "100%" }}>
        {MANUAL_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
      </select>
      <input name="note" placeholder="Note (optional)" aria-label="Stage note" className="wide" style={{ marginTop: 8 }} />
      <div className="actions"><SubmitButton>Update stage</SubmitButton></div>
    </form>
  );

  return (
    <>
      <PageHeader
        back={{ href: "/applications", label: "All applications" }}
        title={job.title}
        lead={<>{job.company}, {shortPlace(job.location) || "location not stated"}. <a href={job.url} target="_blank" rel="noreferrer" className="external">Open posting</a></>}
        actions={app.tailored ? <a href="#approve" className="btn primary phone-only">Go to approval</a> : undefined}
      />
      <Flash msg={msg} />

      <div className="card status-strip">
        <Stepper label="Application progress" steps={flowSteps(app.stage, Boolean(app.submittedAt))} />
        <div className="badges">
          <span className="badge stage">{STAGE_LABEL[app.stage]}</span>
          <Score value={job.fitScore} />
          {app.dryRun && <span className="badge">Dry run</span>}
          <span className="badge">CV: {track ? track.name : "Master"}</span>
          <span className="badge" title={conventionTitle}>Conventions: {convention.label}</span>
          <EligibilityBadge status={job.eligibility} country={job.jobCountry} mode={job.workMode} reason={job.eligibilityReason} />
        </div>
        <div className="facts">
          <span>Claim check: <strong className={app.checkStatus === "passed" ? "ok" : app.checkStatus === "flagged" ? "down" : undefined}>{app.checkStatus}</strong></span>
          <span className="small">CV conventions: {conventionTitle}</span>
        </div>
      </div>
      {job.closedAt && (
        <Callout tone="bad" alert title="Posting taken down">
          This posting was taken down from {job.company}&apos;s job board on {job.closedAt.slice(0, 10)}. It can&apos;t be approved or sent.
          Check the posting; if it&apos;s really gone, move this application to Withdrawn.
        </Callout>
      )}
      {app.error && <Callout tone="bad" alert>{app.error}</Callout>}

      {app.stage === "drafting" && (
        <form action={tailorAction} className="card">
          <input type="hidden" name="appId" value={app.id} />
          <div className="card-title">Tailor this application</div>
          <p className="muted">Claude will tailor your CV, cover note and screening answers using only your achievements bank, then run the claim check. This takes one to three minutes.</p>
          <SubmitButton variant="primary" pendingLabel="Tailoring, this takes 1 to 3 minutes">Tailor with Claude</SubmitButton>
        </form>
      )}

      {!app.tailored && (
        <div className="grid-2">
          <ApplyYourself app={app} job={job} profile={profile} />
          {stageForm}
        </div>
      )}

      {app.tailored && (
        <div className="two-col">
          <form action={saveEditsAction}>
            <input type="hidden" name="appId" value={app.id} />
            {(errors.length > 0 || warnings.length > 0) && (
              <Callout tone={errors.length ? "bad" : "warn"} title={`${errors.length} to fix · ${warnings.length} to check`}>
                <span className="small">Fields tagged <strong>Fix</strong> block approval. <strong>Check</strong> tags are advice and never block. Edit, then save and re-check.</span>
              </Callout>
            )}
            {!editable && <Callout tone="accent">This draft is read-only at the {STAGE_LABEL[app.stage]} stage. Send it back to review to edit.</Callout>}

            <section className="card editor-section" aria-labelledby="sec-top">
              <h2 id="sec-top" className="card-title">Top of the CV</h2>
              <p className="small muted" style={{ marginTop: 0 }}>A recruiter reads this part first, in about ten seconds: title, years, and two or three numbers.</p>
              <div className={fieldClass(flagsFor("headline"))}>
                <label htmlFor="headline" className="label">Headline</label>
                <input id="headline" name="headline" className="wide" defaultValue={app.tailored.headline} disabled={!editable} />
                <Issues flags={flagsFor("headline")} />
              </div>
              <div className={fieldClass(flagsFor("summary"))}>
                <label htmlFor="summary" className="label">Summary: one line of positioning</label>
                <textarea id="summary" name="summary" rows={2} defaultValue={app.tailored.summary} disabled={!editable} />
                <Issues flags={flagsFor("summary")} />
              </div>
            </section>

            <section className="card editor-section" aria-labelledby="sec-impact">
              <h2 id="sec-impact" className="card-title">Selected impact</h2>
              <p className="small muted" style={{ marginTop: 0 }}>
                Up to three wins, printed under your contact line. Each comes only from an achievement with a real metric; clear a line to remove it.
              </p>
              {impact.length === 0 && (
                <p className="small muted">
                  {app.tailored.impact === undefined
                    ? "This draft was made before the impact block existed. Re-tailor to get one."
                    : metricAchievements(profile).length === 0
                      ? "None of your achievements has a metric yet, so there is nothing to show here. Nothing is made up to fill it."
                      : "No impact lines in this draft."}{" "}
                  <Link href="/profile?tab=experience">Add real numbers to your achievements</Link>.
                </p>
              )}
              {impact.map((b, i) => {
                const target = `impact:${i}`;
                return (
                  <div key={target} className={fieldClass(flagsFor(target))}>
                    <label htmlFor={target} className="visually-hidden">Impact line {i + 1}</label>
                    <textarea id={target} name={target} rows={2} defaultValue={b.text} disabled={!editable} />
                    {sourceList(b.achievementIds)}
                    <Issues flags={flagsFor(target)} />
                  </div>
                );
              })}
            </section>

            <section className="card editor-section" aria-labelledby="sec-exp">
              <h2 id="sec-exp" className="card-title">Experience</h2>
              {profile.roles.map((role) => {
                const drafted = app.tailored!.roles.find((r) => r.roleId === role.id);
                const bullets = drafted?.bullets ?? [];
                return (
                  <div key={role.id} className="role-block">
                    <h3 className="role-title">{chooseTitle(role, drafted?.title)}<span className="muted">, {role.company}</span></h3>
                    {allowedTitles(role).length > 1 && (
                      <div className={fieldClass(flagsFor(`title:${role.id}`))} style={{ marginTop: 4 }}>
                        <label htmlFor={`title:${role.id}`} className="label">Title shown on this CV</label>
                        <select id={`title:${role.id}`} name={`title:${role.id}`} defaultValue={chooseTitle(role, drafted?.title)} disabled={!editable} style={{ width: "100%" }}>
                          {allowedTitles(role).map((t, k) => <option key={t} value={t}>{t}{k === 0 ? " (company title)" : " (market title)"}</option>)}
                        </select>
                        <div className="src">Only these two. When the market title is shown, the CV also names the company title, so it matches a background check.</div>
                        <Issues flags={flagsFor(`title:${role.id}`)} />
                      </div>
                    )}
                    {bullets.length === 0 && <p className="small muted">No bullets for this role.</p>}
                    {bullets.map((b, i) => {
                      const target = `bullet:${role.id}:${i}`;
                      return (
                        <div key={target} className={fieldClass(flagsFor(target))}>
                          <label htmlFor={target} className="visually-hidden">Bullet {i + 1} for {role.title}</label>
                          <textarea id={target} name={target} rows={3} defaultValue={b.text} disabled={!editable} />
                          {sourceList(b.achievementIds)}
                          {b.achievementIds.some((aid) => needsMetric.has(aid)) && (
                            <div className="small muted">
                              Adding a real number to {b.achievementIds.filter((aid) => needsMetric.has(aid)).join(", ")} would strengthen this, if you have one.{" "}
                              <Link href="/profile?tab=experience">Add it in your profile</Link>; nothing is estimated for you.
                            </div>
                          )}
                          <Issues flags={flagsFor(target)} />
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </section>

            <section className="card editor-section" aria-labelledby="sec-skills">
              <h2 id="sec-skills" className="card-title">Skills</h2>
              <div className="field" style={{ marginTop: 0 }}>
                <label htmlFor="skills" className="label">Skills, comma separated</label>
                <input id="skills" name="skills" className="wide" defaultValue={app.tailored.skills.join(", ")} disabled={!editable} />
                <Issues flags={app.flags.filter((f) => f.target.startsWith("skill:"))} />
              </div>
            </section>

            <section className="card editor-section" aria-labelledby="sec-cover">
              <h2 id="sec-cover" className="card-title">Cover note</h2>
              <div className={fieldClass(flagsFor("cover"))} style={{ marginTop: 0 }}>
                <textarea name="coverNote" rows={8} defaultValue={app.coverNote} aria-label="Cover note" disabled={!editable} />
                <Issues flags={flagsFor("cover")} />
              </div>
            </section>

            <section className="card editor-section" aria-labelledby="sec-outreach">
              <h2 id="sec-outreach" className="card-title">Message to a recruiter or hiring manager</h2>
              <p className="small muted" style={{ marginTop: 0 }}>
                Most Indian job portals have no cover-letter field, but a short direct message gets read. This is a draft for you to send yourself on
                LinkedIn or by email: the app never sends it. It is checked like everything else.
              </p>
              {!outreach ? (
                <p className="small muted">This draft was made before outreach messages existed. Re-tailor to get one.</p>
              ) : (
                <>
                  <div className={fieldClass(flagsFor("outreach"))} style={{ marginTop: 0 }}>
                    <div className="row center" style={{ justifyContent: "space-between" }}>
                      <label htmlFor="outreachMessage" className="label">Message (three sentences)</label>
                      <CopyButton text={outreach.message} label="Copy message" />
                    </div>
                    <textarea id="outreachMessage" name="outreachMessage" rows={5} defaultValue={outreach.message} disabled={!editable} />
                    {outreach.achievementIds.length > 0 && sourceList(outreach.achievementIds)}
                    <Issues flags={flagsFor("outreach")} />
                  </div>
                  <div className={fieldClass(flagsFor("outreach-followup"))}>
                    <div className="row center" style={{ justifyContent: "space-between" }}>
                      <label htmlFor="outreachFollowUp" className="label">Follow-up, a week later</label>
                      <CopyButton text={outreach.followUp} label="Copy follow-up" />
                    </div>
                    <input id="outreachFollowUp" name="outreachFollowUp" className="wide" defaultValue={outreach.followUp} disabled={!editable} />
                    <Issues flags={flagsFor("outreach-followup")} />
                  </div>
                  <p className="small muted">Copy buttons copy the saved text; save your edits first.</p>
                </>
              )}
            </section>

            <section className="card editor-section" aria-labelledby="sec-q">
              <h2 id="sec-q" className="card-title">Application questions</h2>
              {app.answers.length === 0 && <p className="small muted">No questions known yet. If the form asks something new, the extension sends it back here.</p>}
              {app.answers.map((a, i) => {
                const target = `answer:${i}`;
                return (
                  <div key={target} className={fieldClass(flagsFor(target))}>
                    <label htmlFor={target} className="label">{a.question}{a.required && <span className="down"> * <span className="visually-hidden">required</span></span>}</label>
                    <textarea id={target} name={target} rows={3} defaultValue={a.answer} disabled={!editable} />
                    {isExpectedPayQuestion(a.question) && (
                      <div className="small muted">
                        One fixed number sent on every form costs you room to negotiate. Consider a range, or leave it empty where the form makes it optional.
                        {profile.answerSettings?.expectedCtcOnlyWhenRequired ? " Your setting fills it only where it is required." : ""}
                      </div>
                    )}
                    {a.sourceIds.length > 0 && <div className="src">Sources: {a.sourceIds.map((sid) => <span key={sid} className="source-id" style={{ marginRight: 4 }}>{sid}</span>)}</div>}
                    <Issues flags={flagsFor(target)} />
                  </div>
                );
              })}
            </section>

            {editable && (
              <div className="savebar">
                <span className="note">Saving marks the claim check out of date until you re-check.</span>
                <SubmitButton pendingLabel="Saving">Save edits</SubmitButton>
                <SubmitButton variant="primary" formAction={saveAndCheckAction} pendingLabel="Checking claims">Save and re-check claims</SubmitButton>
              </div>
            )}
          </form>

          <aside className="sticky side-panel inspector" id="approve" aria-label="Approval and status">
            {pendingAsk && ["drafting", "review", "needs_input"].includes(app.stage) && (
              <Callout tone="warn" title="An introduction is pending">
                {pendingAsk.summary[0].toUpperCase() + pendingAsk.summary.slice(1)}. A referred application is read first, so consider waiting for the reply before applying cold. <Link href={`/network?company=${encodeURIComponent(job.company)}`}>See the ask</Link>
              </Callout>
            )}
            <div className="card">
              <div className="card-title">Approve to submit</div>
              {["review", "needs_input"].includes(app.stage) ? (
                blockers.length ? (
                  <>
                    <p className="small muted" style={{ marginBottom: 4 }}>Fix these first:</p>
                    <ul className="issues">{blockers.map((b) => <li key={b} className="error"><span className="tag">Blocks</span><span className="msg">{b}</span></li>)}</ul>
                  </>
                ) : (
                  <form action={approveSubmitAction}>
                    <input type="hidden" name="appId" value={app.id} />
                    <p className="small muted">Renders the PDF and queues it for the extension.</p>
                    <SubmitButton variant="primary" size="lg" block pendingLabel="Rendering the PDF">Approve application</SubmitButton>
                  </form>
                )
              ) : (
                <p className="small"><span className="badge stage">{STAGE_LABEL[app.stage]}</span></p>
              )}
              <form action={dryRunAction} className="small" style={{ marginTop: 20 }}>
                <input type="hidden" name="appId" value={app.id} />
                <div className="row center" style={{ justifyContent: "space-between", flexWrap: "nowrap" }}>
                  <label className="toggle-row">
                    <input type="checkbox" className="toggle" name="dryRun" defaultChecked={app.dryRun} />
                    <span>Dry run: fill the form, never click Submit</span>
                  </label>
                  <SubmitButton size="sm">Save</SubmitButton>
                </div>
              </form>
              <p className="small" style={{ marginTop: 12 }}><a href={`/applications/${app.id}/cv`} target="_blank" rel="noreferrer" className="external">Preview CV</a></p>
            </div>

            {errors.length > 0 && (
              <div className="card small">
                <div className="card-title down">! {errors.length} blocking flag{errors.length > 1 ? "s" : ""}</div>
                <p className="muted" style={{ margin: "0 0 4px" }}>Look for the Fix tag under a field. Edit it, then save and re-check.</p>
                <Issues flags={otherFlags.filter((f) => f.severity === "error")} />
              </div>
            )}

            {app.keywords && (
              <div className="card small">
                <div className="card-title">Terms from the posting your CV doesn&apos;t use</div>
                {app.keywords.missing.length > 0 ? <p>{app.keywords.missing.join(", ")}</p> : <p className="muted">None: the CV uses the posting&apos;s main terms.</p>}
                <p className="muted">Only add one if an achievement truly supports it, and put it in a bullet rather than the skills line. ({pct(app.keywords.coverage)} of the terms are used.)</p>
              </div>
            )}

            {["drafting", "review", "needs_input"].includes(app.stage) && (
              <div className="card small">
                <div className="card-title">CV track</div>
                <form action={setTrackAction}>
                  <input type="hidden" name="appId" value={app.id} />
                  <label htmlFor="trackId" className="visually-hidden">CV track</label>
                  <div className="row center" style={{ flexWrap: "nowrap", gap: 8 }}>
                    <select id="trackId" name="trackId" defaultValue={app.trackId ?? ""} style={{ flex: 1, minWidth: 0 }}>
                      <option value="">Master CV</option>
                      {profile.tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                    <SubmitButton>Change track</SubmitButton>
                  </div>
                </form>
                {app.tailored && (
                  <form action={tailorAction} style={{ marginTop: 12 }}>
                    <input type="hidden" name="appId" value={app.id} />
                    <SubmitButton pendingLabel="Re-tailoring">Re-tailor with Claude</SubmitButton>
                    <p className="muted" style={{ margin: "6px 0 0" }}>Replaces the current draft and your edits.</p>
                  </form>
                )}
              </div>
            )}

            {["approved", "prefilled", "failed", "submitted"].includes(app.stage) && (
              <form action={sendBackAction} className="card small">
                <input type="hidden" name="appId" value={app.id} />
                {app.submission && <p className="muted">Extension: {String(app.submission.outcome)} {app.submission.message ? `(${String(app.submission.message)})` : ""}</p>}
                <SubmitButton>Send back to review</SubmitButton>
              </form>
            )}

            <ApplyYourself app={app} job={job} profile={profile} />
            <ChannelPanel appId={app.id} />

            {stageForm}
            {app.notes && <div className="card small"><div className="card-title">History</div><pre className="jd small">{app.notes}</pre></div>}
          </aside>
        </div>
      )}
    </>
  );
}
