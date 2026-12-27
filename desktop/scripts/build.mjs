// Builds the Next standalone server, assembles it into desktop/build/server, and packages dist/Job Search AI.app (arm64).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packager } from "@electron/packager";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(desktop, "..");
const DIST_DIR = ".next-desktop"; // must match next.config.ts when JOB_DESKTOP_BUILD=1
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });
const t0 = Date.now();

if (!existsSync(path.join(root, "node_modules"))) run("npm", ["ci"], { cwd: root });
if (!existsSync(path.join(desktop, "assets", "icon.icns"))) run("node", ["scripts/make-icon.mjs"], { cwd: desktop });

console.log("== next build (standalone)");
rmSync(path.join(root, DIST_DIR), { recursive: true, force: true });
run("npx", ["next", "build"], { cwd: root, env: { ...process.env, JOB_DESKTOP_BUILD: "1" } });

console.log("== assemble server");
const standalone = path.join(root, DIST_DIR, "standalone");
const out = path.join(desktop, "build", "server");
rmSync(path.join(desktop, "build"), { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// Whitelist: the tracer drags in src/, tests/, docs/ and could pick up personal files, so copy only what runs.
for (const f of ["server.js", "package.json", "node_modules", DIST_DIR]) {
  cpSync(path.join(standalone, f), path.join(out, f), { recursive: true, verbatimSymlinks: true });
}
// The tracer copies only part of Playwright (no browsers.json, lib/, ...), which breaks PDF rendering. Use the whole packages.
for (const pkg of ["playwright", "playwright-core"]) {
  rmSync(path.join(out, "node_modules", pkg), { recursive: true, force: true });
  cpSync(path.join(root, "node_modules", pkg), path.join(out, "node_modules", pkg), { recursive: true, verbatimSymlinks: true });
}
rmSync(path.join(out, DIST_DIR, "cache"), { recursive: true, force: true });
cpSync(path.join(root, DIST_DIR, "static"), path.join(out, DIST_DIR, "static"), { recursive: true });
if (existsSync(path.join(root, "public"))) cpSync(path.join(root, "public"), path.join(out, "public"), { recursive: true });
mkdirSync(path.join(out, "profile"));
mkdirSync(path.join(out, "config"));
mkdirSync(path.join(out, "scripts"));
cpSync(path.join(root, "profile", "profile.example.json"), path.join(out, "profile", "profile.example.json"));
for (const f of readdirSync(path.join(root, "config")).filter((f) => f.endsWith(".example.json"))) {
  cpSync(path.join(root, "config", f), path.join(out, "config", f));
}
cpSync(path.join(root, "scripts", "jobspy_fetch.py"), path.join(out, "scripts", "jobspy_fetch.py"));

console.log("== package app");
const pkgOut = path.join(desktop, "dist", ".pkg");
rmSync(path.join(desktop, "dist"), { recursive: true, force: true });
await packager({
  dir: desktop, out: pkgOut, name: "Job Search AI", platform: "darwin", arch: "arm64", overwrite: true,
  icon: path.join(desktop, "assets", "icon.icns"), appBundleId: "local.jobsearchai.desktop", appCategoryType: "public.app-category.productivity",
  extraResource: [out], prune: true,
  ignore: [/^\/build($|\/)/, /^\/dist($|\/)/, /^\/scripts($|\/)/, /^\/README\.md$/],
  quiet: true,
});
const built = path.join(pkgOut, "Job Search AI-darwin-arm64", "Job Search AI.app");
// Ad-hoc signature (Apple Silicon refuses to run a modified bundle with a broken one).
run("codesign", ["--force", "--deep", "--sign", "-", built]);
renameSync(built, path.join(desktop, "dist", "Job Search AI.app"));
rmSync(pkgOut, { recursive: true, force: true });
console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s: ${path.join(desktop, "dist", "Job Search AI.app")}`);
