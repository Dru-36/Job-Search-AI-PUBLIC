import { countryName } from "../mobility";
import type { Profile } from "../types";
import type { BoardConfig } from "./boards";

/**
 * Builds the board list and JobSpy searches from your mobility profile, so discovery covers the
 * countries you'd move to without you writing search configs by hand.
 */

/** JobSpy's Indeed country names for the countries this app knows about (python-jobspy's Country enum). */
const INDEED_COUNTRY: Record<string, string> = {
  IN: "India", SG: "Singapore", AU: "Australia", NZ: "New Zealand", NL: "Netherlands", DE: "Germany", IE: "Ireland",
  DK: "Denmark", SE: "Sweden", FI: "Finland", FR: "France", ES: "Spain", PT: "Portugal", BE: "Belgium", AT: "Austria",
  LU: "Luxembourg", CH: "Switzerland", GB: "UK", US: "USA", CA: "Canada", AE: "United Arab Emirates",
};

const keywords = (profile: Profile) => profile.includeTitleKeywords.map((k) => k.trim()).filter(Boolean);

/** The search words: your first title keyword ("AI product manager"). Add more searches by editing the file. */
function terms(profile: Profile): string[] {
  const kw = keywords(profile);
  // One term = one LinkedIn search per country a day; LinkedIn blocks heavy scraping, so keep it light.
  return (kw.length ? kw : ["product manager"]).slice(0, 1);
}

export interface JobspySearch {
  term: string;
  location: string;
  sites: string[];
  results: number;
  hoursOld: number;
  countryIndeed?: string;
  /** False pauses a search without deleting it. Absent means on. */
  enabled?: boolean;
  /** Google Jobs needs its own query wording; unused by the three main sites. */
  googleTerm?: string;
}

/** Indian cities worth a search of their own, as the portals spell them. Keys are lower case as people write them in a profile. */
const INDIA_METROS: Record<string, string> = {
  bengaluru: "Bengaluru", bangalore: "Bengaluru", mumbai: "Mumbai", pune: "Pune", hyderabad: "Hyderabad", delhi: "Delhi NCR",
  "new delhi": "Delhi NCR", gurugram: "Gurugram", gurgaon: "Gurugram", noida: "Noida", chennai: "Chennai", kolkata: "Kolkata", ahmedabad: "Ahmedabad",
};

/** The Indian cities named in your profile's locations, in order, without repeats. */
function homeCities(profile: Profile): string[] {
  const found = profile.locations.map((l) => INDIA_METROS[l.trim().toLowerCase()]).filter(Boolean);
  return [...new Set(found)];
}

/**
 * Portal searches (LinkedIn, Indeed, and Naukri in India) from your profile, India first: your home country
 * before any target country. With no mobility profile the home country is India. For an Indian home that is one
 * search per city your profile names (at most two, to stay gentle on LinkedIn), or all of India when it names none,
 * plus a remote search; target countries follow, then remote for people open to it.
 */
export function planJobspySearches(profile: Profile): JobspySearch[] {
  const m = profile.mobility;
  const home = m?.homeCountry ?? "IN";
  const targets = m ? [...m.targets].sort((a, b) => a.priority - b.priority).map((t) => t.country) : [];
  const countries = [...new Set([home, ...targets])];
  const out: JobspySearch[] = [];
  const [, second] = keywords(profile);
  for (const term of terms(profile)) {
    for (const code of countries) {
      const indeed = INDEED_COUNTRY[code];
      const isIndia = code === "IN";
      const sites = [...(indeed ? ["linkedin", "indeed"] : ["linkedin"]), ...(isIndia ? ["naukri"] : [])];
      const places = isIndia ? (homeCities(profile).slice(0, 2).length ? homeCities(profile).slice(0, 2) : ["India"]) : [countryName(code)];
      for (const location of places) {
        out.push({ term, location, sites, results: isIndia ? 20 : 25, hoursOld: 72, ...(indeed ? { countryIndeed: indeed } : {}) });
      }
      // Your second title keyword, in India only and not on LinkedIn, which is the one that blocks frequent searching.
      if (isIndia && code === home && second) out.push({ term: second, location: places[0], sites: ["indeed", "naukri"], results: 20, hoursOld: 72, countryIndeed: "India" });
    }
    if (!m || m.remoteFromHome) {
      out.push(home === "IN"
        ? { term, location: "Remote", sites: ["linkedin", "naukri"], results: 20, hoursOld: 72, countryIndeed: "India" }
        : { term, location: "Remote", sites: ["linkedin"], results: 20, hoursOld: 72 });
    }
  }
  return out;
}

/** Remote boards if you're open to remote work; MyCareersFuture for Singapore; Arbeitnow for Germany. */
export function planBoards(profile: Profile): BoardConfig[] {
  const m = profile.mobility;
  const [term] = terms(profile);
  const targets = new Set(m?.targets.map((t) => t.country) ?? []);
  const boards: BoardConfig[] = [];
  if (!m || m.remoteFromHome) {
    boards.push(
      { source: "remotive", search: term, pages: 1, limit: 50, enabled: true },
      { source: "himalayas", search: term, ...(m ? { country: m.homeCountry } : {}), pages: 4, limit: 20, enabled: true },
      { source: "weworkremotely", category: "remote-product-jobs", pages: 1, limit: 50, enabled: true },
      { source: "remoteok", pages: 1, limit: 50, enabled: true },
    );
  }
  if (targets.has("SG")) boards.push({ source: "mycareersfuture", search: term, pages: 2, limit: 50, enabled: true });
  if (targets.has("DE")) boards.push({ source: "arbeitnow", pages: 3, limit: 50, enabled: true });
  return boards;
}
