/** Small text helpers with no server imports, so forms in the browser can use them too. */

/**
 * A new ID for a role, point or CV track. Never a number that was used before: drafts and scores cite these IDs,
 * so reusing the ID of a removed point would silently turn an old citation into a claim about a different fact.
 */
export function newId(prefix: string, used: readonly string[] = []): string {
  for (;;) {
    const id = `${prefix}${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;
    if (!used.includes(id)) return id;
  }
}

/** Splits a typed list on commas and new lines, but not inside brackets: "LLMs (RAG, evals)" is one skill. */
export function splitList(text: string): string[] {
  return [...new Set(text.split(/[\n,](?![^(\n]*\))/).map((s) => s.trim()).filter(Boolean))];
}

/** A location short enough for a line of text: remote boards can list a hundred countries. */
export function shortPlace(location: string, max = 90): string {
  if (location.length <= max) return location;
  const parts = location.replace(/\)$/, "").split(/[,;] /);
  if (parts.length < 5) return `${location.slice(0, max - 1).trimEnd()}…`;
  return `${parts.slice(0, 3).join(", ")} and ${parts.length - 3} more places${location.endsWith(")") ? ")" : ""}`;
}

/** Text from a posting or form squeezed onto one short line, so it can't pose as another section of a prompt. */
export const oneLine = (text: string, max = 300) => text.replace(/\s+/g, " ").trim().slice(0, max);
