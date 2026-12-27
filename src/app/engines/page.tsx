import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { callsToday } from "@/lib/jobs";
import { defaultEngines } from "@/lib/pipeline";
import { getRouting } from "@/lib/settings";
import { PRESETS, presetFor, type PresetId } from "@/lib/engines/router";
import { applyPresetAction, saveRoutingAction } from "../actions";
import { ENGINE_LABEL, PageHeader, Section, SubmitButton } from "../ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Engines" };

const PRESET_NOTES: Record<PresetId, string> = {
  B: "Claude scores every job on your Pro plan. Best quality; uses Pro usage.",
  C: "The local model scores every job for free; Claude takes over only if the local model is down. Switch here only after the trial below looks good.",
  "C-trial": "Claude still decides the shortlist. The local model scores the same jobs on the side so you can compare them on the Claude vs local page.",
};

export default async function Engines() {
  const db = getDb();
  const routing = getRouting(db);
  const active = presetFor(routing);
  const engines = Object.values(defaultEngines());
  const health = await Promise.all(engines.map(async (e) => ({ engine: e, h: await e.health() })));

  const opts = (withNone: boolean) => (
    <>
      {withNone && <option value="none">None</option>}
      <option value="claude-code">{ENGINE_LABEL["claude-code"]}</option>
      <option value="local">{ENGINE_LABEL.local}</option>
    </>
  );

  return (
    <>
      <PageHeader title="Engines and routing" lead="Pick which engine scores jobs. Tailoring always runs on Claude." />

      <Section title="Engine status">
        <div className="grid-2">
          {health.map(({ engine, h }) => (
            <div key={engine.id} className="card">
              <div className="card-title">
                <span>{ENGINE_LABEL[engine.id]}</span>
                <span className={`badge ${h.ok ? "ok-badge" : "down"}`}>{h.ok ? "✓ Ready" : "✗ Not ready"}</span>
              </div>
              <div className="small muted">Model: {engine.model}</div>
              <div className="small muted">{h.detail}</div>
              {engine.id === "claude-code" && (
                <div className="small" style={{ marginTop: 8 }}>Calls today: <strong>{callsToday(db, "claude-code")}</strong> of {routing.limits.claudeCodeDailyMax}</div>
              )}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Presets" description="Scenario B and C are the two ways this app can score jobs: B uses Claude for everything, C uses a free model running on this Mac and keeps Claude as a backup. The trial runs both so you can compare before switching.">
        {(Object.keys(PRESETS) as PresetId[]).map((id) => (
          <form key={id} action={applyPresetAction} className="card">
            <input type="hidden" name="preset" value={id} />
            <div className="card-title">
              <span>{PRESETS[id].label}</span>
              {active === id ? <span className="badge cc">✓ Active</span> : <SubmitButton size="sm">Use this route</SubmitButton>}
            </div>
            <div className="small muted">{PRESET_NOTES[id]}</div>
          </form>
        ))}
      </Section>

      <Section title="Custom route">
        <form action={saveRoutingAction} className="card">
          <div className="form-rows">
            <label className="form-row">
              <span>Primary<span className="help">Decides the shortlist</span></span>
              <select name="primary" defaultValue={routing.scoring.primary}>{opts(false)}</select>
            </label>
            <label className="form-row">
              <span>Fallback<span className="help">Used when the primary can&apos;t run</span></span>
              <select name="fallback" defaultValue={routing.scoring.fallback}>{opts(true)}</select>
            </label>
            <label className="form-row">
              <span>Shadow<span className="help">Scores alongside, for comparison only</span></span>
              <select name="shadow" defaultValue={routing.scoring.shadow}>{opts(true)}</select>
            </label>
            <label className="form-row">
              <span>Daily cap on Claude Code calls</span>
              <input type="number" name="cap" min={0} max={2000} defaultValue={routing.limits.claudeCodeDailyMax} />
            </label>
          </div>
          <div className="card-footer"><SubmitButton variant="primary">Save route</SubmitButton></div>
        </form>
      </Section>
    </>
  );
}
