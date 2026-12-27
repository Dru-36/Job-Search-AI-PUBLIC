"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export type RunKindName = "morning" | "discover" | "score" | "rescore" | "searches" | "install";

/** One saved search's outcome in a portal search run (mirrors JobspySearchResult). */
export interface SearchLine {
  index: number;
  term: string;
  location: string;
  found: number;
  newJobs: number;
  duplicates: number;
  known: number;
  filteredOut: number;
  fullDescriptions: number;
  errors: string[];
  bySite: Record<string, { found: number; newJobs: number; duplicates: number; filteredOut: number; error: string | null }>;
}

export interface RunStatusData {
  kind: RunKindName | null;
  phase: string;
  active: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  message: string;
  line: string;
  scoring: { done: number; total: number; failed: number };
  counts: { newJobs: number; scored: number; failed: number; picks: number | null };
  errors: string[];
  searches?: SearchLine[];
  progress?: { done: number; total: number };
}

const STARTED = "job-run-started";
const KIND_LABEL = { morning: "Morning check", discover: "Finding new jobs", score: "Scoring jobs", rescore: "Re-scoring jobs", searches: "Job searches", install: "Search add-on" } as const;
const SITE_NAME: Record<string, string> = { linkedin: "LinkedIn", indeed: "Indeed", naukri: "Naukri", glassdoor: "Glassdoor", google: "Google Jobs" };

/** The per-search result lines of a portal search run: found, new, duplicates, filtered out, errors. */
export function SearchLines({ lines }: { lines: SearchLine[] }) {
  return (
    <ul className="tight small" style={{ listStyle: "none", paddingLeft: 0 }}>
      {lines.map((l) => (
        <li key={l.index}>
          <strong>{l.term}</strong>{l.location ? ` in ${l.location}` : ""}: {l.found} found, {l.newJobs} new, {l.duplicates} duplicate{l.duplicates === 1 ? "" : "s"}, {l.filteredOut} filtered out
          {Object.entries(l.bySite).map(([site, b]) => b.error && <span key={site} className="down" style={{ display: "block" }}>{SITE_NAME[site] ?? site}: {b.error}</span>)}
        </li>
      ))}
    </ul>
  );
}

/**
 * Live progress of the current (or last) run started from this app. Polls while a run is active.
 * Embed anywhere: <RunStatus />. Shows nothing until a run has happened since the server started.
 */
export function RunStatus({ compact = false, kinds }: { compact?: boolean; /** Show only runs of these kinds (a page about one kind of run). */ kinds?: RunKindName[] }) {
  const router = useRouter();
  const [s, setS] = useState<RunStatusData | null>(null);
  const wasActive = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const poll = useCallback(async () => {
    try {
      const res = await fetch("/api/run/status", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as RunStatusData;
        setS(data);
        if (wasActive.current && !data.active) router.refresh();
        wasActive.current = data.active;
        if (data.active) timer.current = setTimeout(poll, 1500);
      }
    } catch {
      timer.current = setTimeout(poll, 4000);
    }
  }, [router]);

  useEffect(() => {
    poll();
    const onStart = () => {
      if (timer.current) clearTimeout(timer.current);
      poll();
    };
    window.addEventListener(STARTED, onStart);
    return () => {
      window.removeEventListener(STARTED, onStart);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poll]);

  if (!s || s.phase === "idle") return null;
  if (kinds && (!s.kind || !kinds.includes(s.kind))) return null;
  const pct = s.phase === "scoring" && s.scoring.total
    ? Math.round((s.scoring.done / s.scoring.total) * 100)
    : s.phase === "searching" && s.progress?.total
      ? Math.round((s.progress.done / s.progress.total) * 100)
      : null;
  const failed = s.phase === "failed";
  return (
    <div className={`run-status${compact ? "" : " card"}`} role="status" aria-live="polite" data-phase={s.phase}>
      <div className="row center">
        <strong>{s.kind ? KIND_LABEL[s.kind] : "Run"}</strong>
        <span className={failed ? "down" : s.active ? "muted" : "ok"}>{failed ? "Stopped: " : s.active ? "" : "Done: "}{s.line}</span>
      </div>
      {s.active && (
        <div className={`progress${pct === null ? " indeterminate" : ""}`} aria-hidden="true">
          <span style={pct === null ? undefined : { width: `${pct}%` }} />
        </div>
      )}
      {s.searches && s.searches.length > 0 && <SearchLines lines={s.searches} />}
      {!s.active && !failed && s.kind !== "install" && s.kind !== "searches" && (
        <div className="small muted">
          {s.counts.newJobs} new, {s.counts.scored} scored{s.counts.failed ? `, ${s.counts.failed} failed` : ""}
          {s.counts.picks !== null ? `, ${s.counts.picks} picks` : ""}.
        </div>
      )}
      {!s.active && s.errors.length > 0 && !(s.searches && s.searches.length > 0) && !(s.kind === "install") && (
        <ul className="small">{s.errors.slice(0, 5).map((e, i) => <li key={i}>{e}</li>)}</ul>
      )}
    </div>
  );
}

type Kind = RunKindName;

/** Starts a background run through /api/run/start and tells every <RunStatus /> on the page to start polling. */
export function useRunStarter() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function start(kind: Kind, limit?: number, only?: number[]) {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/run/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, ...(limit ? { limit } : {}), ...(only ? { only } : {}) }),
      });
      if (!res.ok && res.status !== 409) setErr(((await res.json()) as { error?: string }).error ?? "Could not start.");
      else if (res.status === 409) setErr("A run is already in progress.");
      window.dispatchEvent(new Event(STARTED));
    } catch {
      setErr("Could not reach the app.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, err, start };
}

/**
 * Today's run controls: one button that does the whole morning check (find, score, rank) in the background,
 * with its progress and result underneath. Finishing refreshes the page, so new picks appear on their own.
 */
export function CheckNow({ label = "Check for new jobs now" }: { label?: string }) {
  const { busy, err, start } = useRunStarter();
  return (
    <div className="vstack">
      <div className="actions" style={{ marginTop: 0 }}>
        <button type="button" className="primary" disabled={busy} onClick={() => start("morning")}>{label}</button>
      </div>
      {err && <p className="small down" role="alert">{err}</p>}
      <RunStatus compact />
    </div>
  );
}

/** The buttons that start a run. Progress shows in <RunStatus />. `withLimit` adds a "score up to N" box (the Overview page). */
export function RunButtons({ waiting, withLimit, morning = true }: { waiting: number; withLimit?: boolean; morning?: boolean }) {
  const { busy, err, start } = useRunStarter();
  const [limit, setLimit] = useState(10);

  return (
    <div>
      <div className="actions" style={{ marginTop: 0 }}>
        {morning && <button type="button" className="primary" disabled={busy} onClick={() => start("morning")}>Run the morning check now</button>}
        <button type="button" className={morning ? undefined : "primary"} disabled={busy} onClick={() => start("discover")}>{morning ? "Find new jobs only" : "Find new jobs"}</button>
        {withLimit && (
          <label className="row center small muted" style={{ margin: 0, gap: 6 }}>
            Score up to
            <input type="number" min={1} max={100} value={limit} aria-label="How many jobs to score" style={{ width: 72 }} onChange={(e) => setLimit(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} />
          </label>
        )}
        <button type="button" disabled={busy || waiting === 0} onClick={() => start("score", withLimit ? limit : undefined)}>
          Score waiting jobs ({waiting})
        </button>
      </div>
      {err && <p className="small down" role="alert">{err}</p>}
    </div>
  );
}
