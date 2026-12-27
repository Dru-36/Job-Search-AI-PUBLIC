"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Company } from "@/lib/types";
import { ATS_LABEL, boardUrl, guessName } from "@/lib/ats-detect";
import { COUNTRY_INFO, countryName } from "@/lib/mobility";
import { addCompanyAction, checkBoardAction, removeCompanyAction, type CheckResult } from "./actions";
import { Callout, EmptyState, Section } from "../ui";

/** Systems that list first and can be limited to one country (matches COUNTRY_FILTER_ATS in profile.ts). */
const FILTERABLE = new Set(["workday", "smartrecruiters"]);
/** India first (the owner's priority), then the other countries the app knows, by name. */
const COUNTRIES = Object.entries(COUNTRY_INFO)
  .map(([code, info]) => ({ code, name: info.name }))
  .sort((a, b) => (a.code === "IN" ? -1 : b.code === "IN" ? 1 : a.name.localeCompare(b.name)));

const BOARD_HINT: Record<string, { label: string; placeholder: string }> = {
  greenhouse: { label: "Board name", placeholder: "acme" },
  lever: { label: "Board name", placeholder: "acme" },
  ashby: { label: "Board name", placeholder: "acme" },
  workday: { label: "Site (tenant.wdN/Site)", placeholder: "acme.wd5/External" },
  smartrecruiters: { label: "Company ID", placeholder: "AcmeGroup" },
};

/** Add-a-company form plus the list, with a Check that fetches each board. Used on /companies and in setup. */
export function WatchList({ companies }: { companies: Company[] }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [ats, setAts] = useState("greenhouse");
  const [board, setBoard] = useState("");
  const [country, setCountry] = useState("");
  const [countryTouched, setCountryTouched] = useState(false);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [canForce, setCanForce] = useState(false);
  const [rowCheck, setRowCheck] = useState<Record<string, CheckResult | "checking">>({});
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);

  const runCheck = () => {
    setMessage(null);
    setCanForce(false);
    setBusy("check");
    start(async () => {
      const r = await checkBoardAction(url.trim() ? { url, name, country } : { name, ats, board, country });
      setCheck(r);
      if (r.ok && r.company && r.via !== "fields") {
        setName(r.company.name);
        setAts(r.company.ats);
        setBoard(r.company.board);
      }
      // A big Workday or SmartRecruiters site with roles in India: suggest reading only those.
      if (r.ok && r.company && FILTERABLE.has(r.company.ats) && !countryTouched && !country && (r.inIndia ?? 0) > 0) setCountry("IN");
      setBusy(null);
    });
  };

  const add = (forceAsked = false) => {
    // Just checked these exact values and the board answered: no need to fetch it again.
    const force = forceAsked || Boolean(check?.ok && check.company && check.company.ats === ats && check.company.board === board.trim());
    setMessage(null);
    setBusy("add");
    start(async () => {
      const r = await addCompanyAction(
        { name: name.trim() || guessName(board.trim()), ats: ats as Company["ats"], board: board.trim(), ...(FILTERABLE.has(ats) && country ? { country } : {}) },
        force,
      );
      setBusy(null);
      if (r.ok) {
        setUrl("");
        setName("");
        setBoard("");
        setCountry("");
        setCountryTouched(false);
        setCheck(null);
        setCanForce(false);
        setMessage(r.message);
        router.refresh();
      } else {
        setMessage(r.message);
        if (r.check) setCheck(r.check);
        setCanForce(Boolean(r.check));
      }
    });
  };

  const remove = (c: Company) => {
    if (!confirm(`Stop watching ${c.name}?`)) return;
    start(async () => {
      const r = await removeCompanyAction(c.ats, c.board);
      if (!r.ok) setMessage(r.message);
      router.refresh();
    });
  };

  const checkRow = (c: Company) => {
    const key = `${c.ats}:${c.board}`;
    setRowCheck((s) => ({ ...s, [key]: "checking" }));
    start(async () => {
      const r = await checkBoardAction({ name: c.name, ats: c.ats, board: c.board, country: c.country });
      setRowCheck((s) => ({ ...s, [key]: r }));
    });
  };

  const fieldsReady = board.trim().length > 0;
  const guessed = board.trim() ? guessName(board.trim()) : "Acme";

  return (
    <>
      <Section title="Add a company">
        <div className="card">
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="co-url">Careers page or job-board URL</label>
            <input
              id="co-url"
              className="wide"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://acme.wd5.myworkdayjobs.com/External or https://acme.com/careers"
              inputMode="url"
            />
            <div className="src">Greenhouse, Lever, Ashby, Workday and SmartRecruiters links are read directly; for a company&apos;s own careers page, Check looks for the board it links or redirects to.</div>
          </div>
          <details open={!url && (Boolean(board) || Boolean(check))}>
            <summary>Or type the job system and board name</summary>
            <div className="grid-2" style={{ marginTop: 8 }}>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="co-ats">Job system</label>
                <select id="co-ats" value={ats} onChange={(e) => setAts(e.target.value)}>
                  <option value="greenhouse">Greenhouse</option>
                  <option value="lever">Lever</option>
                  <option value="ashby">Ashby</option>
                  <option value="workday">Workday</option>
                  <option value="smartrecruiters">SmartRecruiters</option>
                </select>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="co-board">{BOARD_HINT[ats]?.label ?? "Board name"}</label>
                <input id="co-board" className="wide" value={board} onChange={(e) => setBoard(e.target.value)} placeholder={BOARD_HINT[ats]?.placeholder ?? "acme"} autoCapitalize="none" spellCheck={false} />
              </div>
            </div>
          </details>
          {FILTERABLE.has(ats) && (
            <div className="field">
              <label htmlFor="co-country">Only postings in</label>
              <select id="co-country" value={country} onChange={(e) => { setCountry(e.target.value); setCountryTouched(true); }}>
                <option value="">Every country</option>
                {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
              <div className="src">
                {ATS_LABEL[ats as Company["ats"]]} sites of large employers list thousands of roles worldwide. Choosing a country reads only those
                (and keeps the morning run quick); a role that disappears is then checked one by one before it&apos;s marked closed.
              </div>
            </div>
          )}
          <div className="field">
            <label htmlFor="co-name">Company name</label>
            <input id="co-name" className="wide" value={name} onChange={(e) => setName(e.target.value)} placeholder={guessed} />
            <div className="src">How it appears in your lists. If you leave it empty the name is worked out from the board (&ldquo;{guessed}&rdquo;); edit it if that isn&apos;t how the company spells itself.</div>
          </div>
          <div className="actions">
            <button type="button" onClick={runCheck} disabled={pending || (!url.trim() && !fieldsReady)}>
              {busy === "check" ? "Checking…" : "Check"}
            </button>
            <button type="button" className="primary" onClick={() => add(false)} disabled={pending || !fieldsReady}>
              {busy === "add" ? "Adding…" : "Add to watch list"}
            </button>
            {canForce && (
              <button type="button" onClick={() => add(true)} disabled={pending}>
                Add anyway
              </button>
            )}
          </div>
          {!fieldsReady && url.trim() && !check && <p className="small muted" style={{ marginBottom: 0 }}>Press Check first: it reads the link and fills in the board.</p>}
          {check && (
            <div style={{ marginTop: 12 }}>
              {check.ok && check.company ? (
                <Callout tone="good" title={`${check.company.name}: ${check.count} open posting${check.count === 1 ? "" : "s"}${check.company.country ? ` in ${countryName(check.company.country)}` : ""}`}>
                  <span className="small muted" style={{ overflowWrap: "anywhere" }}>
                    on {ATS_LABEL[check.company.ats]} board &ldquo;{check.company.board}&rdquo;
                    {check.via === "page" ? ", found on the careers page" : ""}
                  </span>
                  {check.inIndia !== null && !check.company.country && <div className="small">{check.inIndia} of them in India.</div>}
                  {check.note && <div className="small muted">{check.note}</div>}
                  {check.count === 0 && <div className="small">The board exists but has no postings right now; you can still add it.</div>}
                  {check.sample.length > 0 && (
                    <ul className="tight small">
                      {check.sample.map((x, i) => <li key={i}>{x}</li>)}
                    </ul>
                  )}
                </Callout>
              ) : (
                <Callout tone="bad" alert title="That didn't work">{check.error}</Callout>
              )}
            </div>
          )}
          {message && !check?.error && <p className="small" role="status" style={{ marginBottom: 0 }}>{message}</p>}
          {message && check?.error && canForce && <p className="small muted" style={{ marginBottom: 0 }}>Fix the board name and Check again, or add it anyway if you know it&apos;s right.</p>}
        </div>
      </Section>

      <Section title="Watching" count={companies.length}>
        {companies.length === 0 ? (
          <EmptyState title="No companies yet">Add one above. Each morning the app reads its open roles.</EmptyState>
        ) : (
          <div className="card flush form-rows">
            {companies.map((c) => {
              const key = `${c.ats}:${c.board}`;
              const rc = rowCheck[key];
              return (
                <div key={key} className="form-row" style={{ padding: "12px 16px" }}>
                  <span>
                    <strong>{c.name}</strong>
                    <span className="help">
                      {ATS_LABEL[c.ats]}{c.country ? ` · ${countryName(c.country)} only` : ""} ·{" "}
                      <a href={boardUrl(c.ats, c.board)} target="_blank" rel="noreferrer" className="external" style={{ overflowWrap: "anywhere" }}>
                        {c.board}
                      </a>
                    </span>
                    {rc && (
                      <span className="help" role="status">
                        {rc === "checking" ? "Checking…" : rc.ok ? <span className="ok">✓ {rc.count} open{rc.inIndia !== null && !c.country ? `, ${rc.inIndia} in India` : ""}</span> : <span className="down">✗ {rc.error}</span>}
                      </span>
                    )}
                  </span>
                  <span className="row center" style={{ gap: 6, flexShrink: 0 }}>
                    <button type="button" className="sm" onClick={() => checkRow(c)} disabled={rc === "checking"}>Check</button>
                    <button type="button" className="sm danger" onClick={() => remove(c)} disabled={pending}>Remove</button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </>
  );
}
