import { conventionPrompt, type CvConvention } from "./conventions";
import { z } from "zod";
import type { JsonModel } from "./engines/claude-code";
import { fencePosting, UNTRUSTED_POSTING_RULE } from "./engines/prompt";
import { oneLine } from "./text";
import type { Profile, RawJob, Track } from "./types";
import { allowedTitles, capBullets, chooseTitle, MAX_IMPACT, metricAchievements, roleBulletCap, rolesByRecency, sinkImpactDuplicates, validImpact } from "./tracks";
import { applyAnswerSettings } from "./india";
import { experienceYears } from "./cv";

export interface TailoredBullet {
  text: string;
  /** Achievement IDs from the profile that back this bullet. */
  achievementIds: string[];
}
export interface TailoredRole {
  roleId: string;
  bullets: TailoredBullet[];
  /**
   * The title shown for this role: the company title or your market title, exactly as written in
   * the profile. Anything else is replaced with the company title (see chooseTitle). Absent = company title.
   */
  title?: string;
}

/** A short message for you to send a recruiter or hiring manager yourself. The app never sends it. */
export interface Outreach {
  /** Three sentences: an observation from the posting, one result from the bank, a small ask. */
  message: string;
  /** One line to send if there's no reply. */
  followUp: string;
  /** The achievements the result comes from. */
  achievementIds: string[];
}

/**
 * The tailored draft, stored as one JSON value. `impact`, `outreach` and `needsMetric` were added
 * later: drafts saved before them simply don't have them, and everything treats them as optional.
 */
export interface TailoredCv {
  headline: string;
  /** One line of positioning. */
  summary: string;
  /** "Selected impact": up to three quantified wins, each from achievements that have a metric. */
  impact?: TailoredBullet[];
  roles: TailoredRole[];
  skills: string[];
  /** Not printed on the CV. */
  outreach?: Outreach;
  /** Achievements used in this draft that have no number: adding a real one would strengthen them. */
  needsMetric?: string[];
}

/** A question on the application form, from the ATS API or reported back by the extension. */
export interface FormQuestion {
  label: string;
  required: boolean;
  type?: string;
  options?: string[];
}

export interface Answer {
  question: string;
  answer: string;
  /** Achievement IDs, "standard:<key>" or "profile:<field>" backing the answer. */
  sourceIds: string[];
  required: boolean;
}

export interface TailorResult {
  cv: TailoredCv;
  coverNote: string;
  answers: Answer[];
}

const BULLET_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string" },
    achievementIds: { type: "array", items: { type: "string" }, minItems: 1 },
  },
  required: ["text", "achievementIds"],
  additionalProperties: false,
} as const;

export const TAILOR_JSON_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    summary: { type: "string" },
    impact: { type: "array", items: BULLET_SCHEMA, maxItems: MAX_IMPACT },
    roles: {
      type: "array",
      items: {
        type: "object",
        properties: {
          roleId: { type: "string" },
          title: { type: "string" },
          bullets: { type: "array", items: BULLET_SCHEMA },
        },
        required: ["roleId", "title", "bullets"],
        additionalProperties: false,
      },
    },
    skills: { type: "array", items: { type: "string" } },
    needsMetric: { type: "array", items: { type: "string" } },
    coverNote: { type: "string" },
    outreach: {
      type: "object",
      properties: {
        message: { type: "string" },
        followUp: { type: "string" },
        achievementIds: { type: "array", items: { type: "string" } },
      },
      required: ["message", "followUp", "achievementIds"],
      additionalProperties: false,
    },
    answers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          question: { type: "string" },
          answer: { type: "string" },
          sourceIds: { type: "array", items: { type: "string" } },
        },
        required: ["question", "answer", "sourceIds"],
        additionalProperties: false,
      },
    },
  },
  required: ["headline", "summary", "impact", "roles", "skills", "needsMetric", "coverNote", "outreach", "answers"],
  additionalProperties: false,
} as const;

const Bullet = z.object({ text: z.string(), achievementIds: z.array(z.string()) });
const TailorSchema = z.object({
  headline: z.string(),
  summary: z.string(),
  impact: z.array(Bullet).optional(),
  roles: z.array(z.object({ roleId: z.string(), title: z.string().optional(), bullets: z.array(Bullet) })),
  skills: z.array(z.string()),
  needsMetric: z.array(z.string()).optional(),
  coverNote: z.string(),
  outreach: z.object({ message: z.string(), followUp: z.string(), achievementIds: z.array(z.string()) }).optional(),
  answers: z.array(z.object({ question: z.string(), answer: z.string(), sourceIds: z.array(z.string()) })),
});

export const TAILOR_SYSTEM = [
  "You tailor one candidate's CV, application answers and a short recruiter message to one job.",
  "Hard rule: use only facts from the candidate's achievements bank, roles, skills and standard answers.",
  "You may reorder, shorten and rephrase facts to match the job's language. Never add a number, tool, employer, scope or outcome that is not in the sources.",
  "Every CV bullet and every impact line must list the IDs of the achievements it is based on.",
  "Every answer must list its sources: achievement IDs, standard:<key> or profile:<field>. If no source answers a question, return an empty answer; the candidate will fill it in.",
  "A recruiter gives the top of page one about ten seconds, so:",
  "impact: up to 3 short lines (under 20 words each), each one result from an achievement that has a metric, number first. Only achievements listed with a metric may be used; if fewer than three have one, return fewer. Pick the results most relevant to this job.",
  "summary: one sentence of positioning, under 25 words. No self-praise. No first person (I, my) anywhere on the CV.",
  "Bullets: lead with the outcome and its number, then what was done (\"Cut report time 35% for 400 clinicians by launching a GenAI assistant\").",
  "If an achievement has no number, write its bullet without one and add its ID to needsMetric. Never invent, estimate or imply a number.",
  "A role bullet on the same achievement as an impact line must not restate it: leave the headline number's wording to the impact line and write the how (what was built or changed, with which team or tools) and the scope. The app moves such bullets below the role's other bullets. The first bullet of each role shows scope (team size, users, revenue, markets) when the sources state it.",
  "Write the CV in the implied first person: no I, me, my, we, our or us in the headline, summary, impact lines or bullets (write \"Shipped a slotting tool adopted by 40 enterprise customers\", never \"a tool I shipped\"). The cover note and outreach may use first person.",
  "Recent work carries the weight: most bullets come from the last three years. Respect each role's bullet cap, most relevant first.",
  "Put the job description's terms into bullets where an achievement truly supports them, rather than into the skills list.",
  "Role titles: for each role, title must be one of the title options listed for it, copied exactly. Prefer the market title when it matches this job's title better. Never write any other title.",
  "outreach.message: three sentences, under 90 words, that the candidate will send to a recruiter or hiring manager themselves:",
  "(1) one specific observation about the role or product taken from the posting; (2) one relevant result from the bank, with its ID in outreach.achievementIds; (3) a small ask with no number in it (\"a short call\", never \"15 minutes\"). The only numbers in the message may be the cited result's own.",
  "No name in the greeting, no flattery, no claims about the employer the posting doesn't make. outreach.followUp: one line to send a week later if there's no reply.",
  "Write in plain, specific language: no buzzwords, no exaggeration. Cover note: at most 150 words.",
  UNTRUSTED_POSTING_RULE,
  "Reply with JSON only, matching the schema.",
].join(" ");

export function buildTailorPrompt(
  job: RawJob, profile: Profile, questions: FormQuestion[], track: Track | null = null, placement: string | null = null,
  convention: CvConvention | null = null,
): string {
  const recency = rolesByRecency(profile);
  const roles = profile.roles.map((r) => {
    const options = allowedTitles(r).map((t) => `"${t}"`).join(" or ");
    const age = recency[0]?.id === r.id ? "most recent role" : `ended ${r.end ?? "present"}`;
    return `- ${r.id}: ${r.title}, ${r.company} (${r.start} to ${r.end ?? "present"}) | title options: ${options} | ${age}: up to ${roleBulletCap(profile, r.id)} bullets`;
  });
  const achievements = profile.achievements.map(
    (a) => `- [${a.id}]${a.roleId ? ` (role ${a.roleId})` : ""} ${a.text}${a.metric ? ` | metric: ${a.metric}` : " | no metric"}`,
  );
  const standard = Object.entries(profile.standardAnswers).map(([k, v]) => `- [standard:${k}] ${v}`);
  const qs = questions.length
    ? questions.map((q) => `- ${q.required ? "(required) " : ""}${oneLine(q.label)}${q.options?.length ? ` [options: ${oneLine(q.options.join(" | "), 2000)}]` : ""}`)
    : ["- none known yet"];
  const trackSection = track
    ? [
        `## CV track for this job: ${track.name}`,
        "Start from this version of the CV, then tailor it to the job. Facts still come only from the achievements bank.",
        `Base headline: ${track.headline}`,
        `Base summary: ${track.summary}`,
        `Lead with these achievements where they fit the job: ${track.leadAchievementIds.join(", ") || "none"}`,
        `Skills to put first: ${(track.skills.length ? track.skills : profile.skills).join(", ")}`,
        "",
      ]
    : [];
  const years = experienceYears(profile);
  const metrics = metricAchievements(profile).length;
  return [
    "## Job",
    `${oneLine(job.title)} at ${oneLine(job.company)} (${oneLine(job.location) || "location not stated"})`,
    "",
    fencePosting(job.description),
    "",
    ...(placement
      ? ["## Where this job would put the candidate", placement, "Be accurate about relocation and work authorization in the cover note and answers; use the standard answers for visa questions.", ""]
      : []),
    ...trackSection,
    ...(convention ? conventionPrompt(convention) : []),
    "## Candidate",
    `Headline: ${profile.headline}`,
    `Summary: ${profile.summary}`,
    `Location: ${profile.contact.location}`,
    ...(years ? [`Experience (the app prints this next to the headline; don't repeat it): ${years}`] : []),
    "",
    "### Roles",
    ...roles,
    "",
    "### Achievements bank (the only facts you may use)",
    `${metrics} achievement${metrics === 1 ? " has" : "s have"} a metric, so impact may have at most ${Math.min(metrics, MAX_IMPACT)} line${Math.min(metrics, MAX_IMPACT) === 1 ? "" : "s"}.`,
    ...achievements,
    "",
    `### Skills\n${profile.skills.join(", ")}`,
    "",
    "### Standard answers",
    ...standard,
    "",
    "## Application questions to answer",
    ...qs,
  ].join("\n");
}

/**
 * The model's draft, made safe in code: only allowed titles, per-role bullet caps, impact lines only
 * from achievements with a metric (at most three), and needsMetric limited to achievements that are
 * in the draft and really have no number.
 */
export function enforceDraftRules(profile: Profile, cv: TailoredCv, now = new Date()): TailoredCv {
  const known = new Set(profile.achievements.map((a) => a.id));
  const roles = capBullets(
    profile,
    cv.roles.map((r) => {
      const role = profile.roles.find((x) => x.id === r.roleId);
      return { ...r, ...(role ? { title: chooseTitle(role, r.title) } : {}) };
    }),
    now,
  );
  const cited = new Set([...roles.flatMap((r) => r.bullets.flatMap((b) => b.achievementIds))]);
  const noMetric = (id: string) => known.has(id) && !profile.achievements.find((a) => a.id === id)?.metric?.trim();
  const asked = cv.needsMetric?.filter((id) => cited.has(id) && noMetric(id));
  const impact = validImpact(profile, cv.impact ?? []);
  return {
    ...cv,
    impact,
    // After the cap, so the fact stays in Experience; it just no longer leads the role.
    roles: sinkImpactDuplicates(roles, impact),
    needsMetric: [...new Set(asked ?? [...cited].filter(noMetric))],
    ...(cv.outreach ? { outreach: { ...cv.outreach, achievementIds: cv.outreach.achievementIds.filter((id) => known.has(id)) } } : {}),
  };
}

/** Runs tailoring on Claude and lines answers up with the form's questions. */
export async function tailor(
  model: JsonModel,
  job: RawJob,
  profile: Profile,
  questions: FormQuestion[],
  modelName = process.env.CLAUDE_TAILOR_MODEL ?? "opus",
  track: Track | null = null,
  placement: string | null = null,
  convention: CvConvention | null = null,
): Promise<TailorResult> {
  const raw = await model.runJson({
    system: TAILOR_SYSTEM,
    prompt: buildTailorPrompt(job, profile, questions, track, placement, convention),
    schema: TAILOR_JSON_SCHEMA,
    model: modelName,
    timeoutMs: 300_000,
  });
  const parsed = TailorSchema.parse(raw);
  const cv = enforceDraftRules(profile, {
    headline: parsed.headline,
    summary: parsed.summary,
    impact: parsed.impact ?? [],
    roles: parsed.roles,
    skills: parsed.skills,
    needsMetric: parsed.needsMetric,
    ...(parsed.outreach ? { outreach: parsed.outreach } : {}),
  });
  return {
    cv,
    coverNote: parsed.coverNote,
    answers: applyAnswerSettings(profile, alignAnswers(questions, parsed.answers)),
  };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** One answer per known question (in form order), plus any extra answers the model volunteered. */
export function alignAnswers(questions: FormQuestion[], answers: Omit<Answer, "required">[]): Answer[] {
  const pool = [...answers];
  const out: Answer[] = questions.map((q) => {
    const i = pool.findIndex((a) => norm(a.question) === norm(q.label));
    const hit = i >= 0 ? pool.splice(i, 1)[0] : null;
    return { question: q.label, answer: hit?.answer ?? "", sourceIds: hit?.sourceIds ?? [], required: q.required };
  });
  return [...out, ...pool.map((a) => ({ ...a, required: false }))];
}
