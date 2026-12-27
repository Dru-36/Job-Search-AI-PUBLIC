import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_ROUTING, PRESETS, presetFor, ScoringRouter, type RoutingConfig } from "../src/lib/engines/router";
import { FakeEngine, job, profile } from "./helpers";

function config(scoring: RoutingConfig["scoring"], cap = 100): RoutingConfig {
  return { ...DEFAULT_ROUTING, scoring, limits: { claudeCodeDailyMax: cap } };
}

test("Scenario B: Claude scores, local model is never called", async () => {
  const claude = new FakeEngine("claude-code", { j1: 5 });
  const local = new FakeEngine("local", { j1: 2 });
  const router = new ScoringRouter({ engines: { "claude-code": claude, local }, config: config(PRESETS.B.scoring), usedToday: () => 0 });
  const r = await router.score(job("j1"), profile);
  assert.equal(r.final?.score, 5);
  assert.equal(r.final?.engine, "claude-code");
  assert.deepEqual(local.calls, []);
  assert.equal(r.attempts.length, 1);
});

test("Scenario C: local model scores, Claude untouched while local is healthy", async () => {
  const claude = new FakeEngine("claude-code", { j1: 5 });
  const local = new FakeEngine("local", { j1: 3 });
  const router = new ScoringRouter({ engines: { "claude-code": claude, local }, config: config(PRESETS.C.scoring), usedToday: () => 0 });
  const r = await router.score(job("j1"), profile);
  assert.equal(r.final?.engine, "local");
  assert.equal(r.final?.score, 3);
  assert.deepEqual(claude.calls, []);
});

test("Scenario C falls back to Claude when the local model is down", async () => {
  const claude = new FakeEngine("claude-code", { j1: 4 });
  const local = new FakeEngine("local", {}, "unavailable");
  const router = new ScoringRouter({ engines: { "claude-code": claude, local }, config: config(PRESETS.C.scoring), usedToday: () => 0 });
  const r = await router.score(job("j1"), profile);
  assert.equal(r.final?.engine, "claude-code");
  assert.deepEqual(r.attempts.map((a) => [a.engine, a.role, Boolean(a.error)]), [
    ["local", "primary", true],
    ["claude-code", "fallback", false],
  ]);
});

test("C-trial: Claude decides, local shadows and is recorded but never decides", async () => {
  const claude = new FakeEngine("claude-code", { j1: 5 });
  const local = new FakeEngine("local", { j1: 2 });
  const router = new ScoringRouter({ engines: { "claude-code": claude, local }, config: config(PRESETS["C-trial"].scoring), usedToday: () => 0 });
  const r = await router.score(job("j1"), profile);
  assert.equal(r.final?.score, 5);
  assert.deepEqual(r.attempts.map((a) => [a.engine, a.role, a.output?.score]), [
    ["claude-code", "primary", 5],
    ["local", "shadow", 2],
  ]);
});

test("C-trial reuses the shadow answer as fallback instead of calling the local model twice", async () => {
  const claude = new FakeEngine("claude-code", {}, "unavailable");
  const local = new FakeEngine("local", { j1: 4 });
  const router = new ScoringRouter({ engines: { "claude-code": claude, local }, config: config(PRESETS["C-trial"].scoring), usedToday: () => 0 });
  const r = await router.score(job("j1"), profile);
  assert.equal(r.final?.engine, "local");
  assert.equal(local.calls.length, 1);
});

test("daily Claude Code cap blocks the call without spending it, then falls back", async () => {
  const claude = new FakeEngine("claude-code", { j1: 5 });
  const local = new FakeEngine("local", { j1: 3 });
  const cfg = config({ primary: "claude-code", fallback: "local", shadow: "none" }, 10);
  const router = new ScoringRouter({ engines: { "claude-code": claude, local }, config: cfg, usedToday: () => 10 });
  const r = await router.score(job("j1"), profile);
  assert.deepEqual(claude.calls, []);
  assert.match(r.attempts[0].error ?? "", /daily Claude Code cap/);
  assert.equal(r.final?.engine, "local");
});

test("no fallback configured and primary down: final is null, attempt recorded", async () => {
  const claude = new FakeEngine("claude-code", {}, "bad_output");
  const local = new FakeEngine("local", {});
  const router = new ScoringRouter({ engines: { "claude-code": claude, local }, config: config(PRESETS.B.scoring), usedToday: () => 0 });
  const r = await router.score(job("j1"), profile);
  assert.equal(r.final, null);
  assert.equal(r.attempts.length, 1);
});

test("presetFor recognises each preset and reports custom routes as null", () => {
  for (const [id, p] of Object.entries(PRESETS)) assert.equal(presetFor(config(p.scoring)), id);
  assert.equal(presetFor(config({ primary: "local", fallback: "none", shadow: "claude-code" })), null);
});
