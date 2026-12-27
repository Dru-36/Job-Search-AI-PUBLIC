import type { FieldError } from "@/lib/profile-store";
import type { Profile } from "@/lib/types";

/** Editor sections and the top-level profile fields each one owns. Saving a section sends only these. */
export const SECTION_FIELDS = {
  about: ["name", "contact", "headline", "summary", "cvSettings"],
  experience: ["roles", "achievements"],
  skills: ["skills", "education", "languages"],
  answers: ["standardAnswers", "answerSettings"],
  targeting: ["includeTitleKeywords", "excludeTitleKeywords", "locations", "remoteOk", "mustHaves", "dealbreakers"],
  tracks: ["tracks"],
  mobility: ["mobility"],
} as const satisfies Record<string, readonly (keyof Profile)[]>;

export type SectionId = keyof typeof SECTION_FIELDS;

export const SECTION_LABEL: Record<SectionId, string> = {
  about: "About you",
  experience: "Roles & achievements",
  skills: "Skills & education",
  answers: "Standard answers",
  targeting: "What you're looking for",
  tracks: "CV tracks",
  mobility: "Where you can work",
};

export interface SaveSectionsResult {
  ok: boolean;
  errors: FieldError[];
  /** The profile as saved (normalised), so the editor can refresh its baseline. */
  profile: Profile | null;
  /** Side effects worth telling you about, e.g. a removed achievement taken out of a track. */
  notices: string[];
  message: string | null;
}

/** The fields the given sections own, as they are in `p`. */
export const pickFields = (p: Partial<Profile>, sections: readonly SectionId[]) => Object.fromEntries(sections.flatMap((s) => SECTION_FIELDS[s].map((f) => [f, p[f] ?? null])));

/** Copies the given sections' fields from `patch` over `base`. `mobility: null` removes it. */
export function mergeSections(base: Profile, sections: SectionId[], patch: Partial<Profile> & { mobility?: Profile["mobility"] | null }): { merged: Profile; notices: string[] } {
  const merged: Record<string, unknown> = { ...base };
  for (const s of sections) {
    for (const f of SECTION_FIELDS[s]) {
      if (!(f in patch)) continue;
      const v = (patch as Record<string, unknown>)[f];
      if (f === "mobility" && v == null) delete merged.mobility;
      else merged[f] = v;
    }
  }
  const out = merged as unknown as Profile;
  const notices: string[] = [];
  // Achievements removed from the bank can't lead a CV track any more.
  if (sections.includes("experience")) {
    const ids = new Set(out.achievements.map((a) => a.id));
    out.tracks = (out.tracks ?? []).map((t) => {
      const kept = t.leadAchievementIds.filter((id) => ids.has(id));
      if (kept.length !== t.leadAchievementIds.length) {
        const gone = t.leadAchievementIds.filter((id) => !ids.has(id));
        notices.push(`Took ${gone.join(", ")} out of CV track "${t.name}", since ${gone.length === 1 ? "it's" : "they're"} no longer in the bank.`);
      }
      return { ...t, leadAchievementIds: kept };
    });
  }
  // A reason-for-change variant tied to a removed track falls back to "any track".
  if (sections.includes("tracks") && out.answerSettings?.reasonForChange?.length) {
    const ids = new Set((out.tracks ?? []).map((t) => t.id));
    const untied = out.answerSettings.reasonForChange.filter((v) => v.trackId && !ids.has(v.trackId));
    if (untied.length) {
      out.answerSettings = { ...out.answerSettings, reasonForChange: out.answerSettings.reasonForChange.map((v) => (v.trackId && !ids.has(v.trackId) ? { text: v.text } : v)) };
      notices.push(`${untied.length} reason-for-change variant${untied.length === 1 ? " was" : "s were"} tied to a removed CV track and now apply to any track.`);
    }
  }
  return { merged: out, notices };
}
