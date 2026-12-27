import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Achievement, Profile } from "./types";
import type { EvidenceMatch } from "./engines/types";
import { listJobs } from "./jobs";
import { newId } from "./text";

/**
 * The master CV is part of your profile (roles, points, skills, education), not a second copy of it:
 * scoring, tailoring and the claim check all read the same facts you edit on the Master CV page.
 */

/** Changes whenever something the scorer reads from the CV changes. Stored with each score. */
export function cvHash(p: Profile): string {
  const facts = [p.summary, p.roles, p.achievements, p.skills, p.education, p.mobility?.homeMarket ?? null];
  return createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, 16);
}

export interface PointInput {
  text: string;
  metric?: string;
  roleId?: string;
}

const clean = (i: PointInput): Omit<Achievement, "id"> => {
  const text = i.text.trim().replace(/\s+/g, " ");
  if (!text) throw new Error("Write the point first.");
  if (text.length > 600) throw new Error("Keep a point under 600 characters: one result per point works best.");
  const metric = i.metric?.trim();
  return { text, ...(metric ? { metric } : {}), ...(i.roleId ? { roleId: i.roleId } : {}) };
};

export function addPoint(p: Profile, input: PointInput): Achievement[] {
  return [...p.achievements, { id: newId("a", p.achievements.map((a) => a.id)), ...clean(input) }];
}

export function updatePoint(p: Profile, id: string, input: PointInput): Achievement[] {
  if (!p.achievements.some((a) => a.id === id)) throw new Error("That point is no longer on your master CV. Reload the page.");
  return p.achievements.map((a) => (a.id === id ? { id, ...clean(input) } : a));
}

export function removePoint(p: Profile, id: string): Achievement[] {
  return p.achievements.filter((a) => a.id !== id);
}

/**
 * A fingerprint of each fact a draft can rest on. Kept with the claim check, so correcting or removing a fact makes
 * the check out of date, while adding a new one doesn't.
 */
export function factKeys(p: Profile): string[] {
  const facts = [
    ...p.roles.map((r) => ["role", r]), ...p.achievements.map((a) => ["point", a]), ...p.skills.map((s) => ["skill", s]), ...p.education.map((e) => ["education", e]),
    ...Object.entries(p.standardAnswers).map((a) => ["answer", a]),
    ["about", p.headline, p.summary, p.contact.location], ["mobility", p.mobility?.homeMarket ?? null, p.mobility?.answersByCountry ?? null], ["answers", p.answerSettings ?? null],
  ];
  return facts.map((f) => createHash("sha256").update(JSON.stringify(f)).digest("hex").slice(0, 12));
}

/** Whether a fact that was there at the check has been changed or removed since. Unknown (an older check) counts as changed. */
export function factsChanged(checked: string[] | null, p: Profile): boolean {
  if (!checked) return true;
  const current = new Set(factKeys(p));
  return checked.some((k) => !current.has(k));
}

/** Open, undecided jobs whose score was worked out from an earlier version of the CV. */
export function staleJobs(db: DatabaseSync, p: Profile) {
  const hash = cvHash(p);
  return listJobs(db, "scored", 1000).filter((j) => j.cvHash !== hash);
}

export interface CvUsage {
  /** Point ID -> how many open jobs it supported a requirement of. */
  used: Map<string, number>;
  /** Requirements from the best-scoring open jobs that nothing on the CV supports. */
  gaps: { requirement: string; jobId: string; title: string; company: string }[];
}

/** How the CV held up against the open jobs scored so far, from each job's latest score. */
export function cvUsage(db: DatabaseSync, maxGaps = 8): CvUsage {
  const rows = db
    .prepare(
      `SELECT s.evidence, j.id, j.title, j.company, j.fit_score AS fit, MAX(s.id) AS latest
       FROM scores s JOIN jobs j ON j.id = s.job_id AND j.fit_engine = s.engine
       WHERE s.score IS NOT NULL AND j.closed_at IS NULL AND j.status IN ('scored', 'approved')
       GROUP BY j.id ORDER BY j.fit_score DESC, latest DESC`,
    )
    .all() as { evidence: string | null; id: string; title: string; company: string; fit: number }[];
  const used = new Map<string, number>();
  const gaps: CvUsage["gaps"] = [];
  for (const r of rows) {
    const evidence = r.evidence ? (JSON.parse(r.evidence) as EvidenceMatch[]) : [];
    for (const id of new Set(evidence.flatMap((e) => e.achievementIds))) used.set(id, (used.get(id) ?? 0) + 1);
    // A weak job's gaps say more about the job than about the CV.
    if (r.fit >= 3) for (const e of evidence) if (e.match === "none" && gaps.length < maxGaps) gaps.push({ requirement: e.requirement, jobId: r.id, title: r.title, company: r.company });
  }
  return { used, gaps };
}
