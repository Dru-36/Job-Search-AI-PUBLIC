import { existsSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnRunner, type CommandRunner } from "../engines/claude-code";
import { userPath } from "../paths";

/**
 * The managed Python environment behind LinkedIn, Indeed and Naukri search.
 *
 * It lives in `userPath("python")` (inside your data folder, never the app bundle or the repo): a venv built
 * from a Python you already have, with python-jobspy installed at one exact version. The app builds it for
 * you from the Job searches page, so nobody needs a terminal.
 */

/** The one python-jobspy version this app is tested with (latest on PyPI when pinned: 2026-11). */
export const JOBSPY_VERSION = "1.4.1";
/** Every python-jobspy release needs at least this Python. Apple's own /usr/bin/python3 is 3.9, which is too old. */
export const MIN_PYTHON: [number, number] = [3, 10];
export const MANAGED_DIR = "python";
/** Where the packaged app keeps the script (resolved by appPath in jobspy.ts). */
export const SIDECAR_SCRIPT = "scripts/jobspy_fetch.py";

export const PYTHON_HELP =
  "LinkedIn, Indeed and Naukri search needs Python 3.10 or newer, and this Mac has none. " +
  "Install the current Python from python.org/downloads (open the downloaded .pkg and click through it), then press Install again. " +
  "Apple's built-in Python (from the Xcode command line tools) is version 3.9 and is too old.";

/* ---------- Finding Python ---------- */

export interface Probe {
  env?: Record<string, string | undefined>;
  exists?: (file: string) => boolean;
  /** Lists directory entries; replaced in tests. */
  list?: (dir: string) => string[];
  home?: string;
}

const defaultList = (dir: string): string[] => {
  try {
    return readdirSync(/*turbopackIgnore: true*/ dir);
  } catch {
    return [];
  }
};

/**
 * Folder of the managed venv. With JOB_HOME set (the Mac app) it is inside your data folder. Without it,
 * personal files live in the project folder, and a venv there breaks `next build`: its python is a link
 * to an interpreter outside the project, which the bundler refuses to follow. So it goes in your home folder.
 */
export function managedDir(env: Record<string, string | undefined> = process.env): string {
  if (env.JOB_HOME?.trim()) return userPath(MANAGED_DIR);
  return [os.homedir(), "Library", "Application Support", "Job Search AI", MANAGED_DIR].join(path.sep);
}

/** Path of the managed venv's python (a venv on macOS has bin/python3). */
export function managedPython(): string {
  // Joined by hand: a path.join here makes the bundler search the project for matching files at build time.
  return [managedDir(), "bin", "python3"].join(path.sep);
}

const versionKey = (name: string): number => {
  const m = name.match(/(\d+)\.(\d+)/);
  return m ? Number(m[1]) * 1000 + Number(m[2]) : 0;
};

/**
 * Every Python this app will look at, best first. A Mac app has no shell PATH, so the usual install
 * locations are named outright: Homebrew, python.org, uv and pyenv. Apple's /usr/bin/python3 comes last
 * (it is 3.9). The bare name "python3" ends the list so a PATH that does work still gets a chance.
 */
export function pythonCandidates(probe: Probe = {}): string[] {
  const env = probe.env ?? process.env;
  const exists = probe.exists ?? existsSync;
  const list = probe.list ?? defaultList;
  const home = probe.home ?? os.homedir();
  const out: string[] = [];
  const add = (p: string | undefined) => {
    if (p && !out.includes(p)) out.push(p);
  };

  add(env.PYTHON_BIN?.trim() || undefined);
  const managed = managedPython();
  if (exists(managed)) add(managed);

  for (const p of ["/opt/homebrew/bin/python3", "/usr/local/bin/python3"]) if (exists(p)) add(p);
  // python.org installer: /Library/Frameworks/Python.framework/Versions/3.13/bin/python3
  const fw = "/Library/Frameworks/Python.framework/Versions";
  for (const v of list(fw).sort((a, b) => versionKey(b) - versionKey(a))) {
    const p = path.join(/*turbopackIgnore: true*/ fw, v, "bin", "python3");
    if (exists(p)) add(p);
  }
  // Homebrew's versioned installs, uv-managed and pyenv Pythons.
  for (const dir of ["/opt/homebrew/bin", "/usr/local/bin"]) {
    for (const f of list(dir).filter((n) => /^python3\.\d+$/.test(n)).sort((a, b) => versionKey(b) - versionKey(a))) add(path.join(/*turbopackIgnore: true*/ dir, f));
  }
  const uv = path.join(/*turbopackIgnore: true*/ home, ".local", "share", "uv", "python");
  for (const d of list(uv).sort((a, b) => versionKey(b) - versionKey(a))) {
    const p = path.join(/*turbopackIgnore: true*/ uv, d, "bin", "python3");
    if (exists(p)) add(p);
  }
  const pyenv = path.join(/*turbopackIgnore: true*/ home, ".pyenv", "versions");
  for (const d of list(pyenv).sort((a, b) => versionKey(b) - versionKey(a))) {
    const p = path.join(/*turbopackIgnore: true*/ pyenv, d, "bin", "python3");
    if (exists(p)) add(p);
  }
  if (exists("/usr/bin/python3")) add("/usr/bin/python3");
  add("python3");
  return out;
}

/**
 * The Python the sidecar runs with: PYTHON_BIN, else the managed venv, else the first system Python found
 * (see pythonCandidates), else plain "python3".
 */
export function resolvePython(probe: Probe = {}): string {
  const env = probe.env ?? process.env;
  const exists = probe.exists ?? existsSync;
  const bin = env.PYTHON_BIN?.trim();
  if (bin) return bin;
  const managed = managedPython();
  if (exists(managed)) return managed;
  const rest = pythonCandidates({ ...probe, env: { ...env, PYTHON_BIN: "" } });
  return rest[0] ?? "python3";
}

/* ---------- Status ---------- */

export interface PythonInfo {
  path: string;
  version: [number, number, number];
}

export const versionText = (v: [number, number, number]) => v.join(".");
export const pythonOk = (v: [number, number, number]) => v[0] > MIN_PYTHON[0] || (v[0] === MIN_PYTHON[0] && v[1] >= MIN_PYTHON[1]);

const VERSION_CODE = "import sys; print('.'.join(map(str, sys.version_info[:3])))";

/** Parses "3.12.4" (the output of VERSION_CODE). */
export function parsePythonVersion(out: string): [number, number, number] | null {
  const m = out.trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

async function probePython(bin: string, run: CommandRunner): Promise<PythonInfo | null> {
  try {
    const r = await run(bin, ["-c", VERSION_CODE], "", 10_000);
    if (r.code !== 0) return null;
    const version = parsePythonVersion(r.stdout);
    return version ? { path: bin, version } : null;
  } catch {
    return null;
  }
}

const PKG_CODE = "import importlib.metadata as m; print(m.version('python-jobspy'))";

/** Parses pip/importlib output for the installed python-jobspy version; null when it isn't installed. */
export function parseJobspyVersion(out: string): string | null {
  const m = out.trim().match(/^(\d+(?:\.\d+)+)\b/);
  return m ? m[1] : null;
}

export interface JobspyStatus {
  /** A Python that can run the sidecar was found. */
  pythonFound: boolean;
  python: string | null;
  pythonVersion: string | null;
  /** Python is at least 3.10. */
  pythonRecent: boolean;
  /** The managed venv exists. */
  venvPresent: boolean;
  /** python-jobspy version installed in the Python the sidecar uses, if any. */
  installedVersion: string | null;
  pinned: string;
  /** Installed at the pinned version and ready to search. */
  ready: boolean;
  /** An installed copy at another version: works, but isn't the tested one. */
  versionMismatch: boolean;
  /** Plain-words state for the page and the health line. */
  summary: string;
  /** Whether Install can do anything right now (a Python 3.10+ exists somewhere, and PYTHON_BIN isn't overriding the managed one). */
  canInstall: boolean;
  /** The PYTHON_BIN setting, when set: searches use it and the managed environment is ignored. */
  pythonBinOverride: string | null;
  /** The add-on is installed but at a different version than the pinned one; Install fixes it. */
  needsUpdate: boolean;
}

/** What Install says when PYTHON_BIN is set: building the managed environment would change nothing. */
export const pythonBinBlocksInstall = (bin: string) =>
  `PYTHON_BIN is set to ${bin}, so searches use that Python and ignore the managed environment. Installing here would build something that is never used. ` +
  "Remove the PYTHON_BIN setting and press Install again, or install python-jobspy into that Python yourself.";

/** One line for a search that fails on a Python older than 3.10; null when the version is fine or can't be read. */
export async function oldPythonMessage(python: string, run: CommandRunner = spawnRunner, env: Record<string, string | undefined> = process.env): Promise<string | null> {
  const info = await probePython(python, run);
  if (!info || pythonOk(info.version)) return null;
  const fix = env.PYTHON_BIN?.trim() ? "PYTHON_BIN points at it: point it at a newer Python or remove it." : "Open Job searches and press Install.";
  return `Python ${versionText(info.version)} at ${python} is too old (3.10 or newer is needed). ${fix}`;
}

export interface StatusDeps {
  runner?: CommandRunner;
  probe?: Probe;
}

/** What is installed right now. Never throws. */
export async function jobspyStatus(deps: StatusDeps = {}): Promise<JobspyStatus> {
  const run = deps.runner ?? spawnRunner;
  const exists = deps.probe?.exists ?? existsSync;
  const venvPresent = exists(managedPython());
  const bin = resolvePython(deps.probe);
  const info = await probePython(bin, run);
  const override = (deps.probe?.env ?? process.env).PYTHON_BIN?.trim() || null;
  const base = { pinned: JOBSPY_VERSION, venvPresent, python: info?.path ?? null, pythonBinOverride: override };
  const withOverride = (text: string) =>
    override ? `PYTHON_BIN is set, so searches use ${override} and the managed environment is ignored. ${text}` : text;
  if (!info) {
    const alt = await findInstallPython(deps);
    return {
      ...base, pythonFound: false, pythonVersion: null, pythonRecent: false, installedVersion: null, ready: false,
      versionMismatch: false, needsUpdate: false, canInstall: Boolean(alt) && !override,
      summary: withOverride(override ? `${override} did not run as a Python.` : alt ? "Not installed yet." : "Python was not found on this Mac."),
    };
  }
  const recent = pythonOk(info.version);
  let installed: string | null = null;
  if (recent) {
    try {
      const r = await run(info.path, ["-c", PKG_CODE], "", 15_000);
      installed = r.code === 0 ? parseJobspyVersion(r.stdout) : null;
    } catch {
      installed = null;
    }
  }
  const ready = installed === JOBSPY_VERSION;
  const alt = recent ? info : await findInstallPython(deps);
  let summary: string;
  if (ready) summary = `Installed (python-jobspy ${installed}).`;
  else if (installed) summary = `Needs update: python-jobspy ${installed} is installed, the tested version is ${JOBSPY_VERSION}. It will usually still work; Install updates it.`;
  else if (!recent) summary = `Python ${versionText(info.version)} is too old (3.10 or newer is needed).`;
  else summary = "Not installed yet.";
  return {
    ...base, pythonFound: true, pythonVersion: versionText(info.version), pythonRecent: recent, installedVersion: installed,
    ready: ready || Boolean(installed), versionMismatch: Boolean(installed) && !ready, needsUpdate: Boolean(installed) && !ready,
    canInstall: Boolean(alt) && !override, summary: withOverride(summary),
  };
}

/** The first Python (3.10 or newer) that can build the venv, skipping the managed venv itself. */
export async function findInstallPython(deps: StatusDeps = {}): Promise<PythonInfo | null> {
  const run = deps.runner ?? spawnRunner;
  const managed = managedPython();
  for (const bin of pythonCandidates(deps.probe)) {
    if (bin === managed) continue;
    const info = await probePython(bin, run);
    if (info && pythonOk(info.version)) return info;
  }
  return null;
}

/* ---------- Install ---------- */

export interface InstallDeps extends StatusDeps {
  onProgress?: (message: string) => void;
  /** Replaces rmSync for the old venv (tests). */
  removeDir?: (dir: string) => void;
}

const TEN_MIN = 600_000;

function lastLine(text: string): string {
  return text.trim().split("\n").filter(Boolean).pop() ?? "";
}

/**
 * Builds the managed venv and installs the pinned python-jobspy. Throws an Error with a plain-words message
 * on failure (no Python 3.10+, no network, pip failing); progress lines go to onProgress.
 */
export async function installJobspy(deps: InstallDeps = {}): Promise<JobspyStatus> {
  const run = deps.runner ?? spawnRunner;
  const say = deps.onProgress ?? (() => {});
  const venvDir = managedDir();
  const override = (deps.probe?.env ?? process.env).PYTHON_BIN?.trim();
  if (override) throw new Error(pythonBinBlocksInstall(override));

  say("Looking for Python 3.10 or newer");
  const py = await findInstallPython(deps);
  if (!py) {
    const any = await probePython("python3", run);
    throw new Error(any && !pythonOk(any.version) ? `${PYTHON_HELP} (Found Python ${versionText(any.version)}.)` : PYTHON_HELP);
  }
  say(`Using Python ${versionText(py.version)} at ${py.path}`);

  (deps.removeDir ?? ((d) => rmSync(/*turbopackIgnore: true*/ d, { recursive: true, force: true })))(venvDir);
  say("Creating a private Python environment in your data folder");
  const venv = await run(py.path, ["-m", "venv", venvDir], "", TEN_MIN);
  if (venv.code !== 0) {
    throw new Error(`Could not create the Python environment: ${lastLine(venv.stderr) || `exit ${venv.code}`}`);
  }

  const vpy = managedPython();
  say(`Downloading and installing python-jobspy ${JOBSPY_VERSION} (about a minute)`);
  const pip = await run(vpy, ["-m", "pip", "install", "--disable-pip-version-check", "--no-input", `python-jobspy==${JOBSPY_VERSION}`], "", TEN_MIN);
  if (pip.code !== 0) {
    const why = lastLine(pip.stderr) || `exit ${pip.code}`;
    const net = /connection|resolve|network|timed out|SSL|Temporary failure/i.test(pip.stderr);
    throw new Error(`Could not install python-jobspy: ${why}${net ? ". Check that this Mac is online and try again." : ""}`);
  }

  say("Checking the install");
  const status = await jobspyStatus({ ...deps, probe: { ...(deps.probe ?? {}), env: { ...(deps.probe?.env ?? process.env), PYTHON_BIN: "" } } });
  if (status.installedVersion !== JOBSPY_VERSION) throw new Error("The install finished but python-jobspy could not be loaded. Try Install again.");
  say(`Installed python-jobspy ${JOBSPY_VERSION}`);
  return status;
}
