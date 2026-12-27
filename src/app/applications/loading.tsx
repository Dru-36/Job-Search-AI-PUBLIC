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
      <div className="card flush">
        <div className="vstack" style={{ padding: 16, gap: 14 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} height={18} />)}
        </div>
      </div>
    </>
  );
}
