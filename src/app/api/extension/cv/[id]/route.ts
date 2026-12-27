import { existsSync, readFileSync } from "node:fs";
import { getDb } from "@/lib/db";
import { cvPdfPath, getApplication } from "@/lib/applications";
import { isAuthorized, unauthorized } from "@/lib/extension-auth";

export const dynamic = "force-dynamic";

/** The tailored CV PDF rendered at Gate 2 approval, for upload into the form. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthorized(req)) return unauthorized();
  const { id } = await params;
  const app = getApplication(getDb(), Number(id));
  const file = cvPdfPath(Number(id));
  if (!app || app.stage !== "approved" || !existsSync(file)) {
    return Response.json({ error: "No approved CV for this application" }, { status: 404 });
  }
  return new Response(readFileSync(file), {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="cv-${id}.pdf"` },
  });
}
