import type { TailoredCv } from "./tailor";

export interface KeywordReport {
  /** Share of the job's key terms that appear in the tailored CV, 0 to 1. */
  coverage: number;
  matched: string[];
  missing: string[];
}

/** Terms worth matching even when they appear only once in a job description. */
const KNOWN_TERMS = [
  "llm", "large language model", "generative ai", "genai", "machine learning", "ml", "ai agents", "agent", "rag",
  "retrieval", "evaluation", "evals", "fine-tuning", "prompt engineering", "experimentation", "a/b testing", "roadmap",
  "product strategy", "go-to-market", "stakeholder", "b2b", "saas", "enterprise", "platform", "api", "analytics",
  "sql", "python", "data", "metrics", "okrs", "user research", "discovery", "pricing", "growth", "monetization",
  "compliance", "regulated", "safety", "guardrails", "responsible ai", "mlops", "computer vision", "nlp",
  "recommendation", "personalization", "agile", "cross-functional", "p&l", "agriculture", "clinic", "supply chain",
];

const STOP = new Set(
  ("about above after again against also among and any are as at be because been being below between both but by can " +
    "could did do does doing down during each few for from further had has have having her here hers him his how if in " +
    "into is it its itself just more most must no nor not now of off on once only or other our ours out over own same " +
    "she should so some such than that the their theirs them then there these they this those through to too under " +
    "until up very was we were what when where which while who whom why will with would you your yours work team " +
    "role experience years year strong ability skills including across help join company we're you'll looking new " +
    "within well build building working like using use make based etc best great").split(" "),
);

const tokens = (text: string) => text.toLowerCase().match(/[a-z][a-z0-9+#/&.-]*[a-z0-9+#]|[a-z]/g) ?? [];

/** The words that carry meaning in a text, singular and lower case, for comparing a CV point with a posting. */
export function significantTerms(text: string): Set<string> {
  return new Set(tokens(text).filter((t) => (t.length > 3 || KNOWN_TERMS.includes(t)) && !STOP.has(t)).map((t) => (t.length > 4 ? t.replace(/(?<!s)s$/, "") : t)));
}

/** Whole words only: "ai" is not in "maintain". A plural still counts. */
const hasTerm = (text: string, term: string) => new RegExp(`(?<![a-z0-9])${term.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}s?(?![a-z0-9])`, "i").test(text);

/** Key terms in a job description: known terms present, plus words repeated three or more times. */
export function jobKeywords(jd: string, limit = 25): string[] {
  const known = KNOWN_TERMS.filter((t) => hasTerm(jd, t));
  const counts = new Map<string, number>();
  for (const t of tokens(jd)) {
    if (t.length < 4 || STOP.has(t)) continue;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const frequent = [...counts.entries()]
    .filter(([, n]) => n >= 3)
    .sort((a, b) => b[1] - a[1])
    .map(([t]) => t);
  const out: string[] = [];
  for (const t of [...known, ...frequent]) {
    if (!out.includes(t) && !out.some((o) => o.includes(t) || t.includes(o))) out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

export function cvText(cv: TailoredCv): string {
  return [cv.headline, cv.summary, ...(cv.impact ?? []).map((b) => b.text), ...cv.roles.flatMap((r) => r.bullets.map((b) => b.text)), cv.skills.join(" ")].join(" ");
}

/**
 * ATS-style keyword coverage: how many of the job's key terms the tailored CV contains. Free and
 * deterministic. Shown as a hint (the missing terms), not a score to chase: a term belongs on the CV
 * only where an achievement supports it.
 */
export function keywordReport(jd: string, cv: TailoredCv): KeywordReport {
  const terms = jobKeywords(jd);
  const text = cvText(cv);
  const matched = terms.filter((t) => hasTerm(text, t));
  const missing = terms.filter((t) => !matched.includes(t));
  return { coverage: terms.length ? Number((matched.length / terms.length).toFixed(2)) : 1, matched, missing };
}
