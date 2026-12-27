import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { getAppSettings } from "@/lib/app-settings";
import { appUrl } from "@/lib/app-url";
import { loadProfile, usingExampleProfile } from "@/lib/profile";
import { rotateTokenAction } from "../actions";
import { saveGuardrailsAction } from "./actions";
import Link from "next/link";
import { Callout, Flash, PageHeader, Section, SubmitButton } from "../ui";
import { conventionFor } from "@/lib/conventions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

export default async function Settings({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const s = getAppSettings(getDb());
  const example = usingExampleProfile();
  let profileError: string | null = null;
  let achievements = 0;
  try {
    achievements = loadProfile().achievements.length;
  } catch (err) {
    profileError = (err as Error).message;
  }

  const profile = profileError ? null : loadProfile();

  return (
    <>
      <PageHeader title="Settings" lead="Guardrails for sending applications, your CVs, and the Chrome extension." />
      <Flash msg={msg} />

      <Section title="Profile" actions={<Link href="/profile" className="small">Edit profile</Link>}>
        {profileError ? (
          <Callout tone="bad" title="Your profile has a problem">{profileError} <Link href="/profile">Fix it on the Profile page</Link>.</Callout>
        ) : example ? (
          <Callout tone="warn" title="You're using the example profile">
            Add your real roles and achievements before tailoring anything. <Link href="/setup">Open the setup guide</Link>.
          </Callout>
        ) : (
          <Callout tone="good">Your profile is loaded: {achievements} achievements in the bank.</Callout>
        )}
      </Section>

      {profile && (
        <Section title="Your CVs" description="Every CV is built from the same achievements bank. A track sets the headline, summary, which achievements lead and the skills order; each approved job is tailored from its best-matching track.">
          <div className="card flush">
            <ul className="plain">
              <li className="form-row" style={{ padding: "10px 16px" }}>
                <span><a href="/cv/master" target="_blank" rel="noreferrer" className="strong external">Master CV</a><span className="help">Used when no track matches</span></span>
              </li>
              {profile.tracks.map((t) => (
                <li key={t.id} className="form-row" style={{ padding: "10px 16px" }}>
                  <span><a href={`/cv/${t.id}`} target="_blank" rel="noreferrer" className="strong external">{t.name}</a><span className="help">Matches titles with: {t.titleKeywords.join(", ")}</span></span>
                </li>
              ))}
            </ul>
            {profile.tracks.length === 0 && <p className="small muted" style={{ margin: "0 16px 12px" }}>No tracks yet: <Link href="/profile">add CV tracks on the Profile page</Link> to get role-specific CVs.</p>}
            {(profile.mobility?.targets.length ?? 0) > 0 && (
              <div className="card-footer small" style={{ margin: 0, borderRadius: 0 }}>
                Preview the master CV as sent to:{" "}
                {profile.mobility!.targets.map((t, i) => (
                  <span key={t.country}>
                    {i > 0 && " · "}
                    <a href={`/cv/master?country=${t.country}`} target="_blank" rel="noreferrer">{conventionFor(t.country, t.mode).label}</a>
                  </span>
                ))}
                <div className="muted" style={{ marginTop: 4 }}>Each destination sets spelling, date style, length and a work-rights line.</div>
              </div>
            )}
          </div>
        </Section>
      )}

      <Section title="Guardrails and daily picks">
        <form action={saveGuardrailsAction} className="card">
          <div className="form-rows">
            <label className="form-row"><span>Applications per day<span className="help">Final approvals at Gate 2</span></span><input type="number" name="submitDailyCap" min={0} max={50} defaultValue={s.submitDailyCap} /></label>
            <label className="form-row"><span>Active applications per company<span className="help">Approved up to interview, not closed. Referrals, recruiter conversations, agencies and direct messages skip it; so can &quot;apply anyway&quot; with a reason</span></span><input type="number" name="maxActivePerCompany" min={1} max={20} defaultValue={s.maxActivePerCompany} /></label>
            <label className="form-row"><span>Days before applying to the same company again<span className="help">Optional second rule. 0 = off</span></span><input type="number" name="cooldownDays" min={0} max={365} defaultValue={s.cooldownDays} /></label>
            <label className="form-row"><span>New applications start in dry-run mode<span className="help">The extension fills the form but never clicks Submit</span></span><input type="checkbox" className="toggle" name="dryRunDefault" defaultChecked={s.dryRunDefault} /></label>
            <label className="form-row"><span>Jobs in Today&apos;s picks</span><input type="number" name="dailyPicks" min={5} max={50} defaultValue={s.dailyPicks} /></label>
            <label className="form-row"><span>Days without a reply before an application counts as &quot;No response&quot;</span><input type="number" name="noResponseDays" min={7} max={90} defaultValue={s.noResponseDays} /></label>
            <label className="form-row">
              <span>Lowest fit score in Today&apos;s picks</span>
              <select name="minPickScore" defaultValue={String(s.minPickScore)}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
          <div className="card-footer"><SubmitButton variant="primary" pendingLabel="Saving">Save</SubmitButton></div>
        </form>
      </Section>

      <Section title="Chrome extension">
        <div className="card small">
          <ol className="tight" style={{ paddingLeft: 20 }}>
            <li>In Chrome, open <code>chrome://extensions</code>, turn on Developer mode, and choose <em>Load unpacked</em> with the <code>extension/</code> folder of this app.</li>
            <li>Open the extension&apos;s popup and paste the app address and this token.</li>
            <li>Keep dry run on until a few dry runs have filled forms correctly.</li>
          </ol>
          <div className="form-rows" style={{ marginTop: 12 }}>
            <div className="form-row"><span className="muted">App address</span><code>{appUrl()}</code></div>
            <div className="form-row" style={{ alignItems: "flex-start" }}><span className="muted" style={{ flex: "none" }}>Token</span><code className="token" style={{ textAlign: "right" }}>{s.extensionToken}</code></div>
          </div>
          <form action={rotateTokenAction} style={{ marginTop: 8 }}><SubmitButton>Create a new token</SubmitButton></form>
        </div>
      </Section>
    </>
  );
}
