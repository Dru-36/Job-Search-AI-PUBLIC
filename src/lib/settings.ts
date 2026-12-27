import type { DatabaseSync } from "node:sqlite";
import { DEFAULT_ROUTING, PRESETS, RoutingSchema, type PresetId, type RoutingConfig } from "./engines/router";
import { logEvent } from "./db";

const KEY = "routing";

export function getRouting(db: DatabaseSync): RoutingConfig {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY) as { value: string } | undefined;
  if (!row) return structuredClone(DEFAULT_ROUTING);
  const parsed = RoutingSchema.safeParse(JSON.parse(row.value));
  return parsed.success ? parsed.data : structuredClone(DEFAULT_ROUTING);
}

export function saveRouting(db: DatabaseSync, config: RoutingConfig): RoutingConfig {
  const valid = RoutingSchema.parse(config);
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(KEY, JSON.stringify(valid));
  logEvent(db, "routing_changed", valid);
  return valid;
}

export function applyPreset(db: DatabaseSync, preset: PresetId): RoutingConfig {
  const current = getRouting(db);
  return saveRouting(db, { ...current, scoring: { ...PRESETS[preset].scoring } });
}
