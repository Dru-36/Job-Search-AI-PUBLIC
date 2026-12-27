import type { Metadata } from "next";
import Link from "next/link";
import { getSetupStatus, loadDraft, readOwnCompanies, readOwnProfile } from "@/lib/profile-store";
import { WatchList } from "../companies/watch-list";
import { currentStep, hasRealProfile, stepAvailable, stepDone, WIZARD_LABEL, WIZARD_STEPS, type WizardStep } from "./steps";
import { missingSources } from "@/lib/sources/turn-on";
import { jobspyStatus } from "@/lib/sources/jobspy-env";
import { InstallButton } from "../searches/RunButtons";
import { SourcePlanList } from "../sources/plan-list";
import { FinishCompanies, FinishSources, ImportForm, StepEditor } from "./wizard-client";
import { ButtonLink, Callout, PageHeader, Section, Stepper } from "../ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Setup guide" };

export default async function SetupPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const { step: asked } = await searchParams;
  const status = await getSetupStatus();
  const derived = currentStep(status);
  const step: WizardStep = WIZARD_STEPS.includes(asked as WizardStep) && stepAvailable(status, asked as WizardStep) ? (asked as WizardStep) : derived;

  const draft = loadDraft();
  const own = readOwnProfile();
  const real = hasRealProfile(status) && own.exists && "value" in own ? own.value : null;
  // What the review and targeting steps edit: the draft while there is one, otherwise your profile.
  const working = draft?.profile ?? real;
  const plan = step === "sources" && real ? missingSources(real) : null;
  const addOn = plan ? await jobspyStatus() : null;
  const claude = status.steps.find((s) => s.id === "claude")!;
  const n = WIZARD_STEPS.indexOf(step) + 1;
  // A CV import saves its draft when Claude finishes, even if the page was closed meanwhile.
  const cvDraftReady = Boolean(draft && !draft.confirmed && draft.source !== "typed by hand");

  return (
    <>
      <PageHeader title="Set up Job Search AI" lead="About ten minutes. You can stop at any point and come back: every step is saved as you go." />
      <Stepper
        label="Setup steps"
        steps={WIZARD_STEPS.map((s) => ({
          label: WIZARD_LABEL[s],
          state: s === step ? "current" : stepDone(status, s) ? "done" : "todo",
          href: stepAvailable(status, s) ? `/setup?step=${s}` : undefined,
        }))}
      />
      <p className="small muted" style={{ margin: "10px 0 0" }}>Step {n} of {WIZARD_STEPS.length}</p>

      {cvDraftReady && step !== "review" && (
        <div style={{ marginTop: 16 }}>
          <Callout tone="good" title="Your CV draft is ready to review">
            Claude finished reading {draft!.source}. <Link href="/setup?step=review">Review the draft</Link> before it becomes your profile.
          </Callout>
        </div>
      )}

      <div style={{ marginTop: 24 }}>
      <Section title={WIZARD_LABEL[step]}>
      {step === "import" && (
        <>
          <p>
            Upload your CV and Claude drafts your profile: contact details, roles, skills, education and an <strong>achievements bank</strong>,
            one entry per thing you did. That bank is the only source of facts your tailored CVs may use, so the next step asks you to check it.
            Claude only copies numbers your CV states; it never invents or rounds them.
          </p>
          <ImportForm claudeOk={claude.done || !claude.required} claudeDetail={claude.detail} hasProfile={Boolean(real)} />
        </>
      )}

      {step === "review" && working && (
        <>
          <p>
            Check everything below against your CV. Fix anything wrong, add achievements Claude missed, and delete any you wouldn&apos;t say in
            an interview. Only real numbers: if you&apos;re not sure of one, leave the metric empty.
          </p>
          {cvDraftReady && (
            <Callout tone="good" title="Your CV draft is ready to review">
              Claude finished drafting from {draft!.source}. Nothing becomes your profile until you&apos;ve checked it here.{" "}
              <Link href="/setup?step=import">Import a different CV</Link>
            </Callout>
          )}
          {draft?.warnings && draft.warnings.length > 0 && (
            <Callout tone="warn" title="Please check">
              <ul className="tight">
                {draft.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </Callout>
          )}
          <StepEditor initial={working} sections={["about", "experience", "skills"]} submitLabel="This is right: continue" next="/setup?step=targeting" />
        </>
      )}

      {step === "targeting" && working && (
        <>
          <p>
            These rules decide which postings are worth scoring. They run before any model call, so they cost nothing. You can change them any
            time on your Profile page.
          </p>
          <StepEditor initial={working} sections={["targeting"]} submitLabel={real ? "Save and continue" : "Save my profile and continue"} next="/setup" />
        </>
      )}

      {step === "mobility" && real && (
        <>
          <p>
            Would you move abroad, or work remotely for employers in other countries? With this set, every job is checked against where you
            could legally work, and visa questions get the right answer per country. Skip it if you&apos;re only looking at home.
          </p>
          <StepEditor
            initial={real.mobility ? real : { ...real, mobility: { homeCountry: "", targets: [], remoteFromHome: true, answersByCountry: {} } }}
            sections={["mobility"]}
            submitLabel="Save and continue"
            next="/setup"
            skipMobility
            countryAnswersIn="answers"
          />
        </>
      )}

      {step === "answers" && real && (
        <>
          <p>
            Application forms ask the same questions again and again. Answer them once here; tailoring and the browser extension reuse them.
            Your CV can&apos;t tell us these, so nothing is filled in for you. Leave anything you&apos;d rather answer case by case empty.
          </p>
          <StepEditor initial={real} sections={["answers"]} submitLabel="Save and continue" next="/setup" countryAnswersIn="answers" />
        </>
      )}

      {step === "companies" && (
        <>
          <p>
            Which companies do you want to work for? Paste their careers or job-board link. Each morning the app reads their open roles. Companies
            that don&apos;t use Greenhouse, Lever or Ashby can be added per job later, from <Link href="/jobs/new">Add a job</Link>.
          </p>
          <WatchList companies={(() => { const c = readOwnCompanies(); return c.exists && "value" in c ? c.value : []; })()} />
          <FinishCompanies count={status.companies} />
        </>
      )}

      {step === "sources" && real && (
        <>
          <p>
            Your watch list covers the companies you picked. These searches and job boards find the rest. They come from the job titles and
            countries in your profile, and every morning check reads them.
          </p>
          <SourcePlanList plan={plan!} />
          {!addOn!.ready && plan!.searches.length > 0 && (
            <div className="card">
              <div className="card-title">LinkedIn, Indeed and Naukri need a small add-on</div>
              <p className="small muted">It installs into the app&apos;s own data folder. {addOn!.canInstall ? "The job boards work without it." : "It needs Python 3.10 or newer from python.org first. The job boards work without it."}</p>
              {addOn!.canInstall && <InstallButton label="Install the add-on" />}
            </div>
          )}
          <FinishSources missing={plan!.searches.length + plan!.boards.length} />
        </>
      )}

      {step === "done" && (
        <>
          {status.complete ? <Callout tone="good" title="You're set up">Everything the app needs is in place.</Callout> : <Callout title="Almost there">What&apos;s left is marked below.</Callout>}
          <div className="card flush form-rows" style={{ marginTop: 12 }}>
            {status.steps.map((x) => (
              <div key={x.id} className="form-row" style={{ padding: "12px 16px" }}>
                <span>
                  <strong>
                    <span aria-hidden="true">{x.done ? "✓ " : x.required ? "○ " : "○ "}</span>
                    {x.label}
                  </strong>
                  <span className="visually-hidden">{x.done ? " (done)" : x.required ? " (still to do)" : " (optional)"}</span>
                  <span className="help">{x.detail}</span>
                </span>
                {!x.done && <ButtonLink href={x.href} size="sm">{x.required ? "Fix" : "Add"}</ButtonLink>}
              </div>
            ))}
          </div>
          <h2 style={{ marginTop: 24 }}>Next</h2>
          <div className="grid">
            <Link href="/automation" className="card card-link">
              <strong>Schedule the morning run →</strong>
              <div className="small muted">Find and score new jobs every morning, automatically.</div>
            </Link>
            <Link href="/today" className="card card-link">
              <strong>Open Today&apos;s picks →</strong>
              <div className="small muted">Approve up to five jobs a day; Claude tailors your CV for each.</div>
            </Link>
            <Link href="/profile" className="card card-link">
              <strong>Edit your profile →</strong>
              <div className="small muted">CV tracks, languages and everything else, with previews of your CVs.</div>
            </Link>
          </div>
        </>
      )}
      {(step === "review" || step === "targeting") && !working && (
        <Callout tone="warn" title="Nothing to review yet">
          Nothing to review yet. <Link href="/setup?step=import">Import your CV</Link> first, or type your profile in by hand there.
        </Callout>
      )}
      </Section>
      </div>
    </>
  );
}
