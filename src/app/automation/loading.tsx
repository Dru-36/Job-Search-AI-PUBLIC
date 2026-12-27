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
      {[0, 1, 2].map((i) => <div key={i} className="card" style={{ marginBottom: 12 }}><div className="vstack"><Skeleton width="30%" height={16} /><Skeleton /><Skeleton width="65%" /></div></div>)}
    </>
  );
}
