import type { SetupStatus } from "@/lib/profile-store";

export const WIZARD_STEPS = ["import", "review", "targeting", "mobility", "answers", "companies", "sources", "done"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export const WIZARD_LABEL: Record<WizardStep, string> = {
  import: "Import your CV",
  review: "Check your experience",
  targeting: "What you're looking for",
  mobility: "Where you can work",
  answers: "Standard answers",
  companies: "Companies to watch",
  sources: "Where to look",
  done: "Done",
};

const done = (s: SetupStatus, id: string) => s.steps.find((x) => x.id === id)?.done ?? false;

/** A real profile: saved, valid, no example placeholders. */
export const hasRealProfile = (s: SetupStatus) => s.profile.exists && !s.profile.error && s.profile.placeholders.length === 0;

/** Where you are, worked out from the files alone (so setup can be left and resumed at any time). */
export function currentStep(s: SetupStatus): WizardStep {
  const real = hasRealProfile(s);
  if (!real) return s.draft.exists ? (s.draft.confirmed ? "targeting" : "review") : "import";
  if (s.draft.exists && !s.draft.confirmed) return "review";
  if (!done(s, "mobility")) return "mobility";
  if (!done(s, "answers")) return "answers";
  if (!s.state.companiesDone) return "companies";
  if (!done(s, "sources")) return "sources";
  return "done";
}

/** Which steps are finished, for the progress list. */
export function stepDone(s: SetupStatus, step: WizardStep): boolean {
  const real = hasRealProfile(s);
  switch (step) {
    case "import": return real || s.draft.exists;
    case "review": return real || s.draft.confirmed;
    case "targeting": return real && done(s, "targeting");
    case "mobility": return real && done(s, "mobility");
    case "answers": return real && done(s, "answers");
    case "companies": return Boolean(s.state.companiesDone) || s.companies > 0;
    case "sources": return done(s, "sources");
    case "done": return s.complete;
  }
}

/** Whether a step can be opened yet (its inputs exist). */
export function stepAvailable(s: SetupStatus, step: WizardStep): boolean {
  const real = hasRealProfile(s);
  switch (step) {
    case "import": case "companies": case "done": return true;
    case "review": return real || s.draft.exists;
    case "targeting": return real || s.draft.confirmed;
    case "mobility": case "answers": case "sources": return real;
  }
}
