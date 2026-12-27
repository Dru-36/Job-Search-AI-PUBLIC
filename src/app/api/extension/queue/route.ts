import { getDb } from "@/lib/db";
import { extensionQueue, recallOutdated } from "@/lib/applications";
import { isAuthorized, unauthorized } from "@/lib/extension-auth";
import { loadProfile } from "@/lib/profile";

export const dynamic = "force-dynamic";

/** Applications approved at Gate 2, oldest first, with everything the extension needs to fill each form. */
export async function GET(req: Request) {
  if (!isAuthorized(req)) return unauthorized();
  const profile = loadProfile();
  recallOutdated(getDb(), profile);
  const items = extensionQueue(getDb(), profile).reverse();
  return Response.json({ items });
}
