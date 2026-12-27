import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/lib/db";
import { getAppSettings } from "../src/lib/app-settings";
import { approveJob } from "../src/lib/applications";
import { agenda, waited } from "../src/lib/agenda";
import { placeOf } from "../src/lib/mobility";
import { getJob, insertJob, setFitScore } from "../src/lib/jobs";
import { addManualContact } from "../src/lib/network";
import { recordProfileUpdate } from "../src/lib/profile-pack";
import { job, profile } from "./helpers";

const DAY = 864e5;
const NOW = new Date(2026, 11, 24, 12);
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

/** An application at a stage, last touched (and submitted) `days` before NOW. */
function app(db: ReturnType<typeof openDb>, id: string, stage: string, days: number, extra: Record<string, string> = {}) {
  insertJob(db, job(id, { company: `Co ${id}`, title: `PM ${id}` }), true, "");
  setFitScore(db, id, 5, "claude-code");
  approveJob(db, id, getAppSettings(db), profile);
  const set = { stage, updated_at: ago(days), submitted_at: stage === "submitted" ? ago(days) : null, ...extra };
  db.prepare(`UPDATE applications SET ${Object.keys(set).map((k) => `${k} = ?`).join(", ")} WHERE job_id = ?`).run(...(Object.values(set) as (string | null)[]), id);
}

test("agenda: empty when nothing waits for you", () => {
  const db = openDb(":memory:");
  assert.deepEqual(agenda(db, { noResponseDays: 21 }, NOW), []);
});

test("agenda: urgency is said in words, blocked work comes before ready work, longest wait first", () => {
  const db = openDb(":memory:");
  app(db, "ready", "review", 3);
  app(db, "older", "review", 20);
  app(db, "input", "needs_input", 1);
  app(db, "sent", "submitted", 2);
  app(db, "talk", "interview", 30);
  const items = agenda(db, { noResponseDays: 21 }, NOW);
  assert.deepEqual(items.map((i) => i.title), ["PM input at Co input", "PM older at Co older", "PM ready at Co ready"]);
  assert.deepEqual(items.map((i) => i.when), ["Waiting since yesterday", "Waiting 2 weeks", "Waiting 3 days"]);
  assert.ok(items.every((i) => i.when && i.next && i.action && i.href.startsWith("/")));
});

test("agenda: claims to fix are counted; a posting that was taken down goes first", () => {
  const db = openDb(":memory:");
  const flag = (id: string, severity: string) => ({ id, severity, field: "summary", message: "x", source: "rule" });
  app(db, "fix", "review", 5, { flags: JSON.stringify([flag("1", "error"), flag("2", "error"), flag("3", "warning")]) });
  app(db, "gone", "review", 1);
  db.prepare("UPDATE jobs SET closed_at = ? WHERE id = 'gone'").run(ago(1));
  const [first, second] = agenda(db, { noResponseDays: 21 }, NOW);
  assert.equal(first.when, "Posting closed");
  assert.match(second.next, /2 claims need fixing/);
});

test("agenda: a sent application asks for one follow-up after a week, and warns before it closes as No response", () => {
  const db = openDb(":memory:");
  app(db, "week", "submitted", 9);
  app(db, "late", "submitted", 19);
  app(db, "done", "submitted", 12, { followed_up_at: ago(2) });
  const items = agenda(db, { noResponseDays: 21 }, NOW);
  assert.deepEqual(items.map((i) => i.when), ["Last chance", "No reply for 9 days"]);
  assert.match(items[0].next, /in 2 days/);
});

test("agenda: introductions due today or overdue, and a profile that hasn't been updated", () => {
  const db = openDb(":memory:");
  for (const [name, due] of [["Asha Rao", "2026-12-24"], ["Vikram Shah", "2026-12-21"], ["Later Person", "2026-12-30"]]) {
    const c = addManualContact(db, { name, company: "Swiggy" } as Parameters<typeof addManualContact>[1]);
    db.prepare("INSERT INTO referral_asks (contact_id, company, job_title, status, asked_on, follow_up_on, created_at, updated_at) VALUES (?, 'Swiggy', 'PM', 'asked', '2026-12-17', ?, ?, ?)").run(c.id, due, ago(7), ago(7));
  }
  const old = new Date(Date.now() - 40 * DAY).toISOString().slice(0, 10);
  recordProfileUpdate(db, "naukri", old);
  const items = agenda(db, { noResponseDays: 21 }, new Date(NOW));
  assert.deepEqual(items.slice(0, 1).map((i) => [i.when, i.title]), [["Overdue by 3 days", "Vikram Shah at Swiggy"]]);
  assert.ok(items.some((i) => i.when === "Due today" && i.title === "Asha Rao at Swiggy"));
  assert.ok(!items.some((i) => i.title.startsWith("Later Person")));
});

test("placeOf: home, remote and abroad, with Indian cities recognised when the posting wasn't checked", () => {
  const db = openDb(":memory:");
  insertJob(db, job("x", { location: "Bengaluru, Karnataka" }), true, "");
  const j = getJob(db, "x")!;
  assert.equal(placeOf({ ...j, workMode: "home" }, "IN"), "home");
  assert.equal(placeOf({ ...j, workMode: "remote_from_home" }, "IN"), "remote");
  assert.equal(placeOf({ ...j, workMode: "relocate_sponsored" }, "IN"), "abroad");
  assert.equal(placeOf({ ...j, workMode: null }, "IN"), "home");
  assert.equal(placeOf({ ...j, workMode: null }, undefined), "unknown");
  assert.equal(placeOf({ ...j, workMode: null, location: "Berlin" }, "IN"), "unknown");
});

test("waited: plain words", () => {
  assert.deepEqual([0, 1, 5, 14, 36].map(waited), ["today", "since yesterday", "5 days", "2 weeks", "5 weeks"]);
});
