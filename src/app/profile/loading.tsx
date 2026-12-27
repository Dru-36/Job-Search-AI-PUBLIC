import { Skeleton } from "../ui";

/** Shown while the page loads. */
export default function Loading() {
  return (
    <>
      <div className="page-header" aria-busy="true">
        <div>
          <h1><Skeleton width={200} height={28} /></h1>
          <p className="lead"><Skeleton width="min(480px, 90%)" /></p>
        </div>
      </div>
      <div className="tabs" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => <span key={i} style={{ padding: "8px 12px" }}><Skeleton width={90} height={14} /></span>)}
      </div>
      <div className="card"><div className="vstack" style={{ gap: 14 }}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={34} />)}</div></div>
    </>
  );
}
