import type { DatabaseSync } from "node:sqlite";
import { logEvent, now } from "./db";

export * from "./channel-names";
import { isChannel, type Channel } from "./channel-names";

/** Sets how an application came about. Writes its own SQL so this file never imports applications.ts. */
export function setChannel(db: DatabaseSync, id: number, channel: Channel, note?: string | null): void {
  if (!isChannel(channel)) throw new Error(`Unknown channel "${String(channel)}".`);
  const row = db.prepare("SELECT channel FROM applications WHERE id = ?").get(id) as { channel: string } | undefined;
  if (!row) throw new Error(`No application ${id}`);
  db.prepare("UPDATE applications SET channel = ?, channel_note = ?, updated_at = ? WHERE id = ?").run(channel, note?.trim() || null, now(), id);
  logEvent(db, "channel_changed", { applicationId: id, from: row.channel, to: channel });
}

/**
 * "Apply anyway": a typed reason lifts the per-company limits for this one application. The reason is kept
 * in the application's history (notes) and the event log.
 */
export function overrideCompanyRule(db: DatabaseSync, id: number, reason: string): void {
  const why = reason.trim();
  if (why.length < 5) throw new Error("Type a reason (a few words) to apply anyway.");
  const row = db.prepare("SELECT notes FROM applications WHERE id = ?").get(id) as { notes: string | null } | undefined;
  if (!row) throw new Error(`No application ${id}`);
  const notes = [row.notes, `${now().slice(0, 10)}: Applied anyway past the company limit: ${why}`].filter(Boolean).join("\n");
  db.prepare("UPDATE applications SET company_override = ?, notes = ?, updated_at = ? WHERE id = ?").run(why, notes, now(), id);
  logEvent(db, "company_rule_overridden", { applicationId: id, reason: why });
}
