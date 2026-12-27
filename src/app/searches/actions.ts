"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { loadProfile } from "@/lib/profile";
import { INDIA_LOCATIONS, loadSearches, PORTAL_SITES, saveSearches } from "@/lib/sources/jobspy";
import { planJobspySearches, type JobspySearch } from "@/lib/sources/plan";

const back = (msg: string) => {
  revalidatePath("/searches");
  redirect(`/searches?msg=${encodeURIComponent(msg)}`);
};

/** Refuses when the file can't be read, instead of replacing it. */
const save = (all: JobspySearch[]) => {
  let problem: string | null = null;
  try {
    saveSearches(all);
  } catch (err) {
    problem = (err as Error).message;
  }
  if (problem) back(`Not saved. ${problem}`);
};

const PORTAL_IDS: string[] = PORTAL_SITES.map((s) => s.id);
const indiaPlace = (loc: string) => /india|bengaluru|bangalore|mumbai|pune|hyderabad|delhi|gurugram|gurgaon|noida|chennai|kolkata|ahmedabad/i.test(loc) || (INDIA_LOCATIONS as readonly string[]).includes(loc);

/** Turns the form into a search, keeping any site or setting the form doesn't offer (Glassdoor, Google) from the old entry. */
function parse(form: FormData, old?: JobspySearch): JobspySearch | string {
  const term = String(form.get("term") ?? "").trim();
  if (!term) return "Type what to search for, like \"product manager\".";
  const custom = String(form.get("locationCustom") ?? "").trim();
  const location = custom || String(form.get("location") ?? "").trim() || "India";
  const picked = form.getAll("sites").map(String).filter((s) => PORTAL_IDS.includes(s));
  if (!picked.length) return "Pick at least one site to search.";
  const results = Math.round(Number(form.get("results")));
  const hoursOld = Math.round(Number(form.get("hoursOld")));
  if (!Number.isFinite(results) || results < 1 || results > 50) return "How many results must be between 1 and 50.";
  if (!Number.isFinite(hoursOld) || hoursOld < 1) return "How recent must be a number of hours, like 72.";
  const extraSites = (old?.sites ?? []).filter((s) => !PORTAL_IDS.includes(s));
  const { countryIndeed: _drop, ...rest } = old ?? ({} as Partial<JobspySearch>);
  const country = indiaPlace(location) ? "India" : old && old.location === location ? old.countryIndeed : undefined;
  return {
    ...rest,
    term,
    location,
    sites: [...picked, ...extraSites],
    results,
    hoursOld,
    ...(country ? { countryIndeed: country } : {}),
  } as JobspySearch;
}

export async function addSearchAction(form: FormData) {
  const s = parse(form);
  if (typeof s === "string") return back(s);
  const all = loadSearches();
  save([...all, { ...s, enabled: undefined }]);
  back(`Added "${s.term}" in ${s.location}.`);
}

export async function saveSearchAction(form: FormData) {
  const index = Number(form.get("index"));
  const all = loadSearches();
  if (!all[index]) return back("That search is no longer in the list. Reload the page.");
  const s = parse(form, all[index]);
  if (typeof s === "string") return back(s);
  const enabled = form.get("enabledNow") === "on";
  all[index] = { ...s, ...(enabled ? { enabled: undefined } : { enabled: false }) };
  save(all);
  back(`Saved "${s.term}" in ${s.location}.`);
}

export async function toggleSearchAction(form: FormData) {
  const index = Number(form.get("index"));
  const all = loadSearches();
  if (!all[index]) return back("That search is no longer in the list. Reload the page.");
  const on = form.get("on") === "1";
  all[index] = { ...all[index], enabled: on ? undefined : false };
  save(all);
  back(`${on ? "Turned on" : "Paused"} "${all[index].term}" in ${all[index].location}.`);
}

export async function removeSearchAction(form: FormData) {
  const index = Number(form.get("index"));
  const all = loadSearches();
  if (!all[index]) return back("That search is no longer in the list. Reload the page.");
  const [gone] = all.splice(index, 1);
  save(all);
  back(`Removed "${gone.term}" in ${gone.location}.`);
}

/** Adds searches from the profile (target title keywords and locations) that aren't in the list yet. */
export async function suggestSearchesAction() {
  let suggestions: JobspySearch[];
  try {
    suggestions = planJobspySearches(loadProfile());
  } catch {
    return back("Fill in your profile first (target job titles and locations), then try again.");
  }
  const all = loadSearches();
  const key = (s: JobspySearch) => `${s.term.toLowerCase()}|${s.location.toLowerCase()}`;
  const have = new Set(all.map(key));
  const fresh = suggestions.filter((s) => !have.has(key(s)));
  if (!fresh.length) return back("Everything suggested from your profile is already in the list.");
  save([...all, ...fresh]);
  back(`Added ${fresh.length} search${fresh.length === 1 ? "" : "es"} from your profile. Look them over, then run them.`);
}
