import { runCaptured } from "../children";
import { resolveClaudeBin } from "./claude-bin";
import type { Feedback, Profile, RawJob } from "../types";
import { buildScoringPrompt, parseScore, SCORE_JSON_SCHEMA, SCORING_SYSTEM } from "./prompt";
import { EngineError, type EngineHealth, type ScoreOutput, type ScoringEngine } from "./types";

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}
export type CommandRunner = (cmd: string, args: string[], stdin: string, timeoutMs: number) => Promise<RunResult>;

/**
 * Env for the child process. ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN are removed so the
 * CLI uses your logged-in Pro subscription instead of silently billing API credits.
 */
export function subscriptionEnv(env: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  // ELECTRON_RUN_AS_NODE is set on the server by the Mac app; a child must not inherit it.
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, ELECTRON_RUN_AS_NODE: _electron, ...rest } = env;
  return rest;
}

export const spawnRunner: CommandRunner = (cmd, args, stdin, timeoutMs) =>
  runCaptured(cmd, args, { env: subscriptionEnv() as NodeJS.ProcessEnv, stdin, timeoutMs });

export interface ClaudeCodeOptions {
  /** Model alias passed to `claude --model` for scoring. */
  model?: string;
  bin?: string;
  timeoutMs?: number;
  runner?: CommandRunner;
}

export interface JsonCall {
  system: string;
  prompt: string;
  schema: object;
  model: string;
  timeoutMs?: number;
}

/** Anything that can answer a prompt with JSON. Tailoring and claim checks depend on this, so tests can swap it. */
export interface JsonModel {
  runJson(call: JsonCall): Promise<unknown>;
}

/**
 * Scenario B: Claude through the Claude Code CLI in headless mode, on your Pro plan.
 * Scores jobs for the router and runs tailoring and claim checks through runJson().
 */
export class ClaudeCodeEngine implements ScoringEngine, JsonModel {
  readonly id = "claude-code" as const;
  readonly label = "Claude Code (Pro plan)";
  readonly model: string;
  /** Set when given by `opts.bin` or `CLAUDE_BIN`, or when a test runner is injected; otherwise found on first use. */
  private bin: string | undefined;
  private timeoutMs: number;
  private run: CommandRunner;

  constructor(opts: ClaudeCodeOptions = {}) {
    this.model = opts.model ?? process.env.CLAUDE_SCORING_MODEL ?? "sonnet";
    this.bin = opts.bin ?? process.env.CLAUDE_BIN ?? (opts.runner ? "claude" : undefined);
    this.timeoutMs = opts.timeoutMs ?? 180_000;
    this.run = opts.runner ?? spawnRunner;
  }

  /** The CLI this engine runs: the configured one, else the first working install found (see claude-bin.ts). */
  async binPath(): Promise<string> {
    if (!this.bin) {
      const found = await resolveClaudeBin();
      if (!found) return "claude";
      this.bin = found;
    }
    return this.bin;
  }

  async health(): Promise<EngineHealth> {
    try {
      const bin = await this.binPath();
      const res = await this.run(bin, ["--version"], "", 15_000);
      return res.code === 0
        ? { ok: true, detail: `${res.stdout.trim()} at ${bin}; uses your logged-in plan` }
        : { ok: false, detail: res.stderr.trim() || `exit code ${res.code}` };
    } catch (err) {
      return { ok: false, detail: `Claude Code CLI not found (${(err as Error).message}). Install it and run \`claude\` once to log in.` };
    }
  }

  /** One headless call with no tools, a fixed system prompt and a JSON schema. Returns the parsed JSON value. */
  async runJson(call: JsonCall): Promise<unknown> {
    const args = [
      "-p",
      "--output-format", "json",
      "--model", call.model,
      "--tools", "",
      "--no-session-persistence",
      "--strict-mcp-config", // --tools "" removes the built-in tools; this removes any MCP servers you have set up
      "--system-prompt", call.system,
      "--json-schema", JSON.stringify(call.schema),
    ];
    let res: RunResult;
    try {
      res = await this.run(await this.binPath(), args, call.prompt, call.timeoutMs ?? this.timeoutMs);
    } catch (err) {
      throw new EngineError(this.id, (err as Error).message, "unavailable");
    }
    if (res.code !== 0 && !res.stdout.trim()) {
      throw new EngineError(this.id, res.stderr.trim() || `exit code ${res.code}`, "unavailable");
    }
    let envelope: { is_error?: boolean; result?: unknown; structured_output?: unknown; subtype?: string };
    try {
      envelope = JSON.parse(res.stdout);
    } catch {
      throw new EngineError(this.id, "CLI did not return JSON", "bad_output");
    }
    if (envelope.is_error) {
      // Usage-limit and auth errors land here: safe to fall back.
      throw new EngineError(this.id, String(envelope.result ?? envelope.subtype ?? "error"), "unavailable");
    }
    if (envelope.structured_output !== undefined) return envelope.structured_output;
    return parseJsonText(envelope.result);
  }

  async score(job: RawJob, profile: Profile, feedback?: Feedback): Promise<ScoreOutput> {
    const value = await this.runJson({
      system: SCORING_SYSTEM,
      prompt: buildScoringPrompt(job, profile, feedback),
      schema: SCORE_JSON_SCHEMA,
      model: this.model,
    });
    try {
      return parseScore(value, profile);
    } catch (err) {
      throw new EngineError(this.id, `unparseable score: ${(err as Error).message}`, "bad_output");
    }
  }
}

/** Pulls a JSON object out of model text that may be wrapped in code fences or prose. */
export function parseJsonText(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1) throw new EngineError("claude-code", "no JSON object in model output", "bad_output");
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new EngineError("claude-code", "model output was not valid JSON", "bad_output");
  }
}
