import { BOARD_INFO } from "@/lib/sources/boards";
import { SITE_LABEL } from "@/lib/sources/jobspy";
import type { SourcePlan } from "@/lib/sources/turn-on";

/** Searches and boards about to be switched on. */
export function SourcePlanList({ plan }: { plan: SourcePlan }) {
  if (plan.searches.length + plan.boards.length === 0) return <p>Everything your profile calls for is already on.</p>;
  return (
    <div className="grid-2" style={{ marginBottom: 20 }}>
      {plan.searches.length > 0 && (
        <div className="card" style={{ margin: 0 }}>
          <div className="card-title">Searches</div>
          <ul className="standing">
            {plan.searches.map((s, i) => (
              <li key={i}><strong>{s.term}</strong> {/^remote$/i.test(s.location) ? "(remote)" : `in ${s.location}`}<span className="stage">{s.sites.map((x) => SITE_LABEL[x] ?? x).join(", ")}</span></li>
            ))}
          </ul>
        </div>
      )}
      {plan.boards.length > 0 && (
        <div className="card" style={{ margin: 0 }}>
          <div className="card-title">Job boards</div>
          <ul className="standing">
            {plan.boards.map((b) => <li key={b.source}><strong>{BOARD_INFO[b.source].label}</strong><span className="stage">{BOARD_INFO[b.source].covers}</span></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
