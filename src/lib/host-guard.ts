/**
 * DNS-rebinding defence. A web page on evil.example can re-point its own hostname at 127.0.0.1 and
 * then talk to this app as "same origin": the browser sends `Host: evil.example:<port>` and a
 * matching `Origin`, so origin checks (ours and Next's server-action check) pass. The one thing
 * such a request cannot fake is the Host header, so every request must name this machine
 * (127.0.0.1, localhost, ::1) or a host listed in REMOTE_HOSTS (e.g. a private Tailscale name).
 */

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** Hostname of a Host header value, lower case, without the port. "" when it can't be read. */
export function hostName(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    return end > 0 ? h.slice(0, end + 1) : "";
  }
  return h.replace(/:\d*$/, "");
}

/** Hosts from REMOTE_HOSTS ("a.ts.net, https://b.ts.net/") as bare lower-case hostnames. */
export function allowedRemoteHosts(value = process.env.REMOTE_HOSTS): string[] {
  return (value ?? "")
    .split(",")
    .map((h) => hostName(h.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "")))
    .filter(Boolean);
}

/** Whether a request's Host header names this machine or an allowed remote host. A missing header is allowed (not a browser). */
export function isAllowedHost(host: string | null, remote: string[] = allowedRemoteHosts()): boolean {
  if (host === null || host === "") return true;
  const name = hostName(host);
  return LOOPBACK.has(name) || remote.includes(name);
}
