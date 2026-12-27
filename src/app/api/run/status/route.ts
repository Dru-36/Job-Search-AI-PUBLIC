import { crossSiteRefusal } from "../guard";
import { describeRun, getRunState } from "@/lib/run-state";

export const dynamic = "force-dynamic";

/** Live state of the current or most recent run started from this app. */
export async function GET(req: Request) {
  const refused = crossSiteRefusal(req);
  if (refused) return refused;
  const state = getRunState();
  return Response.json({ ...state, line: describeRun(state) }, { headers: { "cache-control": "no-store" } });
}
