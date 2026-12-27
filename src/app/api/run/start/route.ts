import { z } from "zod";
import { crossSiteRefusal } from "../guard";
import { describeRun, getRunState, startRun } from "@/lib/run-state";

export const dynamic = "force-dynamic";

const Body = z.object({
  kind: z.enum(["morning", "discover", "score", "rescore", "searches", "install"]).default("morning"),
  /** Most jobs to score (score and morning runs). */
  limit: z.number().int().min(1).max(500).optional(),
  /** Portal searches: which saved searches to run (positions in the file). Omit for every enabled one. */
  only: z.array(z.number().int().min(0).max(999)).max(100).optional(),
});

/** Starts a run in the background and returns at once; poll /api/run/status for progress. */
export async function POST(req: Request) {
  const refused = crossSiteRefusal(req);
  if (refused) return refused;
  let body: unknown = {};
  try {
    const text = await req.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return Response.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const parsed = Body.safeParse(body);
  if (!parsed.success) return Response.json({ error: "kind must be morning, discover, score, rescore, searches or install." }, { status: 400 });
  const result = startRun(parsed.data.kind, { scoreLimit: parsed.data.limit, searchOnly: parsed.data.only });
  if (!result.started) return Response.json({ error: result.reason, ...stateWithLine() }, { status: 409 });
  result.done.catch(() => {});
  return Response.json({ started: true, ...stateWithLine() }, { status: 202 });
}

function stateWithLine() {
  const state = getRunState();
  return { ...state, line: describeRun(state) };
}
