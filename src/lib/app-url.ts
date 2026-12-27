/** Where this app is reachable from this machine. `APP_URL` wins; otherwise the local port (default 3000). */
export function appUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.APP_URL?.trim();
  if (url) return url.replace(/\/+$/, "");
  return `http://127.0.0.1:${env.PORT?.trim() || 3000}`;
}
