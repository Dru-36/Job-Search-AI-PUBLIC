import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isAllowedHost } from "./lib/host-guard";

/**
 * Runs before every request (pages, server actions, API routes): refuses any request whose Host
 * header isn't this machine or a REMOTE_HOSTS name. See lib/host-guard.ts for why.
 */
export function proxy(request: NextRequest) {
  if (!isAllowedHost(request.headers.get("host"))) {
    return new NextResponse("Refused: this app only answers on 127.0.0.1, localhost or a host listed in REMOTE_HOSTS.", {
      status: 421,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  // Other websites may link to the app, but not load its pages or API in the background. The extension has its own token.
  const h = request.headers;
  if (h.get("sec-fetch-site") === "cross-site" && h.get("sec-fetch-mode") !== "navigate" && !request.nextUrl.pathname.startsWith("/api/extension/")) {
    return new NextResponse("Refused: another website asked for this.", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  return NextResponse.next();
}
