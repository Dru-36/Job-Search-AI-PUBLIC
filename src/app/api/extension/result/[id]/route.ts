import { z } from "zod";
import { getDb } from "@/lib/db";
import { recordExtensionResult } from "@/lib/applications";
import { isAuthorized, unauthorized } from "@/lib/extension-auth";

export const dynamic = "force-dynamic";

const ResultSchema = z.object({
  outcome: z.enum(["submitted", "prefilled", "needs_input", "failed"]),
  unknownFields: z.array(z.object({ label: z.string().max(500), required: z.boolean() })).max(50).optional(),
  message: z.string().max(2000).optional(),
  confirmation: z.string().max(2000).optional(),
  finalUrl: z.string().max(2000).optional(),
});

/** The extension reports what happened on the form. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthorized(req)) return unauthorized();
  const { id } = await params;
  const parsed = ResultSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad result body" }, { status: 400 });
  try {
    const app = recordExtensionResult(getDb(), Number(id), parsed.data);
    return Response.json({ stage: app.stage });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 409 });
  }
}
