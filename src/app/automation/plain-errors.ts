/** Turns the technical error strings a run records into something a person can act on. */
export function plainError(raw: string): string {
  const e = raw.toLowerCase();
  if (/usage limit|rate limit|limit reached/.test(e)) return `Claude's usage limit was reached, so some jobs were left to try again later. (${raw})`;
  if (/enoent|cli not found|command not found|spawn .* enoent/.test(e)) return `Claude couldn't be started. Check the Health section below. (${raw})`;
  if (/not logged in|login|unauthor|401/.test(e)) return `Claude isn't signed in. Open Claude Code once and log in. (${raw})`;
  if (/timed out|timeout/.test(e)) return `Something took too long and was skipped. (${raw})`;
  if (/fetch failed|enotfound|econnrefused|network|getaddrinfo/.test(e)) return `A website or service couldn't be reached; check your internet connection. (${raw})`;
  if (/couldn't be scored/.test(e)) return raw;
  return raw;
}
