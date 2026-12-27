import { countryName, type WorkMode } from "./mobility";
import type { Profile } from "./types";
import { makeFlag, type ClaimFlag } from "./claims";
import type { Answer, TailoredCv } from "./tailor";

/**
 * How a CV is expected to look in each destination: spelling, date style, length, a
 * work-rights line and a languages section. Tailoring follows the instructions, the CV renderer
 * applies the formatting, and a free check warns about spelling and missing sections.
 *
 * Personal details that some countries expect and others forbid (photo, date of birth, marital
 * status, nationality, religion) never appear: the profile has no fields for them. That is the
 * safe choice for every target country.
 *
 * Sources are career guides and university career services, not law; they agree on length, the
 * no-photo rule for AU/SG/IE and British spelling, and disagree on stating visa status on the CV.
 * That's why the work-rights line can be changed or hidden per country in the profile.
 */

export interface CvConvention {
  /** Country code, or "intl" for remote and home-country jobs. */
  key: string;
  label: string;
  /** null = keep the wording of the achievements bank. */
  spelling: "british" | "american" | null;
  /** "Apr 2023" or "04/2023". */
  dateStyle: "month-year" | "numeric";
  /** Target length in A4 pages. */
  maxPages: number;
  /** Add a "Work rights" line under the contact details for relocation roles. */
  workRightsLine: boolean;
  /** Employers there expect languages with a level (CEFR A1–C2 or "native"). */
  expectsLanguages: boolean;
  /** Extra instructions for tailoring. */
  notes: string[];
}

const NO_PERSONAL = "Never mention age, date of birth, marital status, family, religion, nationality or a photo in the cover note or answers, unless a form question asks for one.";

export const CONVENTIONS: Record<string, CvConvention> = {
  AU: {
    key: "AU", label: "Australia", spelling: "british", dateStyle: "month-year", maxPages: 3, workRightsLine: true, expectsLanguages: false,
    notes: ["Australian employers read 2–3 page CVs; keep bullets concrete and results-led.", NO_PERSONAL],
  },
  SG: {
    key: "SG", label: "Singapore", spelling: "british", dateStyle: "month-year", maxPages: 2, workRightsLine: true, expectsLanguages: false,
    notes: ["Singapore's fair-employment guidelines discourage personal details on CVs; keep the CV to skills and results.", NO_PERSONAL],
  },
  NL: {
    key: "NL", label: "Netherlands", spelling: "british", dateStyle: "month-year", maxPages: 2, workRightsLine: true, expectsLanguages: true,
    notes: ["Dutch employers prefer a direct, factual tone and a CV of about two pages.", NO_PERSONAL],
  },
  IE: {
    key: "IE", label: "Ireland", spelling: "british", dateStyle: "month-year", maxPages: 2, workRightsLine: true, expectsLanguages: false,
    notes: ["Irish CVs follow UK conventions: about two pages, no photo.", NO_PERSONAL],
  },
  DE: {
    key: "DE", label: "Germany", spelling: "british", dateStyle: "numeric", maxPages: 2, workRightsLine: true, expectsLanguages: true,
    notes: [
      "International companies in Germany accept an English CV; German employers expect a clear, complete, reverse-chronological record.",
      "If the job asks for German, don't claim a level the candidate's profile doesn't state.",
      NO_PERSONAL,
    ],
  },
  GB: {
    key: "GB", label: "United Kingdom", spelling: "british", dateStyle: "month-year", maxPages: 2, workRightsLine: true, expectsLanguages: false,
    notes: [NO_PERSONAL],
  },
  US: {
    key: "US", label: "United States", spelling: "american", dateStyle: "month-year", maxPages: 2, workRightsLine: true, expectsLanguages: false,
    notes: [NO_PERSONAL],
  },
  // Home-country jobs for a candidate based in India. Conservative: spelling is left to the candidate's own
  // wording (British-leaning but not required), and no work-rights line is shown because none is needed.
  IN: {
    key: "IN", label: "India", spelling: null, dateStyle: "month-year", maxPages: 2, workRightsLine: false, expectsLanguages: false,
    notes: [
      NO_PERSONAL,
      "Indian product and tech employers read a one to two page CV: lead with scope, ownership and measurable results.",
      "Never add a photo, date of birth, marital status, father's name, religion, caste, passport number or home address. Only city and country go in the contact line.",
      "Do not write current or expected CTC, notice period or reasons for leaving into the CV, cover note or outreach message; those belong in the form answers, and only from the candidate's standard answers. (If the candidate chose to show their notice period, the app adds it to the contact line itself.)",
      "Indian recruiters shortlist on title match, tenure, scale and two or three numbers: make the impact lines and each role's first bullet carry them.",
      "Keep the spelling and number style of the candidate's sources (lakh, crore, INR); never convert currencies or restate figures.",
    ],
  },
  intl: {
    key: "intl", label: "International (remote or home)", spelling: null, dateStyle: "month-year", maxPages: 2, workRightsLine: false, expectsLanguages: false,
    notes: [NO_PERSONAL],
  },
};

/** The convention for where the job would put you. Remote jobs and home-country jobs use the international default, except at home in India. */
export function conventionFor(country: string | null, mode: WorkMode | null): CvConvention {
  if (mode === "relocate_sponsored" || mode === "relocate_own_visa") return CONVENTIONS[country ?? ""] ?? CONVENTIONS.intl;
  if (mode === "home") return country === "IN" ? CONVENTIONS.IN : CONVENTIONS.intl;
  if (mode === "remote_from_home") return CONVENTIONS.intl;
  return CONVENTIONS[country ?? ""] ?? CONVENTIONS.intl;
}

/** The usual sponsored permit for a senior hire, named on the CV so recruiters know what's involved. */
const PERMIT: Record<string, string> = {
  SG: "an Employment Pass",
  AU: "a Skills in Demand (subclass 482) visa",
  NL: "a highly skilled migrant permit",
  IE: "a Critical Skills Employment Permit",
  DE: "an EU Blue Card",
  GB: "a Skilled Worker visa",
  US: "an H-1B visa",
};

/**
 * The "Work rights" line for relocation roles, built from your own mobility settings.
 * answersByCountry[<code>].cv_work_rights overrides it; an empty string hides it.
 */
export function workRightsLine(profile: Profile, country: string | null, mode: WorkMode | null): string | null {
  if (!country || (mode !== "relocate_sponsored" && mode !== "relocate_own_visa")) return null;
  const override = profile.mobility?.answersByCountry[country]?.cv_work_rights;
  if (override !== undefined) return override.trim() || null;
  if (!conventionFor(country, mode).workRightsLine) return null;
  if (mode === "relocate_own_visa") return `Full right to work in ${countryName(country)}`;
  return `Relocating to ${countryName(country)}; requires sponsorship for ${PERMIT[country] ?? "a work visa"}`;
}

/** Instructions for the tailoring prompt. */
export function conventionPrompt(c: CvConvention): string[] {
  const spelling =
    c.spelling === "british"
      ? "Use British spelling (organisation, optimise, analyse, programme for initiatives, behaviour)."
      : c.spelling === "american"
        ? "Use American spelling (organization, optimize, analyze, program, behavior)."
        : "Keep the spelling used in the candidate's sources.";
  return [
    `## CV conventions for ${c.label}`,
    spelling,
    `Fit the CV in ${c.maxPages} A4 pages. Each role's bullet cap is listed with the role (most recent 5, the one before 3, roles that ended over eight years ago 2); fewer is fine.`,
    ...c.notes,
    "",
  ];
}

/**
 * Roughly how many bullets fit in the page budget. Tailoring is held to per-role caps (see
 * roleBulletCap in tracks.ts); this is only the length warning for drafts that predate them.
 */
export const bulletBudget = (c: CvConvention) => c.maxPages * 10;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2023-04" → "Apr 2023" or "04/2023"; null → "Present". */
export function formatCvDate(d: string | null, style: CvConvention["dateStyle"] = "month-year"): string {
  if (!d) return "Present";
  const [y, m] = d.split("-");
  if (!m) return y;
  return style === "numeric" ? `${m.padStart(2, "0")}/${y}` : `${MONTHS.at(Number(m) - 1) ?? ""} ${y}`.trim();
}

/* ---------- Spelling check ---------- */

/** American → British pairs that show up in PM CVs. Checked as whole words, case-insensitively. */
const US_TO_UK: [string, string][] = [
  ["organization", "organisation"], ["organizations", "organisations"], ["organizational", "organisational"],
  ["optimize", "optimise"], ["optimized", "optimised"], ["optimizing", "optimising"], ["optimization", "optimisation"],
  ["prioritize", "prioritise"], ["prioritized", "prioritised"], ["prioritizing", "prioritising"], ["prioritization", "prioritisation"],
  ["analyze", "analyse"], ["analyzed", "analysed"], ["analyzing", "analysing"],
  ["standardize", "standardise"], ["standardized", "standardised"], ["standardization", "standardisation"],
  ["utilize", "utilise"], ["utilized", "utilised"], ["utilization", "utilisation"],
  ["recognize", "recognise"], ["recognized", "recognised"],
  ["customize", "customise"], ["customized", "customised"],
  ["monetize", "monetise"], ["monetization", "monetisation"],
  ["digitize", "digitise"], ["digitization", "digitisation"],
  ["behavior", "behaviour"], ["behaviors", "behaviours"], ["behavioral", "behavioural"],
  ["color", "colour"], ["favor", "favour"], ["labor", "labour"], ["center", "centre"], ["centers", "centres"],
  ["catalog", "catalogue"], ["modeling", "modelling"], ["labeled", "labelled"], ["labeling", "labelling"],
  ["traveled", "travelled"], ["canceled", "cancelled"], ["enrollment", "enrolment"], ["fulfill", "fulfil"],
  ["defense", "defence"],
];

/** Words in the text spelled the other way from the convention, as "found → expected". */
export function spellingMismatches(text: string, spelling: CvConvention["spelling"]): string[] {
  if (!spelling) return [];
  const pairs = spelling === "british" ? US_TO_UK : US_TO_UK.map(([us, uk]) => [uk, us] as [string, string]);
  const found = new Set<string>();
  for (const [wrong, right] of pairs) {
    // Words whose spelling depends on meaning ("program", "license") are left out of the list.
    if (new RegExp(`\\b${wrong}\\b`, "i").test(text)) found.add(`${wrong} → ${right}`);
  }
  return [...found];
}

/**
 * Free warnings for one destination's conventions: spelling the other way, more bullets than the
 * page budget, and no languages section where employers expect one. Warnings never block approval.
 */
export function conventionFlags(profile: Profile, cv: TailoredCv, answers: Answer[], coverNote: string, c: CvConvention): ClaimFlag[] {
  const flags: ClaimFlag[] = [];
  const texts: [string, string][] = [
    ["headline", cv.headline],
    ["summary", cv.summary],
    ...(cv.impact ?? []).map((b, i) => [`impact:${i}`, b.text] as [string, string]),
    ...(cv.outreach ? [["outreach", cv.outreach.message] as [string, string]] : []),
    ...cv.roles.flatMap((r) => r.bullets.map((b, i) => [`bullet:${r.roleId}:${i}`, b.text] as [string, string])),
    ["cover", coverNote],
    ...answers.map((a, i) => [`answer:${i}`, a.answer] as [string, string]),
  ];
  for (const [target, text] of texts) {
    const words = spellingMismatches(text, c.spelling);
    if (words.length) flags.push(makeFlag(target, "warning", `${c.label} uses ${c.spelling} spelling: ${words.join(", ")}`, "rule"));
  }
  const bullets = cv.roles.reduce((n, r) => n + r.bullets.length, 0);
  if (bullets > bulletBudget(c)) {
    flags.push(makeFlag("cv", "warning", `${bullets} bullets is likely more than ${c.maxPages} pages, the usual length in ${c.label}; cut older or weaker ones`, "rule"));
  }
  if (c.expectsLanguages && !(profile.languages?.length)) {
    flags.push(makeFlag("cv", "warning", `Employers in ${c.label} expect a Languages section with levels (e.g. English C2, German A2): add "languages" to your profile`, "rule"));
  }
  return flags;
}
