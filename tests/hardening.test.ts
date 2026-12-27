import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { openDb } from "../src/lib/db";
import { callsToday } from "../src/lib/jobs";
import { runCaptured, liveChildCount } from "../src/lib/children";
import { spawnRunner, type CommandRunner, type JsonCall } from "../src/lib/engines/claude-code";
import { CV_PDF_SCHEMA, docxToText, importCv, type FileJsonModel } from "../src/lib/cv-import";
import { installJobspy, jobspyStatus, JOBSPY_VERSION, managedPython } from "../src/lib/sources/jobspy-env";
import { fetchSearchSite, SidecarUnavailable } from "../src/lib/sources/jobspy";
import { MAX_ZIP_ENTRY, parseXlsx, unzip, ZipTooLarge } from "../src/lib/tabular";
import { defaultFetcher, readJson, readLimited, readText } from "../src/lib/sources/http";
import { cachedHealth, clearHealthCache } from "../src/app/api/health/cache";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function waitFor(cond: () => boolean, ms: number, what: string) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return;
    await sleep(25);
  }
  assert.fail(`timed out waiting for ${what}`);
}
const tmp = () => mkdtempSync(path.join(os.tmpdir(), "hardening-"));

/** A child that writes its pid to argv[1] and then sleeps; with `stubborn` it ignores SIGTERM. */
const sleeper = (stubborn: boolean) =>
  `require("fs").writeFileSync(process.argv[1], String(process.pid));${stubborn ? 'process.on("SIGTERM",()=>{});' : ""}setInterval(()=>{},1000)`;

/* ---------- 1. Child processes ---------- */

for (const stubborn of [false, true]) {
  test(`server SIGTERM takes its children with it (${stubborn ? "a child that ignores SIGTERM is SIGKILLed" : "a child that obeys SIGTERM"})`, async () => {
    const dir = tmp();
    const pidFile = path.join(dir, "child.pid");
    const harness = path.join(dir, "harness.mts");
    // A small stand-in for the server: installs the same hook instrumentation.ts installs, and has one child running through the shared runner.
    writeFileSync(
      harness,
      `import { installChildCleanup, runCaptured } from ${JSON.stringify(path.resolve("src/lib/children.ts"))};
installChildCleanup();
runCaptured(process.execPath, ["-e", ${JSON.stringify(sleeper(stubborn))}, ${JSON.stringify(pidFile)}], { stdin: "", timeoutMs: 600000 }).catch(() => {});
console.log("up");`,
    );
    const server = spawn(process.execPath, ["--import", "tsx", harness], { stdio: ["ignore", "pipe", "inherit"] });
    let childPid = 0;
    try {
      await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "", 15_000, "the child to start");
      childPid = Number(readFileSync(pidFile, "utf8"));
      assert.ok(isAlive(childPid));
      const exited = new Promise<number | null>((res) => server.once("exit", (code) => res(code)));
      server.kill("SIGTERM");
      assert.equal(await exited, 143, "the server still exits on SIGTERM");
      await waitFor(() => !isAlive(childPid), 3_000, "the child to be gone");
    } finally {
      server.kill("SIGKILL");
      if (childPid && isAlive(childPid)) process.kill(childPid, "SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("a timed-out child that ignores SIGTERM is SIGKILLed after the grace period", async () => {
  const dir = tmp();
  const pidFile = path.join(dir, "child.pid");
  let pid = 0;
  try {
    await assert.rejects(
      runCaptured(process.execPath, ["-e", sleeper(true), pidFile], { stdin: "", timeoutMs: 700, killGraceMs: 300 }),
      /timed out after 700 ms/,
    );
    pid = Number(readFileSync(pidFile, "utf8"));
    await waitFor(() => !isAlive(pid), 3_000, "the stubborn child to be killed");
    await waitFor(() => liveChildCount() === 0, 3_000, "the registry to empty");
  } finally {
    if (pid && isAlive(pid)) process.kill(pid, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("child output is capped: a runaway child is stopped with a clear error", async () => {
  const flood = 'const b="x".repeat(65536);const t=setInterval(()=>process.stdout.write(b),1);process.on("SIGTERM",()=>process.exit(0))';
  await assert.rejects(runCaptured(process.execPath, ["-e", flood], { stdin: "", timeoutMs: 30_000, maxBytes: 1_000_000 }), /output was larger than 1 MB|larger than 1000000 bytes|larger than 1 MB/);
  await waitFor(() => liveChildCount() === 0, 5_000, "the flooding child to be gone");
  // The shared runner uses the 20 MB default.
  await assert.rejects(spawnRunner(process.execPath, ["-e", flood], "", 60_000), /larger than 20 MB/);
  await waitFor(() => liveChildCount() === 0, 5_000, "the flooding child to be gone");
});

/* ---------- 2. CV import accounting and the PDF number check ---------- */

const PDF = Buffer.from("%PDF-1.4\n% fake\n");
const FULL_TEXT = "Meera Kulkarni. Product Manager at Cartwise 2022 to now. Reduced handling time by 27% for dispatchers and shipped a slotting tool used by 45 customers. ".repeat(2);
const reply = (over: Record<string, unknown> = {}) => ({
  name: "Meera Kulkarni",
  contact: { firstName: "Meera", lastName: "Kulkarni", email: "", phone: "", location: "", linkedin: "", website: "", github: "" },
  headline: "", summary: "",
  roles: [{ id: "r1", company: "Cartwise", title: "PM", start: "2022-03", end: "", location: "" }],
  achievements: [
    { id: "a1", roleId: "r1", text: "Reduced handling time for dispatchers", metric: "reduced handling time by 27%", source: "Reduced handling time by 27%" },
    // The model quotes a "source" that contains the invented 50, which is exactly what the old check trusted.
    { id: "a2", roleId: "r1", text: "Cut regressions", metric: "cut regressions by 50%", source: "Cut regressions by 50%" },
  ],
  skills: [], education: [], languages: [], notes: [],
  fullText: FULL_TEXT,
  ...over,
});
class FakePdfModel implements FileJsonModel {
  calls: (JsonCall & { dir: string; fileName: string })[] = [];
  constructor(private out: unknown, private fail?: Error) {}
  async runJsonWithFile(call: JsonCall & { dir: string; fileName: string }) {
    this.calls.push(call);
    if (this.fail) throw this.fail;
    return this.out;
  }
}
const noText = { async runJson(): Promise<unknown> { throw new Error("not used"); } };

test("PDF import: a metric whose number is not in the returned full text is stripped and reported, even if the quoted source has it", async () => {
  const fake = new FakePdfModel(reply());
  const r = await importCv({ kind: "file", name: "cv.pdf", data: PDF }, { model: noText, fileModel: fake });
  assert.equal(r.via, "pdf");
  assert.ok((CV_PDF_SCHEMA.required as readonly string[]).includes("fullText"));
  assert.deepEqual(fake.calls[0].schema, CV_PDF_SCHEMA);
  assert.match(fake.calls[0].system, /fullText/);
  assert.equal(r.profile.achievements[0].metric, "reduced handling time by 27%", "a number that is in the text is kept");
  assert.equal(r.profile.achievements[1].metric, undefined, "50 is not in the document: removed");
  assert.ok(r.warnings.some((w) => /a2: removed the metric "cut regressions by 50%" because 50 isn't in your CV/.test(w)), r.warnings.join("|"));
});

test("PDF import: without the full text the user is told the check was weaker", async () => {
  const r = await importCv({ kind: "file", name: "cv.pdf", data: PDF }, { model: noText, fileModel: new FakePdfModel(reply({ fullText: "" })) });
  assert.match(r.warnings[0], /full text wasn't returned/);
});

test("CV import counts against the daily Claude cap and is recorded in llm_calls", async () => {
  const db = openDb(":memory:");
  const text = "Meera Kulkarni, product manager. Reduced handling time by 27% for 1,200 dispatchers at Cartwise since 2022. ".repeat(3);
  let called = 0;
  const model = { async runJson() { called++; return reply(); } };
  await importCv({ kind: "text", text }, { model, db, dailyCap: 2 });
  assert.equal(callsToday(db, "claude-code"), 1);
  const row = db.prepare("SELECT engine, purpose, error FROM llm_calls").get() as { engine: string; purpose: string; error: string | null };
  assert.deepEqual({ ...row }, { engine: "claude-code", purpose: "import", error: null });
  await importCv({ kind: "file", name: "cv.pdf", data: PDF }, { model, fileModel: new FakePdfModel(reply()), db, dailyCap: 2 });
  assert.equal(callsToday(db, "claude-code"), 2);
  // At the cap: refused before anything runs, and no call is recorded.
  await assert.rejects(importCv({ kind: "text", text }, { model, db, dailyCap: 2 }), /daily Claude Code cap \(2\) would be exceeded/);
  await assert.rejects(importCv({ kind: "file", name: "cv.pdf", data: PDF }, { model, fileModel: new FakePdfModel(reply()), db, dailyCap: 2 }), /daily Claude Code cap/);
  assert.equal(called, 1);
  assert.equal(callsToday(db, "claude-code"), 2);
  // A failing call is recorded with its error, like tailoring does.
  await assert.rejects(importCv({ kind: "file", name: "cv.pdf", data: PDF }, { model, fileModel: new FakePdfModel(null, new Error("boom")), db, dailyCap: 5 }), /boom/);
  assert.equal((db.prepare("SELECT error FROM llm_calls ORDER BY id DESC LIMIT 1").get() as { error: string }).error, "boom");
});

/* ---------- 3. PYTHON_BIN and the managed environment ---------- */

function fakePython(installed: Record<string, string | null>, versions: Record<string, string>, siteCode = 0): { runner: CommandRunner; log: string[][] } {
  const log: string[][] = [];
  const runner: CommandRunner = async (cmd, args) => {
    log.push([cmd, ...args]);
    if (!(cmd in versions)) throw new Error(`spawn ${cmd} ENOENT`);
    if (args[0] === "-c" && args[1].includes("version_info")) return { code: 0, stdout: `${versions[cmd]}\n`, stderr: "" };
    if (args[0] === "-c" && args[1].includes("python-jobspy")) {
      const v = installed[cmd];
      return v ? { code: 0, stdout: `${v}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "PackageNotFoundError" };
    }
    return { code: siteCode, stdout: "", stderr: siteCode ? '{"error":"python-jobspy is not installed."}' : "" };
  };
  return { runner, log };
}

test("PYTHON_BIN: status says it wins, and Install refuses instead of building an environment nobody uses", async () => {
  const venv = managedPython();
  const probe = { env: { PYTHON_BIN: "/opt/mine/python3" }, exists: (f: string) => f === venv, list: () => [] as string[] };
  const fake = fakePython({ [venv]: JOBSPY_VERSION, "/opt/mine/python3": JOBSPY_VERSION }, { [venv]: "3.12.1", "/opt/mine/python3": "3.12.2" });
  const st = await jobspyStatus({ runner: fake.runner, probe });
  assert.equal(st.pythonBinOverride, "/opt/mine/python3");
  assert.equal(st.python, "/opt/mine/python3");
  assert.match(st.summary, /PYTHON_BIN is set, so searches use \/opt\/mine\/python3 and the managed environment is ignored/);
  assert.equal(st.canInstall, false);
  fake.log.length = 0;
  await assert.rejects(installJobspy({ runner: fake.runner, probe }), /PYTHON_BIN is set to \/opt\/mine\/python3.*ignore the managed environment/);
  assert.equal(fake.log.length, 0, "nothing was run or built");
  // Without PYTHON_BIN the same machine has no override.
  const plain = await jobspyStatus({ runner: fake.runner, probe: { ...probe, env: {} } });
  assert.equal(plain.pythonBinOverride, null);
  assert.equal(plain.canInstall, true);
});

test("PYTHON_BIN older than 3.10: status says too old, and a search fails with one actionable line (not 'not installed')", async () => {
  const probe = { env: { PYTHON_BIN: "/usr/bin/python3" }, exists: () => false, list: () => [] as string[] };
  const fake = fakePython({}, { "/usr/bin/python3": "3.9.6" }, 2);
  const st = await jobspyStatus({ runner: fake.runner, probe });
  assert.equal(st.pythonRecent, false);
  assert.match(st.summary, /Python 3\.9\.6 is too old/);
  assert.equal(st.ready, false);
  // A real (tiny) interpreter stand-in that reports 3.9.6, so the failure path can ask it.
  const dir = tmp();
  const old = path.join(dir, "python3");
  writeFileSync(old, "#!/bin/sh\necho 3.9.6\n", { mode: 0o755 });
  try {
    await assert.rejects(
      fetchSearchSite(0, "indeed", async () => ({ code: 2, stdout: "", stderr: '{"error":"python-jobspy is not installed."}' }), old),
      (err: Error) => err instanceof SidecarUnavailable && /^Python 3\.9\.6 at .*python3 is too old \(3\.10 or newer is needed\)\./.test(err.message) && !/not installed/.test(err.message),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // A current Python with the add-on missing still gets the sidecar's own message.
  const ok = fakePython({}, { "/x/python3": "3.12.0" }, 2);
  await assert.rejects(fetchSearchSite(0, "indeed", ok.runner, "/x/python3"), /python-jobspy is not installed/);
});

test("a different python-jobspy version is a visible 'needs update' state (still runnable)", async () => {
  const venv = managedPython();
  const probe = { env: {}, exists: (f: string) => f === venv, list: () => [] as string[] };
  const st = await jobspyStatus({ ...fakePython({ [venv]: "1.1.80" }, { [venv]: "3.12.1" }), probe });
  assert.equal(st.needsUpdate, true);
  assert.equal(st.ready, true);
  assert.match(st.summary, /Needs update.*1\.1\.80/);
  assert.equal(st.canInstall, true);
  const exact = await jobspyStatus({ ...fakePython({ [venv]: JOBSPY_VERSION }, { [venv]: "3.12.1" }), probe });
  assert.equal(exact.needsUpdate, false);
});

/* ---------- 4. Size caps ---------- */

/** A one-entry zip whose entry is `size` zero bytes, deflated (a few dozen KB on disk). */
function bombZip(name: string, size: number, files = 1): Buffer {
  const data = deflateRawSync(Buffer.alloc(size));
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (let i = 0; i < files; i++) {
    const n = Buffer.from(files === 1 ? name : `${i}-${name}`);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(size, 22);
    lh.writeUInt16LE(n.length, 26);
    locals.push(lh, n, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(size, 24);
    ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files, 8);
  end.writeUInt16LE(files, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

test("zip: an entry that inflates past the limit is refused, as is an archive whose entries add up past it", () => {
  assert.equal(unzip(bombZip("a.xml", 1_000_000)).get("a.xml")!.length, 1_000_000, "normal files still open");
  assert.throws(() => unzip(bombZip("xl/worksheets/sheet1.xml", MAX_ZIP_ENTRY + 1)), ZipTooLarge);
  assert.throws(() => parseXlsx(bombZip("xl/worksheets/sheet1.xml", 100 * 1024 * 1024)), /expands to more than 64 MB/);
  // Three 30 MB parts: each under the entry limit, 90 MB together.
  assert.throws(() => unzip(bombZip("p.xml", 30 * 1024 * 1024, 3)), ZipTooLarge);
  // A .docx bomb keeps the size message instead of "isn't a readable .docx".
  assert.throws(() => docxToText(bombZip("word/document.xml", 100 * 1024 * 1024)), /expands to more than 64 MB/);
});

const respond = (body: string | Uint8Array, headers: Record<string, string> = {}) => new Response(body as BodyInit, { headers });

test("responses: readLimited stops at the cap, by declared length and by actual bytes", async () => {
  assert.equal((await readLimited(respond("hello"), 10)).toString(), "hello");
  await assert.rejects(readLimited(respond("x".repeat(5000)), 1000), /larger than 0 MB|larger than 1 MB|was not read/);
  // Declared too large: refused before reading.
  const declared = respond("tiny", { "content-length": "999999999" });
  await assert.rejects(readText(declared, 1000), /was not read/);
  // A stream with no length that keeps going.
  let sent = 0;
  const endless = new Response(new ReadableStream({ pull(c) { sent += 65536; c.enqueue(new Uint8Array(65536)); }, }));
  await assert.rejects(readText(endless, 200_000), /was not read/);
  await sleep(10);
  assert.ok(sent < 2_000_000, `stopped reading early (${sent} bytes pulled)`);
  assert.deepEqual(await readJson(respond('{"a":1}')), { a: 1 });
  await assert.rejects(readJson(respond("<html>")), /not JSON/);
});

test("the job-feed fetcher refuses an oversized answer from a user-supplied address", async () => {
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/small") return void res.end('{"jobs":[]}');
    res.write('{"pad":"');
    const chunk = "a".repeat(1 << 20);
    let n = 0;
    const next = () => {
      while (n < 30) {
        n++;
        if (!res.write(chunk)) return void res.once("drain", next);
      }
      res.end('"}');
    };
    next();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    assert.deepEqual(await defaultFetcher(`${base}/small`), { jobs: [] });
    await assert.rejects(defaultFetcher(`${base}/big`), /larger than 25 MB/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

/* ---------- 5. Extension: say which address was tried ---------- */

test("extension: when the app can't be reached, the log and the result name the address tried and where to look", async () => {
  const store: Record<string, unknown> = { appUrl: "http://127.0.0.1:3717/", token: "t", enabled: true, log: [] };
  const noop = { addListener() {} };
  Object.assign(globalThis, {
    self: globalThis,
    chrome: {
      storage: { local: { get: async () => ({ ...store }), set: async (v: Record<string, unknown>) => void Object.assign(store, v) } },
      runtime: { onInstalled: noop, onStartup: noop, onMessage: noop },
      alarms: { create() {}, onAlarm: noop },
    },
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
  try {
    // @ts-expect-error the extension is plain JavaScript
    const { poll, unreachableMessage } = (await import("../extension/background.js")) as { poll(): Promise<{ error?: string }>; unreachableMessage(b: string): string };
    const res = await poll();
    assert.equal(res.error, "Can't reach the app at http://127.0.0.1:3717. Open Job Search AI and compare the address under Automation.");
    assert.equal(res.error, unreachableMessage("http://127.0.0.1:3717"));
    assert.match((store.log as { message: string }[])[0].message, /http:\/\/127\.0\.0\.1:3717.*Automation/);
    // The popup says the same thing (it is not a module, so check the source).
    assert.match(readFileSync(path.resolve("extension/popup.js"), "utf8"), /Can't reach the app at \$\{base\}\. Open Job Search AI and compare the address under Automation\./);
  } finally {
    globalThis.fetch = realFetch;
  }
});

/* ---------- 6. /api/health cache ---------- */

test("health: an engine is checked once per 30 s; fresh=1 checks again", async () => {
  clearHealthCache();
  let n = 0;
  const check = async () => ({ ok: true, detail: `check ${++n}` });
  const t0 = 1_000_000;
  assert.equal((await cachedHealth("claude-code", check, { now: t0 })).detail, "check 1");
  assert.equal((await cachedHealth("claude-code", check, { now: t0 + 29_000 })).detail, "check 1", "cached");
  assert.equal((await cachedHealth("local-ollama", check, { now: t0 + 29_000 })).detail, "check 2", "per engine");
  assert.equal((await cachedHealth("claude-code", check, { now: t0 + 31_000 })).detail, "check 3", "expired");
  assert.equal((await cachedHealth("claude-code", check, { now: t0 + 32_000, fresh: true })).detail, "check 4", "bypassed");
  assert.equal((await cachedHealth("claude-code", check, { now: t0 + 33_000 })).detail, "check 4", "and the fresh answer is now the cached one");
  // Concurrent callers share one check.
  clearHealthCache();
  n = 0;
  await Promise.all([cachedHealth("x", check, { now: t0 }), cachedHealth("x", check, { now: t0 }), cachedHealth("x", check, { now: t0 })]);
  assert.equal(n, 1);
  clearHealthCache();
});
