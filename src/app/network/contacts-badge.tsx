import Link from "next/link";
import type { DatabaseSync } from "node:sqlite";
import { getDb } from "@/lib/db";
import { contactsAt, pendingReferralFor } from "@/lib/network";
import { Pill } from "../ui";

/**
 * "2 people you know here", linking to /network?company=… Renders nothing when there is nobody.
 * Server component: <ContactsBadge company={job.company} />. Pass `db` in tests or when you already hold one.
 */
export function ContactsBadge({ company, db }: { company: string; db?: DatabaseSync }) {
  let n = 0;
  try {
    n = contactsAt(db ?? getDb(), company).length;
  } catch {
    return null;
  }
  if (n === 0) return null;
  return (
    <Link href={`/network?company=${encodeURIComponent(company)}`} style={{ textDecoration: "none" }}>
      <Pill tone="accent" title="From your own contacts: ask for an introduction">{n} {n === 1 ? "person" : "people"} you know here</Pill>
    </Link>
  );
}

/**
 * The better path, said on the card: people you know here, or an introduction already asked for. Advice only,
 * never blocks approval. Renders nothing when there is neither.
 */
export function IntroNudge({ company, db }: { company: string; db?: DatabaseSync }) {
  let n = 0;
  let pending: ReturnType<typeof pendingReferralFor> = null;
  try {
    const d = db ?? getDb();
    n = contactsAt(d, company).length;
    pending = pendingReferralFor(d, company);
  } catch {
    return null;
  }
  if (n === 0 && !pending) return null;
  const href = `/network?company=${encodeURIComponent(company)}`;
  if (pending) {
    const text = pending.summary.charAt(0).toUpperCase() + pending.summary.slice(1);
    return <p className="intro-nudge pending">{text}: you may want to wait for the answer before applying cold. <Link href={href}>See your ask</Link></p>;
  }
  return <p className="intro-nudge">You know {n} {n === 1 ? "person" : "people"} here: ask for an introduction before applying cold. <Link href={href}>Who they are</Link></p>;
}
