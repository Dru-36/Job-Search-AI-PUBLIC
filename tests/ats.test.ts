import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/lib/db";
import { discover } from "../src/lib/pipeline";
import { getJob, insertJob, syncBoard } from "../src/lib/jobs";
import { fetchCompanyBoard, htmlToText, type Fetcher, type FetchInit } from "../src/lib/sources";
import { countryFacet, parsePostedOn, parseWorkdayBoard } from "../src/lib/sources/workday";
import { boardUrl, detectAts, detectAtsInHtml, guessName } from "../src/lib/ats-detect";
import { CompaniesSchema } from "../src/lib/profile";
import { validateCompanies } from "../src/lib/profile-store";
import type { Company, Profile } from "../src/lib/types";
import { job, profile as baseProfile } from "./helpers";

/* Profile for these tests: PM roles in India. */
const profile: Profile = { ...baseProfile, locations: ["india", "bengaluru", "bangalore"], remoteOk: false };

/* ---------- Fixtures: trimmed from the real responses (Nov 2026) ---------- */

const API = "https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External";

/** Workday facets as Salesforce sends them: a custom country facet plus nested city "locations". */
const wdFacets = [
  {
    facetParameter: "CF_-_REC_-_Country_from_Job_Posting_Location",
    descriptor: "Country",
    values: [
      { descriptor: "United States of America", id: "us-id", count: 583 },
      { descriptor: "India", id: "in-id", count: 3 },
    ],
  },
  { facetParameter: "timeType", descriptor: "Time Type", values: [{ descriptor: "Full time", id: "ft", count: 600 }] },
  {
    facetParameter: "locationMainGroup",
    values: [
      {
        facetParameter: "locations",
        descriptor: "Locations",
        values: [
          { descriptor: "India - Bangalore", id: "blr", count: 2 },
          { descriptor: "Indiana - Indianapolis", id: "ind", count: 135 },
          { descriptor: "India - Pune", id: "pnq", count: 1 },
        ],
      },
    ],
  },
];

const wdPosting = (slug: string, title: string, locationsText: string, place = "India---Bangalore") => ({
  title,
  externalPath: `/job/${place}/${slug}`,
  locationsText,
  postedOn: "Posted 3 Days Ago",
  bulletFields: [slug.split("_").pop()],
});

const wdIndia = [
  wdPosting("Senior-Product-Manager_JR1", "Senior Product Manager, AI", "India - Bangalore"),
  wdPosting("Product-Manager-Payments_JR2", "Product Manager, Payments", "2 Locations"),
  wdPosting("Software-Engineer_JR3", "Software Engineer", "India - Pune", "India---Pune"),
];

const wdDetail = (title: string, location: string, extra: string[] = []) => ({
  jobPostingInfo: {
    id: "b93f490e7e821001fad1ab4f1c220000",
    title,
    jobDescription: "<p>Own the <b>GenAI</b> roadmap.</p><ul><li>Ship &amp; learn</li></ul>",
    location,
    additionalLocations: extra,
    postedOn: "Posted 3 Days Ago",
    startDate: "2026-11-11",
    jobReqId: "JR1",
    country: { descriptor: "India", id: "in-id" },
    canApply: true,
  },
  hiringOrganization: { name: "Acme", url: "" },
});

interface Call {
  url: string;
  body?: { appliedFacets: Record<string, string[]>; limit: number; offset: number; searchText: string };
}

/**
 * A fake Workday site. `all` is the unfiltered listing, `india` what the India country facet returns.
 * `gone` are posting slugs whose detail answers 404.
 */
function workdaySite(opts: { all: ReturnType<typeof wdPosting>[]; india?: ReturnType<typeof wdPosting>[]; gone?: string[]; total?: number }) {
  const calls: Call[] = [];
  const fetcher: Fetcher = async (url: string, init?: FetchInit) => {
    const body = init?.body as Call["body"];
    calls.push({ url, body });
    if (url === `${API}/jobs`) {
      const filtered = Object.keys(body!.appliedFacets).length > 0;
      const list = filtered ? (opts.india ?? []) : opts.all;
      const page = list.slice(body!.offset, body!.offset + body!.limit);
      // Like the real API: total and facets only on the first page.
      return body!.offset === 0
        ? { total: opts.total ?? list.length, jobPostings: page, facets: filtered ? [] : wdFacets, userAuthenticated: false }
        : { total: 0, jobPostings: page, userAuthenticated: false };
    }
    const slug = url.split("/").pop()!;
    if (opts.gone?.includes(slug)) throw new Error(`404 Not Found for ${url}`);
    const p = [...opts.all, ...(opts.india ?? [])].find((x) => x.externalPath.endsWith(`/${slug}`));
    if (!p) throw new Error(`404 Not Found for ${url}`);
    return p.locationsText === "2 Locations" ? wdDetail(p.title, "India - Bangalore", ["India - Hyderabad"]) : wdDetail(p.title, p.locationsText);
  };
  const listCalls = () => calls.filter((c) => c.body).length;
  const detailCalls = () => calls.filter((c) => !c.body).length;
  return { fetcher, calls, listCalls, detailCalls };
}

const acme: Company = { name: "Acme", ats: "workday", board: "acme.wd5/External" };
const acmeIndia: Company = { ...acme, country: "IN" };
const fast = { delayMs: 0 };

/* ---------- Workday ---------- */

test("workday: board format parses into host, tenant and API base", () => {
  assert.deepEqual(parseWorkdayBoard("acme.wd5/External"), {
    tenant: "acme", host: "acme.wd5.myworkdayjobs.com", site: "External", api: API,
  });
  assert.equal(parseWorkdayBoard("acme"), null);
  assert.equal(parseWorkdayBoard("acme.wd5"), null);
  assert.equal(boardUrl("workday", "acme.wd5/External"), "https://acme.wd5.myworkdayjobs.com/External");
});

test("workday: maps list + detail into the common shape", async () => {
  const site = workdaySite({ all: wdIndia });
  const r = await fetchCompanyBoard(acme, site.fetcher, fast);
  const pm = r.jobs.find((j) => j.title === "Senior Product Manager, AI")!;
  assert.equal(pm.id, "workday:acme.wd5/External:Senior-Product-Manager_JR1");
  assert.equal(pm.ats, "workday");
  assert.equal(pm.url, "https://acme.wd5.myworkdayjobs.com/External/job/India---Bangalore/Senior-Product-Manager_JR1");
  assert.equal(pm.location, "India - Bangalore");
  assert.equal(pm.postedAt, "2026-11-11");
  assert.equal(pm.description, "Own the GenAI roadmap.\nShip & learn");
  // "2 Locations" in the list; the detail names them all.
  assert.equal(r.jobs.find((j) => j.title === "Product Manager, Payments")!.location, "India - Bangalore; India - Hyderabad");
  assert.equal(r.complete, true);
  assert.equal(r.total, 3);
  assert.equal(r.listedIds.size, 3);
});

test("workday: postedOn wording becomes a date; 30+ days stays unknown", () => {
  const now = Date.parse("2026-11-14T12:00:00Z");
  assert.equal(parsePostedOn("Posted Today", now), "2026-11-14");
  assert.equal(parsePostedOn("Posted Yesterday", now), "2026-11-13");
  assert.equal(parsePostedOn("Posted 3 Days Ago", now), "2026-11-11");
  assert.equal(parsePostedOn("Posted 30+ Days Ago", now), null);
});

test("workday: pre-filter runs on the list; only matching postings get a detail call", async () => {
  const site = workdaySite({ all: wdIndia });
  const seen: string[] = [];
  const r = await fetchCompanyBoard(acme, site.fetcher, { ...fast, describe: (j) => (seen.push(j.location), /product manager/i.test(j.title)) });
  assert.equal(site.detailCalls(), 2);
  // The multi-location posting is offered with an unknown location, so the location rule can't drop it early.
  assert.deepEqual(seen, ["India - Bangalore", "", "India - Pune"]);
  const eng = r.jobs.find((j) => j.title === "Software Engineer")!;
  assert.equal(eng.description, "");
  assert.equal(eng.location, "India - Pune");
});

test("workday: pages 20 at a time, stops at the cap and marks the read incomplete", async () => {
  const many = Array.from({ length: 45 }, (_, i) => wdPosting(`Role_${i}`, `Analyst ${i}`, "India - Pune"));
  const all = workdaySite({ all: many });
  const full = await fetchCompanyBoard(acme, all.fetcher, { ...fast, describe: () => false });
  assert.equal(all.listCalls(), 3);
  assert.deepEqual(all.calls.filter((c) => c.body).map((c) => c.body!.offset), [0, 20, 40]);
  assert.equal(full.listedIds.size, 45);
  assert.equal(full.complete, true);

  const capped = workdaySite({ all: many });
  const part = await fetchCompanyBoard(acme, capped.fetcher, { ...fast, describe: () => false, maxPages: 2 });
  assert.equal(capped.listCalls(), 2);
  assert.equal(part.listedIds.size, 40);
  assert.equal(part.total, 45);
  assert.equal(part.complete, false);

  // The board says it has more than it listed (postings moved during paging): not complete either.
  const short = workdaySite({ all: many.slice(0, 10), total: 12 });
  assert.equal((await fetchCompanyBoard(acme, short.fetcher, { ...fast, describe: () => false })).complete, false);
});

test("workday: detail calls are capped per run; the rest stay listed for next time", async () => {
  const many = Array.from({ length: 10 }, (_, i) => wdPosting(`PM_${i}`, `Product Manager ${i}`, "India - Pune"));
  const site = workdaySite({ all: many });
  const r = await fetchCompanyBoard(acme, site.fetcher, { ...fast, maxDetails: 4 });
  assert.equal(site.detailCalls(), 4);
  assert.equal(r.jobs.length, 4);
  assert.equal(r.listedIds.size, 10);
});

test("workday: a country filter uses the site's country facet, never searchText", async () => {
  const usJob = wdPosting("PM-US_JR9", "Product Manager", "California - San Francisco", "California");
  const site = workdaySite({ all: [usJob, ...wdIndia], india: wdIndia });
  const r = await fetchCompanyBoard(acmeIndia, site.fetcher, { ...fast, describe: () => false, countCountry: "IN" });
  const bodies = site.calls.filter((c) => c.body).map((c) => c.body!);
  assert.deepEqual(bodies[0].appliedFacets, {});
  assert.deepEqual(bodies[1].appliedFacets, { "CF_-_REC_-_Country_from_Job_Posting_Location": ["in-id"] });
  assert.ok(bodies.every((b) => b.searchText === ""));
  assert.equal(r.total, 3);
  assert.equal(r.countryCount, 3);
  assert.equal(r.complete, false, "a filtered read is never the whole board");
  assert.ok(!r.jobs.some((j) => j.title === "Product Manager" && j.location.includes("California")));
});

test("workday: without a country facet, the matching city values of the location facet are used", () => {
  const cityOnly = [wdFacets[2]];
  assert.deepEqual(countryFacet(cityOnly, "IN"), { param: "locations", ids: ["blr", "pnq"], count: 3 });
  assert.deepEqual(countryFacet(wdFacets, "IN"), { param: "CF_-_REC_-_Country_from_Job_Posting_Location", ids: ["in-id"], count: 3 });
  assert.equal(countryFacet([wdFacets[1]], "IN"), null);
});

test("workday: an office-only location gets the filter's country, so the pre-filter can place it", async () => {
  const office = wdPosting("PM_JR7", "Product Manager", "Bengaluru Millenia", "Bengaluru-Millenia");
  const officeOnly = workdaySite({ all: [office], india: [{ ...office, locationsText: "Millenia Tower" }] });
  const r = await fetchCompanyBoard(acmeIndia, officeOnly.fetcher, { ...fast, describe: () => false });
  assert.equal(r.jobs[0].location, "Millenia Tower, India");
});

/* ---------- Discovery with Workday: pre-filter before detail, and closing safely ---------- */

test("discover: describes only new postings that pass the pre-filter, once", async () => {
  const db = openDb(":memory:");
  const site = workdaySite({ all: wdIndia, india: wdIndia });
  const first = await discover(db, [acmeIndia], profile, site.fetcher, fast);
  assert.equal(site.detailCalls(), 2); // two PM roles; the engineer is filtered on its title
  assert.equal(first.newJobs, 3);
  assert.equal(first.passedPrefilter, 2);
  assert.equal(getJob(db, "workday:acme.wd5/External:Software-Engineer_JR3")!.status, "filtered_out");
  assert.match(getJob(db, "workday:acme.wd5/External:Senior-Product-Manager_JR1")!.description, /GenAI roadmap/);

  const before = site.detailCalls();
  const again = await discover(db, [acmeIndia], profile, site.fetcher, fast);
  assert.equal(site.detailCalls() - before, 0, "nothing new, so no detail calls");
  assert.equal(again.newJobs, 0);
  assert.equal(again.closed, 0);
});

test("discover: a filtered read closes an unlisted posting only when the site confirms it's gone", async () => {
  const db = openDb(":memory:");
  const [pm, pay, eng] = wdIndia;
  await discover(db, [acmeIndia], profile, workdaySite({ all: wdIndia, india: wdIndia }).fetcher, fast);

  // Next morning PM and the engineer are no longer listed. PM still answers (it moved out of the
  // filter's reach, e.g. its location changed); the engineer was never relevant, so it isn't even asked about.
  const stillUp = workdaySite({ all: wdIndia, india: [pay] });
  const r1 = await discover(db, [acmeIndia], profile, stillUp.fetcher, fast);
  assert.equal(r1.closed, 0);
  assert.equal(getJob(db, "workday:acme.wd5/External:Senior-Product-Manager_JR1")!.closedAt, null);
  assert.equal(getJob(db, "workday:acme.wd5/External:Software-Engineer_JR3")!.closedAt, null);
  assert.equal(stillUp.detailCalls(), 1, "only the relevant unlisted posting is checked");

  // Now the site answers 404 for it: closed.
  const gone = workdaySite({ all: [pay, eng], india: [pay], gone: ["Senior-Product-Manager_JR1"] });
  const r2 = await discover(db, [acmeIndia], profile, gone.fetcher, fast);
  assert.equal(r2.closed, 1);
  assert.ok(getJob(db, "workday:acme.wd5/External:Senior-Product-Manager_JR1")!.closedAt);
  assert.equal(getJob(db, "workday:acme.wd5/External:Software-Engineer_JR3")!.closedAt, null);

  // It comes back: reopened.
  const back = await discover(db, [acmeIndia], profile, workdaySite({ all: wdIndia, india: [pm, pay] }).fetcher, fast);
  assert.equal(back.reopened, 1);
});

test("discover: a capped read never closes unlisted postings on its own; a network error while checking keeps them open", async () => {
  const db = openDb(":memory:");
  const pms = Array.from({ length: 30 }, (_, i) => wdPosting(`PM_${i}`, `Product Manager ${i}`, "India - Pune"));
  await discover(db, [acme], profile, workdaySite({ all: pms }).fetcher, fast);
  const site = workdaySite({ all: pms });
  const flaky: Fetcher = async (url, init) => {
    if (!init?.body) throw new Error("ECONNRESET");
    return site.fetcher(url, init);
  };
  const r = await discover(db, [acme], profile, flaky, { ...fast, maxPages: 1 });
  assert.equal(r.closed, 0);
});

test("discover: a complete, unfiltered read still closes missing postings as before", async () => {
  const db = openDb(":memory:");
  await discover(db, [acme], profile, workdaySite({ all: wdIndia }).fetcher, fast);
  const site = workdaySite({ all: wdIndia.slice(1) });
  const r = await discover(db, [acme], profile, site.fetcher, fast);
  assert.equal(r.closed, 1);
  assert.equal(site.detailCalls(), 0, "no per-posting checks needed");
});

test("discover: a failed listing closes nothing", async () => {
  const db = openDb(":memory:");
  await discover(db, [acmeIndia], profile, workdaySite({ all: wdIndia, india: wdIndia }).fetcher, fast);
  const r = await discover(db, [acmeIndia], profile, async () => { throw new Error("503 Service Unavailable"); }, fast);
  assert.equal(r.errors.length, 1);
  assert.equal(r.closed, 0);
});

test("syncBoard: an incomplete read closes only what's confirmed gone, and still reopens", () => {
  const db = openDb(":memory:");
  for (const id of ["a", "b", "c"]) insertJob(db, job(`workday:x.wd1/S:${id}`), true, "ok");
  const first = syncBoard(db, "workday:x.wd1/S:", new Set(["workday:x.wd1/S:a"]), { complete: false, gone: ["workday:x.wd1/S:b"] });
  assert.deepEqual(first.closed, ["workday:x.wd1/S:b"]);
  const second = syncBoard(db, "workday:x.wd1/S:", new Set(["workday:x.wd1/S:b"]), { complete: false });
  assert.deepEqual(second, { closed: [], reopened: ["workday:x.wd1/S:b"] });
  // Default (complete) behaves as it always did.
  assert.deepEqual(syncBoard(db, "workday:x.wd1/S:", new Set(["workday:x.wd1/S:b"])).closed.sort(), ["workday:x.wd1/S:a", "workday:x.wd1/S:c"]);
});

/* ---------- SmartRecruiters ---------- */

const SR = "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings";
const srPosting = (id: string, name: string, city = "Bengaluru", country = "in") => ({
  id,
  name,
  uuid: "649137e7-5f22-4c37-a7e4-0c842d4b41af",
  refNumber: "REF298750U",
  company: { identifier: "BoschGroup", name: "Bosch Group" },
  releasedDate: "2026-11-13T12:40:31.268Z",
  location: { city, region: "KA", country, remote: false, hybrid: false, fullLocation: `${city}, KA, ${country === "in" ? "India" : "Germany"}` },
  function: { id: "product_management", label: "Product Management" },
  typeOfEmployment: { id: "permanent", label: "Full-time" },
  ref: `${SR}/${id}`,
});
const srDetail = (id: string, active = true) => ({
  id,
  name: "Product Manager",
  postingUrl: `https://jobs.smartrecruiters.com/BoschGroup/${id}-product-manager`,
  applyUrl: `https://jobs.smartrecruiters.com/BoschGroup/${id}-product-manager?oga=true`,
  active,
  jobAd: {
    sections: {
      companyDescription: { title: "Company Description", text: "<p>We build things.</p>" },
      jobDescription: { title: "Job Description", text: "<p>KEY RESPONSIBILITIES&#xa0;</p><ul><li>Own the roadmap</li></ul>" },
      qualifications: { title: "Qualifications", text: "<p>5+ years</p>" },
      additionalInformation: { title: "Additional Information", text: "" },
    },
  },
});

function srSite(postings: ReturnType<typeof srPosting>[], opts: { gone?: string[]; inactive?: string[] } = {}) {
  const calls: string[] = [];
  const fetcher: Fetcher = async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname.endsWith("/postings")) {
      const country = u.searchParams.get("country");
      const list = country ? postings.filter((p) => p.location.country === country) : postings;
      const offset = Number(u.searchParams.get("offset"));
      const limit = Number(u.searchParams.get("limit"));
      return { offset, limit, totalFound: list.length, content: list.slice(offset, offset + limit) };
    }
    const id = u.pathname.split("/").pop()!;
    if (opts.gone?.includes(id) || !postings.some((p) => p.id === id)) throw new Error(`404 Not Found for ${url}`);
    return srDetail(id, !opts.inactive?.includes(id));
  };
  return { fetcher, calls, detailCalls: () => calls.filter((c) => !c.includes("/postings?")).length };
}
const bosch: Company = { name: "Bosch", ats: "smartrecruiters", board: "BoschGroup" };

test("smartrecruiters: maps list + detail; url from postingUrl; sections as text", async () => {
  const site = srSite([srPosting("7440001", "Product Manager, Embedded Finance"), srPosting("7440002", "Mechanical Engineer")]);
  const r = await fetchCompanyBoard(bosch, site.fetcher, { ...fast, describe: (j) => /product manager/i.test(j.title) });
  assert.equal(site.detailCalls(), 1);
  const pm = r.jobs[0];
  assert.equal(pm.id, "smartrecruiters:BoschGroup:7440001");
  assert.equal(pm.ats, "smartrecruiters");
  assert.equal(pm.location, "Bengaluru, KA, India");
  assert.equal(pm.url, "https://jobs.smartrecruiters.com/BoschGroup/7440001-product-manager");
  assert.equal(pm.postedAt, "2026-11-13T12:40:31.268Z");
  assert.equal(pm.description, "Job Description\nKEY RESPONSIBILITIES\nOwn the roadmap\nQualifications\n5+ years\nCompany Description\nWe build things.");
  assert.equal(r.jobs[1].url, "https://jobs.smartrecruiters.com/BoschGroup/7440002");
  assert.equal(r.complete, true);
});

test("smartrecruiters: pages 100 at a time with the country filter in the URL; filtered = incomplete", async () => {
  const many = Array.from({ length: 150 }, (_, i) => srPosting(`${i}`, `Analyst ${i}`, i % 3 ? "Bengaluru" : "Stuttgart", i % 3 ? "in" : "de"));
  const site = srSite(many);
  const r = await fetchCompanyBoard({ ...bosch, country: "IN" }, site.fetcher, { ...fast, describe: () => false, countCountry: "IN" });
  assert.deepEqual(site.calls, [`${SR}?limit=100&offset=0&country=in`]);
  assert.equal(r.total, 100);
  assert.equal(r.countryCount, 100);
  assert.equal(r.complete, false);

  const all = srSite(many);
  const full = await fetchCompanyBoard(bosch, all.fetcher, { ...fast, describe: () => false });
  assert.deepEqual(all.calls, [`${SR}?limit=100&offset=0`, `${SR}?limit=100&offset=100`]);
  assert.equal(full.listedIds.size, 150);
  assert.equal(full.complete, true);
  const capped = await fetchCompanyBoard(bosch, srSite(many).fetcher, { ...fast, describe: () => false, maxPages: 1 });
  assert.equal(capped.complete, false);
});

test("smartrecruiters: an inactive posting isn't stored, and a filtered read closes only confirmed-gone postings", async () => {
  const db = openDb(":memory:");
  const boschIn = { ...bosch, country: "IN" };
  const a = srPosting("1", "Product Manager A");
  const b = srPosting("2", "Product Manager B");
  const inactive = await fetchCompanyBoard(boschIn, srSite([a, b], { inactive: ["2"] }).fetcher, fast);
  assert.deepEqual(inactive.jobs.map((j) => j.id), ["smartrecruiters:BoschGroup:1"]);

  await discover(db, [boschIn], profile, srSite([a, b]).fetcher, fast);
  const stillUp = await discover(db, [boschIn], profile, srSite([a, b].map((p) => p.id === "2" ? { ...p, location: { ...p.location, country: "de" } } : p)).fetcher, fast);
  assert.equal(stillUp.closed, 0);
  const gone = await discover(db, [boschIn], profile, srSite([a]).fetcher, fast);
  assert.equal(gone.closed, 1);
  assert.ok(getJob(db, "smartrecruiters:BoschGroup:2")!.closedAt);
});

/* ---------- URL detection ---------- */

test("detectAts recognises Workday and SmartRecruiters URLs", () => {
  const cases: [string, string | null, string | null][] = [
    ["https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site", "workday", "salesforce.wd12/External_Career_Site"],
    ["https://salesforce.wd12.myworkdayjobs.com/External_Career_Site", "workday", "salesforce.wd12/External_Career_Site"],
    ["https://pwc.wd3.myworkdayjobs.com/en-US/Global_Experienced_Careers/job/Bengaluru-Millenia/IN-Senior-Associate_758025WD", "workday", "pwc.wd3/Global_Experienced_Careers"],
    ["https://pwc.wd3.myworkdayjobs.com/Global_Experienced_Careers/details/Some-Job_123?q=pm", "workday", "pwc.wd3/Global_Experienced_Careers"],
    ["https://salesforce.wd12.myworkdayjobs.com/wday/cxs/salesforce/External_Career_Site/jobs", "workday", "salesforce.wd12/External_Career_Site"],
    ["https://acme.wd5.myworkdayjobs.com/", null, null],
    ["https://careers.smartrecruiters.com/BoschGroup", "smartrecruiters", "BoschGroup"],
    ["https://jobs.smartrecruiters.com/BoschGroup/744000160834490-product-manager", "smartrecruiters", "BoschGroup"],
    ["https://api.smartrecruiters.com/v1/companies/ServiceNow/postings?country=in", "smartrecruiters", "ServiceNow"],
    ["https://jobs.smartrecruiters.com/oneclick-ui/company/NielsenIQ/publication/abc", "smartrecruiters", "NielsenIQ"],
    ["https://www.smartrecruiters.com/", null, null],
    ["https://jobs.lever.co/plaid", "lever", "plaid"],
  ];
  for (const [url, ats, board] of cases) {
    const d = detectAts(url);
    assert.equal(d?.ats ?? null, ats, url);
    assert.equal(d?.board ?? null, board, url);
  }
  assert.equal(detectAts("https://salesforce.wd12.myworkdayjobs.com/External_Career_Site")?.name, "Salesforce");
  assert.equal(guessName("BoschGroup"), "Bosch Group");
});

test("detectAtsInHtml finds a Workday or SmartRecruiters link on a careers page", () => {
  const wd = `<a href="https://acme.wd3.myworkdayjobs.com/en-US/Acme_Careers">Search jobs</a>
    <a href="https://acme.wd3.myworkdayjobs.com/en-US/Acme_Careers/job/Pune/PM_R1">PM</a><a href="https://twitter.com/acme">x</a>`;
  assert.deepEqual(detectAtsInHtml(wd), { ats: "workday", board: "acme.wd3/Acme_Careers", name: "Acme" });
  const sr = `<iframe src="https://careers.smartrecruiters.com/AcmeIndia?embed=1"></iframe>`;
  assert.equal(detectAtsInHtml(sr)?.board, "AcmeIndia");
});

/* ---------- Schema ---------- */

test("companies schema: old entries parse unchanged; Workday boards and country filters are checked", () => {
  const old = [
    { name: "Anthropic", ats: "greenhouse", board: "anthropic" },
    { name: "OpenAI", ats: "ashby", board: "openai" },
    { name: "Spotify", ats: "lever", board: "spotify" },
  ];
  assert.deepEqual(CompaniesSchema.parse(old), old);
  assert.deepEqual(CompaniesSchema.parse([{ name: "S", ats: "workday", board: "salesforce.wd12/External_Career_Site", country: "in" }]), [
    { name: "S", ats: "workday", board: "salesforce.wd12/External_Career_Site", country: "IN" },
  ]);
  assert.equal(CompaniesSchema.safeParse([{ name: "S", ats: "workday", board: "salesforce" }]).success, false);
  assert.equal(CompaniesSchema.safeParse([{ name: "G", ats: "greenhouse", board: "g", country: "IN" }]).success, false);
  assert.equal(CompaniesSchema.safeParse([{ name: "B", ats: "smartrecruiters", board: "BoschGroup", country: "IN" }]).success, true);

  const saved = validateCompanies([{ name: "B", ats: "smartrecruiters", board: " BoschGroup ", country: "in" }, { name: "A", ats: "lever", board: "a" }]);
  assert.ok(saved.ok);
  assert.deepEqual(saved.ok && saved.value, [{ name: "B", ats: "smartrecruiters", board: "BoschGroup", country: "IN" }, { name: "A", ats: "lever", board: "a" }]);
});

test("htmlToText decodes numeric entities", () => {
  assert.equal(htmlToText("<p>KEY&#xa0;POINTS&#58; R&amp;D &#8211; India</p>"), "KEY POINTS: R&D – India");
});
