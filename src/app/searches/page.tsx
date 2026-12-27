import type { Metadata } from "next";
import { INDIA_LOCATIONS, isEnabled, loadSearches, PORTAL_SITES, SITE_LABEL } from "@/lib/sources/jobspy";
import { jobspyStatus } from "@/lib/sources/jobspy-env";
import type { JobspySearch } from "@/lib/sources/plan";
import { Callout, EmptyState, Flash, PageHeader, Pill, Section, SubmitButton } from "../ui";
import { RunStatus } from "../automation/RunStatus";
import { addSearchAction, removeSearchAction, saveSearchAction, suggestSearchesAction, toggleSearchAction } from "./actions";
import { InstallButton, RunSearchesButton } from "./RunButtons";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Job searches" };

const RECENT: { hours: number; label: string }[] = [
  { hours: 24, label: "Last 24 hours" }, { hours: 48, label: "Last 2 days" }, { hours: 72, label: "Last 3 days" },
  { hours: 168, label: "Last week" }, { hours: 336, label: "Last 2 weeks" }, { hours: 720, label: "Last 30 days" },
];

const recentLabel = (h: number) => RECENT.find((r) => r.hours === h)?.label ?? `Last ${h} hours`;

function Fields({ search, id }: { search?: JobspySearch; id: string }) {
  const location = search?.location || "India";
  const locations = (INDIA_LOCATIONS as readonly string[]).includes(location) ? [...INDIA_LOCATIONS] : [location, ...INDIA_LOCATIONS];
  const hours = RECENT.some((r) => r.hours === (search?.hoursOld ?? 72)) ? RECENT : [...RECENT, { hours: search!.hoursOld, label: recentLabel(search!.hoursOld) }];
  const sites = search?.sites ?? ["linkedin", "indeed", "naukri"];
  return (
    <div className="form-rows">
      <label className="form-row" htmlFor={`${id}-term`}>
        <span>What to search for<span className="help">A job title, like &quot;product manager&quot; or &quot;AI product manager&quot;.</span></span>
        <input id={`${id}-term`} name="term" defaultValue={search?.term ?? ""} required maxLength={120} placeholder="product manager" />
      </label>
      <label className="form-row" htmlFor={`${id}-loc`}>
        <span>Where<span className="help">Pick a city, all of India, or Remote.</span></span>
        <select id={`${id}-loc`} name="location" defaultValue={location}>
          {locations.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </label>
      <label className="form-row" htmlFor={`${id}-other`}>
        <span>Somewhere else<span className="help">Optional. A city or country typed here is used instead of the choice above.</span></span>
        <input id={`${id}-other`} name="locationCustom" maxLength={80} placeholder="Jaipur" />
      </label>
      <div className="form-row" role="group" aria-label="Sites to search">
        <span>Sites to search</span>
        <span className="row center" style={{ gap: 14, justifyContent: "flex-end", flexWrap: "wrap" }}>
          {PORTAL_SITES.map((s) => (
            <label key={s.id} className="row center" style={{ gap: 0, flexWrap: "nowrap" }}>
              <input type="checkbox" name="sites" value={s.id} defaultChecked={sites.includes(s.id)} />{s.label}
            </label>
          ))}
        </span>
      </div>
      <label className="form-row" htmlFor={`${id}-n`}>
        <span>Results per site<span className="help">Up to 50. Fewer is gentler on the sites.</span></span>
        <input id={`${id}-n`} type="number" name="results" min={1} max={50} defaultValue={search?.results ?? 20} required />
      </label>
      <label className="form-row" htmlFor={`${id}-h`}>
        <span>How recent</span>
        <select id={`${id}-h`} name="hoursOld" defaultValue={search?.hoursOld ?? 72}>
          {hours.map((r) => <option key={r.hours} value={r.hours}>{r.label}</option>)}
        </select>
      </label>
    </div>
  );
}

export default async function SearchesPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const [status, searches] = [await jobspyStatus(), loadSearches()];
  const active = searches.filter(isEnabled).length;
  const installLabel = status.needsUpdate ? "Update the add-on" : status.ready ? "Reinstall the add-on" : "Install the add-on";
  const tooOld = status.pythonFound && !status.pythonRecent;

  return (
    <>
      <PageHeader
        title="Job searches"
        lead="Search LinkedIn, Indeed and Naukri for new jobs. Each morning check runs the searches below; you can also run them whenever you like."
      />
      <Flash msg={msg} />

      <Callout title="Keep it to a handful of searches a day">
        LinkedIn limits automated searching and can block a connection that searches a lot, so three to five searches a day is plenty.
        Naukri and Indeed are more relaxed but follow the same rule of thumb. Jobs found here are <strong>fill-only</strong>: the app
        scores them and, when you approve one, opens the application and fills in what it can, but you always press Submit yourself.
      </Callout>

      <Section title="Search add-on" description="The part of the app that talks to these sites. It installs into your data folder and needs no terminal.">
        <div className="card">
          <p style={{ marginTop: 0 }}>
            {status.needsUpdate ? <Pill tone="warn">! Needs update</Pill> : status.ready ? <Pill tone="good">✓ Ready</Pill> : tooOld ? <Pill tone="warn">! Python too old</Pill> : status.pythonFound ? <Pill tone="warn">! Not installed</Pill> : <Pill tone="warn">! Needs Python</Pill>}{" "}
            {status.summary}
          </p>
          <p className="small muted">
            Python: {status.python ? `${status.python}${status.pythonVersion ? ` (version ${status.pythonVersion})` : ""}` : "not found"}. Add-on: python-jobspy {status.installedVersion ?? "not installed"}
            {status.ready ? "" : `; this app installs version ${status.pinned}`}.
          </p>
          {status.pythonBinOverride ? (
            <Callout tone="warn" title="PYTHON_BIN is in use">
              PYTHON_BIN is set to <code>{status.pythonBinOverride}</code>, so searches use that Python and the add-on environment this page builds is ignored.
              Remove the PYTHON_BIN setting to use the managed environment here, or install python-jobspy {status.pinned} into that Python yourself
              {tooOld ? ` (it is Python ${status.pythonVersion}; 3.10 or newer is needed)` : ""}.
            </Callout>
          ) : !status.canInstall ? (
            <Callout tone="warn" title="Python 3.10 or newer is needed first">
              Install the current Python from <strong>python.org/downloads</strong> (open the downloaded file and click through it), then reload this page.
              The Python that comes with the Xcode command line tools is version 3.9 and is too old.
            </Callout>
          ) : (
            <InstallButton label={installLabel} />
          )}
        </div>
      </Section>

      <Section
        title="Your searches"
        count={searches.length}
        actions={
          <form action={suggestSearchesAction}>
            <SubmitButton size="sm" pendingLabel="Adding">Suggest searches from my profile</SubmitButton>
          </form>
        }
      >
        {searches.length === 0 ? (
          <EmptyState title="No searches yet" action={<>Use &quot;Suggest searches from my profile&quot; above, or add one below.</>}>
            Searches decide what the app looks for on LinkedIn, Indeed and Naukri.
          </EmptyState>
        ) : (
          <div className="vstack" style={{ gap: 12 }}>
            {searches.map((s, i) => (
              <details key={`${i}-${s.term}-${s.location}`} className="card">
                <summary style={{ fontSize: 15, color: "var(--text)" }}>
                  <strong>{s.term}</strong> in {s.location || "anywhere"}{" "}
                  {!isEnabled(s) && <Pill tone="warn">Paused</Pill>}
                  <span className="help">
                    {s.sites.map((x) => SITE_LABEL[x] ?? x).join(", ")} · {s.results} results each · {recentLabel(s.hoursOld)}
                  </span>
                </summary>
                <form action={saveSearchAction} style={{ marginTop: 8 }}>
                  <input type="hidden" name="index" value={i} />
                  <Fields search={s} id={`s${i}`} />
                  <div className="form-rows">
                    <label className="form-row" htmlFor={`s${i}-on`}>
                      <span>Include in runs<span className="help">Turn off to pause this search without deleting it.</span></span>
                      <input id={`s${i}-on`} type="checkbox" className="toggle" name="enabledNow" value="on" defaultChecked={isEnabled(s)} />
                    </label>
                  </div>
                  <div className="card-footer">
                    <SubmitButton variant="primary" pendingLabel="Saving">Save changes</SubmitButton>
                  </div>
                </form>
                <div className="actions" style={{ marginTop: 16 }}>
                  <form action={toggleSearchAction}>
                    <input type="hidden" name="index" value={i} />
                    <input type="hidden" name="on" value={isEnabled(s) ? "0" : "1"} />
                    <SubmitButton size="sm" pendingLabel="Saving">{isEnabled(s) ? "Pause" : "Turn on"}</SubmitButton>
                  </form>
                  <form action={removeSearchAction}>
                    <input type="hidden" name="index" value={i} />
                    <SubmitButton size="sm" variant="danger" pendingLabel="Removing">Remove</SubmitButton>
                  </form>
                </div>
              </details>
            ))}
          </div>
        )}
      </Section>

      <Section title="Add a search">
        <form action={addSearchAction} className="card">
          <Fields id="new" />
          <div className="card-footer">
            <SubmitButton variant="primary" pendingLabel="Adding">Add search</SubmitButton>
          </div>
        </form>
      </Section>

      <Section title="Run now" description={`${active} search${active === 1 ? " is" : "es are"} switched on. A run waits a few seconds between sites and takes a few minutes.`}>
        <div className="card">
          <div className="actions" style={{ marginTop: 0 }}>
            <RunSearchesButton disabled={!status.ready || active === 0} />
          </div>
          {!status.ready && <p className="small muted" style={{ marginBottom: 0 }}>Install the add-on above first.</p>}
          {status.ready && active === 0 && <p className="small muted" style={{ marginBottom: 0 }}>Switch on or add a search first.</p>}
          <div style={{ marginTop: 12 }}><RunStatus compact kinds={["searches"]} /></div>
        </div>
        <p className="small muted">
          Each result line shows how many postings were found, how many are new, how many were skipped as duplicates of a job already
          saved from another site or source, and how many were dropped by your title and location rules. New jobs are scored in the
          next morning check, or from Automation.
        </p>
      </Section>
    </>
  );
}
