/**
 * Indian-hiring helpers: the standard answers Indian forms keep asking, and the profile
 * details the scorer needs to judge Indian postings (CTC, notice period, experience).
 *
 * The browser extension fills a form field by comparing its label with each answer's key
 * (underscores become spaces; see extension/lib/filler.js). So every key here is a short
 * phrase that appears inside the way forms word the question: "current ctc" is found in
 * "Current CTC (Fixed + Variable)", "What is your current CTC?" and "Current CTC in LPA".
 */

import { countryCodeFor } from "./mobility";
import type { Profile } from "./types";
import type { Answer } from "./tailor";

export interface AnswerKey {
  key: string;
  label: string;
  hint: string;
  /** Short example shown as the input placeholder. Never saved. */
  example?: string;
}

/**
 * Order matters. When two keys match a question equally well the earlier one wins, so the more
 * specific key ("notice period negotiable") sits before the general one ("notice period").
 */
export const INDIA_ANSWER_KEYS: AnswerKey[] = [
  { key: "current_ctc", label: "Current CTC", hint: "Fixed plus variable, per year, in your own words. Forms ask for this in LPA. You type it; nothing is guessed.", example: "24 LPA (21 fixed + 3 variable)" },
  { key: "expected_ctc", label: "Expected CTC", hint: "What you would like to be offered, per year. Leave empty if you would rather say it on a call.", example: "32 LPA, negotiable" },
  { key: "notice_period_negotiable", label: "Is your notice period negotiable?", hint: "Say whether it can be shortened or bought out, and any limit.", example: "Yes, can be reduced to 30 days; buyout possible" },
  { key: "notice_period", label: "Notice period (in days)", hint: "What your contract says today. If you are unemployed or already serving, say so.", example: "60 days" },
  { key: "last_working_day", label: "Last working day (if serving notice)", hint: "Only if you have resigned. Leave empty otherwise.", example: "31 Jan 2027" },
  { key: "total_years_of_experience", label: "Total years of experience", hint: "All professional experience, in years.", example: "9 years" },
  { key: "relevant_years_of_experience", label: "Relevant years of experience", hint: "Years in the kind of role you are applying for (for example product management).", example: "7 years" },
  { key: "willing_to_relocate", label: "Willing to relocate within India?", hint: "Which cities, and whether you need relocation support.", example: "Yes, to Bengaluru or Hyderabad" },
  { key: "preferred_location", label: "Preferred locations", hint: "Cities you would take a job in, most preferred first.", example: "Bengaluru, Pune, Mumbai" },
  { key: "reason_for_change", label: "Reason for change", hint: "A short, honest line for \"why are you looking to leave\".", example: "Looking for a larger scope owning an AI product end to end" },
  { key: "highest_qualification", label: "Highest qualification", hint: "Degree, institute and year.", example: "B.Tech, IIT Bombay, 2015" },
];

/** Answers every market needs. Shown after the India ones when home is India, and first otherwise. */
export const GENERAL_ANSWER_KEYS: AnswerKey[] = [
  { key: "work_authorization", label: "Work authorization", hint: "Where you can work without a visa, e.g. “Authorized to work in India; would need sponsorship elsewhere.”" },
  { key: "sponsorship", label: "Visa sponsorship", hint: "Whether you need it, e.g. “No sponsorship needed for roles in India.”" },
  // "notice_period" is an India key above; kept out of this list so it is not shown twice.
  { key: "salary_expectation", label: "Salary expectation", hint: "For forms that do not say CTC. Your figure or how you prefer to answer." },
  { key: "relocation", label: "Relocation", hint: "e.g. “Open to relocating within India.”" },
  { key: "remote_preference", label: "Remote preference", hint: "e.g. “Remote or hybrid.”" },
];

/**
 * Other ways forms word each answer's question. The single source of truth: extensionQueue sends these
 * with the answers and the extension's filler matches a label against them (extension/lib/filler.js).
 *
 * Add a phrase only if it can mean this answer and nothing else. The filler requires the label to be the
 * phrase plus filler words ("what is your ...", "in LPA"), a direct match to another answer always wins,
 * and vague labels ("Salary", "CTC", "Experience") are never matched. Amounts are not converted.
 */
export const ANSWER_ALIASES: Record<string, string[]> = {
  current_ctc: ["current salary", "current annual salary", "current gross salary", "current compensation", "current annual compensation", "current package", "current annual package", "current remuneration", "present ctc", "present salary", "present compensation", "last drawn salary", "last drawn ctc"],
  expected_ctc: ["expected salary", "expected annual salary", "expected compensation", "expected annual compensation", "expected package", "expected remuneration", "salary expectation", "salary expectations", "ctc expectation", "ctc expectations", "desired salary", "desired ctc", "desired compensation"],
  salary_expectation: ["expected salary", "expected annual salary", "expected compensation", "desired salary", "desired compensation"],
  notice_period: ["how soon can you join", "how soon can you start", "how early can you join", "when can you join", "when can you start", "joining time", "time to join", "availability to join", "available to join", "joining period"],
  notice_period_negotiable: ["notice period buyout", "notice buyout", "notice period negotiability"],
  last_working_day: ["last working date", "lwd"],
  total_years_of_experience: ["years of experience", "total experience", "overall experience", "total work experience", "total professional experience", "total years of work experience", "years of total experience"],
  relevant_years_of_experience: ["relevant experience", "relevant work experience", "relevant years"],
  willing_to_relocate: ["open to relocation", "open to relocating", "ready to relocate", "willing to relocate"],
  preferred_location: ["preferred city", "preferred cities", "preferred work location", "preferred job location", "preferred locations"],
  reason_for_change: ["reason for leaving", "reason for job change", "why are you looking for a change", "why are you looking for a job change", "why are you leaving"],
  highest_qualification: ["highest education", "highest degree", "educational qualification", "qualification", "education level"],
  work_authorization: ["authorized to work", "authorised to work", "eligible to work", "right to work", "legal right to work"],
  sponsorship: ["require sponsorship", "need sponsorship", "require visa sponsorship", "need visa sponsorship"],
};

export const SENT_ONLY_ON_APPROVAL =
  "These are only sent on applications you approve. Nothing here is guessed or filled in from your CV; leave a field empty to answer it yourself each time.";

/** The home country: the one set under "Where you can work", else read from the contact location ("Pune, India"). */
export function homeCountryOf(profile: { mobility?: { homeCountry: string }; contact: { location: string } }): string {
  const set = profile.mobility?.homeCountry;
  if (set) return set.toUpperCase();
  for (const part of profile.contact.location.split(",").reverse()) {
    const code = countryCodeFor(part);
    if (code) return code;
  }
  return "";
}

export const isIndia = (homeCountry: string | null | undefined) => (homeCountry ?? "").toUpperCase() === "IN";

/** The keys to show, in order: India's first when home is India. */
export function answerKeysFor(homeCountry: string | null | undefined): AnswerKey[] {
  return isIndia(homeCountry) ? [...INDIA_ANSWER_KEYS, ...GENERAL_ANSWER_KEYS] : [...GENERAL_ANSWER_KEYS.slice(0, 2), { key: "notice_period", label: "Notice period", hint: "e.g. “60 days”" }, ...GENERAL_ANSWER_KEYS.slice(2)];
}

/**
 * Standard answers in the order that makes the form filler's tie-break pick the more specific
 * key (see INDIA_ANSWER_KEYS), then everything else as it was. Values are never changed.
 */
export function orderAnswers(answers: Record<string, string>): Record<string, string> {
  const order = [...INDIA_ANSWER_KEYS, ...GENERAL_ANSWER_KEYS].map((k) => k.key);
  const out: Record<string, string> = {};
  for (const k of order) if (k in answers) out[k] = answers[k];
  for (const [k, v] of Object.entries(answers)) if (!(k in out)) out[k] = v;
  return out;
}

/* ---------- Answer settings: reason-for-change variants and expected CTC ---------- */

/**
 * Your reason-for-change answer for an application on this CV track: the variant tied to the track,
 * else an untied variant, else standardAnswers.reason_for_change. Null when there is none.
 */
export function reasonForChangeFor(profile: Pick<Profile, "answerSettings" | "standardAnswers">, trackId: string | null): string | null {
  const variants = profile.answerSettings?.reasonForChange ?? [];
  const tied = trackId ? variants.find((v) => v.trackId === trackId && v.text.trim()) : undefined;
  const untied = variants.find((v) => !v.trackId && v.text.trim());
  return (tied ?? untied)?.text.trim() || profile.standardAnswers.reason_for_change?.trim() || null;
}

/** A copy of the profile whose reason_for_change standard answer is the one for this track. */
export function withTrackAnswers<P extends Pick<Profile, "answerSettings" | "standardAnswers">>(profile: P, trackId: string | null): P {
  const reason = reasonForChangeFor(profile, trackId);
  if (!reason || reason === profile.standardAnswers.reason_for_change) return profile;
  return { ...profile, standardAnswers: { ...profile.standardAnswers, reason_for_change: reason } };
}

/** Standard-answer keys that state what you want to be paid. */
export const EXPECTED_PAY_KEYS = ["expected_ctc", "salary_expectation"];

const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

/** Whether a form question asks what you expect to be paid ("Expected CTC (in LPA)", "Salary expectations"). */
export function isExpectedPayQuestion(label: string): boolean {
  const l = words(label);
  const phrases = ["expected ctc", ...EXPECTED_PAY_KEYS.flatMap((k) => ANSWER_ALIASES[k] ?? [])];
  return phrases.some((p) => l.includes(words(p)));
}

/**
 * With "only fill expected CTC when the question is required" on, answers to optional expected-pay
 * questions are left empty for you. Required ones keep their answer.
 */
export function applyAnswerSettings(profile: Pick<Profile, "answerSettings">, answers: Answer[]): Answer[] {
  if (!profile.answerSettings?.expectedCtcOnlyWhenRequired) return answers;
  return answers.map((a) => (!a.required && a.answer.trim() && isExpectedPayQuestion(a.question) ? { ...a, answer: "", sourceIds: [] } : a));
}

/**
 * The standard answers the extension may fill by label. It can't tell whether a field is required, so
 * with the setting on, an expected-pay answer that states a figure is held back: a required field then
 * comes back as "needs input" and is answered on that application, where required-ness is known.
 */
export function fillableStandardAnswers(profile: Pick<Profile, "answerSettings">, answers: Record<string, string>): Record<string, string> {
  if (!profile.answerSettings?.expectedCtcOnlyWhenRequired) return answers;
  return Object.fromEntries(Object.entries(answers).filter(([k, v]) => !(EXPECTED_PAY_KEYS.includes(k) && /\d/.test(v))));
}
