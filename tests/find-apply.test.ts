import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { applyKit, approveJob, extensionQueue, getApplication, markApplied, setStage } from "../src/lib/applications";
import { getAppSettings } from "../src/lib/app-settings";
import { openDb } from "../src/lib/db";
import { getJob, importJob, insertJob, listJobs, rescueJob, setFitScore } from "../src/lib/jobs";
import { placeGuess, remoteElsewhere, type Mobility } from "../src/lib/mobility";
import { todaysPicks } from "../src/lib/picks";
import { discover, refilterJobs, scorePending } from "../src/lib/pipeline";
import { fromStructuredData, isPrivateAddress, readPosting } from "../src/lib/posting";
import { prefilter } from "../src/lib/prefilter";
import { fetchCompanyJobs, placesText } from "../src/lib/sources";
import { fetchBoard, loadAllBoards, loadBoards, saveBoards } from "../src/lib/sources/boards";
import { loadSearches, saveSearches } from "../src/lib/sources/jobspy";
import { planBoards } from "../src/lib/sources/plan";
import { missingSources, sourcesOn, turnOnSources } from "../src/lib/sources/turn-on";
import { shortPlace } from "../src/lib/text";
import { FakeEngine, job, profile as base } from "./helpers";

const mobility: Mobility = { homeCountry: "IN", remoteFromHome: true, answersByCountry: {}, targets: [{ country: "SG", mode: "relocate_sponsored", priority: 1 }, { country: "NL", mode: "relocate_own_visa", priority: 2 }] };
const profile = { ...base, locations: ["bengaluru", "pune"], mobility };

test("a remote job tied to other countries is dropped before scoring; anything unclear is kept", () => {
  for (const l of ["Remote - USA", "Remote, United States", "US-Remote", "Remote US", "Remote, Canada; Remote, United Kingdom", "Remote - Austin; Remote - TX; Remote - Seattle", "Remote (USA, Canada)", "San Francisco, United States; Remote", "Remote - Mexico", "Remote - Americas",
    "Remote-Friendly (Travel-Required) | San Francisco, CA | Seattle, WA | New York City, NY"]) {
    assert.equal(remoteElsewhere(l, mobility), true, l);
  }
  for (const l of ["Remote", "Remote - India", "Remote, APAC", "Remote (USA, Canada, India)", "Remote - US; Remote - India", "Worldwide, Remote", "Remote - Springfield", "Remote - Hyderabad", "Remote, Netherlands", "Anywhere", "Remote - USA; Remote - Springfield"]) {
    assert.equal(remoteElsewhere(l, mobility), false, l);
  }
  const at = (location: string) => prefilter(job("x", { location }), profile);
  assert.deepEqual([at("Remote - USA").pass, at("Remote").pass, at("Remote - India").pass, at("Singapore, Remote").pass], [false, true, true, true]);
  assert.match(at("Remote - USA").reason, /remote only for people based in/);
  assert.equal(prefilter(job("x", { location: "Remote - USA" }), { ...profile, mobility: undefined }).pass, true, "no mobility set: nothing is ruled out");
});

test("board readers keep every place, the remote flag and the first posting date", async () => {
  const ashby = await fetchCompanyJobs({ name: "A", ats: "ashby", board: "a" }, async () => ({ jobs: [
    { id: "1", title: "PM", location: "London", jobUrl: "https://x/1", secondaryLocations: [{ location: "Bengaluru" }] },
    { id: "2", title: "PM", location: "San Francisco", jobUrl: "https://x/2", isRemote: true, address: { postalAddress: { addressCountry: "United States" } } },
    { id: "3", title: "PM", location: "Berlin", jobUrl: "https://x/3", isRemote: true, workplaceType: "Hybrid" },
  ] }));
  assert.deepEqual(ashby.map((j) => j.location), ["London; Bengaluru", "San Francisco, United States; Remote", "Berlin"]);
  const lever = await fetchCompanyJobs({ name: "L", ats: "lever", board: "l" }, async () => [{ id: "1", text: "PM", hostedUrl: "https://x", country: "IN", workplaceType: "remote", categories: { location: "Pune", allLocations: ["Pune", "Mumbai"] } }]);
  assert.equal(lever[0].location, "Pune, India; Mumbai; Remote");
  const gh = await fetchCompanyJobs({ name: "G", ats: "greenhouse", board: "g" }, async () => ({ jobs: [{ id: 1, title: "PM", absolute_url: "https://x", updated_at: "2026-12-20T00:00:00Z", first_published: "2026-06-01T00:00:00Z" }] }));
  assert.equal(gh[0].postedAt, "2026-06-01T00:00:00Z");
  assert.equal(placesText([{ place: "Remote - US", country: "US" }], true), "Remote - US, United States");
  const newJersey = placesText([{ place: "New Jersey - Lyndhurst", country: "US" }, { place: "New Jersey - Lyndhurst" }], true);
  assert.equal(newJersey, "New Jersey - Lyndhurst, United States; Remote");
  assert.equal(remoteElsewhere(newJersey, mobility), true);
});

test("adding a job your rules had filtered out brings it back for good", () => {
  const db = openDb(":memory:");
  insertJob(db, job("g:a:cos", { title: "Chief of Staff", description: "" }), false, "title matches no target keyword");
  assert.equal(rescueJob(db, "g:a:cos", "Full text"), true);
  refilterJobs(db, profile);
  assert.deepEqual([getJob(db, "g:a:cos")!.status, getJob(db, "g:a:cos")!.description], ["new", "Full text"]);
  assert.equal(rescueJob(db, "g:a:cos"), false, "nothing to rescue the second time");
});

test("Himalayas is asked only for jobs open to people in your home country", async () => {
  const plan = planBoards(profile).find((b) => b.source === "himalayas")!;
  assert.equal(plan.country, "IN");
  const asked: string[] = [];
  await fetchBoard(plan, async (url) => (asked.push(url), JSON.stringify({ jobs: [] })));
  assert.match(asked[0], /&country=IN&page=1$/);
});

test("changing your targets re-checks jobs already found, but not ones you added, scored or decided", () => {
  const db = openDb(":memory:");
  insertJob(db, job("g:a:designer", { title: "Product Designer", location: "Pune" }), false, "title matches no target keyword");
  insertJob(db, job("g:a:pm", { location: "Pune" }), true, 'matched "product manager"');
  insertJob(db, job("workday:a:blank", { ats: "workday", title: "Product Designer", location: "Pune", description: "" }), false, "title matches no target keyword");
  insertJob(db, job("remotive:b:us", { title: "Product Designer", location: "Remote (USA)", restrictions: ["USA"] }), false, "title matches no target keyword");
  importJob(db, job("other:manual:1", { title: "Chief of Staff" }));
  insertJob(db, job("g:a:done", { location: "Pune" }), true, "ok");
  setFitScore(db, "g:a:done", 4, "claude-code");
  const next = { ...profile, includeTitleKeywords: ["product designer"] };
  assert.deepEqual(refilterJobs(db, next), { opened: 1, dropped: 1 });
  const status = (id: string) => getJob(db, id)!.status;
  assert.deepEqual(["g:a:designer", "g:a:pm", "workday:a:blank", "remotive:b:us", "other:manual:1", "g:a:done"].map(status), ["new", "filtered_out", "filtered_out", "filtered_out", "new", "scored"]);
  assert.deepEqual(refilterJobs(db, next), { opened: 0, dropped: 0 }, "nothing changes the second time");
});

test("a Workday job stored without its description gets one when it starts to fit", async () => {
  const db = openDb(":memory:");
  const listing = { total: 1, jobPostings: [{ title: "Product Designer", externalPath: "/job/Pune/Product-Designer_R1", locationsText: "Pune", postedOn: "Posted Today", bulletFields: ["R1"] }] };
  let details = 0;
  const fetcher = async (url: string) => {
    if (url.endsWith("/jobs")) return listing;
    details += 1;
    return { jobPostingInfo: { title: "Product Designer", jobDescription: "<p>Design things</p>", location: "Pune", externalUrl: "https://acme.wd5.myworkdayjobs.com/X/job/1" } };
  };
  const companies = [{ name: "Acme", ats: "workday" as const, board: "acme.wd5/X" }];
  await discover(db, companies, profile, fetcher, { delayMs: 0 });
  const [before] = listJobs(db, ["new", "filtered_out"]);
  assert.deepEqual([before?.status, before?.description, details], ["filtered_out", "", 0]);
  await discover(db, companies, { ...profile, includeTitleKeywords: ["product designer"] }, fetcher, { delayMs: 0 });
  const after = getJob(db, before.id)!;
  assert.deepEqual([after.status, after.description, details], ["new", "Design things", 1]);
});

test("scoring and picks follow your order: India, then remote, then abroad", async () => {
  assert.deepEqual(["Pune", "Remote - India", "Remote", "", "Singapore"].map((l) => placeGuess(l, "IN")), [0, 0, 1, 2, 3]);
  const db = openDb(":memory:");
  const add = (id: string, location: string) => insertJob(db, job(id, { location, postedAt: new Date().toISOString() }), true, "ok");
  add("sg", "Singapore"); add("remote", "Remote"); add("in", "Bengaluru");
  importJob(db, job("mine", { location: "Paris" }));
  const engine = new FakeEngine("claude-code", () => 4);
  await scorePending(db, profile, { limit: 3, engines: { "claude-code": engine, local: engine } });
  assert.deepEqual(engine.calls, ["mine", "in", "remote"], "the limit cuts from the end of your order");

  const at = (id: string, score: number, mode: "home" | "remote_from_home" | "relocate_sponsored") => setFitScore(db, id, score, "claude-code", null, { status: "eligible", country: null, mode, reason: "" });
  at("in", 4, "home"); at("remote", 4, "remote_from_home"); at("sg", 4, "relocate_sponsored"); at("mine", 5, "relocate_sponsored");
  assert.deepEqual(todaysPicks(db, getAppSettings(db), profile).picks.map((p) => p.job.id).slice(0, 1), ["mine"], "a better score still wins");
  assert.deepEqual(todaysPicks(db, getAppSettings(db), profile).picks.map((p) => p.job.id).slice(1), ["in", "remote", "sg"]);
});

test("one step switches on everything the profile calls for, and never touches what is there", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "jsa-sources-"));
  assert.deepEqual(sourcesOn(root), { searches: 0, boards: 0 });
  saveSearches([{ term: "Product Manager", location: "Bengaluru", sites: ["naukri"], results: 5, hoursOld: 24, enabled: false }], root);
  saveBoards([{ source: "remotive", search: "mine", pages: 1, limit: 50, enabled: false }], root);
  const add = turnOnSources({ ...profile, includeTitleKeywords: ["product manager", "program manager"] }, root);
  assert.ok(add.searches.some((s) => s.term === "program manager" && !s.sites.includes("linkedin")), "the second title is searched, away from LinkedIn");
  assert.deepEqual(loadSearches(root)[0], { term: "Product Manager", location: "Bengaluru", sites: ["naukri"], results: 5, hoursOld: 24, enabled: false });
  assert.deepEqual(loadAllBoards(root).map((b) => b.source), ["remotive", "himalayas", "weworkremotely", "remoteok", "mycareersfuture"]);
  assert.equal(loadBoards(root).some((b) => b.source === "remotive"), false, "a paused board stays paused");
  const again = missingSources({ ...profile, includeTitleKeywords: ["product manager", "program manager"] }, root);
  assert.deepEqual([again.searches.length, again.boards.length], [0, 0]);
  assert.ok(readFileSync(path.join(root, "config/boards.json"), "utf8").includes("mycareersfuture"));
});

test("a job you applied to yourself goes straight to submitted and leaves the extension's queue", () => {
  const db = openDb(":memory:");
  insertJob(db, job("a"), true, "ok");
  const app = approveJob(db, "a", getAppSettings(db), profile);
  const kit = applyKit(profile, app);
  assert.deepEqual(kit.contact.slice(0, 2).map((x) => x.value), ["Test Person", "t@example.com"]);
  assert.ok(kit.answers.some((a) => a.label === "Notice period (in days)" && a.value === "60 days"));
  setStage(db, app.id, "approved");
  assert.equal(extensionQueue(db, profile).length, 1);
  const done = markApplied(db, app.id);
  assert.equal(done.stage, "submitted");
  assert.ok(done.submittedAt);
  assert.equal(extensionQueue(db, profile).length, 0);
  assert.throws(() => markApplied(db, app.id), /already/);
  assert.equal(getApplication(db, app.id)!.submittedAt, done.submittedAt);
});

test("reads a posting from its link", async () => {
  const page = (body: unknown) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body));
  const ld = { "@context": "https://schema.org", "@graph": [{ "@type": "JobPosting", title: "PM &amp; AI", datePosted: "2026-12-01", description: "&lt;p&gt;Build&lt;/p&gt;", hiringOrganization: { name: "Zed" }, jobLocation: { address: { addressLocality: "Pune", addressCountry: "IN" } } }] };
  const html = `<script type="application/ld+json">{bad</script><script type='application/ld+json'>${JSON.stringify(ld)}</script>`;
  assert.deepEqual(await readPosting("https://careers.zed.com/1", page(html)), { title: "PM & AI", company: "Zed", location: "Pune, India", description: "Build", postedAt: "2026-12-01T00:00:00.000Z" });
  assert.equal(fromStructuredData("<html></html>"), null);
  const asked: string[] = [];
  const gh = await readPosting("https://job-boards.greenhouse.io/acme-labs/jobs/42?gh_src=x", async (u) => { asked.push(u); return page({ title: "PM", content: "&lt;b&gt;Hi&lt;/b&gt;", location: { name: "Pune" } })(); });
  assert.deepEqual(asked, ["https://boards-api.greenhouse.io/v1/boards/acme-labs/jobs/42"]);
  assert.deepEqual([gh.company, gh.description, gh.location], ["Acme Labs", "Hi", "Pune"]);
  const bare = await readPosting("https://x.com/1", page('<meta property="og:title" content="A role"><title>t</title>'));
  assert.deepEqual([bare.title, bare.description], ["A role", ""]);
});

test("links into this computer or a private network are refused", async () => {
  for (const ip of ["127.0.0.1", "10.1.1.1", "192.168.1.1", "172.20.0.1", "169.254.169.254", "0.0.0.0", "100.100.1.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1"]) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPrivateAddress(ip), false, ip);
  await assert.rejects(readPosting("http://127.0.0.1:3717/api/health"), /own network/);
  await assert.rejects(readPosting("http://[::1]/"), /own network/);
  await assert.rejects(readPosting("http://localhost/"), /own network/);
});

test("a location listing a hundred countries is shortened for display", () => {
  assert.equal(shortPlace("Bengaluru, India"), "Bengaluru, India");
  const long = `Remote (${Array.from({ length: 60 }, (_, i) => `Country ${i}`).join(", ")})`;
  assert.equal(shortPlace(long), "Remote (Country 0, Country 1, Country 2 and 57 more places)");
});
