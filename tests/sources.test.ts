import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync, crc32 } from "node:zlib";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDb } from "../src/lib/db";
import { parseCsv, parseHtmlTable, parseTable, parseXlsx } from "../src/lib/tabular";
import {
  findSponsor, importRegister, normalizeCompany, reevaluateEligibility, REGISTERS, registersFor, rowsToEntries, staleRegisters,
  storeRegister, syncRegister, withSponsorEvidence, type BinaryFetcher,
} from "../src/lib/sponsors";
import { evaluateEligibility, restrictionsAllow, type Mobility, type WorkAuth } from "../src/lib/mobility";
import { BoardConfigSchema, fetchBoard, missingFields, ADAPTERS, type TextFetcher } from "../src/lib/sources/boards";
import { planBoards, planJobspySearches } from "../src/lib/sources/plan";
import { discoverBoards, scorePending } from "../src/lib/pipeline";
import { prefilter } from "../src/lib/prefilter";
import { getJob, insertJob } from "../src/lib/jobs";
import { runMorning } from "../src/lib/morning";
import { FakeEngine, job, profile as base } from "./helpers";
import type { Profile } from "../src/lib/types";
import type { ScoreOutput } from "../src/lib/engines/types";

const mobility: Mobility = {
  homeCountry: "IN",
  remoteFromHome: true,
  targets: [
    { country: "SG", mode: "relocate_sponsored", priority: 1 },
    { country: "NL", mode: "relocate_sponsored", priority: 2 },
    { country: "IE", mode: "relocate_sponsored", priority: 3 },
    { country: "AU", mode: "relocate_own_visa", priority: 4 },
  ],
  answersByCountry: {},
};
const profile: Profile = { ...base, mobility, includeTitleKeywords: ["product manager"], locations: [] };
const wa = (over: Partial<WorkAuth>): WorkAuth => ({
  arrangement: "onsite", countries: [], regions: [], sponsorship: "not_mentioned", relocationSupport: "not_mentioned", ...over,
});

/** A minimal .xlsx file (zip of XML parts), built the way Excel lays it out. */
function xlsx(rows: (string | number)[][]): Buffer {
  const strings: string[] = [];
  const sheetRows = rows.map((r, ri) =>
    `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = `${String.fromCharCode(65 + ci)}${ri + 1}`;
      if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
      strings.push(v);
      return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
    }).join("")}</row>`,
  );
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const parts: [string, string][] = [
    ["[Content_Types].xml", "<Types/>"],
    ["xl/workbook.xml", "<workbook/>"],
    ["xl/sharedStrings.xml", `<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`],
    ["xl/worksheets/sheet1.xml", `<worksheet><sheetData>${sheetRows.join("")}</sheetData></worksheet>`],
  ];
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of parts) {
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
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

const IND_HTML = `<html><body><h1>Public register</h1><table>
  <thead><tr><th>Organisation</th><th>KvK number</th></tr></thead>
  <tbody>
    <tr><td>Adyen N.V.</td><td>34259528</td></tr>
    <tr><td>Booking.com B.V.</td><td>31047344</td></tr>
    <tr><td>Koninklijke Philips N.V.</td><td>17001910</td></tr>
    <tr><td>Philips Consumer Lifestyle B.V.</td><td>17061150</td></tr>
    <tr><td>Mollie B.V.</td><td>30204462</td></tr>
  </tbody></table></body></html>`;

/* ---------- Reading published files ---------- */

test("CSV: quotes, doubled quotes, semicolons and blank lines", () => {
  assert.deepEqual(parseCsv('Name,Town\n"Acme, Ltd","Dublin"\n\n"Say ""hi"" BV",Cork\r\n'), [["Name", "Town"], ["Acme, Ltd", "Dublin"], ['Say "hi" BV', "Cork"]]);
  assert.deepEqual(parseCsv("Naam;KvK\nAdyen N.V.;34259528"), [["Naam", "KvK"], ["Adyen N.V.", "34259528"]]);
});

test("HTML tables and .xlsx sheets become rows; the reader is picked from the content", () => {
  const html = parseHtmlTable(IND_HTML);
  assert.deepEqual(html[0], ["Organisation", "KvK number"]);
  assert.equal(html.length, 6);
  const sheet = xlsx([["Employment permits issued to companies 2026"], ["Employer Name", "Total"], ["Stripe Payments Europe Limited", 210], ["Workday Limited", 95]]);
  assert.deepEqual(parseXlsx(sheet)[2], ["Stripe Payments Europe Limited", "210"]);
  assert.deepEqual(parseTable(sheet, "download"), parseXlsx(sheet));
  assert.equal(parseTable(Buffer.from(IND_HTML)).length, 6);
});

test("entries: header found below a title row; totals and repeated headers skipped; other columns kept", () => {
  const entries = rowsToEntries([["Permits 2026"], ["Employer Name", "Total"], ["Stripe Payments Europe Limited", "210"], ["Employer Name", "Total"], ["Total", "305"]]);
  assert.deepEqual(entries, [{ name: "Stripe Payments Europe Limited", details: { Total: "210" } }]);
});

/* ---------- Matching names ---------- */

test("company names match across legal forms, punctuation and accents", () => {
  assert.equal(normalizeCompany("Adyen N.V."), "adyen");
  assert.equal(normalizeCompany("Booking.com B.V."), normalizeCompany("Booking.com"));
  assert.equal(normalizeCompany("Stripe Payments Europe Limited"), "stripe payments");
  assert.equal(normalizeCompany("Nestlé Nederland B.V."), "nestle");
  assert.equal(normalizeCompany("The Group"), "the group"); // never strips a name to nothing
});

test("register lookup: exact first, then prefix for longer names; refuses a list that shrank by half", () => {
  const db = openDb(":memory:");
  const register = REGISTERS["nl-ind"];
  const stored = storeRegister(db, register, rowsToEntries(parseHtmlTable(IND_HTML)));
  assert.equal(stored.count, 5);
  assert.equal(findSponsor(db, "Adyen", "NL")?.kind, "exact");
  assert.equal(findSponsor(db, "Philips", "NL")?.name, "Philips Consumer Lifestyle B.V.", "Koninklijke Philips only matches by its full name");
  assert.equal(findSponsor(db, "Koninklijke Philips", "NL")?.kind, "exact");
  assert.equal(findSponsor(db, "Mollie", "NL")?.details["KvK number"], "30204462");
  assert.equal(findSponsor(db, "Adyen", "IE"), null, "another country's register doesn't count");
  assert.equal(findSponsor(db, "Acme", "NL"), null);

  const shrunk = storeRegister(db, register, [{ name: "Adyen N.V.", details: {} }]);
  assert.match(shrunk.refused ?? "", /kept the old list/);
  assert.notEqual(findSponsor(db, "Mollie", "NL"), null, "old list still there");
  assert.equal(storeRegister(db, register, [{ name: "Adyen N.V.", details: {} }], { force: true }).count, 1);
  assert.equal(storeRegister(db, register, []).refused, "no employer names found");
});

test("prefix matches need a word boundary and 4+ characters", () => {
  const db = openDb(":memory:");
  storeRegister(db, REGISTERS["nl-ind"], [{ name: "Philips Consumer Lifestyle B.V.", details: {} }, { name: "INGKA Holding B.V.", details: {} }]);
  assert.equal(findSponsor(db, "Philips", "NL")?.kind, "prefix");
  assert.equal(findSponsor(db, "ING", "NL"), null, "ING must not match INGKA");
});

/* ---------- Downloading registers ---------- */

const fakeFetcher = (files: Record<string, string | Buffer>): BinaryFetcher => async (url) => {
  const body = files[url];
  if (body === undefined) throw new Error(`404 Not Found for ${url}`);
  return { body: Buffer.isBuffer(body) ? body : Buffer.from(body), contentType: "", url };
};

test("NL IND: reads the register table from its page, or a linked spreadsheet when there is one", async () => {
  const db = openDb(":memory:");
  const r = REGISTERS["nl-ind"];
  assert.equal((await syncRegister(db, r, fakeFetcher({ [r.pageUrl]: IND_HTML }))).count, 5);
  const csv = "Organisation,KvK number\nAdyen N.V.,1\nMollie B.V.,2\nBunq B.V.,3\nPicnic B.V.,4\nBooking.com B.V.,5\nASML Netherlands B.V.,6";
  const withLink = `<a href="/en/documents/register.csv">Download</a>`;
  const res = await syncRegister(db, r, fakeFetcher({ [r.pageUrl]: withLink, "https://ind.nl/en/documents/register.csv": csv }));
  assert.equal(res.count, 6);
  assert.notEqual(findSponsor(db, "ASML", "NL"), null);
});

test("IE DETE: follows the page's companies spreadsheet link; falls back to last year's page", async () => {
  const db = openDb(":memory:");
  const r = REGISTERS["ie-dete"];
  const year = new Date().getFullYear();
  const lastYear = r.pageUrl.replace(/\d{4}\.html$/, `${year - 1}.html`);
  const page = `<a href="/en/publications/publication-files/permits-by-sector.xlsx">Sector</a>
    <a href="/en/publications/publication-files/permits-issued-to-companies-${year - 1}.xlsx">Companies</a>`;
  const sheet = xlsx([["Employer Name", "Total"], ["Stripe Payments Europe Limited", 210], ["Workday Limited", 95]]);
  const res = await syncRegister(db, r, fakeFetcher({
    [lastYear]: page,
    [`https://enterprise.gov.ie/en/publications/publication-files/permits-issued-to-companies-${year - 1}.xlsx`]: sheet,
  }));
  assert.equal(res.count, 2);
  assert.equal(findSponsor(db, "Stripe", "IE")?.details.Total, "210");
});

test("import from a file you downloaded yourself", () => {
  const db = openDb(":memory:");
  const res = importRegister(db, "nl-ind", Buffer.from(IND_HTML), "register.html");
  assert.equal(res.count, 5);
  assert.throws(() => importRegister(db, "uk", Buffer.from(""), "x.csv"), /Unknown register/);
});

test("registers are only needed for sponsored targets; they go stale after a week", () => {
  const db = openDb(":memory:");
  assert.deepEqual(registersFor(mobility).map((r) => r.id).sort(), ["ie-dete", "nl-ind"]);
  assert.deepEqual(registersFor({ ...mobility, targets: [{ country: "NL", mode: "relocate_own_visa", priority: 1 }] }), []);
  assert.equal(staleRegisters(db, mobility).length, 2);
  storeRegister(db, REGISTERS["nl-ind"], [{ name: "Adyen", details: {} }]);
  assert.deepEqual(staleRegisters(db, mobility).map((r) => r.id), ["ie-dete"]);
  assert.equal(staleRegisters(db, mobility, 7, new Date(Date.now() + 8 * 86_400_000)).length, 2);
});

/* ---------- Using the evidence ---------- */

test("sponsor evidence: upgrades 'not mentioned' in NL/IE, notes absence, never overrides the posting", () => {
  const db = openDb(":memory:");
  storeRegister(db, REGISTERS["nl-ind"], rowsToEntries(parseHtmlTable(IND_HTML)));
  const nl = wa({ countries: ["NL"] });
  const base = evaluateEligibility(nl, mobility);
  assert.equal(base.status, "risky");

  const on = withSponsorEvidence(db, base, nl, "Adyen");
  assert.equal(on.status, "eligible");
  assert.match(on.reason, /IND recognised sponsor/);

  const off = withSponsorEvidence(db, base, nl, "Tiny Startup");
  assert.equal(off.status, "risky");
  assert.match(off.reason, /isn't on the IND register/);

  const refused = wa({ countries: ["NL"], sponsorship: "not_offered" });
  assert.equal(withSponsorEvidence(db, evaluateEligibility(refused, mobility), refused, "Adyen").status, "ineligible");

  const ie = wa({ countries: ["IE"] });
  assert.deepEqual(withSponsorEvidence(db, evaluateEligibility(ie, mobility), ie, "Stripe"), evaluateEligibility(ie, mobility), "IE not synced: unchanged");
  const sg = wa({ countries: ["SG"] });
  assert.deepEqual(withSponsorEvidence(db, evaluateEligibility(sg, mobility), sg, "Adyen"), evaluateEligibility(sg, mobility), "no SG register");
});

test("scoring stores the evidence, and a later register sync re-checks scored jobs without model calls", async () => {
  const db = openDb(":memory:");
  insertJob(db, job("greenhouse:adyen:1", { company: "Adyen", location: "Amsterdam" }), true, "ok");
  insertJob(db, job("greenhouse:mollie:2", { company: "Mollie", location: "Amsterdam" }), true, "ok");
  const out: ScoreOutput = { score: 4, reasons: ["fit"], redFlags: [], workAuth: wa({ countries: ["NL"] }) };
  const engine = new FakeEngine("claude-code", {});
  engine.score = async () => out;
  await scorePending(db, profile, { engines: { "claude-code": engine, local: engine } });
  assert.equal(getJob(db, "greenhouse:adyen:1")?.eligibility, "risky", "no register yet");

  storeRegister(db, REGISTERS["nl-ind"], [{ name: "Adyen N.V.", details: {} }]);
  const re = reevaluateEligibility(db, profile);
  assert.deepEqual(re, { checked: 2, changed: 2 });
  assert.equal(getJob(db, "greenhouse:adyen:1")?.eligibility, "eligible");
  assert.match(getJob(db, "greenhouse:mollie:2")?.eligibilityReason ?? "", /isn't on the IND register/);
});

/* ---------- Boards ---------- */

const FEEDS: Record<string, string> = {
  "https://remotive.com/api/remote-jobs?search=product%20manager&limit=50": JSON.stringify({
    jobs: [
      { id: 101, url: "https://remotive.com/remote-jobs/product/ai-pm-101", title: "AI Product Manager", company_name: "Hugging Face", candidate_required_location: "Worldwide", description: "<p>Own &amp; ship</p>", publication_date: "2026-11-01T10:00:00" },
      { id: 102, url: "https://remotive.com/remote-jobs/product/pm-102", title: "Senior Product Manager", company_name: "US Corp", candidate_required_location: "USA only", description: "", publication_date: "2026-11-02T10:00:00" },
    ],
  }),
  "https://himalayas.app/jobs/api/search?q=product%20manager&page=1": JSON.stringify({
    jobs: [
      { title: "Product Manager, LLM", companyName: "Deel", applicationLink: "https://himalayas.app/companies/deel/jobs/pm-llm", guid: "deel-pm-llm", locationRestrictions: ["India", "Singapore"], excerpt: "Remote in APAC", pubDate: 1762000000 },
      { title: "Product Manager", companyName: "EuroCo", applicationLink: "https://himalayas.app/companies/euroco/jobs/pm", guid: "euroco-pm", locationRestrictions: [{ name: "Germany", alpha2: "DE" }], description: "EU only", pubDate: 1762000000 },
    ],
  }),
  "https://himalayas.app/jobs/api/search?q=product%20manager&page=2": JSON.stringify({ jobs: [] }),
  "https://remoteok.com/api": JSON.stringify([
    { legal: "API terms: link back to Remote OK" },
    { id: "9001", position: "Product Manager AI", company: "Remote Co", location: "", url: "https://remoteok.com/remote-jobs/9001", description: "<b>AI</b>", epoch: 1762000000 },
  ]),
  "https://weworkremotely.com/categories/remote-product-jobs.rss": `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[Toggl: Senior Product Manager]]></title><region>Anywhere in the World</region>
      <link>https://weworkremotely.com/remote-jobs/toggl-senior-product-manager</link><pubDate>Mon, 02 Nov 2026 10:00:00 +0000</pubDate>
      <description><![CDATA[<p>Product &amp; growth</p>]]></description></item>
    <item><title>Acme: Product Manager</title><region>USA Only</region><link>https://weworkremotely.com/remote-jobs/acme-pm</link><description>x</description></item>
  </channel></rss>`,
  "https://www.arbeitnow.com/api/job-board-api?page=1": JSON.stringify({
    data: [{ slug: "ai-product-manager-berlin-123", company_name: "N26", title: "AI Product Manager (English speaking)", description: "<p>Visa sponsorship available</p>", remote: false, url: "https://www.arbeitnow.com/jobs/companies/n26/ai-product-manager-berlin-123", location: "Berlin", created_at: 1762000000 }],
    links: { next: null },
  }),
  "https://api.mycareersfuture.gov.sg/v2/jobs?search=product%20manager&limit=50&page=0": JSON.stringify({
    results: [{ uuid: "abc123", title: "Senior Product Manager, AI", postedCompany: { name: "GovTech" }, description: "<p>Employment Pass holders welcome</p>", metadata: { jobDetailsUrl: "https://www.mycareersfuture.gov.sg/job/abc123", newPostingDate: "2026-11-01" } }],
  }),
};
const fakeText: TextFetcher = async (url) => {
  if (!(url in FEEDS)) throw new Error(`404 Not Found for ${url}`);
  return FEEDS[url];
};
const cfg = (o: Record<string, unknown>) => BoardConfigSchema.parse(o);

test("every board adapter maps its feed to postings, with remote location limits kept", async () => {
  const remotive = await fetchBoard(cfg({ source: "remotive", search: "product manager" }), fakeText);
  assert.equal(remotive.length, 2);
  assert.deepEqual(remotive[0], {
    id: "remotive:board:101", company: "Hugging Face", ats: "remotive", title: "AI Product Manager", location: "Remote (Worldwide)",
    url: "https://remotive.com/remote-jobs/product/ai-pm-101", description: "Own & ship", postedAt: new Date("2026-11-01T10:00:00").toISOString(), restrictions: ["Worldwide"],
  });

  const him = await fetchBoard(cfg({ source: "himalayas", search: "product manager", pages: 3 }), fakeText);
  assert.deepEqual(him.map((j) => j.restrictions), [["India", "Singapore"], ["Germany"]]);
  assert.equal(him[0].postedAt, new Date(1762000000 * 1000).toISOString());

  const rok = await fetchBoard(cfg({ source: "remoteok" }), fakeText);
  assert.equal(rok.length, 1, "legal notice skipped");
  assert.equal(rok[0].location, "Remote (location not stated)");

  const wwr = await fetchBoard(cfg({ source: "weworkremotely" }), fakeText);
  assert.deepEqual(wwr.map((j) => [j.company, j.title, j.restrictions?.[0]]), [["Toggl", "Senior Product Manager", "Anywhere in the World"], ["Acme", "Product Manager", "USA Only"]]);
  assert.equal(wwr[0].description, "Product & growth");

  const ant = await fetchBoard(cfg({ source: "arbeitnow", pages: 3 }), fakeText);
  assert.equal(ant[0].location, "Berlin");
  assert.equal(ant[0].id, "arbeitnow:board:ai-product-manager-berlin-123");

  const mcf = await fetchBoard(cfg({ source: "mycareersfuture", search: "product manager" }), fakeText);
  assert.deepEqual([mcf[0].company, mcf[0].location, mcf[0].url], ["GovTech", "Singapore", "https://www.mycareersfuture.gov.sg/job/abc123"]);
});

test("a changed feed shape shows up as empty fields, not a crash", async () => {
  const jobs = await ADAPTERS.remotive(cfg({ source: "remotive", search: "product manager" }), async () => JSON.stringify({ jobs: [{ id: 1, name: "renamed" }] }));
  assert.deepEqual(missingFields(jobs), { title: 1, company: 1, url: 1, description: 1, postedAt: 1 });
  assert.deepEqual(await fetchBoard(cfg({ source: "remotive", search: "product manager" }), async () => JSON.stringify({ jobs: [{ id: 1 }] })), []);
  assert.deepEqual(await fetchBoard(cfg({ source: "remotive", search: "product manager" }), async () => "{}"), []);
});

test("remote location limits: drop jobs you couldn't take before scoring", () => {
  assert.equal(restrictionsAllow(["Worldwide"], mobility).allowed, true);
  assert.equal(restrictionsAllow(["India", "Singapore"], mobility).allowed, true);
  assert.equal(restrictionsAllow(["Anywhere in the World"], mobility).allowed, true);
  assert.equal(restrictionsAllow(["USA Only"], mobility).allowed, false);
  assert.equal(restrictionsAllow(["Europe"], mobility).allowed, false);
  assert.equal(restrictionsAllow(["APAC"], mobility).allowed, true);
  assert.equal(restrictionsAllow(["Australia"], mobility).allowed, true, "own visa in AU");
  assert.equal(restrictionsAllow(["UTC+1 ± 3h"], mobility).allowed, true, "unknown wording is left to the scorer");
  assert.equal(restrictionsAllow(["India"], { ...mobility, remoteFromHome: false }).allowed, false);

  const usOnly = job("remotive:board:102", { ats: "remotive", location: "Remote (USA only)", restrictions: ["USA only"] });
  assert.match(prefilter(usOnly, profile).reason, /remote only for people based in USA only/);
  assert.equal(prefilter({ ...usOnly, restrictions: ["Worldwide"], location: "Remote (Worldwide)" }, profile).pass, true);
});

test("board discovery: pre-filters, skips jobs already found on another source, reports failing boards", async () => {
  const db = openDb(":memory:");
  insertJob(db, job("greenhouse:huggingface:1", { company: "hugging face", title: "AI Product Manager" }), true, "ok");
  const r = await discoverBoards(db, profile, [cfg({ source: "remotive", search: "product manager" }), cfg({ source: "himalayas", search: "nothing" })], fakeText);
  assert.equal(r.fetched, 2);
  assert.equal(r.duplicates, 1, "Hugging Face already on the watch list");
  assert.equal(r.newJobs, 1);
  assert.equal(r.passedPrefilter, 0, "the USA-only job is filtered out");
  assert.equal(r.errors[0].company, "Himalayas");
  assert.equal(getJob(db, "remotive:board:102")?.status, "filtered_out");
});

test("sources init: boards and JobSpy searches follow your targets", () => {
  const boards = planBoards({ ...profile, mobility: { ...mobility, targets: [...mobility.targets, { country: "DE", mode: "relocate_sponsored", priority: 5 }] } });
  assert.deepEqual(boards.map((b) => b.source), ["remotive", "himalayas", "weworkremotely", "remoteok", "mycareersfuture", "arbeitnow"]);
  assert.deepEqual(planBoards({ ...profile, mobility: { ...mobility, remoteFromHome: false, targets: [] } }), []);

  const searches = planJobspySearches(profile);
  assert.deepEqual(searches.map((s) => s.location), ["India", "Singapore", "Netherlands", "Ireland", "Australia", "Remote"]);
  assert.equal(searches[1].countryIndeed, "Singapore");
  assert.deepEqual(searches.at(-1)?.sites, ["linkedin", "naukri"], "India is home, so the remote search includes Naukri");
});

test("morning run reads boards and refreshes stale registers, then re-checks eligibility", async () => {
  const db = openDb(":memory:");
  const lockFile = path.join(mkdtempSync(path.join(tmpdir(), "jsa-")), "morning.lock");
  const nl = REGISTERS["nl-ind"];
  const run = await runMorning(db, {
    profile, companies: [], lockFile, includeJobspy: false, includeBoards: false,
    binaryFetcher: fakeFetcher({ [nl.pageUrl]: IND_HTML }),
    engines: { "claude-code": new FakeEngine("claude-code", {}), local: new FakeEngine("local", {}) },
  });
  assert.equal(run.sponsors?.synced.find((s) => s.registerId === "nl-ind")?.count, 5);
  assert.ok(run.errors?.some((e) => e.startsWith("sponsor register ie-dete")), "a failed register is reported, not fatal");
  const again = await runMorning(db, { profile, companies: [], lockFile, includeJobspy: false, includeBoards: false, binaryFetcher: fakeFetcher({}) });
  assert.equal(again.sponsors?.synced.some((s) => s.registerId === "nl-ind") ?? false, false, "fresh this week: not downloaded again");
});
