import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";

const FORMS = path.join(import.meta.dirname, "fixtures", "forms");
const FILLER = readFileSync(path.join(import.meta.dirname, "..", "extension", "lib", "filler.js"), "utf8");
let server: Server;
let base = "";
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    const file = path.join(FORMS, (req.url ?? "/").split("?")[0].replace(/^\/+/, "") || "greenhouse.html");
    let body: Buffer;
    try {
      body = readFileSync(file);
    } catch {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "content-type": "text/html" }).end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  server?.close();
});

const item = (answers: { question: string; answer: string }[]) => ({
  applicationId: 1, url: "", source: "greenhouse", company: "Acme", title: "PM", autoSubmit: true, dryRun: false, cvPath: "",
  fields: { firstName: "Test", lastName: "Person", fullName: "Test Person", email: "t@example.com", phone: "+91 1", location: "Mumbai", linkedin: "https://linkedin.com/in/t", website: "", github: "" },
  answers,
  coverNote: "Hello",
});
const CV = Buffer.from("%PDF-1.4 fake").toString("base64");

async function open(file: string): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(`${base}/${file}`);
  await page.addScriptTag({ content: FILLER });
  return page;
}

test("fills a Greenhouse-style form from profile fields and approved answers, then submits", async () => {
  const page = await open("greenhouse.html");
  const result = await page.evaluate(([it, cv]) => (globalThis as any).JobFiller.fill(it, cv), [
    item([
      { question: "Do you need visa sponsorship?", answer: "No" },
      { question: "Why do you want to work at Acme?", answer: "Because of the GenAI roadmap." },
      { question: "notice period", answer: "60 days" },
    ]),
    CV,
  ] as const);
  assert.deepEqual(result.unknownFields, []);
  assert.equal(await page.inputValue("#first_name"), "Test");
  assert.equal(await page.inputValue("#email"), "t@example.com");
  assert.equal(await page.inputValue("#li"), "https://linkedin.com/in/t");
  assert.equal(await page.inputValue("#q1"), "0");
  assert.equal(await page.inputValue("#q3"), "60 days");
  assert.equal(await page.evaluate(() => (document.getElementById("resume") as HTMLInputElement).files?.[0]?.name), "Test_Person_CV.pdf");
  assert.equal(await page.isChecked("#consent"), false, "never ticks boxes it has no answer for");

  const click = await page.evaluate(() => (globalThis as any).JobFiller.clickSubmit("greenhouse"));
  assert.equal(click.clicked, true);
  const confirm = await page.evaluate(() => (globalThis as any).JobFiller.checkConfirmation());
  assert.equal(confirm.confirmed, true);
  await page.close();
});

test("leaves unanswerable required questions blank and reports them", async () => {
  const page = await open("greenhouse.html");
  const result = await page.evaluate(([it, cv]) => (globalThis as any).JobFiller.fill(it, cv), [item([]), CV] as const);
  const labels = result.unknownFields.map((f: { label: string }) => f.label);
  assert.deepEqual(labels, ["Do you need visa sponsorship?", "Why do you want to work at Acme?"]);
  assert.equal(await page.inputValue("#q2"), "");
  await page.close();
});

test("Lever-style form: full name, radio questions, submit navigates to a confirmation page", async () => {
  const page = await open("lever.html");
  const result = await page.evaluate(([it, cv]) => (globalThis as any).JobFiller.fill(it, cv), [
    item([{ question: "Are you authorized to work in India?", answer: "Yes" }]),
    CV,
  ] as const);
  assert.deepEqual(result.unknownFields, []);
  assert.equal(await page.inputValue("input[name=name]"), "Test Person");
  assert.equal(await page.isChecked("input[value=Yes]"), true);
  await Promise.all([page.waitForURL(/thanks/), page.evaluate(() => (globalThis as any).JobFiller.clickSubmit("lever"))]);
  await page.addScriptTag({ content: FILLER });
  const confirm = await page.evaluate(() => (globalThis as any).JobFiller.checkConfirmation());
  assert.equal(confirm.confirmed, true, JSON.stringify(confirm));
  await page.close();
});

test("refuses to auto-submit on pre-fill-only sources", async () => {
  const page = await open("greenhouse.html");
  const click = await page.evaluate(() => (globalThis as any).JobFiller.clickSubmit("linkedin"));
  assert.equal(click.clicked, false);
  assert.match(click.message, /isn't supported on linkedin/);
  await page.close();
});

test("choices: the leading yes or no decides, and never flips", async () => {
  const page = await open("greenhouse.html");
  const pick = (answer: string, options: string[]) => page.evaluate(([a, o]) => (globalThis as any).JobFiller.chooseOption(o, a), [answer, options] as const);
  assert.equal(await pick("Yes, I am an Indian citizen and need no sponsorship", ["No", "Yes"]), 1);
  assert.equal(await pick("No, I know the notice period", ["Yes", "No"]), 1);
  assert.equal(await pick("60 days", ["30 days", "60 days"]), 1);
  assert.equal(await pick("I would need no visa", ["Yes", "No"]), -1);
  await page.close();
});

test("contact details go only into fields that ask for them", async () => {
  const page = await open("greenhouse.html");
  const is = (label: string) => page.evaluate((l) => (globalThis as any).JobFiller.isContactLabel(l), label);
  for (const l of ["Email *", "Phone number", "LinkedIn Profile URL", "What is your current location?", "First name"]) assert.equal(await is(l), true, l);
  for (const l of ["Years of mobile app experience", "Describe your email marketing experience", "Which website did you build?"]) assert.equal(await is(l), false, l);
  await page.close();
});

test("thank-you wording that was on the page before Submit is not a confirmation", async () => {
  const page = await open("greenhouse.html");
  await page.evaluate(() => { document.body.insertAdjacentHTML("afterbegin", "<p>Thank you for your interest in Acme.</p>"); });
  const text = await page.evaluate(() => (globalThis as any).JobFiller.checkConfirmation().text.toLowerCase());
  assert.match(text, /thank you/);
  assert.equal(await page.evaluate((t) => (globalThis as any).JobFiller.checkConfirmation([t]).confirmed, text), false);
  await page.evaluate(() => { document.body.insertAdjacentHTML("beforeend", "<p>Your application has been received.</p>"); });
  assert.equal(await page.evaluate((t) => (globalThis as any).JobFiller.checkConfirmation([t]).confirmed, text), true);
  await page.close();
});

test("a lost report after Submit is sent again and never submits twice", async () => {
  const store: Record<string, unknown> = { enabled: true, token: "t" };
  const reports: { outcome: string }[] = [];
  let clicks = 0;
  let down = true;
  const chromeFake = {
    storage: { local: { get: async (d: object) => ({ ...d, ...store }), set: async (v: object) => void Object.assign(store, v) } },
    tabs: { create: async () => ({ id: 1 }), get: async () => ({ id: 1, status: "complete", url: "https://boards.greenhouse.io/acme/jobs/1" }), onUpdated: { addListener: (f: (id: number, i: object) => void) => f(1, { status: "complete" }), removeListener() {} } },
    scripting: { executeScript: async ({ func }: { func?: unknown }) => {
      const src = String(func ?? "");
      if (src.includes("clickSubmit")) { clicks++; return [{ result: { clicked: true, before: [] } }]; }
      if (src.includes("checkConfirmation")) return [{ result: { confirmed: true, text: "Thank you for applying", url: "u" } }];
      return [{ result: { fieldCount: 1, filled: ["x"], unknownFields: [], url: "u" } }];
    } },
    runtime: { onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener() {} } },
    alarms: { create() {}, onAlarm: { addListener() {} } },
  };
  const queued = { ...item([]), url: "https://boards.greenhouse.io/acme/jobs/1", cvPath: "/cv" };
  const fetchFake = async (url: string, init?: { body?: string }) => {
    if (url.includes("/result/")) {
      if (down) throw new Error("app is quitting");
      reports.push(JSON.parse(init!.body!));
    }
    return new Response(url.includes("/queue") ? JSON.stringify({ items: reports.length ? [] : [queued] }) : "{}");
  };
  const src = readFileSync(path.join(import.meta.dirname, "..", "extension", "background.js"), "utf8").replace(/^export /gm, "");
  const self = {} as { jobSearchPoll: () => Promise<unknown> };
  new Function("chrome", "fetch", "self", "setTimeout", src)(chromeFake, fetchFake, self, (f: () => void) => setImmediate(f));
  await self.jobSearchPoll();
  down = false;
  await self.jobSearchPoll();
  await self.jobSearchPoll();
  assert.equal(clicks, 1);
  assert.deepEqual(reports.map((r) => r.outcome), ["submitted"]);
});
