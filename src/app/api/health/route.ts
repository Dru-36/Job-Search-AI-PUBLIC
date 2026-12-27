import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { callsToday } from "@/lib/jobs";
import { defaultEngines } from "@/lib/pipeline";
import { getRouting } from "@/lib/settings";
import { presetFor } from "@/lib/engines/router";
import { cachedHealth } from "./cache";

export const dynamic = "force-dynamic";

/** Engine readiness and the active route, as JSON (for scripts and the future extension). */
/** Engine health is cached for 30 s; `?fresh=1` checks again right now. */
export async function GET(req: Request) {
  const fresh = new URL(req.url).searchParams.get("fresh") === "1";
  const db = getDb();
  const routing = getRouting(db);
  const engines = await Promise.all(
    Object.values(defaultEngines()).map(async (e) => ({ id: e.id, model: e.model, ...(await cachedHealth(e.id, () => e.health(), { fresh })) })),
  );
  return NextResponse.json({
    route: { preset: presetFor(routing), ...routing },
    claudeCodeCallsToday: callsToday(db, "claude-code"),
    engines,
  });
}
