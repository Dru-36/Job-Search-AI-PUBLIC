import { Skeleton } from "../../ui";

/** Shown while the page loads. */
export default function Loading() {
  return (
    <>
      <div className="page-header" aria-busy="true">
        <div>
          <h1><Skeleton width={320} height={28} /></h1>
          <p className="lead"><Skeleton width="min(480px, 90%)" /></p>
        </div>
      </div>
      <div className="two-col">
        <div className="vstack" style={{ gap: 12 }}>
          {[0, 1].map((i) => <div key={i} className="card"><div className="vstack"><Skeleton width="30%" height={16} /><Skeleton height={64} /><Skeleton width="75%" /></div></div>)}
        </div>
        <div className="card"><div className="vstack"><Skeleton width="50%" height={16} /><Skeleton /><Skeleton width="60%" /><Skeleton height={32} /></div></div>
      </div>
    </>
  );
}
