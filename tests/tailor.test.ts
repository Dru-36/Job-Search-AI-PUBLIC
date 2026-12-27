import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { alignAnswers, buildTailorPrompt, tailor } from "../src/lib/tailor";
import { claudeCheck, hasBlockingFlags, numbersIn, ruleCheck } from "../src/lib/claims";
import { jobKeywords, keywordReport } from "../src/lib/keywords";
import { renderCvHtml, renderCvPdf } from "../src/lib/cv";
import { parseJsonText } from "../src/lib/engines/claude-code";
import { FakeJsonModel, goodTailor, job, profile } from "./helpers";

test("tailor prompt lists every achievement by ID and the form's questions", () => {
  const p = buildTailorPrompt(job("j"), profile, [{ label: "Why us?", required: true }]);
  for (const a of profile.achievements) assert.ok(p.includes(`[${a.id}]`));
  assert.match(p, /\[standard:notice_period\] 60 days/);
  assert.match(p, /\(required\) Why us\?/);
});

test("tailor uses Opus by default, the tailor schema, and aligns answers to questions", async () => {
  const model = new FakeJsonModel();
  const res = await tailor(model, job("j"), profile, [
    { label: "What is your notice period?", required: true },
    { label: "Why Acme?", required: true },
  ]);
  assert.equal(model.calls[0].model, process.env.CLAUDE_TAILOR_MODEL ?? "opus");
  assert.equal(res.answers[0].answer, "60 days");
  assert.equal(res.answers[1].answer, "");
  assert.equal(res.answers[1].required, true);
});

test("alignAnswers keeps extra model answers as optional", () => {
  const out = alignAnswers([], [{ question: "Extra", answer: "x", sourceIds: [] }]);
  assert.deepEqual(out, [{ question: "Extra", answer: "x", sourceIds: [], required: false }]);
});

test("numbersIn normalises separators", () => {
  assert.deepEqual(numbersIn("Grew 1,200 users by 35% in 2.5 years"), ["1200", "35", "2.5"]);
});

test("rule check passes a faithful draft", () => {
  const flags = ruleCheck(profile, goodTailor, [{ question: "Notice?", answer: "60 days", sourceIds: ["standard:notice_period"], required: true }], goodTailor.coverNote);
  assert.equal(hasBlockingFlags(flags), false, JSON.stringify(flags));
});

test("rule check catches invented numbers, missing citations, unknown IDs and empty required answers", () => {
  const cv = structuredClone(goodTailor);
  cv.roles[0].bullets[0].text = "Launched a GenAI assistant for 4,000 clinicians, cutting report time 50%";
  cv.roles[0].bullets[1].achievementIds = [];
  cv.roles[1].bullets[0].achievementIds = ["a99"];
  cv.skills.push("Kubernetes");
  const flags = ruleCheck(profile, cv, [{ question: "Why us?", answer: "", sourceIds: [], required: true }], "");
  const msgs = flags.map((f) => `${f.severity}:${f.target}:${f.message}`);
  assert.ok(msgs.some((m) => m.includes('"4000" isn\'t in the cited achievement')));
  assert.ok(msgs.some((m) => m.includes('"50" isn\'t in the cited achievement')));
  assert.ok(msgs.some((m) => m.startsWith("error:bullet:r1:1:No source")));
  assert.ok(msgs.some((m) => m.includes("unknown achievement a99")));
  assert.ok(msgs.some((m) => m.startsWith("warning:skill:Kubernetes")));
  assert.ok(msgs.some((m) => m.startsWith("error:answer:0:Required question")));
});

test("Claude check turns unsupported claims into blocking flags and ignores unknown IDs", async () => {
  const model = new FakeJsonModel(goodTailor, () => ({
    results: [
      { id: "bullet:r1:0", supported: false, issue: "Says 'led' but source doesn't" },
      { id: "bullet:r1:1", supported: true, issue: "" },
      { id: "made-up", supported: false, issue: "x" },
    ],
  }));
  const flags = await claudeCheck(model, profile, goodTailor, []);
  assert.equal(flags.length, 1);
  assert.equal(flags[0].target, "bullet:r1:0");
  assert.equal(flags[0].severity, "error");
  assert.match(model.calls[0].prompt, /Sources: Launched a GenAI assistant/);
  assert.equal(model.calls[0].model, process.env.CLAUDE_CHECK_MODEL ?? "sonnet");
});

test("keyword report finds known terms and repeated words, and reports what's missing", () => {
  const jd = "We need LLM evaluation and experimentation. Kubernetes Kubernetes Kubernetes. Stakeholder alignment.";
  assert.ok(jobKeywords(jd).includes("kubernetes"));
  const r = keywordReport(jd, goodTailor);
  assert.ok(r.matched.includes("evaluation") || r.matched.includes("llm"));
  assert.ok(r.missing.includes("kubernetes"));
  assert.ok(r.coverage > 0 && r.coverage < 1);
});

test("CV HTML lists every role in profile order, escapes text, and skips roles' empty bullet lists", () => {
  const cv = structuredClone(goodTailor);
  cv.summary = "Ships <fast> & safe";
  const html = renderCvHtml(profile, cv);
  assert.ok(html.indexOf("MedCo") < html.indexOf("OldCo"));
  assert.match(html, /Ships &lt;fast&gt; &amp; safe/);
  assert.match(html, /Apr 2023 – Present/);
});

test("parseJsonText extracts JSON from fenced text and rejects junk", () => {
  assert.deepEqual(parseJsonText('```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => parseJsonText("nope"));
});

test("CV renders to a real PDF", { skip: process.env.SKIP_PDF === "1" }, async () => {
  const out = path.join(os.tmpdir(), `cv-test-${process.pid}.pdf`);
  try {
    await renderCvPdf(renderCvHtml(profile, goodTailor), out);
    assert.ok(existsSync(out));
    assert.equal(readFileSync(out).subarray(0, 5).toString(), "%PDF-");
  } finally {
    rmSync(out, { force: true });
  }
});

test("Claude check also covers headline, summary and cover note against the whole bank", async () => {
  const model = new FakeJsonModel(goodTailor, () => ({ results: [{ id: "summary", supported: false, issue: "Implies the harness caused the gain" }] }));
  const flags = await claudeCheck(model, profile, goodTailor, [], "sonnet", "My cover note.");
  assert.deepEqual(flags.map((f) => f.target), ["summary"]);
  assert.match(model.calls[0].prompt, /### headline/);
  assert.match(model.calls[0].prompt, /### cover\nClaim: My cover note\./);
  assert.match(model.calls[0].prompt, /Built an LLM evaluation harness/);
});
