import test from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/lib/db";
import {
  addDays, addManualContact, parseConnectedOn, companiesMatch, contactsAt, draftReferral, dueFollowUps, importConnections, listContacts, markReferred, parseConnections,
  pendingReferralFor, setApplicationChannel, setAskStatus, updateAskMessage,
} from "../src/lib/network";
import {
  checklistState, generateProfilePack, latestPack, packHasErrors, profileFreshness, skillKey, recordProfileUpdate, setChecklistItem,
} from "../src/lib/profile-pack";
import { profile } from "./helpers";
import type { JsonCall, JsonModel } from "../src/lib/engines/claude-code";

const CSV = `Notes:
"When exporting your connection data, you may notice that some of the email addresses are missing. You will only see email addresses for connections who have chosen to allow their contacts to download or export their email addresses."

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Priya,Nair,https://www.linkedin.com/in/priya-nair,,Google India Pvt Ltd,"Director, Product",04 Jan 2024
Arun,Rao,https://www.linkedin.com/in/arun-rao/,arun@example.com,"Acme, Inc.",Engineer,12 Mar 2022
Sara,Kim,https://www.linkedin.com/in/sara-kim,,INGKA Group,Designer,01 Feb 2021
Ravi,Das,https://www.linkedin.com/in/ravi-das,,ING,Analyst,09 Sep 2020
,,,,,,
`;

class Fake implements JsonModel {
  calls: JsonCall[] = [];
  constructor(private reply: unknown) {}
  async runJson(c: JsonCall) { this.calls.push(c); return this.reply; }
}
const job = { id: null, title: "Senior PM", company: "Google", url: "https://example.com/j/1" };

test("parses a LinkedIn export with preamble and quoted commas", () => {
  const r = parseConnections(CSV);
  assert.equal(r.contacts.length, 4);
  assert.ok(r.preambleLines >= 2);
  assert.equal(r.contacts[0].position, "Director, Product");
  assert.equal(r.contacts[0].connectedOn, "2024-01-04");
  assert.equal(r.contacts[1].company, "Acme, Inc.");
  assert.throws(() => parseConnections("a,b\n1,2"));
});

test("re-import updates without duplicating and keeps what you wrote", () => {
  const db = openDb(":memory:");
  const a = importConnections(db, CSV);
  assert.deepEqual([a.added, a.updated], [4, 0]);
  const p = listContacts(db).contacts.find((c) => c.name === "Priya Nair")!;
  db.prepare("UPDATE contacts SET relationship = 'worked together at Acme' WHERE id = ?").run(p.id);
  const b = importConnections(db, CSV.replace("Director, Product", "VP Product"));
  assert.deepEqual([b.added, b.updated], [0, 4]);
  assert.equal(listContacts(db).total, 4);
  const again = listContacts(db).contacts.find((c) => c.name === "Priya Nair")!;
  assert.equal(again.position, "VP Product");
  assert.equal(again.relationship, "worked together at Acme");
  const m = addManualContact(db, { name: "Arun Rao", company: "Acme", url: "linkedin.com/in/arun-rao" });
  assert.equal(listContacts(db).total, 4, "same profile URL is the same person");
  assert.equal(m.name, "Arun Rao");
});

test("company matching", () => {
  assert.ok(companiesMatch("Google India Pvt Ltd", "Google"));
  assert.ok(companiesMatch("Google", "Google LLC"));
  assert.ok(companiesMatch("Walmart Global Tech India", "Walmart"));
  assert.ok(!companiesMatch("ING", "INGKA Group"));
  assert.ok(!companiesMatch("Tata", "Tata Motors"));
  assert.ok(!companiesMatch("", "Google"));
  const db = openDb(":memory:");
  importConnections(db, CSV);
  assert.deepEqual(contactsAt(db, "Google").map((c) => c.name), ["Priya Nair"]);
  assert.deepEqual(contactsAt(db, "ING").map((c) => c.name), ["Ravi Das"]);
  assert.deepEqual(contactsAt(db, "INGKA").map((c) => c.name), ["Sara Kim"]);
});

function setup() {
  const db = openDb(":memory:");
  importConnections(db, CSV);
  const c = contactsAt(db, "Google")[0];
  db.prepare("UPDATE contacts SET relationship = ? WHERE id = ?").run("we were on the same team at Acme", c.id);
  return { db, c };
}
const good = { message: "Hi Priya, could you introduce me to the hiring team for the Senior PM role? I launched a GenAI assistant for 400 field clinicians. Happy to send a two-line summary; no problem if not a fit. Test", achievementIds: ["a1"] };

test("referral draft is stored, logged and checked", async () => {
  const { db, c } = setup();
  const model = new Fake(good);
  const ask = await draftReferral(db, c.id, job, profile, { model });
  assert.equal(ask.status, "drafted");
  assert.ok(ask.message.includes(job.url));
  assert.equal(ask.flags.filter((f) => f.severity === "error").length, 0);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM llm_calls WHERE purpose = 'referral'").get() as { n: number }).n, 1);
  await assert.rejects(draftReferral(db, c.id, job, profile, { model, dailyCap: 1 }), /daily Claude Code cap/);
});

test("referral check rejects an invented number and an invented relationship", async () => {
  const { db, c } = setup();
  const num = await draftReferral(db, c.id, job, profile, { model: new Fake({ ...good, message: good.message.replace("400", "4000") }) });
  assert.ok(num.flags.some((f) => f.severity === "error" && f.message.includes("4000")));
  const rel = await draftReferral(db, c.id, job, profile, { model: new Fake({ ...good, message: "Hi Priya, we were classmates at IIM and I'd love an introduction. I built an LLM evaluation harness.", achievementIds: ["a2"] }) });
  assert.ok(rel.flags.some((f) => f.severity === "error" && /classmate/.test(f.message)));
  const noSource = await draftReferral(db, c.id, job, profile, { model: new Fake({ ...good, achievementIds: [] }) });
  assert.ok(noSource.flags.some((f) => f.severity === "error"));
  // a relationship the user did record is fine
  const ok = await draftReferral(db, c.id, job, profile, { model: new Fake({ ...good, message: "Hi Priya, as we were on the same team at Acme, could you introduce me? I built an LLM evaluation harness." , achievementIds: ["a2"] }) });
  assert.equal(ok.flags.filter((f) => f.severity === "error").length, 0);
  // editing can't sneak a claim past the check
  const edited = updateAskMessage(db, ok.id, "Hi Priya, we met at a conference in 2019, an introduction please? I built an LLM evaluation harness.", profile);
  assert.ok(edited.flags.some((f) => f.severity === "error"));
});

test("status transitions, due dates, pending referral and channel", async () => {
  const { db, c } = setup();
  const ask = await draftReferral(db, c.id, { ...job, id: "j1" }, profile, { model: new Fake(good) });
  assert.equal(pendingReferralFor(db, "Google"), null, "a draft is not pending");
  assert.throws(() => setAskStatus(db, ask.id, "referred"));
  const asked = setAskStatus(db, ask.id, "asked", "2026-11-10");
  assert.equal(asked.followUpOn, "2026-11-14");
  assert.equal(addDays("2026-12-29", 4), "2027-01-02");
  assert.equal(dueFollowUps(db, "2026-11-13").length, 0);
  assert.equal(dueFollowUps(db, "2026-11-14").length, 1);
  const p = pendingReferralFor(db, "Google India Pvt Ltd", "2026-11-12")!;
  assert.equal(p.daysAgo, 2);
  assert.match(p.summary, /you asked Priya Nair for an introduction 2 days ago/);
  assert.equal(pendingReferralFor(db, "INGKA"), null);
  // channel column missing: tolerated
  db.prepare("INSERT INTO jobs (id, company, ats, title, url, discovered_at) VALUES ('j1','Google','greenhouse','Senior PM','u', 'x')").run();
  db.prepare("INSERT INTO applications (job_id, stage, created_at, updated_at) VALUES ('j1','drafting','x','x')").run();
  const appId = (db.prepare("SELECT id FROM applications").get() as { id: number }).id;
  const cols = (db.prepare("PRAGMA table_info(applications)").all() as { name: string }[]).map((x) => x.name);
  if (!cols.includes("channel")) {
    assert.equal(setApplicationChannel(db, appId, "referral"), false);
    db.exec("ALTER TABLE applications ADD COLUMN channel TEXT");
  }
  const r = markReferred(db, ask.id, "2026-11-13");
  assert.equal(r.ask.status, "referred");
  assert.equal(r.channelSet, true);
  assert.equal((db.prepare("SELECT channel FROM applications WHERE id = ?").get(appId) as { channel: string }).channel, "referral");
  assert.equal(pendingReferralFor(db, "Google"), null);
});

const pack = {
  headlines: [{ text: "AI Product Manager | LLM evaluation | GenAI products", achievementIds: ["a2"] }],
  about: { text: "I launched a GenAI assistant for 400 field clinicians, cutting report time 35%.", achievementIds: ["a1"] },
  skills: ["LLM evaluation", "Product strategy"],
  resumeHeadline: { text: "AI Product Manager with LLM evaluation experience", achievementIds: ["profile:headline"] },
  keySkills: ["LLM evaluation", "Experimentation"],
  roleBullets: [{ text: "Built an LLM evaluation harness", achievementIds: ["a2"] }],
};

test("profile pack is generated, checked and stored", async () => {
  const db = openDb(":memory:");
  assert.equal(latestPack(db), null);
  const p = await generateProfilePack(db, profile, { model: new Fake(pack) });
  assert.equal(p.flags.filter((f) => f.severity === "error").length, 0);
  assert.equal(p.roleId, "r1");
  assert.equal(latestPack(db)!.createdAt, p.createdAt);
  const bad = await generateProfilePack(db, profile, { model: new Fake({ ...pack, about: { text: "Grew revenue 90% over 8 years", achievementIds: ["a1"] }, skills: ["Kubernetes"], roleBullets: [{ text: "Led things", achievementIds: [] }] }) });
  const targets = bad.flags.filter((f) => f.severity === "error").map((f) => f.target);
  assert.ok(targets.includes("about") && targets.includes("skills") && targets.includes("bullet:0"));
  assert.equal((db.prepare("SELECT COUNT(*) n FROM llm_calls WHERE purpose = 'profile_pack'").get() as { n: number }).n, 2);
});

test("checklist and freshness", () => {
  const db = openDb(":memory:");
  setChecklistItem(db, "notice", true, "2026-11-01");
  assert.equal(checklistState(db).find((c) => c.item.key === "notice")!.doneOn, "2026-11-01");
  setChecklistItem(db, "notice", false);
  assert.equal(checklistState(db).filter((c) => c.doneOn).length, 0);
  let f = profileFreshness(db, "2026-11-15");
  assert.equal(f.anyOverdue, false);
  assert.equal(f.sites[0].daysSince, null);
  recordProfileUpdate(db, "naukri", "2026-10-01");
  recordProfileUpdate(db, "linkedin", "2026-11-10");
  f = profileFreshness(db, "2026-11-15");
  assert.equal(f.sites.find((s) => s.site === "naukri")!.daysSince, 45);
  assert.equal(f.sites.find((s) => s.site === "naukri")!.overdue, true);
  assert.equal(f.sites.find((s) => s.site === "linkedin")!.overdue, false);
  assert.match(f.message!, /Naukri \(45 days\)/);
  assert.equal(profileFreshness(db, "2026-10-29").anyOverdue, false, "28 days is not yet overdue");
  assert.equal(profileFreshness(db, "2026-10-30").anyOverdue, true);
});

test("profile pack skills come only from the profile: extras are dropped, reported, and key skills built by code", async () => {
  const db = openDb(":memory:");
  const own = profile.skills;
  assert.ok(own.length >= 1);
  const first = own[0];
  const sloppy = first.toUpperCase().replace(/ /g, "  ") + ".";
  const p = await generateProfilePack(db, profile, { model: new Fake({ ...pack, skills: ["Generative AI", sloppy, "B2B SaaS", first, "Product Management"], keySkills: ["Quantum"] }) });
  assert.deepEqual(p.skills, [first]);
  assert.deepEqual(p.keySkills, [first]);
  assert.deepEqual(p.droppedSkills, ["Generative AI", "B2B SaaS", "Product Management", "Quantum"]);
  assert.equal(packHasErrors(p.flags, "skills"), false);
  assert.equal(packHasErrors(p.flags, "keySkills"), false);
  assert.equal(skillKey("Node.js"), skillKey("node js"));
  assert.notEqual(skillKey("C++"), skillKey("C"));
});

test("profile pack flags the skills block only when nothing survives", async () => {
  const db = openDb(":memory:");
  const p = await generateProfilePack(db, profile, { model: new Fake({ ...pack, skills: ["Kubernetes"], keySkills: ["Kubernetes"] }) });
  assert.deepEqual(p.skills, []);
  assert.equal(packHasErrors(p.flags, "skills"), true);
  assert.equal(packHasErrors(p.flags, "keySkills"), true);
  assert.deepEqual(p.droppedSkills, ["Kubernetes"]);
});

test("a pack stored before droppedSkills existed still loads", () => {
  const db = openDb(":memory:");
  const old = { createdAt: "2026-01-01T00:00:00.000Z", model: "sonnet", headlines: [], about: { text: "x", sourceIds: [] }, skills: ["A"], resumeHeadline: { text: "y", sourceIds: [] }, keySkills: ["A"], roleId: "", roleLabel: "", roleBullets: [], flags: [] };
  db.prepare("INSERT INTO profile_packs (pack, model, created_at) VALUES (?, ?, ?)").run(JSON.stringify(old), "sonnet", old.createdAt);
  const p = latestPack(db)!;
  assert.equal(p.droppedSkills, undefined);
  assert.deepEqual(p.keySkills, ["A"]);
});

/* ---------- Connections.csv variations ---------- */
const HDR = "First Name,Last Name,URL,Email Address,Company,Position,Connected On";
const ROW = "Priya,Nair,https://www.linkedin.com/in/priya-nair,,Google India Pvt Ltd,\"Director, Product\",04 Jan 2024";

test("connections: no Notes preamble, header on the first line", () => {
  const r = parseConnections(`${HDR}\n${ROW}\n`);
  assert.equal(r.preambleLines, 0);
  assert.equal(r.contacts.length, 1);
  assert.deepEqual([r.contacts[0].name, r.contacts[0].company, r.contacts[0].position, r.contacts[0].connectedOn], ["Priya Nair", "Google India Pvt Ltd", "Director, Product", "2024-01-04"]);
});

test("connections: byte-order mark, with and without preamble, and CRLF", () => {
  assert.equal(parseConnections(`\uFEFF${HDR}\r\n${ROW}\r\n`).contacts.length, 1);
  const withNotes = `\uFEFFNotes:\r\n"Some email addresses are missing.\r\nSecond line of the note."\r\n\r\n${HDR}\r\n${ROW}\r\n`;
  const r = parseConnections(withNotes);
  assert.equal(r.contacts.length, 1);
  assert.ok(r.preambleLines >= 1);
});

test("connections: a two-line preamble and a longer one both work", () => {
  assert.equal(parseConnections(`Notes:\n"short note"\n${HDR}\n${ROW}\n`).contacts.length, 1);
  assert.equal(parseConnections(`Notes:\n"a"\n"b"\n"c"\n\n${HDR}\n${ROW}\n`).contacts.length, 1);
});

test("connections: missing email and URL columns, reordered columns, header wording changes", () => {
  const a = parseConnections("First Name,Last Name,Company,Position,Connected On\nArun,Rao,Acme,Engineer,12 Mar 2022\n");
  assert.equal(a.contacts[0].email, null);
  assert.equal(a.contacts[0].url, null);
  assert.equal(a.contacts[0].company, "Acme");
  const b = parseConnections("Connected on,Position,Company Name,Profile URL,Email,Last name,First name\n12 Mar 2022,Engineer,Acme,https://x/in/a,a@x.com,Rao,Arun\n");
  assert.deepEqual([b.contacts[0].name, b.contacts[0].company, b.contacts[0].url, b.contacts[0].email, b.contacts[0].connectedOn], ["Arun Rao", "Acme", "https://x/in/a", "a@x.com", "2022-03-12"]);
  const c = parseConnections("Name,Company,Title\nArun Rao,Acme,PM\n");
  assert.deepEqual([c.contacts[0].name, c.contacts[0].position], ["Arun Rao", "PM"]);
});

test("connections: date formats", () => {
  assert.equal(parseConnectedOn("04 Jan 2024"), "2024-01-04");
  assert.equal(parseConnectedOn("4 January 2024"), "2024-01-04");
  assert.equal(parseConnectedOn("Jan 4, 2024"), "2024-01-04");
  assert.equal(parseConnectedOn("2024-01-04"), "2024-01-04");
  assert.equal(parseConnectedOn("25/03/2024"), "2024-03-25");
  assert.equal(parseConnectedOn("03/25/2024"), "2024-03-25");
  assert.equal(parseConnectedOn("03/04/2024"), null, "ambiguous alone: no guess");
  assert.equal(parseConnectedOn("not a date"), null);
  assert.equal(parseConnectedOn("31 Foo 2024"), null);
  // The whole column decides an ambiguous row.
  const dmy = parseConnections(`${HDR}\nA,B,,,Acme,PM,03/04/2024\nC,D,,,Acme,PM,25/03/2024\n`);
  assert.deepEqual(dmy.contacts.map((c) => c.connectedOn), ["2024-04-03", "2024-03-25"]);
  const mdy = parseConnections(`${HDR}\nA,B,,,Acme,PM,03/04/2024\nC,D,,,Acme,PM,03/25/2024\n`);
  assert.deepEqual(mdy.contacts.map((c) => c.connectedOn), ["2024-03-04", "2024-03-25"]);
});

test("connections: a file that is not a connections export is refused", () => {
  assert.throws(() => parseConnections("Date,Amount\n1,2\n"), /Connections\.csv/);
});
