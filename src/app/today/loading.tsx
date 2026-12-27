import { Skeleton } from "../ui";

/** Shown while the page loads: the same shape as the page, so nothing jumps. */
export default function Loading() {
  return (
    <div aria-busy="true">
      <div className="page-header">
        <div>
          <h1><Skeleton width={260} height={30} /></h1>
          <p className="lead"><Skeleton width="min(420px, 90%)" /></p>
        </div>
      </div>
      <div className="hub">
        <div className="agenda">
          {[0, 1, 2].map((i) => <div key={i} className="vstack"><Skeleton width={90} /><Skeleton width="60%" height={18} /><Skeleton width="80%" /></div>)}
        </div>
        <div className="vstack"><Skeleton width={130} height={16} /><Skeleton /><Skeleton width="85%" /><Skeleton width="70%" /></div>
      </div>
      <div className="job-list" style={{ marginTop: 36 }}>
        {[0, 1].map((i) => <div key={i} className="card"><div className="vstack"><Skeleton width="55%" height={18} /><Skeleton width="35%" /><Skeleton /><Skeleton width="85%" /></div></div>)}
      </div>
    </div>
  );
}
