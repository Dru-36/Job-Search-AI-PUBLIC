import { getDb } from "@/lib/db";
import { getAppSettings } from "@/lib/app-settings";
import { companyRuleBlockers, getApplication } from "@/lib/applications";
import { CHANNELS, CHANNEL_LABEL, skipsCompanyRules } from "@/lib/channels";
import { followUpState } from "@/lib/followup";
import { draftFollowUpAction } from "../../insights/actions";
import { Callout, SubmitButton } from "../../ui";
import { markSubmittedAction, overrideCompanyRuleAction, setChannelAction } from "./channel-actions";

const BEFORE_SUBMIT = ["drafting", "review", "needs_input", "approved", "prefilled", "failed"];

/**
 * How this application came about (cold, referral, recruiter inbound, agency, direct), plus the "apply anyway" form
 * when the per-company limit blocks it, a "mark as submitted" form that records the channel, and the one follow-up.
 * Props: `{ appId: number }`. It reads the database itself, so it works anywhere inside the application page.
 */
export async function ChannelPanel({ appId }: { appId: number }) {
  const db = getDb();
  const app = getApplication(db, appId);
  if (!app) return null;
  const blockers = ["review", "needs_input"].includes(app.stage) ? companyRuleBlockers(db, app, getAppSettings(db)) : [];
  const follow = followUpState(app);

  return (
    <div className="card small">
      <div className="card-title">How it came about</div>
      <form action={setChannelAction}>
        <input type="hidden" name="appId" value={app.id} />
        <label htmlFor="channel" className="label">Channel</label>
        <select id="channel" name="channel" defaultValue={app.channel} style={{ width: "100%" }}>
          {CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}
        </select>
        <input name="channelNote" defaultValue={app.channelNote ?? ""} placeholder="Who referred you, which recruiter (optional)" aria-label="Channel note" className="wide" style={{ marginTop: 8 }} />
        <p className="help muted" style={{ margin: "6px 0 0" }}>
          Referrals and recruiter conversations are measured apart from cold applications, and they skip the per-company limit.
        </p>
        <div className="actions"><SubmitButton>Save channel</SubmitButton></div>
      </form>

      {app.companyOverride && (
        <p className="muted" style={{ marginTop: 12 }}>Applied anyway past the company limit: {app.companyOverride}</p>
      )}
      {blockers.length > 0 && !skipsCompanyRules(app.channel) && (
        <div style={{ marginTop: 12 }}>
          <Callout tone="warn" title="Company limit">
            {blockers.join(" ")}
          </Callout>
          <form action={overrideCompanyRuleAction} style={{ marginTop: 8 }}>
            <input type="hidden" name="appId" value={app.id} />
            <label htmlFor="override-reason" className="label">Apply anyway because</label>
            <input id="override-reason" name="reason" required minLength={5} placeholder="Type a reason (kept in the history)" className="wide" />
            <div className="actions"><SubmitButton pendingLabel="Saving">Apply anyway</SubmitButton></div>
          </form>
        </div>
      )}

      {BEFORE_SUBMIT.includes(app.stage) && (
        <details style={{ marginTop: 12 }}>
          <summary>I submitted this myself</summary>
          <form action={markSubmittedAction} style={{ marginTop: 8 }}>
            <input type="hidden" name="appId" value={app.id} />
            <label htmlFor="sub-channel" className="label">Channel</label>
            <select id="sub-channel" name="channel" defaultValue={app.channel} style={{ width: "100%" }}>
              {CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}
            </select>
            <input name="channelNote" defaultValue={app.channelNote ?? ""} placeholder="Who referred you (optional)" aria-label="Channel note" className="wide" style={{ marginTop: 8 }} />
            <div className="actions"><SubmitButton pendingLabel="Saving">Mark as submitted</SubmitButton></div>
          </form>
        </details>
      )}

      {follow === "eligible" && (
        <form action={draftFollowUpAction} style={{ marginTop: 12 }}>
          <input type="hidden" name="appId" value={app.id} />
          <input type="hidden" name="returnTo" value={`/applications/${app.id}`} />
          <p className="muted" style={{ margin: "0 0 6px" }}>No reply yet. One polite follow-up now often recovers an application that was never opened.</p>
          <SubmitButton pendingLabel="Drafting">Draft a follow-up</SubmitButton>
        </form>
      )}
      {follow === "done" && app.followupText && (
        <div style={{ marginTop: 12 }}>
          <strong>Followed up on {app.followedUpAt!.slice(0, 10)}</strong>
          <textarea readOnly rows={4} defaultValue={app.followupText} aria-label="Follow-up draft to copy" style={{ marginTop: 6 }} />
          <span className="help muted">Copy this and send it yourself; the app never sends anything.</span>
        </div>
      )}
    </div>
  );
}
