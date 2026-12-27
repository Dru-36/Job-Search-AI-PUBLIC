import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaudeCodeEngine, subscriptionEnv, type CommandRunner } from "../src/lib/engines/claude-code";
import { LocalOllamaEngine } from "../src/lib/engines/local-ollama";
import { parseScore } from "../src/lib/engines/prompt";
import { EngineError } from "../src/lib/engines/types";
import { job, profile } from "./helpers";

test("parseScore accepts fenced JSON text and objects, rejects out-of-range scores", () => {
  assert.deepEqual(parseScore('```json\n{"score":4,"reasons":["a"],"redFlags":[]}\n```'), { score: 4, reasons: ["a"], redFlags: [] });
  assert.equal(parseScore({ score: 2, reasons: [], redFlags: ["x"] }).score, 2);
  assert.throws(() => parseScore({ score: 9, reasons: [], redFlags: [] }));
  assert.throws(() => parseScore("no json here"));
});

test("subscriptionEnv strips API credentials so Claude Code bills the Pro plan", () => {
  const env = subscriptionEnv({ ANTHROPIC_API_KEY: "sk", ANTHROPIC_AUTH_TOKEN: "t", PATH: "/bin" });
  assert.deepEqual(env, { PATH: "/bin" });
});

test("Claude Code engine: headless flags, no tools, prompt on stdin, structured output parsed", async () => {
  let seen: { cmd: string; args: string[]; stdin: string } | null = null;
  const runner: CommandRunner = async (cmd, args, stdin) => {
    seen = { cmd, args, stdin };
    return { code: 0, stderr: "", stdout: JSON.stringify({ is_error: false, structured_output: { score: 5, reasons: ["fit"], redFlags: [] } }) };
  };
  const engine = new ClaudeCodeEngine({ runner, model: "opus", bin: "claude" });
  const out = await engine.score(job("j1"), profile);
  assert.equal(out.score, 5);
  assert.ok(seen);
  const s = seen as { cmd: string; args: string[]; stdin: string };
  assert.equal(s.cmd, "claude");
  for (const flag of ["-p", "--no-session-persistence", "--json-schema"]) assert.ok(s.args.includes(flag), flag);
  assert.equal(s.args[s.args.indexOf("--tools") + 1], "");
  assert.equal(s.args[s.args.indexOf("--model") + 1], "opus");
  assert.match(s.stdin, /Senior Product Manager, AI/);
  assert.match(s.stdin, /Acceptable locations: london; remote is fine/);
});

test("Claude Code engine falls back to parsing the text result", async () => {
  const runner: CommandRunner = async () => ({ code: 0, stderr: "", stdout: JSON.stringify({ is_error: false, result: '{"score":3,"reasons":[],"redFlags":[]}' }) });
  assert.equal((await new ClaudeCodeEngine({ runner }).score(job("j1"), profile)).score, 3);
});

test("Claude Code engine maps usage-limit errors and missing CLI to 'unavailable'", async () => {
  const limited: CommandRunner = async () => ({ code: 1, stderr: "", stdout: JSON.stringify({ is_error: true, result: "usage limit reached" }) });
  await assert.rejects(new ClaudeCodeEngine({ runner: limited }).score(job("j1"), profile), (e: EngineError) => e.kind === "unavailable");
  const missing: CommandRunner = async () => { throw new Error("spawn claude ENOENT"); };
  await assert.rejects(new ClaudeCodeEngine({ runner: missing }).score(job("j1"), profile), (e: EngineError) => e.kind === "unavailable");
  assert.equal((await new ClaudeCodeEngine({ runner: missing }).health()).ok, false);
});

function fakeHttp(routes: Record<string, () => Response>) {
  const calls: { url: string; body?: unknown }[] = [];
  const http = async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const path = new URL(url).pathname;
    const handler = routes[path];
    if (!handler) throw new Error("connect ECONNREFUSED");
    return handler();
  };
  return { http, calls };
}

test("local engine sends the schema as Ollama's format and parses the reply", async () => {
  const { http, calls } = fakeHttp({
    "/api/chat": () => Response.json({ message: { content: '{"score":2,"reasons":["junior"],"redFlags":["contract"]}' } }),
  });
  const engine = new LocalOllamaEngine({ http, model: "gpt-oss:20b" });
  const out = await engine.score(job("j1"), profile);
  assert.deepEqual(out, { score: 2, reasons: ["junior"], redFlags: ["contract"] });
  const body = calls[0].body as { model: string; stream: boolean; format: { required: string[] }; options: { temperature: number; num_ctx: number } };
  assert.equal(body.model, "gpt-oss:20b");
  assert.deepEqual(body.options, { temperature: 0, num_ctx: 8192 }, "context window raised above Ollama's 4,096 default");
  assert.equal(body.stream, false);
  assert.deepEqual(body.format.required, ["evidence", "score", "reasons", "redFlags", "interviewChance", "workAuth"], "both engines must read work authorization");
});

test("local engine health: down, model missing, ready", async () => {
  assert.equal((await new LocalOllamaEngine({ http: fakeHttp({}).http }).health()).ok, false);
  const missing = fakeHttp({ "/api/tags": () => Response.json({ models: [{ name: "llama3:8b" }] }) });
  assert.match((await new LocalOllamaEngine({ http: missing.http }).health()).detail, /ollama pull gpt-oss:20b/);
  const ready = fakeHttp({ "/api/tags": () => Response.json({ models: [{ name: "gpt-oss:20b" }] }) });
  assert.equal((await new LocalOllamaEngine({ http: ready.http }).health()).ok, true);
});

test("local engine: server down is 'unavailable', junk output is 'bad_output'", async () => {
  await assert.rejects(new LocalOllamaEngine({ http: fakeHttp({}).http }).score(job("j1"), profile), (e: EngineError) => e.kind === "unavailable");
  const junk = fakeHttp({ "/api/chat": () => Response.json({ message: { content: "I think it's a 4" } }) });
  await assert.rejects(new LocalOllamaEngine({ http: junk.http }).score(job("j1"), profile), (e: EngineError) => e.kind === "bad_output");
});
