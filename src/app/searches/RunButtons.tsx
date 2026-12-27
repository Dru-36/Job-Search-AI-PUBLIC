"use client";

import { RunStatus, useRunStarter } from "../automation/RunStatus";

/** Installs the search add-on (a private Python environment in your data folder). Progress shows in <RunStatus />. */
export function InstallButton({ label, disabled }: { label: string; disabled?: boolean }) {
  const { busy, err, start } = useRunStarter();
  return (
    <div className="vstack">
      <div className="actions" style={{ marginTop: 0 }}>
        <button type="button" className="primary" disabled={busy || disabled} onClick={() => start("install")}>{label}</button>
      </div>
      {err && <p className="small down" role="alert">{err}</p>}
      <RunStatus compact kinds={["install"]} />
    </div>
  );
}

/** Runs the saved searches now (all enabled ones, or just `only`). Progress and per-search results show in <RunStatus />. */
export function RunSearchesButton({ only, label = "Run these searches now", disabled, variant = "primary", size }: {
  only?: number[]; label?: string; disabled?: boolean; variant?: "primary" | "secondary"; size?: "sm";
}) {
  const { busy, err, start } = useRunStarter();
  return (
    <>
      <button type="button" className={[variant === "primary" ? "primary" : "", size ?? ""].filter(Boolean).join(" ") || undefined} disabled={busy || disabled} onClick={() => start("searches", undefined, only)}>
        {label}
      </button>
      {err && <span className="small down" role="alert">{err}</span>}
    </>
  );
}

export { RunStatus };
