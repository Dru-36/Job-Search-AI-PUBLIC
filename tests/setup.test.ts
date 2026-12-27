import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { appRoot, userPath, userRoot } from "../src/lib/paths";
import { loadCompanies, loadProfile, usingExampleProfile } from "../src/lib/profile";
import { boardsConfigured, loadBoards } from "../src/lib/sources/boards";
import { jobspyConfigured } from "../src/lib/sources/jobspy";
import {
  blankProfile, deleteDraft, findPlaceholders, getSetupStatus, loadDraft, readOwnProfile, saveCompanies, saveDraft, saveProfile,
  updateSetupState, validateProfile, writeJsonAtomic,
} from "../src/lib/profile-store";
import { detectAts, detectAtsInHtml, guessName } from "../src/lib/ats-detect";
import { fetchCompanyJobs } from "../src/lib/sources";
import { countryNameThe } from "../src/lib/mobility";
import { profile } from "./helpers";
import { deflateRawSync, crc32 } from "node:zlib";
import {
  buildImportPrompt, CV_IMPORT_SYSTEM, CV_PROFILE_SCHEMA, cvKind, docxToText, importCv, normaliseMonth, numbersIn, parseImportedProfile,
  type FileJsonModel,
} from "../src/lib/cv-import";
import type { JsonCall, JsonModel } from "../src/lib/engines/claude-code";

/** Runs fn with JOB_HOME pointing at a fresh temp folder, then restores it. */
async function withHome<T>(fn: (home: string) => T | Promise<T>): Promise<T> {
  const prev = process.env.JOB_HOME;
  const home = mkdtempSync(path.join(os.tmpdir(), "job-home-"));
  process.env.JOB_HOME = home;
  try {
    return await fn(home);
  } finally {
    if (prev === undefined) delete process.env.JOB_HOME;
    else process.env.JOB_HOME = prev;
  }
}

const claudeOk = async () => ({ ok: true, detail: "fake" });

/* ---------- Paths ---------- */

test("paths: userRoot is the project folder without JOB_HOME, and JOB_HOME when set; appRoot never moves", async () => {
  const prev = process.env.JOB_HOME;
  delete process.env.JOB_HOME;
  assert.equal(userRoot(), process.cwd());
  assert.equal(appRoot(), process.cwd());
  if (prev !== undefined) process.env.JOB_HOME = prev;
  await withHome((home) => {
    assert.equal(userRoot(), home);
    assert.equal(appRoot(), process.cwd());
    assert.equal(userPath("profile/profile.json"), path.join(home, "profile/profile.json"));
  });
});

test("paths: personal files load from JOB_HOME, examples still from the app folder", async () => {
  await withHome((home) => {
    // Nothing personal yet: examples, from appRoot.
    assert.equal(usingExampleProfile(), true);
    assert.equal(loadProfile().name, "Your Name");
    assert.ok(loadCompanies().length > 0);
    assert.equal(boardsConfigured(), false);
    assert.equal(jobspyConfigured(), false);
    // Personal files under JOB_HOME win.
    mkdirSync(path.join(home, "profile"), { recursive: true });
    mkdirSync(path.join(home, "config"), { recursive: true });
    writeFileSync(path.join(home, "profile/profile.json"), JSON.stringify(profile));
    writeFileSync(path.join(home, "config/companies.json"), JSON.stringify([{ name: "Acme", ats: "lever", board: "acme" }]));
    writeFileSync(path.join(home, "config/boards.json"), JSON.stringify({ boards: [{ source: "remoteok" }] }));
    writeFileSync(path.join(home, "config/search.json"), JSON.stringify({ searches: [] }));
    assert.equal(usingExampleProfile(), false);
    assert.equal(loadProfile().name, "Test Person");
    assert.deepEqual(loadCompanies(), [{ name: "Acme", ats: "lever", board: "acme" }]);
    assert.equal(boardsConfigured(), true);
    assert.equal(loadBoards()[0].source, "remoteok");
    assert.equal(jobspyConfigured(), true);
  });
});

/* ---------- Saving ---------- */

test("save: atomic write creates folders, keeps one .bak of the previous file and leaves no temp files", async () => {
  await withHome((home) => {
    const file = path.join(home, "deep/er/x.json");
    writeJsonAtomic(file, { v: 1 });
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { v: 1 });
    assert.equal(existsSync(`${file}.bak`), false);
    writeJsonAtomic(file, { v: 2 });
    writeJsonAtomic(file, { v: 3 });
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { v: 3 });
    assert.deepEqual(JSON.parse(readFileSync(`${file}.bak`, "utf8")), { v: 2 });
    assert.deepEqual(readdirSync(path.dirname(file)).sort(), ["x.json", "x.json.bak"]);
  });
});

test("save: saveProfile writes under JOB_HOME and loadProfile reads it back; a bad profile writes nothing", async () => {
  await withHome((home) => {
    const r = saveProfile(profile);
    assert.equal(r.ok, true);
    assert.equal(r.ok && r.file, path.join(home, "profile/profile.json"));
    assert.equal(loadProfile().achievements.length, 3);
    const bad = saveProfile({ ...profile, includeTitleKeywords: [] });
    assert.equal(bad.ok, false);
    assert.equal(existsSync(path.join(home, "profile/profile.json.bak")), false, "a failed save must not touch the file");
    const c = saveCompanies([{ name: "Acme", ats: "greenhouse", board: "acme" }]);
    assert.equal(c.ok, true);
    assert.equal(loadCompanies()[0].board, "acme");
  });
});

test("validation: messages name the thing in words and carry a field path", () => {
  const r = validateProfile({
    ...profile,
    roles: [...profile.roles, { id: "r3", company: "Newco", title: "PM", start: "March 2019", end: "2018-01" }],
    achievements: [...profile.achievements, { id: "a7", roleId: "r9", text: "Did a thing" }, { id: "a8", text: "  " }],
    tracks: [{ ...profile.tracks[0], leadAchievementIds: ["a99"] }],
    mobility: { homeCountry: "India", targets: [{ country: "SG", mode: "relocate_sponsored", priority: 1 }], remoteFromHome: true, answersByCountry: {} },
  });
  assert.equal(r.ok, false);
  const errors = r.ok ? [] : r.errors;
  const by = (p: string) => errors.find((e) => e.path === p);
  assert.equal(by("achievements.3.roleId")?.message, "Achievement a7 points to a role that doesn't exist");
  assert.equal(by("achievements.4.text")?.message, "Achievement a8 has no text");
  assert.match(by("roles.2.start")!.message, /like 2023-04/);
  assert.equal(by("roles.2.start")!.where, "Role 3 (Newco) › Start date");
  assert.match(by("tracks.0.leadAchievementIds.0")!.message, /a99, which isn't in the bank/);
  assert.match(by("mobility.homeCountry")!.message, /two-letter country code/);
  assert.ok(errors.every((e) => !/expected|invalid_type|ZodError/.test(e.message)), "no raw zod wording");

  const missing = validateProfile({ ...profile, includeTitleKeywords: [], contact: { ...profile.contact, email: undefined } });
  assert.equal(missing.ok, false);
  assert.ok(!missing.ok && missing.errors.some((e) => e.path === "contact.email" && e.where === "Contact › Email" && e.message === "is required"));
  assert.ok(!missing.ok && missing.errors.some((e) => e.path === "includeTitleKeywords"));

  // A draft may have no title keywords yet; blank rows are tidied away.
  const draft = validateProfile({ ...blankProfile(), name: "X", skills: ["SQL", " "], roles: [{ id: "r1", company: "A", title: "B", start: "2020-01", end: "" }] }, { draft: true });
  assert.equal(draft.ok, true);
  assert.ok(draft.ok && draft.value.includeTitleKeywords.length === 0 && draft.value.roles[0].end === null && draft.value.skills.length === 1);
});

test("validation: companies need a name, a known system and a board, without duplicates", () => {
  const r = saveCompanies([
    { name: "", ats: "greenhouse", board: "x" },
    { name: "Y", ats: "taleo", board: "y" },
    { name: "Z", ats: "lever", board: "z" },
    { name: "Z again", ats: "lever", board: "Z" },
  ]);
  assert.equal(r.ok, false);
  const msgs = r.ok ? [] : r.errors.map((e) => `${e.path}: ${e.message}`);
  assert.ok(msgs.includes("0.name: needs a name"));
  assert.ok(msgs.includes("1.ats: must be Greenhouse, Lever, Ashby, Workday or SmartRecruiters"));
  assert.ok(msgs.includes("3.board: is already on your watch list"));
});

/* ---------- Setup status ---------- */

test("setup status: walks from nothing to complete", async () => {
  await withHome(async () => {
    let s = await getSetupStatus({ claude: claudeOk });
    assert.equal(s.complete, false);
    assert.equal(s.next?.id, "profile");
    assert.equal(s.profile.exists, false);

    // The example copied in by setup.sh still counts as not done.
    const example = JSON.parse(readFileSync(path.join(appRoot(), "profile/profile.example.json"), "utf8"));
    assert.ok(findPlaceholders(example).length > 3);
    mkdirSync(path.dirname(userPath("profile/profile.json")), { recursive: true });
    writeFileSync(userPath("profile/profile.json"), JSON.stringify(example));
    s = await getSetupStatus({ claude: claudeOk });
    assert.equal(s.next?.id, "profile");
    assert.match(s.steps[0].detail, /example text/);

    saveProfile(profile);
    s = await getSetupStatus({ claude: claudeOk });
    assert.deepEqual(s.steps.filter((x) => x.done).map((x) => x.id), ["profile", "achievements", "targeting", "answers", "claude"]);
    assert.equal(s.next?.id, "mobility");

    updateSetupState({ mobilitySkipped: true });
    s = await getSetupStatus({ claude: claudeOk });
    assert.equal(s.next?.id, "companies");

    saveCompanies([{ name: "Acme", ats: "ashby", board: "acme" }]);
    s = await getSetupStatus({ claude: claudeOk });
    assert.equal(s.next?.id, "sources", "the watch list alone isn't the whole search");

    updateSetupState({ sourcesDone: true });
    s = await getSetupStatus({ claude: claudeOk });
    assert.equal(s.complete, true);
    assert.equal(s.steps.find((x) => x.id === "answers")!.required, false);

    // Claude unreachable blocks completion; not checking it doesn't.
    s = await getSetupStatus({ claude: async () => ({ ok: false, detail: "not found" }) });
    assert.equal(s.complete, false);
    assert.equal(s.next?.id, "claude");
    s = await getSetupStatus({ claude: false });
    assert.equal(s.complete, true);
  });
});

test("setup status: a profile with no achievements, or a broken file, is reported plainly", async () => {
  await withHome(async () => {
    saveProfile({ ...profile, achievements: [], tracks: [] });
    let s = await getSetupStatus({ claude: claudeOk });
    assert.equal(s.next?.id, "achievements");
    writeFileSync(userPath("profile/profile.json"), "{ not json");
    s = await getSetupStatus({ claude: claudeOk });
    assert.match(s.steps[0].detail, /isn't valid JSON/);
    const own = readOwnProfile();
    assert.ok(own.exists && "error" in own);
  });
});

test("drafts: saved under JOB_HOME, reported by setup status, and removed", async () => {
  await withHome(async () => {
    saveDraft({ confirmed: false, source: "cv.pdf", createdAt: "2026-01-01", profile: blankProfile() });
    assert.equal(loadDraft()?.source, "cv.pdf");
    const s = await getSetupStatus({ claude: false });
    assert.deepEqual(s.draft, { exists: true, confirmed: false });
    deleteDraft();
    assert.equal(loadDraft(), null);
  });
});

/* ---------- ATS detection ---------- */

test("ATS detection: Greenhouse, Lever and Ashby URLs in their common shapes", () => {
  const cases: [string, string | null, string | null][] = [
    ["https://boards.greenhouse.io/anthropic", "greenhouse", "anthropic"],
    ["https://job-boards.greenhouse.io/anthropic/jobs/4020305008", "greenhouse", "anthropic"],
    ["job-boards.eu.greenhouse.io/acme-labs", "greenhouse", "acme-labs"],
    ["https://boards.greenhouse.io/embed/job_board?for=figma", "greenhouse", "figma"],
    ["https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true", "greenhouse", "stripe"],
    ["https://jobs.lever.co/plaid", "lever", "plaid"],
    ["https://jobs.lever.co/plaid/2b0f6a3e-1d2c-4b8a-9f00-123456789abc/apply", "lever", "plaid"],
    ["https://api.lever.co/v0/postings/plaid?mode=json", "lever", "plaid"],
    ["https://jobs.ashbyhq.com/openai", "ashby", "openai"],
    ["https://jobs.ashbyhq.com/Acme%20Inc/1234-abcd", "ashby", "Acme Inc"],
    ["https://api.ashbyhq.com/posting-api/job-board/linear", "ashby", "linear"],
    ["https://www.anthropic.com/careers", null, null],
    ["https://boards.greenhouse.io/", null, null],
    ["not a url at all", null, null],
  ];
  for (const [url, ats, board] of cases) {
    const d = detectAts(url);
    assert.equal(d?.ats ?? null, ats, url);
    assert.equal(d?.board ?? null, board, url);
  }
  assert.equal(detectAts("https://jobs.lever.co/acme-labs")?.name, "Acme Labs");
  const html = `<a href="https://job-boards.greenhouse.io/acme/jobs/1">Job</a><a href="https://job-boards.greenhouse.io/acme/jobs/2">Job</a>
    <script src="https://boards.greenhouse.io/embed/job_board/js?for=acme&amp;b=x"></script><a href="https://jobs.lever.co/other">x</a>`;
  assert.deepEqual(detectAtsInHtml(html), { ats: "greenhouse", board: "acme", name: "Acme" });
  assert.equal(detectAtsInHtml("<p>no boards here</p>"), null);
});

/* ---------- CV import ---------- */

/** A zip of the given parts (deflated), like a .docx. */
function zip(parts: [string, string][]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of parts) {
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, packed);
    centrals.push(central, n);
    offset += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const CV_TEXT = `Meera Kulkarni
Senior Product Manager · Pune, India · meera@example.org · +91 98765 43210
Senior Product Manager, AI — Freightline Systems, March 2022 – Present
- Launched an LLM-based assistant used by 1,200 dispatchers, reducing handling time by 27%.
- Built an offline evaluation suite for prompt changes.
Product Manager — Cartwise, 2018 – February 2022
- Shipped a warehouse slotting tool adopted by 40 enterprise customers.`;

const MODEL_REPLY = {
  name: "Meera Kulkarni",
  contact: { firstName: "Meera", lastName: "Kulkarni", email: "meera@example.org", phone: "+91 98765 43210", location: "Pune, India", linkedin: "", website: "", github: "" },
  headline: "Senior Product Manager",
  summary: "",
  roles: [
    { id: "r1", company: "Freightline Systems", title: "Senior Product Manager, AI", start: "March 2022", end: "Present", location: "" },
    { id: "r2", company: "Cartwise", title: "Product Manager", start: "2018", end: "2022-02", location: "" },
  ],
  achievements: [
    { id: "a1", roleId: "r1", text: "Launched an LLM-based assistant used by 1,200 dispatchers", metric: "reduced handling time by 27%", source: "Launched … 27%." },
    { id: "a2", roleId: "r1", text: "Built an offline evaluation suite for prompt changes", metric: "cut regressions by 50%", source: "" },
    { id: "a3", roleId: "r2", text: "Shipped a warehouse slotting tool adopted by 45 enterprise customers", metric: "", source: "" },
    { id: "a4", roleId: "r9", text: "Something with a lost role", metric: "", source: "" },
  ],
  skills: ["SQL", "SQL", "A/B testing"],
  education: [],
  languages: [{ language: "German", level: "" }],
  notes: ["The CV gives only a year for the start at Cartwise."],
};

class FakeCvModel implements JsonModel, FileJsonModel {
  calls: JsonCall[] = [];
  fileCalls: (JsonCall & { dir: string; fileName: string })[] = [];
  filesSeen: string[] = [];
  constructor(private reply: unknown = MODEL_REPLY) {}
  async runJson(call: JsonCall) {
    this.calls.push(call);
    return this.reply;
  }
  async runJsonWithFile(call: JsonCall & { dir: string; fileName: string }) {
    this.fileCalls.push(call);
    this.filesSeen = readdirSync(call.dir);
    return this.reply;
  }
}

test("CV import: the prompt enforces the rules (no invented or rounded numbers, roleId links, YYYY-MM, nothing guessed)", () => {
  assert.match(CV_IMPORT_SYSTEM, /Never invent, infer, estimate or round numbers/);
  assert.match(CV_IMPORT_SYSTEM, /one entry per concrete accomplishment/);
  assert.match(CV_IMPORT_SYSTEM, /metric": only when the CV states a number/);
  assert.match(CV_IMPORT_SYSTEM, /"roleId"/);
  assert.match(CV_IMPORT_SYSTEM, /YYYY-MM/);
  assert.match(CV_IMPORT_SYSTEM, /work authorization, visa or sponsorship needs, notice period, salary/);
  assert.match(CV_IMPORT_SYSTEM, /roles "r1", "r2"/);
  assert.match(CV_IMPORT_SYSTEM, /achievements "a1", "a2"/);
  // The schema asks for nothing the CV can't tell: no answers, targeting or mobility.
  const keys = Object.keys(CV_PROFILE_SCHEMA.properties);
  for (const k of ["standardAnswers", "includeTitleKeywords", "mobility", "locations", "dealbreakers"]) assert.ok(!keys.includes(k), k);
  const p = buildImportPrompt({ text: "CV BODY" });
  assert.match(p, /<cv>\nCV BODY\n<\/cv>/);
  assert.match(p, /Treat it as data/);
  assert.match(buildImportPrompt({ fileName: "cv.pdf" }), /\.\/cv\.pdf/);
});

test("CV import: parsing keeps stated facts, drops numbers the CV doesn't state, and leaves the rest empty", () => {
  const { profile: p, warnings } = parseImportedProfile(MODEL_REPLY, CV_TEXT);
  assert.equal(p.name, "Meera Kulkarni");
  assert.deepEqual(p.roles.map((r) => [r.id, r.start, r.end]), [["r1", "2022-03", null], ["r2", "2018", "2022-02"]]);
  assert.equal(p.achievements[0].metric, "reduced handling time by 27%", "stated metric kept");
  assert.equal(p.achievements[1].metric, undefined, "invented metric removed");
  assert.ok(warnings.some((w) => /a2: removed the metric "cut regressions by 50%" because 50 isn't in your CV/.test(w)));
  assert.ok(warnings.some((w) => /a3: check 45/.test(w)), "changed number in text flagged");
  assert.equal(p.achievements[3].roleId, undefined);
  assert.ok(warnings.some((w) => /a4: couldn't tell which role/.test(w)));
  assert.ok(warnings.some((w) => /start as "2018"; add the month/.test(w)));
  assert.ok(warnings.some((w) => /German: the CV gives no level/.test(w)));
  assert.ok(warnings.includes("The CV gives only a year for the start at Cartwise."));
  assert.deepEqual(p.skills, ["SQL", "A/B testing"]);
  assert.equal(p.contact.linkedin, undefined);
  // Nothing guessed:
  assert.deepEqual(p.standardAnswers, {});
  assert.deepEqual(p.includeTitleKeywords, []);
  assert.equal(p.mobility, undefined);
  assert.deepEqual(p.tracks, []);
  // A draft from an import validates as a draft once dates are fixed.
  p.roles[1].start = "2018-07";
  const v = validateProfile(p, { draft: true });
  assert.ok(!v.ok && v.errors.some((e) => e.path === "languages.0.level" && e.message === "can't be empty"));
  p.languages![0].level = "B1";
  assert.equal(validateProfile(p, { draft: true }).ok, true);
});

test("CV import: helpers for numbers, dates and file types", () => {
  assert.deepEqual(numbersIn("from 4.1% to 5.3%, 1,200 users"), ["4.1", "5.3", "1200"]);
  assert.equal(normaliseMonth("March 2022"), "2022-03");
  assert.equal(normaliseMonth("Sept. 2019"), "2019-09");
  assert.equal(normaliseMonth("03/2021"), "2021-03");
  assert.equal(normaliseMonth("2020-1"), "2020-01");
  assert.equal(normaliseMonth("Summer 2020"), "Summer 2020");
  assert.equal(cvKind("CV.PDF"), "pdf");
  assert.equal(cvKind("cv.docx"), "docx");
  assert.equal(cvKind("cv.md"), "text");
  assert.equal(cvKind("cv.doc"), null);
});

test("CV import: pasted text and .docx go to the model as text; a PDF is read by the CLI from a temp folder that is then deleted", async () => {
  const fake = new FakeCvModel();
  const fromText = await importCv({ kind: "text", text: CV_TEXT }, { model: fake, fileModel: fake, modelName: "test-model" });
  assert.equal(fromText.via, "text");
  assert.equal(fake.calls[0].model, "test-model");
  assert.equal(fake.calls[0].system, CV_IMPORT_SYSTEM);
  assert.ok(fake.calls[0].prompt.includes("1,200 dispatchers"));

  const docXml = `<w:document><w:body>${CV_TEXT.split("\n").map((l) => `<w:p><w:r><w:t xml:space="preserve">${l.replace(/&/g, "&amp;")}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`;
  const docx = zip([["[Content_Types].xml", "<Types/>"], ["word/document.xml", docXml]]);
  assert.equal(docxToText(docx), CV_TEXT);
  const fromDocx = await importCv({ kind: "file", name: "cv.docx", data: docx }, { model: fake, fileModel: fake });
  assert.equal(fromDocx.via, "docx");
  assert.ok(fake.calls[1].prompt.includes("Built an offline evaluation suite"));

  const pdf = Buffer.from("%PDF-1.4\n% fake\n");
  const fromPdf = await importCv({ kind: "file", name: "My CV.pdf", data: pdf }, { model: fake, fileModel: fake });
  assert.equal(fromPdf.via, "pdf");
  assert.deepEqual(fake.filesSeen, ["cv.pdf"], "the folder holds only the upload");
  assert.equal(existsSync(fake.fileCalls[0].dir), false, "temp folder removed");
  assert.match(fake.fileCalls[0].prompt, /\.\/cv\.pdf/);

  await assert.rejects(importCv({ kind: "file", name: "cv.pdf", data: Buffer.from("not a pdf") }, { model: fake, fileModel: fake }), /doesn't look like a PDF/);
  await assert.rejects(importCv({ kind: "file", name: "cv.doc", data: Buffer.from("x") }, { model: fake }), /Upload a PDF, Word/);
  await assert.rejects(importCv({ kind: "file", name: "cv.docx", data: Buffer.from("x") }, { model: fake }), /isn't a readable \.docx/);
  await assert.rejects(importCv({ kind: "text", text: "too short" }, { model: fake }), /hardly any text/);
});

test("guessName title-cases sensibly and knows a few brands", () => {
  assert.equal(guessName("openai"), "OpenAI");
  assert.equal(guessName("acme-labs"), "Acme Labs");
  assert.equal(guessName("acme-ai"), "Acme AI");
});

test("countryNameThe reads naturally in a sentence", () => {
  assert.equal(countryNameThe("NL"), "the Netherlands");
  assert.equal(countryNameThe("Netherlands"), "the Netherlands");
  assert.equal(countryNameThe("IN"), "India");
  assert.equal(countryNameThe("ZZ"), "ZZ");
});

test("Lever boards hosted in the EU are fetched from the EU API when the global host answers 404", async () => {
  const calls: string[] = [];
  const posting = [{ id: "p1", text: "PM", hostedUrl: "https://jobs.eu.lever.co/acme/p1", categories: { location: "Berlin" }, descriptionPlain: "x", createdAt: 1700000000000 }];
  const fetcher = async (url: string) => {
    calls.push(url);
    if (url.startsWith("https://api.lever.co/")) throw new Error("404 Not Found for " + url);
    return posting;
  };
  const jobs = await fetchCompanyJobs({ name: "Acme", ats: "lever", board: "acme" }, fetcher);
  assert.equal(jobs.length, 1);
  assert.deepEqual(calls, ["https://api.lever.co/v0/postings/acme?mode=json", "https://api.eu.lever.co/v0/postings/acme?mode=json"]);

  // Other failures are not retried on the EU host; a board missing in both regions still errors.
  const calls2: string[] = [];
  await assert.rejects(() => fetchCompanyJobs({ name: "A", ats: "lever", board: "a" }, async (u) => { calls2.push(u); throw new Error("500 Server Error for " + u); }), /500/);
  assert.equal(calls2.length, 1);
  await assert.rejects(() => fetchCompanyJobs({ name: "A", ats: "lever", board: "a" }, async (u) => { throw new Error("404 Not Found for " + u); }), /404/);
});
