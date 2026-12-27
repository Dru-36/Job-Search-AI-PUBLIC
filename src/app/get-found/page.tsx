import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { isoDate } from "@/lib/network";
import { checklistState, LIMITS, latestPack, packHasErrors, profileFreshness, STALE_AFTER_DAYS, type PackLine } from "@/lib/profile-pack";
import type { ClaimFlag } from "@/lib/claims";
import { CopyButton } from "../automation/CopyButton";
import { Callout, EmptyState, Flash, PageHeader, Pill, Section, SubmitButton } from "../ui";
import { checklistAction, generatePackAction, updatedAction } from "./actions";
import s from "../network/network.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Get found by recruiters" };
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Block({ title, hint, text, sources, flags, target }: { title: string; hint?: string; text: string; sources: string[]; flags: ClaimFlag[]; target: string }) {
  const mine = flags.filter((f) => f.target === target);
  const bad = packHasErrors(mine);
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className={s.head}><strong>{title}</strong>{!bad && <CopyButton text={text} />}</div>
      {hint && <p className="muted small">{hint}</p>}
      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{text}</p>
      <p className="muted small">From: {sources.length ? sources.join(", ") : "nothing cited"} · {text.length} characters</p>
      {mine.map((f) => <p key={f.id} className={`${s.flag} ${s[f.severity]}`}>{f.severity === "error" ? "Problem: " : "Note: "}{f.message}</p>)}
    </div>
  );
}
const lines = (l: PackLine[]) => l;

export default async function GetFound({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const db = getDb();
  const pack = latestPack(db);
  const fresh = profileFreshness(db);
  const list = checklistState(db);
  const done = list.filter((c) => c.doneOn).length;
  const today = isoDate();
  const f = pack?.flags ?? [];
  return (
    <>
      <PageHeader title="Get found by recruiters" lead="Many senior roles in India are filled by recruiters searching Naukri and LinkedIn, so the candidate never applies. This page writes text for your own profiles from your achievements bank, and tracks the few settings recruiters filter on. You paste it in yourself; the app never logs in to either site." />
      <Flash msg={msg} />
      {fresh.message && <Callout tone="warn" title="Time for a profile update">{fresh.message}</Callout>}

      <Section id="pack" title="Your profile pack" description={pack ? `Generated ${when(pack.createdAt)}. Every line shows the achievements it came from; anything the checks couldn't support is marked.` : "Generated on demand with one Claude call, from facts in your achievements bank only."}
        actions={<form action={generatePackAction}><SubmitButton variant={pack ? "secondary" : "primary"} pendingLabel="Writing (up to 90 seconds)">{pack ? "Generate again" : "Generate my pack"}</SubmitButton></form>}>
        {!pack ? <EmptyState title="No pack yet">Generating costs one Claude call.</EmptyState> : (
          <>
            {pack.droppedSkills && pack.droppedSkills.length > 0 && (
              <Callout tone="warn" title="Some suggested skills were left out">
                Claude suggested these skills that aren&apos;t in your profile: <strong>{pack.droppedSkills.join(", ")}</strong>. Add them to your profile if they&apos;re true, then regenerate.{" "}
                <Link href="/profile?tab=skills">Edit your skills</Link>
              </Callout>
            )}
            <h3 className={s.head}>LinkedIn</h3>
            {lines(pack.headlines).map((h, i) => <Block key={i} target={`headline:${i}`} title={`Headline option ${i + 1}`} hint={i === 0 ? `Up to ${LIMITS.linkedinHeadline} characters.` : undefined} text={h.text} sources={h.sourceIds} flags={f} />)}
            <Block target="about" title="About" hint="Also works as the Naukri profile summary." text={pack.about.text} sources={pack.about.sourceIds} flags={f} />
            <Block target="skills" title="Skills, in order" hint="Add them in this order: LinkedIn and Naukri weigh the first ones most." text={pack.skills.join("\n")} sources={["profile:skills"]} flags={f} />
            <h3 className={s.head}>Naukri</h3>
            <Block target="resumeHeadline" title="Resume headline" hint={`Up to ${LIMITS.naukriHeadline} characters.`} text={pack.resumeHeadline.text} sources={pack.resumeHeadline.sourceIds} flags={f} />
            <Block target="keySkills" title="Key skills" hint="Paste as a comma-separated list." text={pack.keySkills.join(", ")} sources={["profile:skills"]} flags={f} />
            <h3 className={s.head}>Current role{pack.roleLabel ? `: ${pack.roleLabel}` : ""}</h3>
            {pack.roleBullets.map((b, i) => <Block key={i} target={`bullet:${i}`} title={`Bullet ${i + 1}`} text={b.text} sources={b.sourceIds} flags={f} />)}
          </>
        )}
      </Section>

      <Section id="checklist" title="What recruiters filter on" count={done} description={`${done} of ${list.length} done. Recruiters narrow a search by these fields before they read anyone.`}>
        <div className="card">
          {list.map(({ item, doneOn }) => (
            <div key={item.key} className={s.person}>
              <div className={s.who}>
                <strong>{doneOn ? "✓ " : ""}{item.label}</strong>
                <span className="muted small">{item.where}{doneOn && ` · done ${doneOn}`}</span>
                <span className="small">{item.why}</span>
              </div>
              <form action={checklistAction}><input type="hidden" name="key" value={item.key} /><input type="hidden" name="done" value={doneOn ? "0" : "1"} />
                <SubmitButton size="sm" variant={doneOn ? "ghost" : "secondary"}>{doneOn ? "Undo" : "Mark done"}</SubmitButton></form>
            </div>
          ))}
        </div>
      </Section>

      <Section id="freshness" title="Profile freshness" description={`A genuine update every 2 to 4 weeks, and logging in regularly, is what keeps you surfacing. Daily one-character edits don't help. A reminder shows after ${STALE_AFTER_DAYS} days.`}>
        <div className="grid-2">
          {fresh.sites.map((st) => (
            <div key={st.site} className="card">
              <div className={s.head}><strong>{st.label}</strong>
                {st.lastUpdated === null ? <Pill>Not recorded</Pill> : <Pill tone={st.overdue ? "warn" : "good"}>{st.daysSince} days ago</Pill>}</div>
              <p className="muted small">{st.lastUpdated ? `Last update ${st.lastUpdated}${st.overdue ? ": overdue" : `; next due by ${st.dueOn}`}.` : "Record the next time you update it."}</p>
              <form action={updatedAction} className="inline"><input type="hidden" name="site" value={st.site} />
                <input type="date" name="date" defaultValue={today} max={today} aria-label={`${st.label} update date`} />
                <SubmitButton size="sm" variant="primary">I updated {st.label} today</SubmitButton></form>
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}
