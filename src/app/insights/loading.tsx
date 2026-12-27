import { Skeleton } from "../ui";

/** Shown while the page loads. */
export default function Loading() {
  return (
    <>
      <div className="page-header" aria-busy="true">
        <div>
          <h1><Skeleton width={180} height={28} /></h1>
          <p className="lead"><Skeleton width="min(480px, 90%)" /></p>
        </div>
      </div>
      <div className="grid" style={{ marginBottom: 12 }}>
        {[0, 1, 2, 3].map((i) => <div key={i} className="card"><div className="vstack"><Skeleton width={48} height={26} /><Skeleton width="70%" /></div></div>)}
      </div>
      <div className="card"><Skeleton height={220} /></div>
    </>
  );
}
