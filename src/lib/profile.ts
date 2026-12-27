import { readFileSync, existsSync } from "node:fs";
import { z } from "zod";
import type { Company, Profile } from "./types";
import { appPath, EXAMPLE_FILES, PERSONAL_FILES, userPath } from "./paths";
import { isWorkdayBoard } from "./sources/workday";

export const ProfileSchema = z.object({
  name: z.string(),
  contact: z.object({
    firstName: z.string(),
    lastName: z.string(),
    email: z.string(),
    phone: z.string(),
    location: z.string(),
    linkedin: z.string().optional(),
    website: z.string().optional(),
    github: z.string().optional(),
  }),
  headline: z.string(),
  summary: z.string(),
  roles: z.array(
    z.object({
      id: z.string(),
      company: z.string(),
      title: z.string(),
      start: z.string(),
      end: z.string().nullable(),
      location: z.string().optional(),
      marketTitle: z.string().trim().max(80).optional(),
    }),
  ),
  achievements: z.array(
    z.object({ id: z.string(), roleId: z.string().optional(), text: z.string(), metric: z.string().optional() }),
  ),
  skills: z.array(z.string()),
  education: z.array(z.object({ school: z.string(), degree: z.string(), year: z.string().optional() })),
  languages: z.array(z.object({ language: z.string().min(1), level: z.string().min(1) })).optional(),
  standardAnswers: z.record(z.string(), z.string()),
  includeTitleKeywords: z.array(z.string()).min(1),
  excludeTitleKeywords: z.array(z.string()),
  locations: z.array(z.string()),
  remoteOk: z.boolean(),
  mustHaves: z.array(z.string()),
  dealbreakers: z.array(z.string()),
  tracks: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        titleKeywords: z.array(z.string()).min(1),
        headline: z.string(),
        summary: z.string(),
        leadAchievementIds: z.array(z.string()),
        skills: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  mobility: z
    .object({
      homeCountry: z.string().length(2).transform((s) => s.toUpperCase()),
      targets: z.array(
        z.object({
          country: z.string().length(2).transform((s) => s.toUpperCase()),
          mode: z.enum(["relocate_sponsored", "relocate_own_visa"]),
          priority: z.number().int().min(1).default(1),
        }),
      ),
      remoteFromHome: z.boolean().default(true),
      answersByCountry: z.record(z.string(), z.record(z.string(), z.string())).default({}),
      homeMarket: z
        .object({
          totalExperienceYears: z.number().min(0).max(60).optional(),
          relevantExperienceYears: z.number().min(0).max(60).optional(),
          relevantExperienceLabel: z.string().trim().max(24).optional(),
          noticePeriodDays: z.number().int().min(0).max(365).optional(),
          minCtcLpa: z.number().min(0).max(10000).optional(),
        })
        .optional(),
    })
    .optional(),
  cvSettings: z
    .object({
      educationPlacement: z.enum(["after_experience", "top"]).optional(),
      noticeOnCv: z.boolean().optional(),
    })
    .optional(),
  answerSettings: z
    .object({
      expectedCtcOnlyWhenRequired: z.boolean().optional(),
      reasonForChange: z
        .array(z.object({ text: z.string().trim().min(1), trackId: z.string().optional() }))
        .max(3, "Up to three reason-for-change variants")
        .optional(),
    })
    .optional(),
}).superRefine((p, ctx) => {
  const ids = new Set<string>();
  for (const a of p.achievements) {
    if (ids.has(a.id)) ctx.addIssue({ code: "custom", message: `duplicate achievement id "${a.id}"` });
    ids.add(a.id);
  }
  const roles = new Set(p.roles.map((r) => r.id));
  for (const a of p.achievements) {
    if (a.roleId && !roles.has(a.roleId)) {
      ctx.addIssue({ code: "custom", message: `achievement "${a.id}" points to unknown role "${a.roleId}"` });
    }
  }
  p.roles.forEach((r, i) => {
    const inflated = r.marketTitle ? seniorityAdded(r.title, r.marketTitle) : [];
    if (inflated.length) {
      ctx.addIssue({
        code: "custom",
        path: ["roles", i, "marketTitle"],
        message: `adds "${inflated.join('", "')}", which your company title doesn't have. The market title must describe the same job at the same level.`,
      });
    }
  });
  const hm = p.mobility?.homeMarket;
  if (hm?.relevantExperienceYears !== undefined && hm.totalExperienceYears !== undefined && hm.relevantExperienceYears > hm.totalExperienceYears) {
    ctx.addIssue({ code: "custom", path: ["mobility", "homeMarket", "relevantExperienceYears"], message: "can't be more than your total years of experience" });
  }
  const trackIds = new Set<string>();
  for (const t of p.tracks) {
    if (trackIds.has(t.id)) ctx.addIssue({ code: "custom", message: `duplicate track id "${t.id}"` });
    trackIds.add(t.id);
    for (const id of t.leadAchievementIds) {
      if (!ids.has(id)) ctx.addIssue({ code: "custom", message: `track "${t.id}" leads with unknown achievement "${id}"` });
    }
  }
  (p.answerSettings?.reasonForChange ?? []).forEach((v, i) => {
    if (v.trackId && !trackIds.has(v.trackId)) {
      ctx.addIssue({ code: "custom", path: ["answerSettings", "reasonForChange", i, "trackId"], message: `points to CV track "${v.trackId}", which doesn't exist` });
    }
  });
});

/** Words that make a title more senior. A market title may use one only if the company title already does. */
const SENIORITY = ["senior", "sr", "lead", "principal", "staff", "head", "director", "vp", "vice president", "chief", "group", "general manager"];

/** Seniority words in `market` that `real` doesn't have ("senior" in "Senior PM" vs "Manager, Products"). */
export function seniorityAdded(real: string, market: string): string[] {
  const has = (t: string, w: string) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`, "i").test(t);
  return SENIORITY.filter((w) => has(market, w) && !has(real, w));
}

/** Watch-list systems that list first and can filter by country (see sources/workday.ts, sources/smartrecruiters.ts). */
export const COUNTRY_FILTER_ATS = ["workday", "smartrecruiters"] as const;

export const CompaniesSchema = z.array(
  z
    .object({
      name: z.string(),
      ats: z.enum(["greenhouse", "lever", "ashby", "workday", "smartrecruiters"]),
      board: z.string(),
      country: z.string().length(2).transform((s) => s.toUpperCase()).optional(),
    })
    .superRefine((c, ctx) => {
      if (c.ats === "workday" && !isWorkdayBoard(c.board)) {
        ctx.addIssue({ code: "custom", path: ["board"], message: "must look like tenant.wd5/Site (from tenant.wd5.myworkdayjobs.com/Site)" });
      }
      if (c.country && !(COUNTRY_FILTER_ATS as readonly string[]).includes(c.ats)) {
        ctx.addIssue({ code: "custom", path: ["country"], message: "a country filter works only for Workday and SmartRecruiters" });
      }
    }),
);

/** Reads the personal file (under userRoot) if present, otherwise the committed example (under appRoot). */
function readConfig(personal: string, example: string): unknown {
  const own = userPath(personal);
  const file = existsSync(own) ? own : appPath(example);
  return JSON.parse(readFileSync(file, "utf8"));
}

export function usingExampleProfile(): boolean {
  return !existsSync(userPath(PERSONAL_FILES.profile));
}

export function loadProfile(): Profile {
  return ProfileSchema.parse(readConfig(PERSONAL_FILES.profile, EXAMPLE_FILES.profile));
}

export function loadCompanies(): Company[] {
  return CompaniesSchema.parse(readConfig(PERSONAL_FILES.companies, EXAMPLE_FILES.companies));
}
