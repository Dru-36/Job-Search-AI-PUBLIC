import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Everything the resolver touches outside itself, so tests can fake it. */
export interface ClaudeBinDeps {
  env: Record<string, string | undefined>;
  home: string;
  exists: (file: string) => boolean;
  listDir: (dir: string) => string[];
  /** Runs a command; resolves with its exit code and stdout, rejects when it can't start or times out. */
  run: (cmd: string, args: string[], timeoutMs: number) => Promise<{ code: number | null; stdout: string }>;
}

const defaultRun: ClaudeBinDeps["run"] = (cmd, args, timeoutMs) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout) => {
      if (!err) return resolve({ code: 0, stdout: String(stdout) });
      const e = err as NodeJS.ErrnoException & { killed?: boolean };
      // A number is the program's own exit code; anything else (ENOENT, timeout) means it didn't run.
      if (typeof e.code === "number" && !e.killed) return resolve({ code: e.code, stdout: String(stdout) });
      reject(err);
    }),
  );

export const realClaudeBinDeps = (): ClaudeBinDeps => ({
  env: process.env,
  home: os.homedir(),
  exists: existsSync,
  listDir: (dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
  run: defaultRun,
});

/** Numeric dotted-version compare: 2.1.9 < 2.1.10. Missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Binaries bundled with the VS Code Claude Code extension, newest version first. */
export function vscodeClaudeBins(deps: Pick<ClaudeBinDeps, "home" | "listDir">): string[] {
  const dir = path.join(deps.home, ".vscode", "extensions");
  return deps
    .listDir(dir)
    .map((name) => ({ name, v: /^anthropic\.claude-code-(\d+(?:\.\d+)*)/.exec(name)?.[1] }))
    .filter((e): e is { name: string; v: string } => Boolean(e.v))
    .sort((a, b) => compareVersions(b.v, a.v))
    .map((e) => path.join(dir, e.name, "resources", "native-binary", "claude"));
}

async function works(deps: ClaudeBinDeps, bin: string): Promise<boolean> {
  try {
    return (await deps.run(bin, ["--version"], 10_000)).code === 0;
  } catch {
    return false;
  }
}

/**
 * Finds the Claude Code CLI. A GUI app has no shell PATH, so besides PATH this looks in the usual
 * install places and finally asks a login shell. `CLAUDE_BIN` always wins. Returns null if nothing works.
 */
export async function findClaudeBin(deps: ClaudeBinDeps = realClaudeBinDeps()): Promise<string | null> {
  const fromEnv = deps.env.CLAUDE_BIN?.trim();
  if (fromEnv) return fromEnv;
  if (await works(deps, "claude")) return "claude";
  const files = [
    path.join(deps.home, ".claude", "local", "claude"),
    path.join(deps.home, ".local", "bin", "claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    ...vscodeClaudeBins(deps),
  ];
  for (const file of files) if (deps.exists(file) && (await works(deps, file))) return file;
  try {
    const out = await deps.run("/bin/zsh", ["-lic", "command -v claude"], 8_000);
    // Login shells can print banners; the path is the last line that looks like one.
    const found = out.stdout.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("/")).pop();
    if (out.code === 0 && found && (await works(deps, found))) return found;
  } catch {
    // no login shell answer
  }
  return null;
}

let cached: Promise<string | null> | null = null;

/** Cached `findClaudeBin()`. A miss is not cached, so installing Claude later works without a restart. */
export function resolveClaudeBin(deps?: ClaudeBinDeps): Promise<string | null> {
  if (deps) return findClaudeBin(deps);
  cached ??= findClaudeBin().then((bin) => {
    if (!bin) cached = null;
    return bin;
  });
  return cached;
}

export interface ClaudeAccount {
  loggedIn: boolean;
  /** Plan name as the CLI reports it ("pro", "max", ...), when it does. */
  plan?: string;
}

/** Asks the CLI who it is logged in as (`claude auth status`). Never returns the email address. */
export async function claudeAccount(bin: string, run: ClaudeBinDeps["run"] = defaultRun): Promise<ClaudeAccount | null> {
  try {
    const out = await run(bin, ["auth", "status"], 10_000);
    const j = JSON.parse(out.stdout) as { loggedIn?: boolean; subscriptionType?: string; planTier?: string };
    return { loggedIn: Boolean(j.loggedIn), plan: j.subscriptionType ?? j.planTier };
  } catch {
    return null;
  }
}
