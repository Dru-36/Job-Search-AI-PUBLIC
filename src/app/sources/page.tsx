import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { loadCompanies, loadProfile, usingExampleProfile } from "@/lib/profile";
import { missingSources, type SourcePlan } from "@/lib/sources/turn-on";
import { SourcePlanList } from "./plan-list";
import { countryName } from "@/lib/mobility";
import { findSponsor, registersFor, registerStatus, searchSponsors } from "@/lib/sponsors";
import { BOARD_INFO, BOARDS_CONFIG, loadAllBoards } from "@/lib/sources/boards";
import { importSponsorsAction, runBoardsAction, syncSponsorsAction, toggleBoardAction, turnOnSourcesAction } from "../actions";
import { ButtonLink, Callout, EmptyState, Flash, PageHeader, Pill, Section, SubmitButton } from "../ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sources" };

export default async function Sources({ searchParams }: { searchParams: Promise<{ msg?: string; q?: string }> }) {
  const { msg, q } = await searchParams;
  const db = getDb();
  const profile = loadProfile();
  const status = registerStatus(db);
  const needed = new Set(registersFor(profile.mobility).map((r) => r.id));
  const sponsoredTargets = (profile.mobility?.targets ?? []).filter((t) => t.mode === "relocate_sponsored").map((t) => t.country);
  const synced = status.filter((s) => s.count > 0);

  let boards: ReturnType<typeof loadAllBoards> = [];
  let plan: SourcePlan | null = null;
  const example = usingExampleProfile();
  let boardsError: string | null = null;
  try {
    boards = loadAllBoards();
    if (!example) plan = missingSources(profile);
  } catch (err) {
    boardsError = (err as Error).message;
  }

  const results = q ? searchSponsors(db, q, 30) : [];
  // Companies you watch, checked against every synced register.
  const watch = synced.length
    ? loadCompanies().map((c) => ({ name: c.name, matches: synced.map((s) => ({ country: s.register.country, m: findSponsor(db, c.name, s.register.country) })) }))
    : [];
  // Open jobs where you'd need sponsorship in a register country.
  const jobs = db
    .prepare(
      `SELECT id, company, title, job_country, eligibility, eligibility_reason FROM jobs
       WHERE work_mode = 'relocate_sponsored' AND job_country IN (${synced.map(() => "?").join(",") || "''"})
         AND status IN ('scored', 'snoozed') AND closed_at IS NULL ORDER BY fit_score DESC LIMIT 30`,
    )
    .all(...synced.map((s) => s.register.country)) as { id: string; company: string; title: string; job_country: string; eligibility: string; eligibility_reason: string | null }[];

  return (
    <>
      <PageHeader title="Sources" lead="Where jobs come from, and the public lists that tell the app which employers can sponsor a visa." />
      <Flash msg={msg} />

      <Section title="Job boards" description="Remote jobs and jobs abroad, from sites with public feeds. Which ones apply depends on the countries in your profile.">
        {boardsError && <Callout tone="bad">The job boards list ({BOARDS_CONFIG}) has a problem: {boardsError}</Callout>}
        {!boardsError && boards.length > 0 && (
          <div className="card flush form-rows">
            {boards.map((b, i) => (
              <form key={i} action={toggleBoardAction} className="form-row" style={{ padding: "12px 16px" }}>
                <input type="hidden" name="index" value={i} />
                <input type="hidden" name="source" value={b.source} />
                <span>
                  <strong>{BOARD_INFO[b.source].label}</strong> {!b.enabled && <Pill tone="warn">Paused</Pill>}
                  <span className="help">{BOARD_INFO[b.source].covers}{b.search ? `. Searching for "${b.search}"` : ""}</span>
                </span>
                <SubmitButton size="sm" pendingLabel="Saving" aria-label={`${b.enabled ? "Pause" : "Turn on"} ${BOARD_INFO[b.source].label}`}>{b.enabled ? "Pause" : "Turn on"}</SubmitButton>
              </form>
            ))}
          </div>
        )}
        {example ? (
          <EmptyState title="Set up your profile first" action={<ButtonLink href="/setup">Open the setup guide</ButtonLink>}>
            Your job titles and countries decide which boards and searches to use.
          </EmptyState>
        ) : plan && plan.searches.length + plan.boards.length > 0 && (
          <>
            <p>{boards.length ? "Your profile also calls for these, which are not on yet." : "Your profile calls for these, and none is on yet."}</p>
            <SourcePlanList plan={plan} />
            <form action={turnOnSourcesAction}><SubmitButton variant="primary" pendingLabel="Turning on">Turn these on</SubmitButton></form>
          </>
        )}
        {boards.some((b) => b.enabled) && <form action={runBoardsAction} style={{ marginTop: 16 }}><SubmitButton pendingLabel="Reading boards">Read boards now</SubmitButton></form>}
      </Section>

      <Section title="Visa-sponsor registers" description={<>
        When a job is in a country where you need sponsorship and the posting doesn&apos;t say whether it sponsors, the app looks the employer up
        here. On the Netherlands register it counts as eligible (only recognised sponsors can apply for a highly skilled migrant permit); in
        Ireland, permits issued this year count as evidence. A posting that says it doesn&apos;t sponsor always wins. Singapore, Australia and
        Germany don&apos;t publish a list of sponsoring employers. The morning run refreshes the lists you need once a week.
      </>}>
        <div className="card flush table-wrap">
          <table className="stack">
            <thead><tr><th>Register</th><th className="num">Employers</th><th>Updated</th><th></th></tr></thead>
            <tbody>
              {status.map((s) => (
                <tr key={s.register.id}>
                  <td className="primary-cell">
                    <a href={s.register.pageUrl} target="_blank" rel="noreferrer" className="strong">{s.register.label}</a>{" "}
                    <span className="muted small">({countryName(s.register.country)}{needed.has(s.register.id) ? ", one of your targets" : ""})</span>
                  </td>
                  <td className="num" data-label="Employers">{s.count || "–"}</td>
                  <td className="small" data-label="Updated">{s.updatedAt ? s.updatedAt.slice(0, 10) : "never"}</td>
                  <td>
                    <form action={syncSponsorsAction}>
                      <input type="hidden" name="register" value={s.register.id} />
                      <SubmitButton size="sm" pendingLabel="Downloading">Download now</SubmitButton>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {sponsoredTargets.length > 0 && needed.size === 0 && (
            <p className="small muted" style={{ margin: "12px 16px" }}>Your sponsored targets ({sponsoredTargets.map(countryName).join(", ")}) have no published register, so eligibility there relies on what each posting says.</p>
          )}
          <form action={importSponsorsAction} className="card-footer small">
            <p style={{ margin: "0 0 8px" }}>If the download fails, save the list yourself and upload it:</p>
            <div className="row center" style={{ gap: 8 }}>
              <select name="register" aria-label="Register">
                {status.map((s) => <option key={s.register.id} value={s.register.id}>{s.register.id}</option>)}
              </select>
              <input type="file" name="file" accept=".csv,.xlsx,.html,.htm" aria-label="Register file" style={{ maxWidth: "100%" }} />
              <label className="row center" style={{ gap: 0, margin: 0 }}><input type="checkbox" name="force" /> replace even if much shorter</label>
              <SubmitButton pendingLabel="Uploading">Upload</SubmitButton>
            </div>
          </form>
        </div>
      </Section>

      {synced.length > 0 && (
        <>
          <Section title="Look up an employer">
            <form className="card row center" style={{ gap: 8, flexWrap: "nowrap" }} role="search">
              <input name="q" defaultValue={q ?? ""} placeholder="Company name, e.g. Adyen" aria-label="Company name" style={{ flex: 1, minWidth: 0 }} />
              <button type="submit">Search</button>
            </form>
            {q && (
              <div className="card small">
                {results.length === 0 ? (
                  <span className="muted">Not on any synced register. Registers use legal names, so try a shorter or older name.</span>
                ) : (
                  <ul className="tight">
                    {results.map((r) => (
                      <li key={`${r.registerId}:${r.name}`}>
                        {r.name} <span className="muted">({countryName(r.country)}{Object.keys(r.details).length ? `; ${Object.entries(r.details).map(([k, v]) => `${k}: ${v}`).join(", ")}` : ""})</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Section>

          <Section title="Your watch list" actions={<Link href="/companies" className="small">Edit watch list</Link>}>
            {watch.length === 0 ? (
              <EmptyState title="Your watch list is empty" action={<ButtonLink href="/companies">Add companies</ButtonLink>} />
            ) : (
              <div className="card flush table-wrap">
                <table className="stack">
                  <thead><tr><th>Company</th>{synced.map((s) => <th key={s.register.id}>{countryName(s.register.country)}</th>)}</tr></thead>
                  <tbody>
                    {watch.map((w) => (
                      <tr key={w.name}>
                        <td className="primary-cell strong">{w.name}</td>
                        {w.matches.map(({ country, m }) => (
                          <td key={country} data-label={countryName(country)} className={m ? "ok" : "muted"}>{m ? `✓ ${m.kind === "exact" ? "" : m.name}` : "not found"}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title="Open jobs that need sponsorship">
            <div className="card small">
              {jobs.length === 0 ? <span className="muted">None in {synced.map((s) => countryName(s.register.country)).join(" or ")} right now.</span> : (
                <ul className="tight">
                  {jobs.map((j) => (
                    <li key={j.id}>
                      <Link href={`/jobs/${encodeURIComponent(j.id)}`}>{j.title}, {j.company}</Link>{" "}
                      <span className={j.eligibility === "eligible" ? "ok" : "muted"}>{j.eligibility === "eligible" ? "✓ " : ""}{j.eligibility_reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Section>
        </>
      )}
    </>
  );
}
