import { readFileSync } from "node:fs";
import { approvedCvFile, getApplication } from "@/lib/applications";
import { getDb } from "@/lib/db";
import { loadProfile } from "@/lib/profile";

export const dynamic = "force-dynamic";

/** The PDF made when you approved the draft, named the way a recruiter wants to receive it. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const app = getApplication(getDb(), Number((await params).id));
  const file = app && approvedCvFile(app);
  if (!file) return new Response("Approve the application first: that makes the PDF.", { status: 404 });
  const { firstName, lastName } = loadProfile().contact;
  const name = encodeURIComponent([firstName, lastName, "CV"].filter(Boolean).join(" ")).replace(/'/g, "%27");
  return new Response(readFileSync(file), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="CV.pdf"; filename*=UTF-8''${name}.pdf` },
  });
}
