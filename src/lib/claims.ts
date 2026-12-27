import { createHash } from "node:crypto";
import { z } from "zod";
import type { JsonModel } from "./engines/claude-code";
import { fencePosting, UNTRUSTED_POSTING_RULE } from "./engines/prompt";
import { oneLine } from "./text";
import type { Profile } from "./types";
import type { Answer, TailoredBullet, TailoredCv } from "./tailor";
import { allowedTitles } from "./tracks";

export interface ClaimFlag {
  id: string;
  /**
   * What the flag is about: "bullet:<roleId>:<index>", "impact:<index>", "title:<roleId>", "answer:<index>",
   * "summary", "headline", "cover", "outreach", "outreach-followup", "skill:<name>".
   */
  target: string;
  severity: "error" | "warning";
  message: string;
  source: "rule" | "claude";
}

export const makeFlag = (target: string, severity: ClaimFlag["severity"], message: string, source: ClaimFlag["source"]): ClaimFlag => ({
  id: createHash("sha1").update(`${target}|${message}`).digest("hex").slice(0, 10),
  target,
  severity,
  message,
  source,
});
const flag = makeFlag;

/** Numbers as written ("30%", "1.2M", "$4", "12") normalised for comparison. */
export function numbersIn(text: string): string[] {
  const found = text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  return [...new Set(found.map((n) => n.replace(/,/g, "")))];
}

function sourceText(profile: Profile, ids: string[]): string {
  const parts: string[] = [];
  for (const id of ids) {
    const a = profile.achievements.find((x) => x.id === id);
    if (a) parts.push(a.text, a.metric ?? "");
    if (id.startsWith("standard:")) parts.push(profile.standardAnswers[id.slice(9)] ?? "");
    if (id.startsWith("profile:")) parts.push(JSON.stringify(profile));
  }
  return parts.join(" ");
}

function allProfileText(profile: Profile): string {
  return JSON.stringify(profile);
}

function knownSource(profile: Profile, id: string): boolean {
  if (id.startsWith("standard:")) return id.slice(9) in profile.standardAnswers;
  if (id.startsWith("profile:")) return true;
  return profile.achievements.some((a) => a.id === id);
}

const PRONOUN = /(?<![\w\-/.@&'\u2019])(I(?:['\u2019](?:ve|m|d|ll))?|(?:[Mm]y|[Mm]e|[Ww]e(?:['\u2019](?:ve|re|d|ll))?|[Oo]ur|[Uu]s))(?![\w\-/@&])/g;
/** A word before a bare "I" that makes it a numeral or name ("Phase I", "Series I"), not the pronoun. */
const NUMERAL_BEFORE = /\b(?:phase|series|type|class|level|tier|part|stage|grade|chapter|round|tranche|fund|volume|vol|version|category|schedule|annex|appendix|section|form|title|war|world|step|module|unit|group|division|generation|gen)\s+$/i;

/**
 * First-person pronouns written as whole words (I, I've, I'm, my, me, we, our, us). Skips "US" in capitals
 * (the country), "I" after a word that makes it a numeral (Phase I, Series I), and anything glued to
 * a hyphen, slash, dot or ampersand (I/O, Me&Co, us-east). Returns each distinct hit as written.
 */
export function firstPersonWords(text: string): string[] {
  const hits: string[] = [];
  for (const m of text.matchAll(PRONOUN)) {
    const word = m[1];
    if (word === "I" && NUMERAL_BEFORE.test(text.slice(0, m.index))) continue;
    hits.push(word);
  }
  return [...new Set(hits)];
}

const STOP = new Set("a an the of for to by in on at with and or as is was were from into using via that this its their up".split(" "));
const stem = (w: string) => w.replace(/(?:ing|ed|es|s)$/, "");
const contentWords = (t: string) =>
  new Set(t.toLowerCase().replace(/(\d),(\d)/g, "$1$2").split(/[^a-z0-9.%]+/).filter((w) => w && !STOP.has(w)).map(stem));

/**
 * Whether two lines say the same fact in nearly the same words: they carry exactly the same set of
 * numbers and at least 60% of their content words (Jaccard) overlap.
 */
export function nearDuplicate(a: string, b: string): boolean {
  const na = numbersIn(a).sort().join("|");
  const nb = numbersIn(b).sort().join("|");
  if (!na || na !== nb) return false;
  const wa = contentWords(a);
  const wb = contentWords(b);
  const shared = [...wa].filter((w) => wb.has(w)).length;
  return shared / (wa.size + wb.size - shared) >= 0.6;
}

/**
 * Free, deterministic checks: every bullet cites real achievements, no number appears that
 * isn't in its sources, required questions have answers. Errors block approval at Gate 2.
 */
export function ruleCheck(
  profile: Profile, cv: TailoredCv, answers: Answer[], coverNote: string, posting = "",
): ClaimFlag[] {
  const flags: ClaimFlag[] = [];
  const profileNumbers = new Set(numbersIn(allProfileText(profile)));
  const roleIds = new Set(profile.roles.map((r) => r.id));

  /** A cited line: it must cite known achievements, and every number in it must be in them. */
  const citedLine = (target: string, b: TailoredBullet): boolean => {
    if (b.achievementIds.length === 0) {
      flags.push(flag(target, "error", "No source achievement cited", "rule"));
      return false;
    }
    const unknown = b.achievementIds.filter((id) => !knownSource(profile, id));
    if (unknown.length) flags.push(flag(target, "error", `Cites unknown achievement ${unknown.join(", ")}`, "rule"));
    const allowed = new Set(numbersIn(sourceText(profile, b.achievementIds)));
    for (const n of numbersIn(b.text)) {
      if (!allowed.has(n)) flags.push(flag(target, "error", `"${n}" isn't in the cited achievement`, "rule"));
    }
    return true;
  };

  (cv.impact ?? []).forEach((b, i) => {
    const target = `impact:${i}`;
    if (i >= 3) flags.push(flag(target, "error", "Selected impact holds at most three lines", "rule"));
    if (!citedLine(target, b)) return;
    const noMetric = b.achievementIds.filter((id) => profile.achievements.some((a) => a.id === id && !a.metric?.trim()));
    if (noMetric.length) flags.push(flag(target, "error", `Selected impact must come from achievements with a metric; ${noMetric.join(", ")} has none`, "rule"));
  });

  /** CV text is written without first person; the cover note, outreach and answers are not checked. */
  const firstPerson = (target: string, text: string) => {
    const words = firstPersonWords(text);
    if (words.length) {
      flags.push(flag(target, "error", `First person (${words.map((w) => `"${w}"`).join(", ")}): CVs are written without I, my, we or our. Rewrite it as an action, e.g. "Shipped a tool adopted by 40 customers"`, "rule"));
    }
  };
  firstPerson("headline", cv.headline);
  firstPerson("summary", cv.summary);
  (cv.impact ?? []).forEach((b, i) => firstPerson(`impact:${i}`, b.text));

  cv.roles.forEach((role) => {
    if (!roleIds.has(role.roleId)) flags.push(flag(`role:${role.roleId}`, "error", `Unknown role "${role.roleId}"`, "rule"));
    const real = profile.roles.find((r) => r.id === role.roleId);
    if (real && role.title !== undefined && !allowedTitles(real).includes(role.title)) {
      flags.push(flag(`title:${role.roleId}`, "error", `"${role.title}" is neither your company title nor your market title; the CV will show "${real.title}"`, "rule"));
    }
    role.bullets.forEach((b, i) => {
      const target = `bullet:${role.roleId}:${i}`;
      firstPerson(target, b.text);
      const twin = (cv.impact ?? []).findIndex((l) => l.achievementIds.some((id) => b.achievementIds.includes(id)) && nearDuplicate(l.text, b.text));
      if (twin >= 0) {
        flags.push(flag(target, "warning", `Repeats Selected impact line ${twin + 1} almost word for word. Say how it was done or its scope instead, or drop the number's wording`, "rule"));
      }
      if (!citedLine(target, b)) return;
      const otherRole = b.achievementIds
        .map((id) => profile.achievements.find((a) => a.id === id))
        .filter((a) => a?.roleId && a.roleId !== role.roleId);
      if (otherRole.length) flags.push(flag(target, "warning", "Cites an achievement from a different role", "rule"));
    });
  });

  if (cv.outreach) {
    // The observation may quote the posting; the result must come from the cited achievements.
    const allowed = new Set([...numbersIn(sourceText(profile, cv.outreach.achievementIds)), ...numbersIn(posting)]);
    for (const [target, text] of [["outreach", cv.outreach.message], ["outreach-followup", cv.outreach.followUp]] as const) {
      for (const n of numbersIn(text)) {
        if (!allowed.has(n)) flags.push(flag(target, "error", `"${n}" isn't in the cited achievement or the posting`, "rule"));
      }
    }
    const unknown = cv.outreach.achievementIds.filter((id) => !knownSource(profile, id));
    if (unknown.length) flags.push(flag("outreach", "error", `Cites unknown achievement ${unknown.join(", ")}`, "rule"));
    if (cv.outreach.message.trim() && cv.outreach.achievementIds.length === 0) {
      flags.push(flag("outreach", "warning", "Doesn't cite the achievement its result comes from", "rule"));
    }
  }

  const summaryWords = cv.summary.trim().split(/\s+/).filter(Boolean).length;
  if (summaryWords > 35) flags.push(flag("summary", "warning", `${summaryWords} words: recruiters skip prose here; one line of positioning reads better`, "rule"));

  for (const [target, text] of [["headline", cv.headline], ["summary", cv.summary]] as const) {
    for (const n of numbersIn(text)) {
      if (!profileNumbers.has(n)) flags.push(flag(target, "warning", `"${n}" doesn't appear anywhere in your profile`, "rule"));
    }
  }
  for (const n of numbersIn(coverNote)) {
    if (!profileNumbers.has(n)) flags.push(flag("cover", "warning", `"${n}" doesn't appear anywhere in your profile`, "rule"));
  }

  const skills = new Set(profile.skills.map((s) => s.toLowerCase()));
  for (const s of cv.skills) {
    if (!skills.has(s.toLowerCase())) flags.push(flag(`skill:${s}`, "warning", `"${s}" isn't in your skills list`, "rule"));
  }

  answers.forEach((a, i) => {
    const target = `answer:${i}`;
    if (!a.answer.trim()) {
      if (a.required) flags.push(flag(target, "error", "Required question needs your answer", "rule"));
      return;
    }
    const unknown = a.sourceIds.filter((id) => !knownSource(profile, id));
    if (unknown.length) flags.push(flag(target, "warning", `Cites unknown source ${unknown.join(", ")}`, "rule"));
    for (const n of numbersIn(a.answer)) {
      if (!profileNumbers.has(n)) flags.push(flag(target, "error", `"${n}" doesn't appear anywhere in your profile`, "rule"));
    }
  });
  return flags;
}

const CHECK_JSON_SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, supported: { type: "boolean" }, issue: { type: "string" } },
        required: ["id", "supported", "issue"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
} as const;

const CheckSchema = z.object({ results: z.array(z.object({ id: z.string(), supported: z.boolean(), issue: z.string() })) });

export const CHECK_SYSTEM = [
  "You are a strict fact checker for job applications.",
  "For each claim, decide whether its sources fully support it. A claim is unsupported if it adds or inflates any fact:",
  "a number, scope, seniority, ownership (\"led\" vs \"contributed\"), tool, team size, customer or outcome not stated in the sources.",
  "Rephrasing and shortening are fine. For unsupported claims, name the exact unsupported part in under 20 words.",
  UNTRUSTED_POSTING_RULE,
  "Return one result for every claim ID given. Reply with JSON only, matching the schema; use an empty issue for supported claims.",
].join(" ");

function wholeBank(profile: Profile): string {
  const hm = profile.mobility?.homeMarket;
  return [
    ...profile.roles.map((r) => `${r.title}${r.marketTitle ? ` (market title: ${r.marketTitle})` : ""} at ${r.company} (${r.start} to ${r.end ?? "present"})`),
    ...(hm?.totalExperienceYears !== undefined ? [`${hm.totalExperienceYears} years of total experience`] : []),
    ...(hm?.relevantExperienceYears !== undefined ? [`${hm.relevantExperienceYears} years of ${hm.relevantExperienceLabel || "relevant"} experience`] : []),
    ...profile.achievements.map((a) => `${a.text}${a.metric ? ` (${a.metric})` : ""}`),
    `Skills: ${profile.skills.join(", ")}`,
    ...profile.education.map((e) => `${e.degree}, ${e.school}`),
    // The candidate's own statements: where they live, how they describe themselves, their standard answers.
    `Location: ${profile.contact.location}`,
    `Own headline and summary: ${profile.headline}. ${profile.summary}`,
    ...Object.entries(profile.standardAnswers).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`),
  ].join("; ");
}

/**
 * Claude reads each bullet, impact line and answer next to its cited sources; the headline, summary and
 * cover note against the whole achievements bank; and the outreach message against the bank plus the
 * posting (for what it says about the employer). It flags anything the sources don't support.
 */
export async function claudeCheck(
  model: JsonModel,
  profile: Profile,
  cv: TailoredCv,
  answers: Answer[],
  modelName = process.env.CLAUDE_CHECK_MODEL ?? "sonnet",
  coverNote = "",
  posting = "",
): Promise<ClaimFlag[]> {
  const items: { id: string; claim: string; sources: string }[] = [];
  const bank = wholeBank(profile);
  if (cv.headline.trim()) items.push({ id: "headline", claim: cv.headline, sources: bank });
  if (cv.summary.trim()) items.push({ id: "summary", claim: cv.summary, sources: bank });
  const postingNote = posting.trim() ? " The job posting at the top supports statements about the employer or role only." : "";
  if (coverNote.trim()) items.push({ id: "cover", claim: coverNote, sources: `${bank}.${postingNote}` });
  (cv.impact ?? []).forEach((b, i) => items.push({ id: `impact:${i}`, claim: b.text, sources: sourceText(profile, b.achievementIds) || "(none)" }));
  if (cv.outreach) {
    // Statements about the employer are checked against the posting; anything about the candidate against the bank.
    const sources = `Candidate facts: ${sourceText(profile, cv.outreach.achievementIds) || "(none cited)"}. Whole bank: ${bank}.${postingNote}`;
    if (cv.outreach.message.trim()) items.push({ id: "outreach", claim: cv.outreach.message, sources });
    if (cv.outreach.followUp.trim()) items.push({ id: "outreach-followup", claim: cv.outreach.followUp, sources });
  }
  cv.roles.forEach((role) =>
    role.bullets.forEach((b, i) =>
      items.push({ id: `bullet:${role.roleId}:${i}`, claim: b.text, sources: sourceText(profile, b.achievementIds) || "(none)" }),
    ),
  );
  answers.forEach((a, i) => {
    if (a.answer.trim()) items.push({ id: `answer:${i}`, claim: `Q: ${oneLine(a.question)}\nA: ${a.answer}`, sources: sourceText(profile, a.sourceIds) || "(none)" });
  });
  if (items.length === 0) return [];

  const claims = items.map((it) => `### ${it.id}\nClaim: ${it.claim}\nSources: ${it.sources}`).join("\n\n");
  const prompt = posting.trim() ? `${fencePosting(posting, 2500)}\n\n${claims}` : claims;
  const raw = await model.runJson({ system: CHECK_SYSTEM, prompt, schema: CHECK_JSON_SCHEMA, model: modelName });
  const { results } = CheckSchema.parse(raw);
  // A claim Claude left out hasn't been checked, so it blocks approval just like an unsupported one.
  return items.flatMap(({ id }) => {
    const found = results.filter((r) => r.id === id);
    if (!found.length) return [flag(id, "error", "Claude's check skipped this one. Run the check again.", "claude")];
    const bad = found.find((r) => !r.supported);
    return bad ? [flag(id, "error", bad.issue || "Not supported by the cited sources", "claude")] : [];
  });
}

export function hasBlockingFlags(flags: ClaimFlag[]): boolean {
  return flags.some((f) => f.severity === "error");
}
