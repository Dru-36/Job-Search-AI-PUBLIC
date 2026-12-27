import Link from "next/link";
import type { EvidenceMatch } from "@/lib/engines/types";
import type { Profile } from "@/lib/types";

const MARK = { strong: "✓ On your CV", partial: "~ Partly", none: "✗ Not on your CV" } as const;
const TONE = { strong: "ok-badge", partial: "warn-badge", none: "down" } as const;

/** "CV match: 4 of 6 requirements" for a job card. Partial matches are named, not rounded up. */
export function EvidenceLine({ evidence }: { evidence: EvidenceMatch[] }) {
  if (!evidence.length) return null;
  const n = (m: EvidenceMatch["match"]) => evidence.filter((e) => e.match === m).length;
  return <li><span><strong>CV match: {n("strong")} of {evidence.length} requirements</strong>{n("partial") ? `, ${n("partial")} partly` : ""}</span></li>;
}

/** What the posting asks for, beside the points on the master CV that show it. */
export function EvidenceTable({ evidence, profile }: { evidence: EvidenceMatch[]; profile: Profile }) {
  const points = new Map(profile.achievements.map((a) => [a.id, a]));
  return (
    <div className="card flush table-wrap">
      <table className="stack">
        <thead><tr><th>The job asks for</th><th>Match</th><th>From your master CV</th></tr></thead>
        <tbody>
          {evidence.map((e, i) => (
            <tr key={i}>
              <td className="primary-cell">{e.requirement}</td>
              <td data-label="Match"><span className={`badge ${TONE[e.match]}`}>{MARK[e.match]}</span></td>
              <td className="small" data-label="From your CV">
                {e.achievementIds.length > 0 ? (
                  <ul className="tight" style={{ textAlign: "left" }}>
                    {e.achievementIds.map((id) => <li key={id}>{points.get(id)?.text ?? <span className="muted">A point you have since removed</span>}</li>)}
                  </ul>
                ) : e.match === "none" ? <Link href="/cv">Done this? Add a point</Link> : <span className="muted">Your roles, dates, education or skills</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
