"use client";

import { RunStatus, useRunStarter } from "../automation/RunStatus";

/** Re-scores every undecided job whose score came from an earlier version of the master CV. */
export function RescoreAll({ count }: { count: number }) {
  const { busy, err, start } = useRunStarter();
  return (
    <div className="vstack">
      {count > 0 && (
        <div className="actions" style={{ marginBottom: 16 }}>
          <button type="button" className="primary" disabled={busy} onClick={() => start("rescore", Math.min(count, 100))}>
            Re-score {Math.min(count, 100)} job{count === 1 ? "" : "s"}
          </button>
        </div>
      )}
      {err && <p className="small down" role="alert">{err}</p>}
      <RunStatus compact kinds={["rescore"]} />
    </div>
  );
}
