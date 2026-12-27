/*
 * Shared UI components. Styles live in globals.css. All are server-safe except SubmitButton (client, re-exported here).
 *
 *   EngineBadge({ engine: string | null })                 Claude Code / Local model badge
 *   Score({ value: number | null, large?: boolean })        "4/5", coloured by score
 *   ENGINE_LABEL: Record<EngineId | "none", string>         plain engine names
 *   Flash({ msg?: string })                                 status message after a server action (role="status")
 *   pct(v, digits = 0): string                              0.42 -> "42%", null -> "–"
 *   EligibilityBadge({ status, country, mode, reason })     ✓ / ! / ✗ work-rights badge
 *
 *   PageHeader({ title, lead?, back?: { href, label }, actions?, eyebrow?, children? })
 *   Section({ title, count?, description?, actions?, id?, children })
 *   EmptyState({ title, children?, action? })               quiet box with a next step
 *   StatCard({ value, label, note?, tone?: Tone })          a number with its label, for a .grid
 *   Pill({ tone?: Tone | "neutral", title?, children })     small rounded label
 *   Callout({ tone?: Tone, title?, children, alert? })      tinted message box with a symbol (never colour alone)
 *   ButtonLink({ href, variant?, size?, external?, children })  a link styled as a button
 *   SubmitButton({ variant?, pendingLabel?, size?, block?, ...buttonProps })  spinner while the form action runs
 *   Segmented({ label, items: { href, label, current }[] }) link-based segmented control
 *   Stepper({ steps: { label, state: "done" | "current" | "todo" | "stopped", href? }[], label })  href makes a step a link; on phones only the current label shows
 *   Skeleton({ width?, height? })                           placeholder while loading
 *   JobWhy({ evidence?, chance?, reasons, redFlags })       why a job scored as it did, long lists folded
 *   JobDecision({ jobId, url })                             Gate 1 Approve / Snooze / Reject bar (posts decideAction). Approve = cold; "How?" opens a channel + note
 *
 *   Tone = "accent" | "good" | "warn" | "bad"
 *   CSS-only helpers: mark (highlight; .warn .bad) .quote (hanging quote marks) .card .card.flush .card.quiet .grid .grid-2 .facts .badges .form-rows/.form-row
 *   input.toggle (switch) .segmented .tabs .stepper .empty .skeleton table.stack (td[data-label]) .savebar
 */
import Link from "next/link";
import type { EngineId } from "@/lib/engines/types";
import { countryName, MODE_LABEL, type Eligibility, type WorkMode } from "@/lib/mobility";
import { CHANNEL_LABEL, CHANNELS } from "@/lib/channel-names";
import { decideAction } from "./actions";
import { SubmitButton } from "./_shell/client";

export { SubmitButton };
export type Tone = "accent" | "good" | "warn" | "bad";

export function EngineBadge({ engine }: { engine: string | null }) {
  if (!engine) return null;
  const label = engine === "claude-code" ? "Claude Code" : engine === "local" ? "Local model" : engine;
  return <span className={`badge ${engine === "claude-code" ? "cc" : "local"}`}>{label}</span>;
}

export function Score({ value, large }: { value: number | null; large?: boolean }) {
  if (value === null) return <span className={`score muted${large ? " lg" : ""}`} aria-label="Not scored">–</span>;
  return <span className={`score s${value}${large ? " lg" : ""}`} aria-label={`Fit score ${value} out of 5`}>{value}/5</span>;
}

export const ENGINE_LABEL: Record<EngineId | "none", string> = {
  "claude-code": "Claude Code (your Pro plan)",
  local: "Local model (free, on this Mac)",
  none: "None",
};

export function Flash({ msg }: { msg?: string }) {
  return msg ? <div className="flash" role="status">{msg}</div> : null;
}

export function pct(v: number | null | undefined, digits = 0): string {
  return v === null || v === undefined ? "–" : `${(v * 100).toFixed(digits)}%`;
}

/** Where a job would put you and whether you could take it. Text and symbol, never colour alone. */
export function EligibilityBadge({ status, country, mode, reason }: { status: Eligibility; country: string | null; mode: WorkMode | null; reason: string | null }) {
  if (status === "unchecked") return null;
  const where = [countryName(country), mode ? MODE_LABEL[mode] : ""].filter(Boolean).join(": ");
  const cls = status === "eligible" ? "badge ok-badge" : status === "risky" ? "badge warn-badge" : "badge down";
  const mark = status === "eligible" ? "✓" : status === "risky" ? "!" : "✗";
  const label = status === "eligible" ? where || "Eligible" : status === "risky" ? `Check: ${reason ?? where}` : `Not eligible: ${reason ?? ""}`;
  return <span className={cls} title={reason ?? undefined}>{mark} {label}</span>;
}

export function PageHeader({ title, lead, back, actions, eyebrow, children }: {
  title: React.ReactNode; lead?: React.ReactNode; back?: { href: string; label: string }; actions?: React.ReactNode; eyebrow?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {back && <Link href={back.href} className="back-link"><span aria-hidden="true">‹</span> {back.label}</Link>}
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
        {children}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Section({ title, count, description, actions, id, children }: {
  title: React.ReactNode; count?: number; description?: React.ReactNode; actions?: React.ReactNode; id?: string; children: React.ReactNode;
}) {
  return (
    <section className="section" id={id} aria-labelledby={id ? `${id}-title` : undefined}>
      <div className="section-header">
        <h2 id={id ? `${id}-title` : undefined}>{title}{count !== undefined && <span className="count">{count}</span>}</h2>
        {actions}
      </div>
      {description && <p className="section-desc">{description}</p>}
      {children}
    </section>
  );
}

export function EmptyState({ title, children, action }: { title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children && <p>{children}</p>}
      {action && <p>{action}</p>}
    </div>
  );
}

export function StatCard({ value, label, note, tone }: { value: React.ReactNode; label: React.ReactNode; note?: React.ReactNode; tone?: Tone }) {
  return (
    <div className={`card stat${tone ? ` tone-${tone}` : ""}`}>
      <div className="n">{value}</div>
      <div className="l">{note ? <><strong>{label}</strong><span>{note}</span></> : label}</div>
    </div>
  );
}

export function Pill({ tone = "neutral", title, children }: { tone?: Tone | "neutral"; title?: string; children: React.ReactNode }) {
  return <span className={`badge pill-${tone}`} title={title}>{children}</span>;
}

const CALLOUT_MARK: Record<Tone, string> = { accent: "i", good: "✓", warn: "!", bad: "!" };
export function Callout({ tone = "accent", title, children, alert }: { tone?: Tone; title?: React.ReactNode; children?: React.ReactNode; alert?: boolean }) {
  return (
    <div className={`callout ${tone === "accent" ? "info" : tone}`} role={alert ? "alert" : undefined}>
      <span className="callout-icon" aria-hidden="true">{CALLOUT_MARK[tone]}</span>
      <div>
        {title && <strong>{title}</strong>}
        {title && children ? <div>{children}</div> : children}
      </div>
    </div>
  );
}

export function ButtonLink({ href, variant = "secondary", size, external, children }: {
  href: string; variant?: "primary" | "secondary" | "danger" | "ghost"; size?: "sm" | "lg"; external?: boolean; children: React.ReactNode;
}) {
  const cls = ["btn", variant !== "secondary" ? variant : "", size ?? ""].filter(Boolean).join(" ");
  return external
    ? <a href={href} className={cls} target="_blank" rel="noreferrer">{children}</a>
    : <Link href={href} className={cls}>{children}</Link>;
}

export function Segmented({ label, items }: { label: string; items: { href: string; label: React.ReactNode; current: boolean }[] }) {
  return (
    <nav className="segmented" aria-label={label}>
      {items.map((i) => <Link key={i.href} href={i.href} aria-current={i.current ? "page" : undefined}>{i.label}</Link>)}
    </nav>
  );
}

export function Stepper({ steps, label }: { steps: { label: string; state: "done" | "current" | "todo" | "stopped"; href?: string }[]; label: string }) {
  return (
    <ol className="stepper" aria-label={label}>
      {steps.map((s, i) => {
        const inner = (
          <>
            <span className="dot" aria-hidden="true">{s.state === "done" ? "✓" : s.state === "stopped" ? "✗" : i + 1}</span>
            <span className="step-label">{s.label}<span className="visually-hidden">{s.state === "done" ? " (done)" : s.state === "current" ? " (current)" : s.state === "stopped" ? " (stopped)" : ""}</span></span>
          </>
        );
        return (
          <li key={s.label} className={s.state} aria-current={s.state === "current" ? "step" : undefined}>
            {s.href && s.state !== "current" ? <Link href={s.href} className="step-link">{inner}</Link> : inner}
          </li>
        );
      })}
    </ol>
  );
}

export function Skeleton({ width = "100%", height = 14 }: { width?: number | string; height?: number | string }) {
  return <span className="skeleton" style={{ width, height }} aria-hidden="true" />;
}

/** Why a job scored as it did: the main points first, the rest one tap away. */
export function JobWhy({ evidence, chance, reasons, redFlags }: {
  evidence?: React.ReactNode; chance?: { level: string; reason?: string | null } | null; reasons: string[]; redFlags: string[];
}) {
  const good = reasons.map((r) => <li key={r}>{r}</li>);
  const flags = redFlags.map((r) => <li key={r} className="flag"><span><strong>Red flag:</strong> {r}</span></li>);
  const extra = Math.max(0, good.length - 2) + Math.max(0, flags.length - 1);
  // One leftover line isn't worth a tap.
  const cut = extra > 1;
  if (!evidence && !chance && !good.length && !flags.length) return null;
  return (
    <>
      <ul className="job-why">
        {evidence}
        {chance && <li><span><strong>Interview chance: {chance.level}</strong>{chance.reason ? `. ${chance.reason}` : ""}</span></li>}
        {cut ? good.slice(0, 2) : good}
        {cut ? flags.slice(0, 1) : flags}
      </ul>
      {cut && (
        <details className="job-more">
          <summary>{extra} more points</summary>
          <ul className="job-why">{good.slice(2)}{flags.slice(1)}</ul>
        </details>
      )}
    </>
  );
}

/** Gate 1 decision bar for a job card. Field names (id, decision, reason) are the decideAction contract. */
export function JobDecision({ jobId, url }: { jobId: string; url: string }) {
  return (
    <div className="job-actions">
      <form action={decideAction} className="approve">
        <input type="hidden" name="id" value={jobId} />
        <input type="hidden" name="decision" value="approved" />
        <SubmitButton variant="primary">Approve</SubmitButton>
        {/* Closed or open, the fields are submitted with Approve: untouched they mean a cold application. */}
        <details className="how">
          <summary>How?</summary>
          <div className="how-panel">
            <label className="small muted" htmlFor={`ch-${jobId}`}>How did this come about?</label>
            <select id={`ch-${jobId}`} name="channel" defaultValue="cold">
              {CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}
            </select>
            <input name="channelNote" maxLength={200} placeholder="Who? (referrer or recruiter, optional)" aria-label="Who referred you or which recruiter" autoComplete="off" />
            <span className="small muted">Then tap Approve.</span>
          </div>
        </details>
      </form>
      <form action={decideAction}>
        <input type="hidden" name="id" value={jobId} />
        <input type="hidden" name="decision" value="snoozed" />
        <SubmitButton>Snooze a week</SubmitButton>
      </form>
      <form action={decideAction} className="applied">
        <input type="hidden" name="id" value={jobId} />
        <input type="hidden" name="decision" value="applied" />
        <SubmitButton pendingLabel="Saving">Already applied</SubmitButton>
      </form>
      <form action={decideAction} className="reject">
        <input type="hidden" name="id" value={jobId} />
        <input type="hidden" name="decision" value="rejected" />
        <input name="reason" placeholder="Why not? (teaches the scorer)" aria-label="Reject reason" />
        <SubmitButton variant="danger">Reject</SubmitButton>
      </form>
      <a href={url} target="_blank" rel="noreferrer" className="open external">Open posting</a>
    </div>
  );
}
