import { cvOptions } from "@/lib/applications";
import { renderCvHtml } from "@/lib/cv";
import { loadProfile } from "@/lib/profile";
import { baseCv, trackById } from "@/lib/tracks";

export const dynamic = "force-dynamic";

/**
 * Untailored CV for a track (/cv/<trackId>) or the master CV (/cv/master), as printable HTML.
 * ?country=SG previews it with that destination's conventions and work-rights line, using your
 * mode for that country from the mobility profile.
 */
export async function GET(req: Request, { params }: { params: Promise<{ track: string }> }) {
  const { track } = await params;
  const profile = loadProfile();
  const t = track === "master" ? null : trackById(profile, track);
  if (track !== "master" && !t) return new Response("No such track", { status: 404 });
  const country = new URL(req.url).searchParams.get("country")?.toUpperCase() ?? null;
  const target = profile.mobility?.targets.find((x) => x.country === country);
  const opts = target ? cvOptions(profile, { country: target.country, workMode: target.mode }) : {};
  return new Response(renderCvHtml(profile, baseCv(profile, t), opts), { headers: { "content-type": "text/html; charset=utf-8" } });
}
