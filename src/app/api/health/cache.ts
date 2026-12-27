import type { EngineHealth } from "@/lib/engines/types";

/** How long an engine's health answer is reused. Checking spawns the CLI (or calls Ollama), so it must not run on every request. */
export const HEALTH_TTL_MS = 30_000;

const cache = new Map<string, { at: number; value: Promise<EngineHealth> }>();

/**
 * Health per engine, cached for 30 s (concurrent callers share one check). `fresh` skips the cache and
 * replaces it: `/api/health?fresh=1` is the "check now".
 */
export function cachedHealth(id: string, check: () => Promise<EngineHealth>, opts: { fresh?: boolean; now?: number; ttlMs?: number } = {}): Promise<EngineHealth> {
  const now = opts.now ?? Date.now();
  const hit = cache.get(id);
  if (hit && !opts.fresh && now - hit.at < (opts.ttlMs ?? HEALTH_TTL_MS)) return hit.value;
  const value = check();
  cache.set(id, { at: now, value });
  // A failed check must not be remembered for 30 s.
  value.catch(() => cache.get(id)?.value === value && cache.delete(id));
  return value;
}

export function clearHealthCache(): void {
  cache.clear();
}
