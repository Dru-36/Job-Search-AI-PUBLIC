import type { Profile } from "./types";

/** How you could take a job in a target country. */
export type RelocationMode = "relocate_sponsored" | "relocate_own_visa";

/** How a specific job would work for you. */
export type WorkMode = "home" | "remote_from_home" | RelocationMode;

export interface MobilityTarget {
  /** ISO 3166-1 alpha-2, e.g. "SG", "AU", "NL". */
  country: string;
  mode: RelocationMode;
  /** 1 = most preferred. */
  priority: number;
}

export interface Mobility {
  /** Where you live and can work without a visa, e.g. "IN". */
  homeCountry: string;
  targets: MobilityTarget[];
  /** Open to remote roles with foreign employers while living at home. */
  remoteFromHome: boolean;
  /**
   * Answers that differ by destination, merged over standardAnswers. Keys: a country code
   * ("SG", "AU", ...), "home" for jobs in your home country, or "remote" for remote-from-home jobs.
   */
  answersByCountry: Record<string, Record<string, string>>;
  /**
   * What the scorer needs to judge postings in your home market (all optional, all entered by you):
   * experience, notice period and the lowest pay you would consider. Kept here because the Profile
   * type has no other place for market-specific facts.
   */
  homeMarket?: HomeMarket;
}

export interface HomeMarket {
  /** Total years of professional experience. */
  totalExperienceYears?: number;
  /** Years in the kind of role you target, e.g. product management. Shown on the CV only when entered. */
  relevantExperienceYears?: number;
  /** What the relevant years are in, as one word or two ("product"). Default "relevant". */
  relevantExperienceLabel?: string;
  /** Notice period in days; 0 = can join immediately. */
  noticePeriodDays?: number;
  /** Lowest total annual pay you would consider, in lakhs per annum (INR). Never inferred. */
  minCtcLpa?: number;
}

/** What the scorer reads from a job description about where and how it can be done. */
export interface WorkAuth {
  arrangement: "remote" | "hybrid" | "onsite" | "unclear";
  /** ISO codes of the countries the person must be based or work in; empty when not limited or not stated. */
  countries: string[];
  /** Broad areas when the job names them instead of countries: worldwide, EU, Europe, EMEA, APAC, Americas. */
  regions: string[];
  sponsorship: "offered" | "not_offered" | "not_mentioned";
  relocationSupport: "yes" | "no" | "not_mentioned";
}

export type Eligibility = "eligible" | "risky" | "ineligible" | "unchecked";

export interface EligibilityResult {
  status: Eligibility;
  /** The country the job would put you in (home, a target, or null when unknown). */
  country: string | null;
  mode: WorkMode | null;
  reason: string;
}

const EU = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"];
const EUROPE = [...EU, "GB", "CH", "NO", "IS"];
const APAC = ["IN", "SG", "AU", "NZ", "JP", "KR", "MY", "ID", "TH", "VN", "PH", "HK", "TW", "CN", "LK", "BD"];
const AMERICAS = ["US", "CA", "MX", "BR", "AR", "CL", "CO", "PE"];
const MIDDLE_EAST_AFRICA = ["AE", "SA", "QA", "IL", "EG", "ZA", "KE", "NG", "MA"];

/** Which countries each region name covers. "worldwide" covers every country. */
export function regionCovers(region: string, country: string): boolean {
  const r = region.toLowerCase().replace(/[^a-z]/g, "");
  if (["worldwide", "anywhere", "global", "international"].includes(r)) return true;
  if (["eu", "europeanunion", "eea"].includes(r)) return EU.includes(country);
  if (r === "europe") return EUROPE.includes(country);
  if (r === "emea") return [...EUROPE, ...MIDDLE_EAST_AFRICA].includes(country);
  if (["apac", "asia", "asiapacific", "apj"].includes(r)) return APAC.includes(country);
  if (["americas", "northamerica", "latam", "latinamerica"].includes(r)) return AMERICAS.includes(country);
  return false;
}

/** Country names and main cities, so the pre-filter recognises locations in your target countries. */
export const COUNTRY_INFO: Record<string, { name: string; places: string[] }> = {
  IN: { name: "India", places: ["india", "bengaluru", "bangalore", "mumbai", "pune", "hyderabad", "delhi", "gurugram", "gurgaon", "noida", "chennai", "kolkata", "ahmedabad"] },
  SG: { name: "Singapore", places: ["singapore"] },
  AU: { name: "Australia", places: ["australia", "sydney", "melbourne", "brisbane", "perth", "adelaide", "canberra"] },
  NZ: { name: "New Zealand", places: ["new zealand", "auckland", "wellington"] },
  NL: { name: "Netherlands", places: ["netherlands", "amsterdam", "rotterdam", "utrecht", "eindhoven", "the hague", "den haag"] },
  DE: { name: "Germany", places: ["germany", "berlin", "munich", "münchen", "hamburg", "frankfurt", "cologne", "köln", "stuttgart", "düsseldorf"] },
  IE: { name: "Ireland", places: ["ireland", "dublin", "cork", "galway"] },
  DK: { name: "Denmark", places: ["denmark", "copenhagen", "aarhus"] },
  SE: { name: "Sweden", places: ["sweden", "stockholm", "gothenburg", "malmö"] },
  FI: { name: "Finland", places: ["finland", "helsinki", "espoo"] },
  FR: { name: "France", places: ["france", "paris", "lyon"] },
  ES: { name: "Spain", places: ["spain", "madrid", "barcelona"] },
  PT: { name: "Portugal", places: ["portugal", "lisbon", "porto"] },
  BE: { name: "Belgium", places: ["belgium", "brussels", "antwerp", "ghent"] },
  AT: { name: "Austria", places: ["austria", "vienna"] },
  LU: { name: "Luxembourg", places: ["luxembourg"] },
  CH: { name: "Switzerland", places: ["switzerland", "zurich", "zürich", "basel", "geneva"] },
  GB: { name: "United Kingdom", places: ["united kingdom", "london", "manchester", "edinburgh", "cambridge"] },
  US: { name: "United States", places: ["united states", "usa", "new york", "san francisco", "seattle"] },
  CA: { name: "Canada", places: ["canada", "toronto", "vancouver"] },
  AE: { name: "United Arab Emirates", places: ["uae", "dubai", "abu dhabi"] },
};

export const countryName = (code: string | null | undefined) => (code ? (COUNTRY_INFO[code]?.name ?? code) : "");

const NEEDS_THE = new Set(["NL", "GB", "US", "AE"]);
/** A country name as it reads in a sentence: "the Netherlands", "India". Takes a code or a name. */
export function countryNameThe(codeOrName: string | null | undefined): string {
  if (!codeOrName) return "";
  const code = COUNTRY_INFO[codeOrName] ? codeOrName : Object.keys(COUNTRY_INFO).find((c) => COUNTRY_INFO[c].name === codeOrName);
  const name = code ? COUNTRY_INFO[code].name : codeOrName;
  return code && NEEDS_THE.has(code) ? `the ${name}` : name;
}

export const MODE_LABEL: Record<WorkMode, string> = {
  home: "Home country",
  remote_from_home: "Remote from home",
  relocate_sponsored: "Relocate, visa sponsored",
  relocate_own_visa: "Relocate, own visa",
};

/**
 * Indian cities with the other names job posts use for them. Each group is one place for matching:
 * "Bangalore" and "Bengaluru" are the same, and "Delhi NCR", "Gurgaon" and "Noida" share one group
 * because postings use them for the same commuting region.
 */
const INDIA_GROUPS: Record<string, string[]> = {
  bengaluru: ["bengaluru", "bangalore", "bengalooru"],
  ncr: ["ncr", "delhi ncr", "ncr delhi", "national capital region", "delhi", "new delhi", "gurugram", "gurgaon", "noida", "greater noida", "ghaziabad", "faridabad"],
  mumbai: ["mumbai", "bombay", "navi mumbai", "thane", "mmr", "mumbai metropolitan region"],
  pune: ["pune", "pimpri", "chinchwad", "pimpri chinchwad"],
  hyderabad: ["hyderabad", "secunderabad", "cyberabad", "hitec city", "hitech city"],
  chennai: ["chennai", "madras"],
  kolkata: ["kolkata", "calcutta"],
  kochi: ["kochi", "cochin", "ernakulam"],
  trivandrum: ["thiruvananthapuram", "trivandrum"],
  mysuru: ["mysuru", "mysore"],
  vadodara: ["vadodara", "baroda"],
  visakhapatnam: ["visakhapatnam", "vizag"],
  chandigarh: ["chandigarh", "mohali", "panchkula", "tricity"],
  ahmedabad: ["ahmedabad"], gandhinagar: ["gandhinagar"], jaipur: ["jaipur"], indore: ["indore"], coimbatore: ["coimbatore"],
  lucknow: ["lucknow"], nagpur: ["nagpur"], bhubaneswar: ["bhubaneswar"], surat: ["surat"], mangaluru: ["mangaluru", "mangalore"],
  nashik: ["nashik"], bhopal: ["bhopal"], patna: ["patna"], goa: ["goa", "panaji"],
};
const INDIA_COUNTRY_WORDS = /\b(pan india|all india|across india|anywhere in india|india wide|india)\b/;

const plain = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
const mentions = (text: string, name: string) => text.includes(` ${name} `);

/** Which Indian city groups a location string names ("Hyderabad/Secunderabad" → ["hyderabad"]), and whether it names India as a whole. */
export function indiaPlaces(location: string): { groups: string[]; country: boolean } {
  const t = plain(location);
  const groups = Object.entries(INDIA_GROUPS).filter(([, names]) => names.some((n) => mentions(t, n))).map(([g]) => g);
  return { groups, country: INDIA_COUNTRY_WORDS.test(t) };
}

/**
 * Whether a job's location string fits any of your places, for Indian locations. Cities match by group
 * (Bangalore = Bengaluru), a posting for "India" or "Pan India" fits any Indian place on your list,
 * and an "india" on your list fits any Indian city. Returns false for anything that isn't Indian.
 */
export function indiaLocationMatch(jobLocation: string, places: string[]): boolean {
  const job = indiaPlaces(jobLocation);
  if (!job.groups.length && !job.country) return false;
  const mine = places.map(indiaPlaces);
  const anyIndia = mine.some((p) => p.groups.length || p.country);
  if (!anyIndia) return false;
  if (mine.some((p) => p.country)) return true;
  if (!job.groups.length) return true;
  return job.groups.some((g) => mine.some((p) => p.groups.includes(g)));
}

/**
 * Place names in your target countries (plus home), used by the pre-filter.
 * When your own location list already names Indian cities, the home country's cities are not added on
 * top, so a posting in a city you didn't list is filtered out instead of passing.
 */
export function targetPlaces(mobility: Mobility | undefined, ownLocations: string[] = []): string[] {
  if (!mobility) return [];
  const specificIndia = ownLocations.some((l) => indiaPlaces(l).groups.length > 0 && !indiaPlaces(l).country);
  const countries = [mobility.homeCountry, ...mobility.targets.map((t) => t.country)].filter((c) => !(c === "IN" && specificIndia));
  return countries.flatMap((c) => COUNTRY_INFO[c]?.places ?? []);
}

/**
 * Decides whether you could legally take a job, from what the scorer read in it.
 * - eligible: home-country job, remote that allows your home country, a target where you
 *   have your own visa, or a sponsored target where sponsorship is offered.
 * - risky: probably possible but unstated (sponsorship not mentioned, location unclear).
 * - ineligible: remote limited to countries you can't live in, sponsorship refused where you
 *   need it, or a country outside your targets.
 * Without a mobility profile everything is "unchecked" and nothing is filtered.
 */
export function evaluateEligibility(workAuth: WorkAuth | null | undefined, mobility: Mobility | undefined): EligibilityResult {
  if (!mobility) return { status: "unchecked", country: null, mode: null, reason: "" };
  if (!workAuth) return { status: "unchecked", country: null, mode: null, reason: "Scored before the work-authorization check existed" };

  const home = mobility.homeCountry;
  const countries = workAuth.countries.map((c) => c.toUpperCase());
  // Named countries are specific and win; regions only count when the posting names no country.
  // ("Singapore, our APAC hub" means Singapore, not anywhere in APAC.)
  const allowed = (code: string) =>
    countries.length > 0 ? countries.includes(code) : workAuth.regions.some((r) => regionCovers(r, code));
  const targets = [...mobility.targets].sort((a, b) => a.priority - b.priority);
  const where = (codes: string[]) => codes.map(countryName).join(", ") || workAuth.regions.join(", ");
  const notStated = countries.length === 0 && workAuth.regions.length === 0;

  if (workAuth.arrangement === "remote") {
    if (notStated) {
      return mobility.remoteFromHome
        ? { status: "risky", country: home, mode: "remote_from_home", reason: "Remote, but it doesn't say where you can be based" }
        : { status: "ineligible", country: null, mode: null, reason: "Remote role; you're not open to remote work" };
    }
    if (allowed(home)) {
      return mobility.remoteFromHome
        ? { status: "eligible", country: home, mode: "remote_from_home", reason: `Remote, open to people in ${countryName(home)}` }
        : { status: "ineligible", country: null, mode: null, reason: "Remote role; you're not open to remote work" };
    }
    const ownVisa = targets.find((t) => t.mode === "relocate_own_visa" && allowed(t.country));
    if (ownVisa) {
      return { status: "eligible", country: ownVisa.country, mode: "relocate_own_visa", reason: `Remote from ${countryName(ownVisa.country)}, where you have your own visa` };
    }
    return { status: "ineligible", country: null, mode: null, reason: `Remote, but only for people based in ${where(countries)}` };
  }

  // On-site, hybrid or unclear: the job's country decides.
  if (notStated) return { status: "risky", country: null, mode: null, reason: "Location not stated" };
  if (allowed(home)) return { status: "eligible", country: home, mode: "home", reason: `In ${countryName(home)}` };

  const target = targets.find((t) => allowed(t.country));
  if (!target) return { status: "ineligible", country: null, mode: null, reason: `In ${where(countries)}, which isn't one of your target countries` };

  const name = countryName(target.country);
  if (target.mode === "relocate_own_visa") {
    return { status: "eligible", country: target.country, mode: "relocate_own_visa", reason: `In ${name}, where you have your own visa` };
  }
  switch (workAuth.sponsorship) {
    case "offered":
      return { status: "eligible", country: target.country, mode: "relocate_sponsored", reason: `In ${name}; visa sponsorship offered${workAuth.relocationSupport === "yes" ? ", with relocation support" : ""}` };
    case "not_offered":
      return { status: "ineligible", country: target.country, mode: "relocate_sponsored", reason: `In ${name}, but the employer doesn't sponsor visas` };
    default:
      return { status: "risky", country: target.country, mode: "relocate_sponsored", reason: `In ${name}; visa sponsorship not mentioned` };
  }
}

/** standardAnswers with the destination's overrides on top ("remote", "home" or a country code). */
export function answersFor(profile: Profile, country: string | null, mode: WorkMode | null): Record<string, string> {
  const by = profile.mobility?.answersByCountry ?? {};
  const key = mode === "remote_from_home" ? "remote" : mode === "home" ? "home" : country;
  return { ...profile.standardAnswers, ...(key ? (by[key] ?? {}) : {}) };
}

/** A copy of the profile whose standard answers fit this destination. Tailoring, checks and the extension use it. */
export function profileFor(profile: Profile, country: string | null, mode: WorkMode | null): Profile {
  return { ...profile, standardAnswers: answersFor(profile, country, mode) };
}

/** One line for the tailoring prompt and the CV, describing where this job would put you. */
export function placementLine(country: string | null, mode: WorkMode | null, homeCountry?: string): string | null {
  if (!mode) return null;
  switch (mode) {
    case "home":
      return null;
    case "remote_from_home":
      return `Remote role; the candidate would work from ${countryName(homeCountry ?? null) || "their home country"} for a foreign employer.`;
    case "relocate_sponsored":
      return `On-site/hybrid role in ${countryName(country)}; the candidate would relocate and needs visa sponsorship.`;
    case "relocate_own_visa":
      return `Role in ${countryName(country)}; the candidate would relocate and already has the right to work there.`;
  }
}

const ALIASES: Record<string, string> = {
  usa: "US", us: "US", "united states of america": "US", america: "US",
  uk: "GB", britain: "GB", "great britain": "GB", england: "GB",
  mexico: "MX", brazil: "BR", argentina: "AR", colombia: "CO", chile: "CL", peru: "PE", poland: "PL", italy: "IT", greece: "GR", romania: "RO", hungary: "HU",
  czechia: "CZ", "czech republic": "CZ", norway: "NO", ukraine: "UA", turkey: "TR", israel: "IL", egypt: "EG", "south africa": "ZA", nigeria: "NG", kenya: "KE",
  japan: "JP", "south korea": "KR", korea: "KR", china: "CN", taiwan: "TW", "hong kong": "HK", malaysia: "MY", indonesia: "ID", thailand: "TH", vietnam: "VN",
  philippines: "PH", "sri lanka": "LK", bangladesh: "BD", pakistan: "PK", "saudi arabia": "SA", qatar: "QA",
  "new york city": "US", california: "US", texas: "US", chicago: "US", boston: "US", austin: "US", denver: "US", atlanta: "US", "los angeles": "US",
  holland: "NL", "the netherlands": "NL", deutschland: "DE", emirates: "AE",
};

/** The ISO code for a country name, alias or main city ("Amsterdam" → "NL"); null when unknown. */
export function countryCodeFor(text: string): string | null {
  const t = text.toLowerCase().replace(/[^a-zÀ-ɏ ]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (/^[a-z]{2}$/.test(t) && COUNTRY_INFO[t.toUpperCase()]) return t.toUpperCase();
  if (ALIASES[t]) return ALIASES[t];
  for (const [code, info] of Object.entries(COUNTRY_INFO)) {
    if (info.name.toLowerCase() === t || info.places.includes(t)) return code;
  }
  return null;
}

/**
 * Whether a remote job's stated location limits ("USA only", "Europe", "Anywhere in the World")
 * let you take it: from home if you're open to remote work, or from a country where you have your own visa.
 * Unknown wording (time zones, states) counts as allowed: the scorer reads the full description later.
 */
export function restrictionsAllow(restrictions: string[], mobility: Mobility): { allowed: boolean; reason: string } {
  const places = mobility.remoteFromHome ? [mobility.homeCountry] : [];
  places.push(...mobility.targets.filter((t) => t.mode === "relocate_own_visa").map((t) => t.country));
  const cleaned = restrictions
    .map((r) => r.toLowerCase().replace(/\b(only|based|remote|residents?|candidates?|in)\b/g, " ").replace(/anywhere in the world|anywhere/g, "worldwide").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (!cleaned.length) return { allowed: true, reason: "" };
  for (const r of cleaned) {
    const code = countryCodeFor(r);
    if (code ? places.includes(code) : places.some((p) => regionCovers(r, p))) return { allowed: true, reason: "" };
    const known = code !== null || ["worldwide", "eu", "europe", "emea", "apac", "asia", "americas", "north america", "latam", "global"].includes(r);
    if (!known) return { allowed: true, reason: "" };
  }
  return { allowed: false, reason: `remote only for people based in ${restrictions.join(", ")}` };
}

/* ---------- Remote jobs tied to another country ---------- */

/** US state codes as postings write them ("Remote - TX"), without the ones that are also country codes this app knows. */
const US_STATES = new Set("AL AK AZ AR CO CT FL GA HI ID IL IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
const REGIONS = ["worldwide", "global", "eu", "europe", "emea", "apac", "asia", "asia pacific", "americas", "north america", "latam", "latin america"];
const NOT_A_PLACE = /\b(remote|remotely|friendly|travel|required|only|based|hybrid|on-?site|in-office|work from home|wfh|within|anywhere in|the)\b/gi;

/**
 * Whether a remote job's location text rules you out: "Remote - USA", "Remote, Canada; Remote, UK". Only when every
 * place in it is one this app knows and none is a place you can work remotely from. Anything unclear ("Remote",
 * "Remote - Springfield") returns false, and the scorer reads the posting instead.
 */
export function remoteElsewhere(location: string, mobility: Mobility): boolean {
  const mine = mobility.remoteFromHome ? [mobility.homeCountry] : [];
  mine.push(...mobility.targets.filter((t) => t.mode === "relocate_own_visa").map((t) => t.country));
  let known = 0;
  for (const segment of location.split(/[;|/•]|\bor\b/i)) {
    const tokens = segment.replace(NOT_A_PLACE, " ").split(/[,()–—-]/).map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (tokens.length === 0) continue; // a bare "Remote" beside a place adds nothing
    let elsewhere = false;
    for (const token of tokens) {
      const region = token.toLowerCase();
      if (REGIONS.includes(region)) {
        if (mine.some((c) => regionCovers(region, c))) return false;
        elsewhere = true;
        continue;
      }
      const code = US_STATES.has(token) ? "US" : countryCodeFor(token.replace(/^in\s+/i, ""));
      if (code && mine.includes(code)) return false;
      if (code) elsewhere = true;
    }
    if (!elsewhere) return false;
    known += 1;
  }
  return known > 0;
}

/* ---------- Your order of preference ---------- */

/** Where a job would have you work, in your order of preference: home country, remote from home, then moving abroad. */
export type Place = "home" | "remote" | "abroad" | "unknown";
export const PLACES: Place[] = ["home", "remote", "abroad", "unknown"];

export function placeOf(job: { workMode: WorkMode | null; location: string }, homeCountry?: string): Place {
  if (job.workMode === "home") return "home";
  if (job.workMode === "remote_from_home") return "remote";
  if (job.workMode) return "abroad";
  if (homeCountry && inHome(job.location, homeCountry)) return "home";
  return "unknown";
}

function inHome(location: string, homeCountry: string): boolean {
  if (homeCountry === "IN") {
    const p = indiaPlaces(location);
    return p.country || p.groups.length > 0;
  }
  const text = plain(location);
  return (COUNTRY_INFO[homeCountry]?.places ?? []).some((p) => mentions(text, p));
}

/** The same order for a job no model has read yet, from its location text alone. 0 = home, 1 = remote, 2 = not stated, 3 = abroad. */
export function placeGuess(location: string, homeCountry?: string): number {
  if (homeCountry && inHome(location, homeCountry)) return 0;
  if (/remote|work from home|\bwfh\b|anywhere/i.test(location)) return 1;
  return location.trim() ? 3 : 2;
}
