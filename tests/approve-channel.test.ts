import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { openDb } from "../src/lib/db";
import { getAppSettings } from "../src/lib/app-settings";
import { approveJob } from "../src/lib/applications";
import { asChannel } from "../src/lib/channels";
import { insertJob } from "../src/lib/jobs";
import { addManualContact, draftReferral, setAskStatus } from "../src/lib/network";
import { IntroNudge } from "../src/app/network/contacts-badge";
import { JobDecision } from "../src/app/ui";
import { job, profile } from "./helpers";

function row(db: ReturnType<typeof openDb>, id: string) {
  return db.prepare("SELECT channel, channel_note FROM applications WHERE job_id = ?").get(id) as { channel: string; channel_note: string | null };
}

test("approving carries the chosen channel and note; default and junk values mean cold", () => {
  const db = openDb(":memory:");
  const settings = getAppSettings(db);
  insertJob(db, job("lever:ac:1", { ats: "lever", company: "Acme", title: "PM" }), true, "t");
  insertJob(db, job("lever:ac:2", { ats: "lever", company: "Beta", title: "PM" }), true, "t");
  insertJob(db, job("lever:ac:3", { ats: "lever", company: "Gamma", title: "PM" }), true, "t");
  approveJob(db, "lever:ac:1", settings, profile, asChannel("referral"), "Priya Nair");
  approveJob(db, "lever:ac:2", settings, profile, asChannel(null));
  approveJob(db, "lever:ac:3", settings, profile, asChannel("telepathy"), undefined);
  assert.equal(row(db, "lever:ac:1").channel, "referral");
  assert.equal(row(db, "lever:ac:1").channel_note, "Priya Nair");
  assert.equal(row(db, "lever:ac:2").channel, "cold");
  assert.equal(row(db, "lever:ac:2").channel_note, null);
  assert.equal(row(db, "lever:ac:3").channel, "cold");
});

test("the decision bar keeps its field names and defaults the channel to cold", () => {
  const html = renderToStaticMarkup(createElement(JobDecision, { jobId: "lever:x:1", url: "https://example.com" }));
  assert.match(html, /name="id"/);
  assert.match(html, /name="decision" value="approved"/);
  assert.match(html, /name="reason"/);
  assert.match(html, /name="channel"/);
  assert.match(html, /name="channelNote"/);
  assert.match(html, /<option value="cold" selected=""/);
  for (const c of ["referral", "recruiter_inbound", "agency", "direct"]) assert.match(html, new RegExp(`value="${c}"`));
});

test("the card nudges toward an introduction, and says when an ask is pending", async () => {
  const db = openDb(":memory:");
  const html = (company: string) => renderToStaticMarkup(createElement(IntroNudge, { company, db }));
  assert.equal(html("Google"), "");
  addManualContact(db, { name: "Priya Nair", company: "Google India Pvt Ltd" });
  addManualContact(db, { name: "Arun Rao", company: "Google" });
  const text = html("Google");
  assert.match(text, /You know 2 people here: ask for an introduction before applying cold/);
  assert.match(text, /href="\/network\?company=Google"/);
  const contact = db.prepare("SELECT id FROM contacts WHERE name = 'Priya Nair'").get() as { id: number };
  const reply = { message: "Hi Priya, could you introduce me for the PM role at Google? https://example.com/j", achievementIds: ["a1"] };
  const model = { async runJson() { return reply; } };
  const ask = await draftReferral(db, contact.id, { id: null, title: "PM", company: "Google", url: "https://example.com/j" }, profile, { model });
  setAskStatus(db, ask.id, "asked", "2020-01-01");
  const pending = html("Google");
  assert.match(pending, /You asked Priya Nair for an introduction \d+ days ago: you may want to wait for the answer before applying cold/);
  assert.match(pending, /intro-nudge pending/);
});
