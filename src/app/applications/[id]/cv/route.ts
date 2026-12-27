import { getDb } from "@/lib/db";
import { cvOptions, getApplication } from "@/lib/applications";
import { renderCvHtml } from "@/lib/cv";
import { loadProfile } from "@/lib/profile";

export const dynamic = "force-dynamic";

/** HTML preview of the tailored CV, exactly what the PDF is rendered from. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const app = getApplication(getDb(), Number(id));
  if (!app?.tailored) return new Response("Not tailored yet", { status: 404 });
  return new Response(renderCvHtml(loadProfile(), app.tailored, cvOptions(loadProfile(), app)), { headers: { "content-type": "text/html; charset=utf-8" } });
}
