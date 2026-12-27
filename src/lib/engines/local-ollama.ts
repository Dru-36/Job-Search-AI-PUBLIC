import type { Feedback, Profile, RawJob } from "../types";
import { buildScoringPrompt, parseScore, SCORE_JSON_SCHEMA, SCORING_SYSTEM } from "./prompt";
import { EngineError, type EngineHealth, type ScoreOutput, type ScoringEngine } from "./types";

export type HttpFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface LocalOptions {
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  /** Context window in tokens. Ollama's default (4,096) can silently cut long job descriptions. */
  numCtx?: number;
  http?: HttpFn;
}

/** Scenario C: an open-weight model served by Ollama on your laptop. Free, private, unattended. */
export class LocalOllamaEngine implements ScoringEngine {
  readonly id = "local" as const;
  readonly label = "Local model (Ollama)";
  readonly model: string;
  private baseUrl: string;
  private timeoutMs: number;
  private numCtx: number;
  private http: HttpFn;

  constructor(opts: LocalOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? process.env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");
    this.model = opts.model ?? process.env.LOCAL_SCORING_MODEL ?? "gpt-oss:20b";
    this.timeoutMs = opts.timeoutMs ?? 180_000;
    this.numCtx = opts.numCtx ?? Number(process.env.LOCAL_NUM_CTX ?? 8192);
    this.http = opts.http ?? fetch;
  }

  async health(): Promise<EngineHealth> {
    try {
      const res = await this.http(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(5_000) });
      if (!res.ok) return { ok: false, detail: `Ollama answered ${res.status}` };
      const body = (await res.json()) as { models?: { name: string }[] };
      const names = (body.models ?? []).map((m) => m.name);
      return names.some((n) => n === this.model || n.startsWith(`${this.model}:`))
        ? { ok: true, detail: `${this.model} ready at ${this.baseUrl}` }
        : { ok: false, detail: `Ollama is running but ${this.model} isn't pulled. Run: ollama pull ${this.model}` };
    } catch {
      return { ok: false, detail: `No Ollama server at ${this.baseUrl}. Install Ollama and start it.` };
    }
  }

  async score(job: RawJob, profile: Profile, feedback?: Feedback): Promise<ScoreOutput> {
    let res: Response;
    try {
      res = await this.http(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify({
          model: this.model,
          stream: false,
          format: SCORE_JSON_SCHEMA,
          options: { temperature: 0, num_ctx: this.numCtx },
          messages: [
            { role: "system", content: SCORING_SYSTEM },
            { role: "user", content: buildScoringPrompt(job, profile, feedback, "compact") },
          ],
        }),
      });
    } catch (err) {
      throw new EngineError(this.id, (err as Error).message, "unavailable");
    }
    if (!res.ok) throw new EngineError(this.id, `Ollama answered ${res.status}`, "unavailable");
    const body = (await res.json()) as { message?: { content?: string } };
    try {
      return parseScore(body.message?.content ?? "", profile);
    } catch (err) {
      throw new EngineError(this.id, `unparseable score: ${(err as Error).message}`, "bad_output");
    }
  }
}
