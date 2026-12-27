import path from "node:path";

/**
 * Where files live.
 *
 * - userRoot(): your personal files (profile, watch list, search and board configs). `JOB_HOME`
 *   when set, so a packaged desktop app can keep them outside its bundle; otherwise the project
 *   folder, exactly as before.
 * - appRoot(): the app's own files (committed `*.example.json`, `scripts/`). Always the project folder.
 */
export function userRoot(): string {
  const home = process.env.JOB_HOME?.trim();
  return home ? path.resolve(/*turbopackIgnore: true*/ home) : process.cwd();
}

export function appRoot(): string {
  return process.cwd();
}

/** Personal files, relative to userRoot(). */
export const PERSONAL_FILES = {
  profile: "profile/profile.json",
  companies: "config/companies.json",
  search: "config/search.json",
  boards: "config/boards.json",
} as const;

/** Committed examples, relative to appRoot(). */
export const EXAMPLE_FILES = {
  profile: "profile/profile.example.json",
  companies: "config/companies.example.json",
  search: "config/search.example.json",
  boards: "config/boards.example.json",
} as const;

/** Absolute path of a file under userRoot(). */
export function userPath(rel: string): string {
  return path.join(/*turbopackIgnore: true*/ userRoot(), rel);
}

/** Absolute path of a file under appRoot(). */
export function appPath(rel: string): string {
  return path.join(/*turbopackIgnore: true*/ appRoot(), rel);
}
