/**
 * Rejects requests that came from another website. The app only listens on 127.0.0.1, but any page
 * open in your browser can still send requests there, so browsers' own hints are checked:
 * Sec-Fetch-Site must be same-origin (or absent, as with curl and the desktop shell), and an Origin
 * header, when present, must name the host the request was sent to.
 */
export function crossSiteRefusal(req: Request): Response | null {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return refuse();
  const origin = req.headers.get("origin");
  if (origin && origin !== "null") {
    try {
      if (new URL(origin).host !== req.headers.get("host")) return refuse();
    } catch {
      return refuse();
    }
  } else if (origin === "null") {
    return refuse();
  }
  return null;
}

const refuse = () => Response.json({ error: "Cross-site request refused." }, { status: 403 });
