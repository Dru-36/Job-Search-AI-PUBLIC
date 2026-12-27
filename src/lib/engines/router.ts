import { z } from "zod";
import type { Feedback, Profile, RawJob } from "../types";
import { EngineError, type EngineId, type ScoreOutput, type ScoringEngine } from "./types";

const EngineIdSchema = z.enum(["claude-code", "local"]);
const OptionalEngine = z.union([EngineIdSchema, z.literal("none")]);

export const RoutingSchema = z.object({
  scoring: z.object({
    /** Engine whose score drives the shortlist. */
    primary: EngineIdSchema,
    /** Used when the primary can't run (offline, usage limit, bad output). */
    fallback: OptionalEngine,
    /** Scores every job too, for comparison only; never changes the shortlist. */
    shadow: OptionalEngine,
  }),
  /** Tailoring always runs on Claude: Scenario C only covers scoring. */
  tailoring: z.object({ primary: z.literal("claude-code") }),
  limits: z.object({
    /** Cap on Claude Code calls per day, to protect your Pro usage window. */
    claudeCodeDailyMax: z.number().int().min(0),
  }),
});
export type RoutingConfig = z.infer<typeof RoutingSchema>;

export const PRESETS = {
  /** Scenario B: Claude scores everything. */
  B: {
    label: "Scenario B: Claude Code on Pro",
    scoring: { primary: "claude-code", fallback: "none", shadow: "none" },
  },
  /** Scenario C: the local model scores; Claude steps in if it's down. */
  C: {
    label: "Scenario C: local model, Claude as fallback",
    scoring: { primary: "local", fallback: "claude-code", shadow: "none" },
  },
  /** Trial run for C: Claude still decides, the local model is graded beside it. */
  "C-trial": {
    label: "Trial: Claude decides, local model shadows",
    scoring: { primary: "claude-code", fallback: "local", shadow: "local" },
  },
} as const satisfies Record<string, { label: string; scoring: RoutingConfig["scoring"] }>;
export type PresetId = keyof typeof PRESETS;

export const DEFAULT_ROUTING: RoutingConfig = {
  scoring: { ...PRESETS.B.scoring },
  tailoring: { primary: "claude-code" },
  limits: { claudeCodeDailyMax: 150 },
};

export function presetFor(config: RoutingConfig): PresetId | null {
  const s = config.scoring;
  for (const [id, p] of Object.entries(PRESETS) as [PresetId, (typeof PRESETS)[PresetId]][]) {
    if (p.scoring.primary === s.primary && p.scoring.fallback === s.fallback && p.scoring.shadow === s.shadow) return id;
  }
  return null;
}

export type AttemptRole = "primary" | "fallback" | "shadow";

export interface Attempt {
  engine: EngineId;
  model: string;
  role: AttemptRole;
  latencyMs: number;
  output?: ScoreOutput;
  error?: string;
  /** The engine never got to judge the job (logged out, usage limit, not installed, over the cap). */
  blocked?: boolean;
}

export interface RoutedScore {
  /** The score the shortlist uses, or null when every eligible engine failed. */
  final: (ScoreOutput & { engine: EngineId }) | null;
  attempts: Attempt[];
}

export interface RouterDeps {
  engines: Record<EngineId, ScoringEngine>;
  config: RoutingConfig;
  /** Calls already made today per engine, used for the Claude Code cap. */
  usedToday: (engine: EngineId) => number;
  clock?: () => number;
}

export class ScoringRouter {
  constructor(private deps: RouterDeps) {}

  private withinBudget(engine: EngineId): boolean {
    if (engine !== "claude-code") return true;
    return this.deps.usedToday(engine) < this.deps.config.limits.claudeCodeDailyMax;
  }

  private async attempt(engineId: EngineId, role: AttemptRole, job: RawJob, profile: Profile, feedback?: Feedback): Promise<Attempt> {
    const engine = this.deps.engines[engineId];
    const clock = this.deps.clock ?? Date.now;
    const started = clock();
    try {
      if (!this.withinBudget(engineId)) {
        throw new EngineError(engineId, "daily Claude Code cap reached", "budget");
      }
      const output = await engine.score(job, profile, feedback);
      return { engine: engineId, model: engine.model, role, latencyMs: clock() - started, output };
    } catch (err) {
      return { engine: engineId, model: engine.model, role, latencyMs: clock() - started, error: (err as Error).message, blocked: err instanceof EngineError && err.kind !== "bad_output" };
    }
  }

  async score(job: RawJob, profile: Profile, feedback?: Feedback): Promise<RoutedScore> {
    const { primary, fallback, shadow } = this.deps.config.scoring;
    const runShadow = shadow !== "none" && shadow !== primary;

    const [first, shadowAttempt] = await Promise.all([
      this.attempt(primary, "primary", job, profile, feedback),
      runShadow ? this.attempt(shadow, "shadow", job, profile, feedback) : Promise.resolve(null),
    ]);
    const attempts: Attempt[] = [first];
    let decided = first.output ? { ...first.output, engine: primary } : null;

    if (!decided && fallback !== "none" && fallback !== primary) {
      // A shadow run of the same engine already holds an answer: reuse it instead of paying twice.
      const reuse = shadowAttempt && shadowAttempt.engine === fallback && shadowAttempt.output ? shadowAttempt : null;
      const second = reuse ? { ...reuse, role: "fallback" as const } : await this.attempt(fallback, "fallback", job, profile, feedback);
      if (!reuse) attempts.push(second);
      if (second.output) decided = { ...second.output, engine: fallback };
    }
    if (shadowAttempt) attempts.push(shadowAttempt);
    return { final: decided, attempts };
  }
}
