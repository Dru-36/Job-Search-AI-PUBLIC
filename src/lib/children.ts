import { spawn, type ChildProcess } from "node:child_process";

/**
 * One place for every long-running child process the server starts (the Claude Code CLI, the Python
 * sidecar): a registry so they can be stopped when the server is, a timeout that really ends the child,
 * and a cap on what is read back from it.
 */

export const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;
/** After SIGTERM, how long a child gets before SIGKILL. */
export const KILL_GRACE_MS = 5_000;

// Kept on globalThis: the server bundles this module more than once (the start-up hook and the request
// handlers each get a copy), and the copy that handles the quit signal must see children started by the others.
const live: Set<ChildProcess> = ((globalThis as { __jobLiveChildren?: Set<ChildProcess> }).__jobLiveChildren ??= new Set<ChildProcess>());

/** How many children are running right now (for tests and diagnostics). */
export const liveChildCount = () => live.size;

const alive = (c: ChildProcess) => c.exitCode === null && c.signalCode === null;

function send(c: ChildProcess, signal: NodeJS.Signals) {
  try {
    c.kill(signal);
  } catch {
    /* already gone */
  }
}

/** SIGTERM now, SIGKILL after `graceMs` if it is still running. The timer never keeps the server alive. */
export function terminate(c: ChildProcess, graceMs = KILL_GRACE_MS): void {
  if (!alive(c)) return;
  send(c, "SIGTERM");
  const t = setTimeout(() => alive(c) && send(c, "SIGKILL"), graceMs);
  t.unref();
  c.once("exit", () => clearTimeout(t));
}

export function terminateAll(graceMs = KILL_GRACE_MS): void {
  for (const c of live) terminate(c, graceMs);
}

export interface CaptureOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stdin: string;
  timeoutMs: number;
  /** Error message when the timeout fires; default "timed out after N ms". */
  timeoutMessage?: string;
  /** Stdout and stderr are each capped at this many bytes (default 20 MB). */
  maxBytes?: number;
  /** Delay between SIGTERM and SIGKILL after a timeout or an output overflow (default 5 s). */
  killGraceMs?: number;
}

export interface Captured {
  code: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Runs a command, feeds it stdin and collects its output. The child is registered while it runs; on timeout it
 * gets SIGTERM and then SIGKILL; output beyond the cap kills it and rejects with a clear error.
 */
export function runCaptured(cmd: string, args: string[], opts: CaptureOptions): Promise<Captured> {
  const cap = opts.maxBytes ?? MAX_OUTPUT_BYTES;
  const grace = opts.killGraceMs ?? KILL_GRACE_MS;
  const capText = cap >= 1024 * 1024 ? `${Math.round(cap / 1024 / 1024)} MB` : `${cap} bytes`;
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ["pipe", "pipe", "pipe"] });
    live.add(child);
    let stdout = "";
    let stderr = "";
    let outBytes = 0;
    let errBytes = 0;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      terminate(child, grace);
      finish(() => reject(new Error(opts.timeoutMessage ?? `timed out after ${opts.timeoutMs} ms`)));
    }, opts.timeoutMs);
    // Decode as a stream: a multi-byte character split across two chunks must not turn into "�".
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    const overflow = (which: string) => {
      terminate(child, grace);
      finish(() => reject(new Error(`${which} was larger than ${capText}; the process was stopped.`)));
    };
    child.stdout.on("data", (d: string) => {
      outBytes += Buffer.byteLength(d);
      if (outBytes > cap) return overflow("The output");
      if (!settled) stdout += d;
    });
    child.stderr.on("data", (d: string) => {
      errBytes += Buffer.byteLength(d);
      if (errBytes > cap) return overflow("The error output");
      if (!settled) stderr += d;
    });
    child.on("error", (err) => finish(() => reject(err)));
    child.on("close", (code) => {
      live.delete(child);
      finish(() => resolve({ code, stdout, stderr }));
    });
    // A child that dies before reading its input must not crash the server with EPIPE.
    child.stdin.on("error", () => {});
    child.stdin.end(opts.stdin);
  });
}

/* ---------- Server shutdown ---------- */

/** On server shutdown the children get less time than after a timeout: the Mac app SIGKILLs the server a few seconds after SIGTERM. */
export const SHUTDOWN_GRACE_MS = 2_000;

const SIGNALS = ["SIGTERM", "SIGINT"] as const;
const EXIT_CODE = { SIGTERM: 143, SIGINT: 130 } as const;

/**
 * Makes the server take its children with it. Next installs its own SIGTERM/SIGINT handler (it stops the
 * HTTP server, then calls process.exit); this one is added beside it, so Next's shutdown is untouched: it
 * only signals the children, and a final `exit` hook SIGKILLs any that ignored SIGTERM. When nothing else
 * handles the signal (a plain script), it also ends the process once the children are gone.
 * Safe to call many times.
 */
export function installChildCleanup(graceMs = SHUTDOWN_GRACE_MS): void {
  const g = globalThis as { __jobChildCleanup?: boolean };
  if (g.__jobChildCleanup) return;
  g.__jobChildCleanup = true;
  for (const sig of SIGNALS) {
    process.on(sig, () => {
      terminateAll(graceMs);
      if (process.listenerCount(sig) === 1) {
        // Ours is the only handler: Node's default "exit on signal" no longer applies, so do it here.
        const done = () => process.exit(EXIT_CODE[sig]);
        if (!live.size) return done();
        const poll = setInterval(() => !live.size && done(), 50);
        setTimeout(done, graceMs + 500).unref();
      }
    });
  }
  process.on("exit", () => {
    for (const c of live) if (alive(c)) send(c, "SIGKILL");
  });
}
