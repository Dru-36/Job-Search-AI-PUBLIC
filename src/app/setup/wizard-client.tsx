"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Profile } from "@/lib/types";
import { ProfileEditor } from "../profile/editor";
import type { SectionId } from "../profile/sections";
import { finishCompaniesAction, finishSourcesAction, importCvAction, saveSetupSectionsAction, skipMobilityAction, startBlankAction } from "./actions";
import { Callout } from "../ui";

/** Upload or paste a CV; shows progress while Claude drafts it. */
export function ImportForm({ claudeOk, claudeDetail, hasProfile }: { claudeOk: boolean; claudeDetail: string; hasProfile: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"upload" | "paste">("upload");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [skipping, startSkip] = useTransition();
  const [elapsed, setElapsed] = useState(0);
  const [fileName, setFileName] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!pending) return;
    setElapsed(0);
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [pending]);

  const submit = (form: FormData) => {
    setError(null);
    if (mode === "upload") form.delete("text");
    else form.delete("file");
    start(async () => {
      const r = await importCvAction(form);
      if (r.ok) {
        router.push("/setup?step=review");
        router.refresh();
      } else setError(r.error);
    });
  };

  const stage =
    elapsed < 15 ? "Reading your CV…" : elapsed < 60 ? "Drafting your roles and achievements bank…" : elapsed < 120 ? "Checking dates and numbers against your CV…" : "Still working: long CVs can take a little over two minutes.";

  if (pending) {
    return (
      <div className="card" role="status" aria-live="polite">
        <strong>{stage}</strong>
        <div className="progress" style={{ margin: "12px 0 8px" }} aria-hidden="true">
          <span style={{ transform: `scaleX(${Math.min(0.95, elapsed / 120)})` }} />
        </div>
        <p className="muted small">
          {elapsed} s. Claude usually takes 30 to 120 seconds. Keep this page open; nothing is saved to your profile until you&apos;ve checked it.
        </p>
      </div>
    );
  }

  return (
    <>
      {!claudeOk && (
        <Callout tone="warn" alert title="Claude Code isn't reachable">
          {claudeDetail}. The import needs it. You can still type your profile in by hand.
        </Callout>
      )}
      {hasProfile && (
        <p className="small muted">You already have a profile. Importing again replaces your contact details, roles, achievements, skills and education once you confirm; targeting, answers and mobility stay.</p>
      )}
      <div className="segmented" role="tablist" aria-label="How to give Claude your CV" style={{ marginBottom: 10 }}>
        <button type="button" role="tab" aria-selected={mode === "upload"} onClick={() => setMode("upload")}>Upload a file</button>
        <button type="button" role="tab" aria-selected={mode === "paste"} onClick={() => setMode("paste")}>Paste the text</button>
      </div>
      <form ref={formRef} action={submit} className="card">
        {mode === "upload" ? (
          <div className="field">
            <label className="dropzone">
              <input type="file" name="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" onChange={(e) => setFileName(e.target.files?.[0]?.name ?? "")} />
              <span>{fileName ? <>Selected: <strong>{fileName}</strong></> : <>Choose your CV: PDF, Word (.docx) or text</>}</span>
            </label>
            <div className="src">Your file goes to Claude through your own Claude Code login, and is deleted from this computer&apos;s temp folder afterwards.</div>
          </div>
        ) : (
          <div className="field">
            <label htmlFor="cv-text">Your CV as text</label>
            <textarea id="cv-text" name="text" rows={12} placeholder="Paste the whole CV here: contact details, roles with dates, bullets, skills, education." />
          </div>
        )}
        {error && <Callout tone="bad" alert>{error}</Callout>}
        <div className="actions">
          <button type="submit" className="primary" disabled={!claudeOk || (mode === "upload" && !fileName)}>
            Draft my profile with Claude
          </button>
        </div>
      </form>
      <p className="small muted row center" style={{ marginTop: 12 }}>
        Rather type it in?
        <button type="button" className="ghost sm" disabled={skipping} onClick={() => startSkip(async () => { await startBlankAction(); router.push("/setup?step=review"); router.refresh(); })}>
          Skip the import and fill in the forms
        </button>
      </p>
    </>
  );
}

/** A profile editor for one wizard step; moves on when saved. */
export function StepEditor({
  initial, sections, submitLabel, next, skipMobility, countryAnswersIn,
}: { initial: Profile; sections: SectionId[]; submitLabel: string; next: string; skipMobility?: boolean; countryAnswersIn?: "mobility" | "answers" }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = () => {
    router.push(next);
    router.refresh();
  };
  let extra: ReactNode = null;
  if (skipMobility) {
    extra = (
      <button type="button" disabled={pending} onClick={() => start(async () => { await skipMobilityAction(); go(); })}>
        Skip: I&apos;m only looking in my home country
      </button>
    );
  }
  return (
    <ProfileEditor
      initial={initial}
      sections={sections}
      save={saveSetupSectionsAction}
      layout="stacked"
      submitLabel={submitLabel}
      onSaved={go}
      extraActions={extra}
      countryAnswersIn={countryAnswersIn}
    />
  );
}

export function FinishCompanies({ count }: { count: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="actions">
      <button
        type="button"
        className={count ? "primary" : undefined}
        disabled={pending}
        onClick={() => start(async () => { await finishCompaniesAction(); router.push("/setup"); router.refresh(); })}
      >
        {count ? "Continue" : "Skip for now"}
      </button>
    </div>
  );
}

/** Ends the "where to look" step: switch the planned sources on, or carry on with the watch list alone. */
export function FinishSources({ missing }: { missing: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const finish = (on: boolean) => start(async () => {
    const r = await finishSourcesAction(on);
    if (r.error) return setError(r.error);
    router.push("/setup?step=done");
    router.refresh();
  });
  return (
    <>
      {error && <Callout tone="bad" alert>{error}</Callout>}
      <div className="actions">
        <button type="button" className="primary" disabled={pending} onClick={() => finish(missing > 0)}>{missing > 0 ? "Turn these on" : "Continue"}</button>
        {missing > 0 && <button type="button" disabled={pending} onClick={() => finish(false)}>Not now</button>}
      </div>
    </>
  );
}
