import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { PERSONAL_FILES, userPath } from "./paths";

const KEEP = 14;

/**
 * One copy a day of the database, profile, watch list and searches in <data>/backups/<date>, keeping the last 14.
 * To restore: quit the app and copy the files back. Returns the folder, or null when today's copy already exists
 * (or the database is only in memory).
 */
export function dailyBackup(db: DatabaseSync, day = new Date()): string | null {
  const { file } = db.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get() as { file: string };
  if (!file) return null;
  const root = path.join(/*turbopackIgnore: true*/ path.dirname(file), "backups");
  const name = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  const dir = path.join(/*turbopackIgnore: true*/ root, name);
  if (existsSync(dir)) return null;
  // Built under another name first, so a copy cut short is never mistaken for a finished one.
  const tmp = `${dir}.partial`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  db.prepare("VACUUM INTO ?").run(path.join(/*turbopackIgnore: true*/ tmp, "app.db"));
  for (const rel of Object.values(PERSONAL_FILES)) if (existsSync(userPath(rel))) copyFileSync(userPath(rel), path.join(/*turbopackIgnore: true*/ tmp, path.basename(rel)));
  renameSync(tmp, dir);
  const old = readdirSync(root).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().slice(0, -KEEP);
  for (const d of old) rmSync(path.join(/*turbopackIgnore: true*/ root, d), { recursive: true, force: true });
  return dir;
}
