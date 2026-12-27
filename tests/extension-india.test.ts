import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { ANSWER_ALIASES, GENERAL_ANSWER_KEYS, INDIA_ANSWER_KEYS } from "../src/lib/india";
import { AUTO_SUBMIT_SOURCES } from "../src/lib/types";

const ROOT = path.join(import.meta.dirname, "..");
const FORMS = path.join(import.meta.dirname, "fixtures", "forms");
const FILLER = readFileSync(path.join(ROOT, "extension", "lib", "filler.js"), "utf8");

type Answer = { question: string; answer: string; aliases?: string[] };
type Filler = { bestAnswer(label: string, answers: Answer[]): Answer | null };
new Function(FILLER).call(globalThis);
const filler = (globalThis as unknown as { JobFiller: Filler }).JobFiller;

/** What extensionQueue sends for standard answers: key as words, plus the aliases from the table. */
function queueAnswers(values: Record<string, string>): Answer[] {
  const order = [...INDIA_ANSWER_KEYS, ...GENERAL_ANSWER_KEYS].map((k) => k.key);
  return order.filter((k) => values[k]).map((k) => ({ question: k.replace(/_/g, " "), answer: values[k], ...(ANSWER_ALIASES[k] ? { aliases: ANSWER_ALIASES[k] } : {}) }));
}

// Typical stored answers. Units are stated where a form could ask for them.
const VALUES: Record<string, string> = {
  current_ctc: "24 LPA (21 fixed + 3 variable)",
  expected_ctc: "32 LPA, negotiable",
  notice_period_negotiable: "Yes, can be reduced to 30 days",
  notice_period: "60 days",
  last_working_day: "31 Jan 2027",
  total_years_of_experience: "9 years",
  relevant_years_of_experience: "7 years",
  willing_to_relocate: "Yes, to Bengaluru or Hyderabad",
  preferred_location: "Bengaluru, Pune",
  reason_for_change: "Larger scope",
  highest_qualification: "B.Tech, IIT Bombay, 2015",
  work_authorization: "Authorized to work in India; would need sponsorship elsewhere.",
  sponsorship: "No sponsorship needed for roles in India.",
};
// An India profile usually leaves the generic salary key empty; the second profile fills it too.
const INDIA = queueAnswers(VALUES);
const WITH_GENERIC = queueAnswers({ ...VALUES, salary_expectation: "As per company norms" });
// Bare numbers: the unit is not stated.
const BARE = queueAnswers({ current_ctc: "24", expected_ctc: "3200000", notice_period: "60" });

const TABLE: [string, string | null][] = [
  // the phrasings from Indian forms that used to stay blank
  ["Current salary", "current_ctc"],
  ["What is your current salary?", "current_ctc"],
  ["Current annual compensation", "current_ctc"],
  ["Current annual package (in LPA)", "current_ctc"],
  ["Last drawn salary", "current_ctc"],
  ["Present CTC", "current_ctc"],
  ["Expected salary", "expected_ctc"],
  ["Salary expectations", "expected_ctc"],
  ["Expected annual compensation", "expected_ctc"],
  ["Desired CTC", "expected_ctc"],
  ["How soon can you join?", "notice_period"],
  ["Joining time", "notice_period"],
  ["Availability to join", "notice_period"],
  ["When can you join?", "notice_period"],
  ["Are you legally authorized to work in India?", "work_authorization"],
  ["Eligible to work in India", "work_authorization"],
  ["Years of experience", "total_years_of_experience"],
  ["Total experience (in years)", "total_years_of_experience"],
  ["Overall experience", "total_years_of_experience"],
  ["Relevant experience", "relevant_years_of_experience"],
  ["Are you open to relocation?", "willing_to_relocate"],
  ["Preferred work location", "preferred_location"],
  ["Why are you looking for a change?", "reason_for_change"],
  ["Educational qualification", "highest_qualification"],
  // direct matches still win
  ["Current CTC (Fixed + Variable)", "current_ctc"],
  ["Expected CTC in LPA", "expected_ctc"],
  ["Is your notice period negotiable?", "notice_period_negotiable"],
  ["Relevant years of experience", "relevant_years_of_experience"],
  ["Do you require visa sponsorship?", "sponsorship"],
  // too vague or mixed: stay blank
  ["Salary", null],
  ["CTC", null],
  ["Annual salary (in LPA)", null],
  ["Compensation", null],
  ["Experience", null],
  ["Experience in years", null],
  ["Current and expected salary", null],
  ["Current salary and expected salary", null],
  ["Years of experience in product management", null],
  ["Are you authorized to work in the United States?", null],
  ["Years of experience with Kubernetes", null],
  ["Why do you want to join us?", null],
];

test("Indian phrasings reach the right answer, vague ones stay blank", () => {
  const rows = TABLE.map(([label, want]) => {
    const got = filler.bestAnswer(label, INDIA)?.question.replace(/ /g, "_") ?? null;
    return { label, want, got };
  });
  console.log("\n" + rows.map((r) => `${r.label.padEnd(52)} -> ${r.got ?? "(blank)"}`).join("\n"));
  for (const r of rows) assert.equal(r.got, r.want, `"${r.label}"`);
});

test("a direct match to another answer is never beaten by an alias", () => {
  // The generic "salary expectation" answer matches "Salary expectations" directly, so it wins over the alias of expected_ctc.
  assert.equal(filler.bestAnswer("Salary expectations", WITH_GENERIC)?.question, "salary expectation");
  // "Expected CTC" is a direct match for expected_ctc even though "expected salary" is also an alias of the generic key.
  assert.equal(filler.bestAnswer("Expected CTC", WITH_GENERIC)?.question, "expected ctc");
  // The same alias phrase on two stored answers: the earlier one, not both, not a guess between different phrases.
  assert.equal(filler.bestAnswer("Expected salary", WITH_GENERIC)?.question, "expected ctc");
});

test("a label that names a unit the stored answer doesn't state is left for the user", () => {
  const q = (label: string, set: Answer[]) => filler.bestAnswer(label, set)?.question ?? null;
  assert.equal(q("Current CTC in LPA", BARE), null);
  assert.equal(q("Expected salary per annum in INR", BARE), null);
  assert.equal(q("Current monthly salary", INDIA), null, "an annual answer is not converted to a monthly one");
  assert.equal(q("Current CTC in LPA", INDIA), "current ctc");
  assert.equal(q("Current CTC", BARE), "current ctc", "no unit asked, so the stored text is used as typed");
  assert.equal(q("Notice period (in days)", BARE), "notice period");
});

test("old payloads without aliases still match as before", () => {
  const plain = INDIA.map(({ question, answer }) => ({ question, answer }));
  assert.equal(filler.bestAnswer("Current CTC", plain)?.question, "current ctc");
  assert.equal(filler.bestAnswer("Current salary", plain), null);
});

test("fill-only sources: manifest hosts and no auto-submit", () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "extension", "manifest.json"), "utf8"));
  for (const h of ["https://www.naukri.com/*", "https://jobs.smartrecruiters.com/*", "https://careers.smartrecruiters.com/*"]) {
    assert.ok(manifest.host_permissions.includes(h), h);
  }
  const bg = readFileSync(path.join(ROOT, "extension", "background.js"), "utf8");
  const list = JSON.parse((bg.match(/const AUTO_SUBMIT = (\[.*?\]);/) as RegExpMatchArray)[1]);
  assert.deepEqual(list, [...AUTO_SUBMIT_SOURCES], "background.js and AUTO_SUBMIT_SOURCES agree");
  for (const s of ["naukri", "smartrecruiters", "workday"]) assert.ok(!(list as string[]).includes(s), s);
});

/* ---------- The Indian-style form through the real filler in Chromium ---------- */

let server: Server;
let base = "";
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    try {
      const body = readFileSync(path.join(FORMS, (req.url ?? "/").split("?")[0].replace(/^\/+/, "")));
      res.writeHead(200, { "content-type": "text/html" }).end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  server?.close();
});

const CV = Buffer.from("%PDF-1.4 fake").toString("base64");
const item = (answers: Answer[], source = "naukri") => ({
  applicationId: 1, url: "", source, company: "Acme", title: "PM", autoSubmit: false, dryRun: false, cvPath: "",
  fields: { firstName: "Asha", lastName: "Rao", fullName: "Asha Rao", email: "a@example.com", phone: "+91 98000 00000", location: "Bengaluru, India", linkedin: "", website: "", github: "" },
  answers,
  coverNote: "",
});

async function run(answers: Answer[], source?: string): Promise<{ page: Page; result: { filled: string[]; unknownFields: { label: string }[]; fieldCount: number } }> {
  const page = await browser.newPage();
  await page.goto(`${base}/india-application.html`);
  await page.addScriptTag({ content: FILLER });
  const result = await page.evaluate(([it, cv]) => (globalThis as any).JobFiller.fill(it, cv), [item(answers, source), CV] as const);
  return { page, result };
}

test("Indian form: CTC, notice period dropdown, experience, location and relocation are filled; vague and unit-ambiguous fields are not", async () => {
  const { page, result } = await run(INDIA);
  assert.deepEqual(result.unknownFields, []);
  assert.equal(await page.inputValue("#fn"), "Asha Rao");
  assert.equal(await page.inputValue("#cctc"), "24 LPA (21 fixed + 3 variable)");
  assert.equal(await page.inputValue("#ectc"), "32 LPA, negotiable");
  assert.equal(await page.inputValue("#np"), "60", "60 days picks the 60 days option");
  assert.equal(await page.inputValue("#exp"), "9 years");
  assert.equal(await page.inputValue("#loc"), "Bengaluru, India");
  assert.equal(await page.isChecked("input[name=reloc][value=yes]"), true, "Yes, to Bengaluru... picks Yes");
  assert.equal(await page.inputValue("#sal"), "", "a bare 'Salary' is never guessed");
  assert.equal(await page.inputValue("#ccomp"), "", "a number box doesn't get '24 LPA (...)'");
  assert.equal(await page.evaluate(() => (document.getElementById("cv") as HTMLInputElement).files?.[0]?.name), "Asha_Rao_CV.pdf");
  const click = await page.evaluate(() => (globalThis as any).JobFiller.clickSubmit("naukri"));
  assert.equal(click.clicked, false, "fill-only: never clicks Submit on naukri");
  await page.close();
});

test("Indian form: '2 months' does not pick a wrong notice-period option, and the field is reported", async () => {
  const { page, result } = await run(queueAnswers({ ...VALUES, notice_period: "2 months" }), "smartrecruiters");
  assert.equal(await page.inputValue("#np"), "");
  assert.deepEqual(result.unknownFields.map((f) => f.label), ["How soon can you join?"]);
  await page.close();
});

test("Indian form: a stored 'Immediate' or 'Less than 60 days' style option is never confused with '60 days'", async () => {
  const page = await browser.newPage();
  await page.setContent(`<form><label for="n">Notice period</label><select id="n"><option value="">-</option><option value="a">Less than 60 days</option><option value="b">More than 60 days</option></select></form>`);
  await page.addScriptTag({ content: FILLER });
  await page.evaluate((it) => (globalThis as any).JobFiller.fill(it, ""), item(queueAnswers({ notice_period: "60 days" })));
  assert.equal(await page.inputValue("#n"), "");
  await page.close();
});

test("a page with no application form reports nothing to fill", async () => {
  const page = await browser.newPage();
  await page.setContent(`<header><input placeholder="Search jobs"></header><h1>Product Manager</h1><button>Apply</button>`);
  await page.addScriptTag({ content: FILLER });
  const r = await page.evaluate((it) => (globalThis as any).JobFiller.fill(it, ""), item(INDIA));
  assert.equal(r.filled.length, 0);
  assert.equal(r.unknownFields.length, 0);
  await page.close();
});
