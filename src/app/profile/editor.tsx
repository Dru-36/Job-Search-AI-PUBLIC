"use client";

import { useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { COUNTRY_INFO, countryNameThe } from "@/lib/mobility";
import { answerKeysFor, homeCountryOf, INDIA_ANSWER_KEYS, isIndia, orderAnswers, SENT_ONLY_ON_APPROVAL, type AnswerKey } from "@/lib/india";
import { Callout } from "../ui";
import type { FieldError } from "@/lib/profile-store";
import type { Achievement, Profile, Role, Track } from "@/lib/types";
import { newId } from "@/lib/text";
import { pickFields, SECTION_FIELDS, SECTION_LABEL, type SaveSectionsResult, type SectionId } from "./sections";
import styles from "./profile.module.css";

type Save = (sections: SectionId[], patch: Partial<Profile>, before: Partial<Profile>) => Promise<SaveSectionsResult>;
type Mobility = NonNullable<Profile["mobility"]>;

export interface EditorProps {
  initial: Profile;
  sections: SectionId[];
  save: Save;
  /** "tabs": one section at a time with its own Save (the /profile page). "stacked": all at once, one button (setup steps). */
  layout?: "tabs" | "stacked";
  submitLabel?: string;
  /** Opened first in tabs layout. */
  initialTab?: SectionId;
  /** Called after a successful save (setup moves on to the next step). */
  onSaved?: (result: SaveSectionsResult) => void;
  /** Show links to the CV previews (only once the profile is saved for real). */
  cvLinks?: boolean;
  /** Extra controls next to the submit button in stacked layout. */
  extraActions?: ReactNode;
  /** Where the per-destination answers are edited: under mobility (default) or under standard answers (setup's answers step). */
  countryAnswersIn?: "mobility" | "answers";
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

/** The profile editor: every field in the profile schema, as forms. */
export function ProfileEditor({ initial, sections, save, layout = "tabs", submitLabel, initialTab, onSaved, cvLinks, extraActions, countryAnswersIn = "mobility" }: EditorProps) {
  const [profile, setProfile] = useState<Profile>(initial);
  const [baseline, setBaseline] = useState<Profile>(initial);
  const [tab, setTab] = useState<SectionId>(initialTab && sections.includes(initialTab) ? initialTab : sections[0]);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [message, setMessage] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const dirty = useMemo(() => Object.fromEntries(sections.map((s) => [s, !same(pickFields(profile, [s]), pickFields(baseline, [s]))])) as Record<SectionId, boolean>, [profile, baseline, sections]);
  const anyDirty = sections.some((s) => dirty[s]);

  useEffect(() => {
    if (!anyDirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [anyDirty]);

  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setProfile((p) => ({ ...p, [key]: value }));
  const err = (path: string) => errors.find((e) => e.path === path)?.message;
  const errsUnder = (prefix: string) => errors.filter((e) => e.path === prefix || e.path.startsWith(`${prefix}.`));

  const doSave = (asked: SectionId[]) => {
    setMessage(null);
    // Per-destination answers live in mobility; save it along with the answers when they're edited there.
    const which: SectionId[] = countryAnswersIn === "answers" && asked.includes("answers") && profile.mobility && !asked.includes("mobility") ? [...asked, "mobility"] : asked;
    const patch: Record<string, unknown> = {};
    for (const s of which) for (const f of SECTION_FIELDS[s]) patch[f] = profile[f] ?? (f === "mobility" ? null : undefined);
    start(async () => {
      const r = await save(which, patch as Partial<Profile>, pickFields(baseline, which) as Partial<Profile>);
      if (!r.ok || !r.profile) {
        setErrors(r.errors);
        setMessage({ kind: "bad", text: r.message ?? `Not saved: ${r.errors.length} thing${r.errors.length === 1 ? "" : "s"} to fix (marked below).` });
        return;
      }
      setErrors([]);
      const saved = r.profile;
      // Take the saved version of what was saved, and of every section you hadn't touched; keep your edits elsewhere.
      setProfile((cur) => {
        const next: Record<string, unknown> = { ...cur };
        for (const s of sections) {
          if (which.includes(s) || !dirty[s]) for (const f of SECTION_FIELDS[s]) next[f] = saved[f];
        }
        if (!saved.mobility && (which.includes("mobility") || !dirty.mobility)) delete next.mobility;
        return next as unknown as Profile;
      });
      setBaseline(saved);
      setMessage({ kind: "ok", text: [r.message ?? "Saved.", ...r.notices].join(" ") });
      onSaved?.(r);
    });
  };

  const body = (s: SectionId) => {
    const props = { profile, set, setProfile, err, errsUnder };
    switch (s) {
      case "about": return <About {...props} />;
      case "experience": return <Experience {...props} />;
      case "skills": return <Skills {...props} />;
      case "answers": return <><Answers {...props} />{countryAnswersIn === "answers" && profile.mobility && <><h3 className={styles.h3}>Answers by destination</h3><CountryAnswers profile={profile} set={set} /></>}</>;
      case "targeting": return <Targeting {...props} />;
      case "tracks": return <Tracks {...props} cvLinks={cvLinks} savedIds={baseline.tracks.map((t) => t.id)} />;
      case "mobility": return <MobilityEditor {...props} withAnswers={countryAnswersIn === "mobility"} />;
    }
  };

  // Symbol plus words, never colour alone.
  const status = message && (
    <div className={`note ${message.kind === "ok" ? "ok" : "down"}`} role="status">
      <strong>{message.kind === "ok" ? "✓ " : "! "}</strong>{message.text}
    </div>
  );
  const unlisted = errors.filter((e) => !sections.some((s) => SECTION_FIELDS[s].some((f) => e.path === f || e.path.startsWith(`${f}.`))));
  const errorList = errors.length > 0 && (
    <Callout tone="bad" alert title={`${errors.length} thing${errors.length === 1 ? "" : "s"} to fix before this can be saved`}>
      <ul className="tight">
        {errors.map((e, i) => (
          <li key={i}>{e.where}: {e.message}</li>
        ))}
      </ul>
    </Callout>
  );

  if (layout === "stacked") {
    return (
      <div>
        {sections.map((s) => (
          <section key={s} className={styles.section}>
            {sections.length > 1 && <h2>{SECTION_LABEL[s]}</h2>}
            {body(s)}
          </section>
        ))}
        {errorList}
        {unlisted.length > 0 && <p className="small down">Some of these are in parts of your profile not shown here; fix them on the Profile page.</p>}
        <div className="savebar">
          {status ?? <span className="note">Saved as you continue. You can come back to this step any time.</span>}
          {extraActions}
          <button type="button" className="primary" disabled={pending} onClick={() => doSave(sections)}>
            {pending ? "Saving…" : (submitLabel ?? "Save")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="tabs" role="tablist" aria-label="Profile sections">
        {sections.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={tab === s}
            onClick={() => setTab(s)}
          >
            {SECTION_LABEL[s]}
            {dirty[s] && <span className="warn" role="img" aria-label="unsaved changes"> •</span>}
            {errors.some((e) => SECTION_FIELDS[s].some((f) => e.path === f || e.path.startsWith(`${f}.`))) && <span className="down" role="img" aria-label="needs fixing"> !</span>}
          </button>
        ))}
      </div>
      {sections.filter((s) => s !== tab && dirty[s]).length > 0 && (
        <p className="small muted">
          Unsaved changes in: {sections.filter((s) => s !== tab && dirty[s]).map((s) => SECTION_LABEL[s]).join(", ")}. They stay here until you save
          them or leave the page.
        </p>
      )}
      <section className={styles.section}>{body(tab)}</section>
      {errorList}
      <div className="savebar">
        {status ?? <span className="note">{dirty[tab] ? "You have unsaved changes in this section." : "No changes to save."}</span>}
        <button type="button" disabled={pending || !dirty[tab]} onClick={() => setProfile((p) => ({ ...p, ...Object.fromEntries(SECTION_FIELDS[tab].map((f) => [f, baseline[f]])) }))}>
          Undo changes
        </button>
        <button type="button" className="primary" disabled={pending || !dirty[tab]} onClick={() => doSave([tab])}>
          {pending ? "Saving…" : `Save ${SECTION_LABEL[tab].toLowerCase()}`}
        </button>
      </div>
    </div>
  );
}

/* ---------- Small field helpers ---------- */

interface SectionProps {
  profile: Profile;
  set: <K extends keyof Profile>(key: K, value: Profile[K]) => void;
  setProfile: React.Dispatch<React.SetStateAction<Profile>>;
  err: (path: string) => string | undefined;
  errsUnder: (prefix: string) => FieldError[];
}

function Field({ label, error, hint, children, className }: { label: ReactNode; error?: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`field ${error ? "has-error" : ""} ${className ?? ""}`}>
      <label className={styles.control}>
        <span className="label">{label}</span>
        {children}
      </label>
      {hint && <div className="src">{hint}</div>}
      {error && <div className="small down" role="alert"><span aria-hidden="true">! </span>{error}</div>}
    </div>
  );
}

function Text({ label, value, onChange, error, hint, placeholder, type = "text", multiline, rows = 3 }: {
  label: ReactNode; value: string | undefined | null; onChange: (v: string) => void; error?: string; hint?: ReactNode; placeholder?: string; type?: string; multiline?: boolean; rows?: number;
}) {
  return (
    <Field label={label} error={error} hint={hint}>
      {multiline ? (
        <textarea rows={rows} value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className="wide" type={type} value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </Field>
  );
}

/** A list of short strings, one per line. Blank lines are dropped when saved. */
export function ListField({ label, value, onChange, error, hint, placeholder, rows = 4 }: {
  label: ReactNode; value: string[]; onChange: (v: string[]) => void; error?: string; hint?: ReactNode; placeholder?: string; rows?: number;
}) {
  return (
    <Field label={label} error={error} hint={hint ?? "One per line."}>
      <textarea rows={rows} value={value.join("\n")} placeholder={placeholder} onChange={(e) => onChange(e.target.value.split("\n"))} />
    </Field>
  );
}

function Move({ onUp, onDown, onRemove, label }: { onUp?: () => void; onDown?: () => void; onRemove: () => void; label: string }) {
  return (
    <span className={styles.move}>
      <button type="button" onClick={onUp} disabled={!onUp} aria-label={`Move ${label} up`} title="Move up">↑</button>
      <button type="button" onClick={onDown} disabled={!onDown} aria-label={`Move ${label} down`} title="Move down">↓</button>
      <button type="button" className="danger" onClick={onRemove}>Remove</button>
    </span>
  );
}

function swap<T>(list: T[], i: number, j: number): T[] {
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/* ---------- Sections ---------- */

function About({ profile, set, err }: SectionProps) {
  const c = profile.contact;
  const setC = (k: keyof Profile["contact"], v: string) => set("contact", { ...c, [k]: v });
  return (
    <>
      <div className={styles.grid2}>
        <Text label="Full name (as on your CV)" value={profile.name} onChange={(v) => set("name", v)} error={err("name")} />
        <Text label="Location" value={c.location} onChange={(v) => setC("location", v)} error={err("contact.location")} placeholder="Pune, India" />
        <Text label="First name" value={c.firstName} onChange={(v) => setC("firstName", v)} error={err("contact.firstName")} />
        <Text label="Last name" value={c.lastName} onChange={(v) => setC("lastName", v)} error={err("contact.lastName")} />
        <Text label="Email" type="email" value={c.email} onChange={(v) => setC("email", v)} error={err("contact.email")} />
        <Text label="Phone" type="tel" value={c.phone} onChange={(v) => setC("phone", v)} error={err("contact.phone")} />
        <Text label="LinkedIn (optional)" value={c.linkedin} onChange={(v) => setC("linkedin", v)} error={err("contact.linkedin")} placeholder="https://www.linkedin.com/in/…" />
        <Text label="Website (optional)" value={c.website} onChange={(v) => setC("website", v)} error={err("contact.website")} />
        <Text label="GitHub (optional)" value={c.github} onChange={(v) => setC("github", v)} error={err("contact.github")} />
      </div>
      <Text label="Headline" value={profile.headline} onChange={(v) => set("headline", v)} error={err("headline")} hint="One line under your name on the CV." placeholder="Senior Product Manager, AI for logistics" />
      <Text label="Summary" multiline rows={4} value={profile.summary} onChange={(v) => set("summary", v)} error={err("summary")} hint="Two or three sentences. Scoring judges fit against this, so say what you've done and what you want next. Tailored CVs cut it to one line." />
      <h3 className={styles.h3}>Top of your CV</h3>
      <p className="muted small">
        Years of experience next to your headline come from &ldquo;Your situation in India&rdquo; under Where you can work, and show only when you&apos;ve entered them.
      </p>
      <Field label="Where education goes" error={err("cvSettings.educationPlacement")} hint="In Indian PM hiring a strong institute or an MBA is an early screening signal. Lead with it only if yours is one.">
        <select
          value={profile.cvSettings?.educationPlacement ?? "after_experience"}
          onChange={(e) => set("cvSettings", { ...profile.cvSettings, educationPlacement: e.target.value as "after_experience" | "top" })}
        >
          <option value="after_experience">After experience (usual)</option>
          <option value="top">Directly under my name and contact details</option>
        </select>
      </Field>
      <label className={styles.check}>
        <input type="checkbox" checked={Boolean(profile.cvSettings?.noticeOnCv)} onChange={(e) => set("cvSettings", { ...profile.cvSettings, noticeOnCv: e.target.checked })} /> Show my notice
        period in the CV&apos;s contact line
      </label>
      <p className="muted small">
        Off by default. When on, it uses your own value (notice period in days under Where you can work, else your standard answer); it is never generated.
      </p>
    </>
  );
}

function Experience({ profile, set, setProfile, err }: SectionProps) {
  const roles = profile.roles;
  const ach = profile.achievements;
  const setRole = (i: number, patch: Partial<Role>) => set("roles", roles.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setAch = (id: string, patch: Partial<Achievement>) => set("achievements", ach.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  const addRole = () => set("roles", [...roles, { id: newId("r", roles.map((r) => r.id)), company: "", title: "", start: "", end: null }]);
  const removeRole = (i: number) => {
    const role = roles[i];
    const linked = ach.filter((a) => a.roleId === role.id);
    if (linked.length && !confirm(`${linked.length} achievement${linked.length === 1 ? " is" : "s are"} linked to this role. Remove the role and keep ${linked.length === 1 ? "it" : "them"} in the bank without a role?`)) return;
    setProfile((p) => ({
      ...p,
      roles: p.roles.filter((_, j) => j !== i),
      achievements: p.achievements.map((a) => (a.roleId === role.id ? { ...a, roleId: undefined } : a)),
    }));
  };
  const addAch = (roleId?: string) => set("achievements", [...ach, { id: newId("a", ach.map((a) => a.id)), roleId, text: "" }]);
  const removeAch = (id: string) => {
    const a = ach.find((x) => x.id === id);
    if (a?.text.trim() && !confirm(`Remove achievement ${id} from the bank?`)) return;
    set("achievements", ach.filter((x) => x.id !== id));
  };

  const achCard = (a: Achievement) => {
    const i = ach.findIndex((x) => x.id === a.id);
    const inTracks = profile.tracks.filter((t) => t.leadAchievementIds.includes(a.id)).map((t) => t.name);
    return (
      <li key={a.id} className={styles.ach}>
        <div className={styles.achHead}>
          <span className="badge">{a.id}</span>
          {inTracks.length > 0 && <span className="muted small">Leads: {inTracks.join(", ")}</span>}
          <button type="button" className="danger" onClick={() => removeAch(a.id)}>Remove</button>
        </div>
        <Field label="What you did and what changed" error={err(`achievements.${i}.text`)}>
          <textarea rows={2} value={a.text} onChange={(e) => setAch(a.id, { text: e.target.value })} />
        </Field>
        <div className={styles.grid2}>
          <Field label="Metric (only if real)" error={err(`achievements.${i}.metric`)} hint="Leave empty unless you can stand behind the number.">
            <input className="wide" value={a.metric ?? ""} onChange={(e) => setAch(a.id, { metric: e.target.value })} placeholder="e.g. handling time −27%" />
          </Field>
          <Field label="Role" error={err(`achievements.${i}.roleId`)}>
            <select value={a.roleId ?? ""} onChange={(e) => setAch(a.id, { roleId: e.target.value || undefined })}>
              <option value="">No role</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>{r.title || "Untitled"}{r.company ? `, ${r.company}` : ""}</option>
              ))}
            </select>
          </Field>
        </div>
      </li>
    );
  };

  const unlinked = ach.filter((a) => !a.roleId || !roles.some((r) => r.id === a.roleId));
  return (
    <>
      <p className="muted small">
        The achievements bank is the only source of facts CV tailoring may use: one entry per concrete accomplishment, with a metric only if it&apos;s
        real. Dates are year and month.
      </p>
      {roles.length === 0 && <p className="muted">No roles yet.</p>}
      {roles.map((r, i) => (
        <div key={r.id} className={`card ${styles.roleCard}`}>
          <div className={styles.roleHead}>
            <strong>{r.title || "New role"}{r.company ? ` · ${r.company}` : ""}</strong>
            <Move label="role" onUp={i > 0 ? () => set("roles", swap(roles, i, i - 1)) : undefined} onDown={i < roles.length - 1 ? () => set("roles", swap(roles, i, i + 1)) : undefined} onRemove={() => removeRole(i)} />
          </div>
          <div className={styles.grid2}>
            <Text label="Job title" value={r.title} onChange={(v) => setRole(i, { title: v })} error={err(`roles.${i}.title`)} />
            <Text label="Company" value={r.company} onChange={(v) => setRole(i, { company: v })} error={err(`roles.${i}.company`)} />
            <Text label="Start (YYYY-MM)" value={r.start} onChange={(v) => setRole(i, { start: v })} error={err(`roles.${i}.start`)} placeholder="2022-03" />
            <Field label="End (YYYY-MM)" error={err(`roles.${i}.end`)}>
              <div className={styles.inlineRow}>
                <input className="wide" value={r.end ?? ""} disabled={r.end === null} placeholder={r.end === null ? "Present" : "2024-06"} onChange={(e) => setRole(i, { end: e.target.value })} />
                <label className={styles.check}>
                  <input type="checkbox" checked={r.end === null} onChange={(e) => setRole(i, { end: e.target.checked ? null : "" })} /> Current
                </label>
              </div>
            </Field>
            <Text label="Location (optional)" value={r.location} onChange={(v) => setRole(i, { location: v })} error={err(`roles.${i}.location`)} />
            <Text
              label="Title as the market reads it (optional)"
              value={r.marketTitle}
              onChange={(v) => setRole(i, { marketTitle: v || undefined })}
              error={err(`roles.${i}.marketTitle`)}
              placeholder="Product Manager (AI/ML)"
              hint={<>For a company title recruiters won&apos;t recognise, e.g. &ldquo;Manager, Digital Products&rdquo;. It must describe the same job at the same level: no added seniority. Your company title is what a background check will see, so when this one is shown the CV names the company title beside it. Tailoring picks one of the two per job and never writes its own.</>}
            />
          </div>
          <h3 className={styles.h3}>Achievements in this role</h3>
          <ul className={styles.achList}>{ach.filter((a) => a.roleId === r.id).map(achCard)}</ul>
          <button type="button" onClick={() => addAch(r.id)}>+ Add an achievement</button>
        </div>
      ))}
      <div className="actions">
        <button type="button" onClick={addRole}>+ Add a role</button>
      </div>
      {unlinked.length > 0 && (
        <div className={`card ${styles.roleCard}`}>
          <h3 className={styles.h3}>Not linked to a role</h3>
          <ul className={styles.achList}>{unlinked.map(achCard)}</ul>
        </div>
      )}
      {roles.length === 0 && (
        <div className="actions">
          <button type="button" onClick={() => addAch(undefined)}>+ Add an achievement without a role</button>
        </div>
      )}
    </>
  );
}

function Skills({ profile, set, err }: SectionProps) {
  const edu = profile.education;
  const langs = profile.languages ?? [];
  return (
    <>
      <ListField label="Skills" value={profile.skills} onChange={(v) => set("skills", v)} error={err("skills")} rows={6} hint="One per line, most important first." />
      <h3 className={styles.h3}>Education</h3>
      {edu.map((e, i) => (
        <div key={i} className={styles.rowFields}>
          <Text label="School" value={e.school} onChange={(v) => set("education", edu.map((x, j) => (j === i ? { ...x, school: v } : x)))} error={err(`education.${i}.school`)} />
          <Text label="Degree" value={e.degree} onChange={(v) => set("education", edu.map((x, j) => (j === i ? { ...x, degree: v } : x)))} error={err(`education.${i}.degree`)} />
          <Text label="Year" value={e.year} onChange={(v) => set("education", edu.map((x, j) => (j === i ? { ...x, year: v } : x)))} error={err(`education.${i}.year`)} />
          <button type="button" className={`danger ${styles.rowRemove}`} onClick={() => set("education", edu.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <button type="button" onClick={() => set("education", [...edu, { school: "", degree: "" }])}>+ Add education</button>
      <h3 className={styles.h3}>Languages</h3>
      <p className="muted small">Level: CEFR A1 to C2, or &ldquo;native&rdquo;. Expected on Dutch and German CVs.</p>
      {langs.map((l, i) => (
        <div key={i} className={styles.rowFields}>
          <Text label="Language" value={l.language} onChange={(v) => set("languages", langs.map((x, j) => (j === i ? { ...x, language: v } : x)))} error={err(`languages.${i}.language`)} />
          <Text label="Level" value={l.level} onChange={(v) => set("languages", langs.map((x, j) => (j === i ? { ...x, level: v } : x)))} error={err(`languages.${i}.level`)} placeholder="C1" />
          <button type="button" className={`danger ${styles.rowRemove}`} onClick={() => set("languages", langs.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <button type="button" onClick={() => set("languages", [...langs, { language: "", level: "" }])}>+ Add a language</button>
    </>
  );
}

const isIndiaKey = (k: AnswerKey) => INDIA_ANSWER_KEYS.some((i) => i.key === k.key);

function Answers({ profile, set, err }: SectionProps) {
  const answers = profile.standardAnswers;
  const home = homeCountryOf(profile);
  const india = isIndia(home);
  const keys = answerKeysFor(home);
  const known = new Set(keys.map((k) => k.key));
  const custom = Object.keys(answers).filter((k) => !known.has(k));
  const [newKey, setNewKey] = useState("");
  const put = (k: string, v: string) => set("standardAnswers", orderAnswers({ ...answers, [k]: v }));
  const field = (k: AnswerKey) => (
    <Text key={k.key} label={k.label} hint={k.hint} placeholder={k.example} value={answers[k.key]} onChange={(v) => put(k.key, v)} error={err(`standardAnswers.${k.key}`)} />
  );
  return (
    <>
      <p className="muted small">Reused on application forms and by tailoring. Leave anything you&apos;d rather answer case by case empty.</p>
      <p className="muted small">{SENT_ONLY_ON_APPROVAL}</p>
      {india && <h3 className={styles.h3}>Questions Indian forms and recruiters ask</h3>}
      {keys.filter((k) => !india || isIndiaKey(k)).map(field)}
      <AnswerSettingsFields profile={profile} set={set} err={err} />
      {india && <h3 className={styles.h3}>Other common questions</h3>}
      {keys.filter((k) => india && !isIndiaKey(k)).map(field)}
      {custom.map((k) => (
        <div key={k} className={styles.inlineRow}>
          <div style={{ flex: 1 }}>
            <Text label={k.replace(/_/g, " ")} value={answers[k]} onChange={(v) => put(k, v)} error={err(`standardAnswers.${k}`)} />
          </div>
          <button type="button" className="danger" onClick={() => set("standardAnswers", Object.fromEntries(Object.entries(answers).filter(([x]) => x !== k)))}>Remove</button>
        </div>
      ))}
      <div className={styles.inlineRow}>
        <input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="Another question, e.g. earliest start date" />
        <button
          type="button"
          disabled={!newKey.trim()}
          onClick={() => {
            const key = newKey.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
            if (key && !(key in answers)) put(key, "");
            setNewKey("");
          }}
        >
          + Add
        </button>
      </div>
    </>
  );
}

/** Expected-CTC setting and up to three reason-for-change variants, each optionally tied to a CV track. */
function AnswerSettingsFields({ profile, set, err }: Pick<SectionProps, "profile" | "set" | "err">) {
  const as = profile.answerSettings ?? {};
  const variants = as.reasonForChange ?? [];
  const setAs = (patch: Partial<NonNullable<Profile["answerSettings"]>>) => set("answerSettings", { ...as, ...patch });
  const setV = (next: typeof variants) => setAs({ reasonForChange: next });
  return (
    <>
      <h3 className={styles.h3}>Expected CTC on forms</h3>
      <p className="muted small">
        Sending one fixed number on every form costs you room to negotiate. Consider a range (&ldquo;30 to 36 LPA&rdquo;), or leave expected CTC empty and
        answer it where a form insists.
      </p>
      <label className={styles.check}>
        <input type="checkbox" checked={Boolean(as.expectedCtcOnlyWhenRequired)} onChange={(e) => setAs({ expectedCtcOnlyWhenRequired: e.target.checked })} /> Only fill
        expected CTC when the question is required
      </label>
      <p className="muted small">
        When on, optional expected-pay questions are left empty. The form filler can&apos;t tell whether a field is required, so a figure isn&apos;t filled
        automatically: a required field comes back to the application for you to answer.
      </p>
      <h3 className={styles.h3}>Reason for change, by CV track</h3>
      <p className="muted small">
        Up to three of your own versions. The one tied to the application&apos;s CV track is used; otherwise one with no track; otherwise the
        &ldquo;Reason for change&rdquo; answer above.
      </p>
      {variants.map((v, i) => (
        <div key={i} className={styles.rowFields}>
          <Text label={`Variant ${i + 1}`} multiline rows={2} value={v.text} onChange={(t) => setV(variants.map((x, j) => (j === i ? { ...x, text: t } : x)))} error={err(`answerSettings.reasonForChange.${i}.text`)} />
          <Field label="Use for" error={err(`answerSettings.reasonForChange.${i}.trackId`)}>
            <select value={v.trackId ?? ""} onChange={(e) => setV(variants.map((x, j) => (j === i ? { text: x.text, ...(e.target.value ? { trackId: e.target.value } : {}) } : x)))}>
              <option value="">Any track (default)</option>
              {profile.tracks.map((t) => <option key={t.id} value={t.id}>{t.name || t.id}</option>)}
            </select>
          </Field>
          <button type="button" className={`danger ${styles.rowRemove}`} onClick={() => setV(variants.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      {variants.length < 3 && <button type="button" onClick={() => setV([...variants, { text: "" }])}>+ Add a variant</button>}
    </>
  );
}

function Targeting({ profile, set, err }: SectionProps) {
  return (
    <>
      <ListField label="Job titles must contain one of" value={profile.includeTitleKeywords} onChange={(v) => set("includeTitleKeywords", v)} error={err("includeTitleKeywords")} placeholder={"product manager\nproduct lead\nhead of product"} hint="One per line. Not case-sensitive; “product manager” also matches “Senior Product Manager, AI”." />
      <ListField label="Skip titles containing" value={profile.excludeTitleKeywords} onChange={(v) => set("excludeTitleKeywords", v)} error={err("excludeTitleKeywords")} placeholder={"intern\njunior\nassociate product"} hint="One per line. Checked first." />
      <ListField label="Locations" value={profile.locations} onChange={(v) => set("locations", v)} error={err("locations")} placeholder={"remote\nindia\nbengaluru\npune"} hint="One per line: countries or cities that are fine. Target countries under Where you can work are added automatically." />
      <label className={styles.check}>
        <input type="checkbox" checked={profile.remoteOk} onChange={(e) => set("remoteOk", e.target.checked)} /> Remote jobs are fine
      </label>
      <ListField label="Must-haves" value={profile.mustHaves} onChange={(v) => set("mustHaves", v)} error={err("mustHaves")} placeholder={"Owns an AI or ML product\nSenior or lead level"} hint="One per line, in plain words. Scoring reads these." />
      <ListField label="Dealbreakers" value={profile.dealbreakers} onChange={(v) => set("dealbreakers", v)} error={err("dealbreakers")} placeholder={"Pure project management role\nAgency or consulting"} hint="One per line, in plain words." />
    </>
  );
}

function Tracks({ profile, set, err, cvLinks, savedIds }: SectionProps & { cvLinks?: boolean; savedIds: string[] }) {
  const tracks = profile.tracks;
  const setT = (i: number, patch: Partial<Track>) => set("tracks", tracks.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const achLabel = (id: string) => {
    const a = profile.achievements.find((x) => x.id === id);
    return a ? `${id}: ${a.text.slice(0, 90)}${a.text.length > 90 ? "…" : ""}` : `${id} (not in the bank)`;
  };
  const add = () => {
    const id = newId("track-", tracks.map((t) => t.id));
    set("tracks", [...tracks, { id, name: "", titleKeywords: [], headline: profile.headline, summary: profile.summary, leadAchievementIds: [], skills: [] }]);
  };
  return (
    <>
      <p className="muted small">
        A track is a role-specific version of your master CV: its headline, summary, which achievements lead and the skills order. Tracks only
        choose and order facts from the bank; they never add new ones. A job uses the track whose title keywords match it best.
        {cvLinks && (
          <>
            {" "}
            <a href="/cv/master" target="_blank" rel="noreferrer">Preview the master CV</a>.
          </>
        )}
      </p>
      {tracks.map((t, i) => (
        <div key={i} className={`card ${styles.roleCard}`}>
          <div className={styles.roleHead}>
            <strong>{t.name || "New track"}</strong>
            <span className={styles.move}>
              {cvLinks && savedIds.includes(t.id) && (
                <a href={`/cv/${encodeURIComponent(t.id)}`} target="_blank" rel="noreferrer" className="small">Preview CV</a>
              )}
              <button type="button" className="danger" onClick={() => confirm(`Remove the track "${t.name || t.id}"?`) && set("tracks", tracks.filter((_, j) => j !== i))}>Remove</button>
            </span>
          </div>
          <div className={styles.grid2}>
            <Text
              label="Name"
              value={t.name}
              onChange={(v) => setT(i, { name: v, ...(savedIds.includes(t.id) ? {} : { id: slug(v) || t.id }) })}
              error={err(`tracks.${i}.name`) ?? err(`tracks.${i}.id`)}
              placeholder="AI platform PM"
            />
            <ListField label="Title keywords" value={t.titleKeywords} onChange={(v) => setT(i, { titleKeywords: v })} error={err(`tracks.${i}.titleKeywords`)} rows={3} placeholder={"platform\nllm\nagent"} />
          </div>
          <Text label="Headline" value={t.headline} onChange={(v) => setT(i, { headline: v })} error={err(`tracks.${i}.headline`)} />
          <Text label="Summary" multiline value={t.summary} onChange={(v) => setT(i, { summary: v })} error={err(`tracks.${i}.summary`)} />
          <Field label="Lead with these achievements, in order" error={errorFor(err, `tracks.${i}.leadAchievementIds`, t.leadAchievementIds.length)}>
            <span />
          </Field>
          <ol className={styles.leadList}>
            {t.leadAchievementIds.map((id, j) => (
              <li key={id}>
                <span className={styles.leadText}>{achLabel(id)}</span>
                <Move
                  label={id}
                  onUp={j > 0 ? () => setT(i, { leadAchievementIds: swap(t.leadAchievementIds, j, j - 1) }) : undefined}
                  onDown={j < t.leadAchievementIds.length - 1 ? () => setT(i, { leadAchievementIds: swap(t.leadAchievementIds, j, j + 1) }) : undefined}
                  onRemove={() => setT(i, { leadAchievementIds: t.leadAchievementIds.filter((x) => x !== id) })}
                />
              </li>
            ))}
          </ol>
          <select
            value=""
            onChange={(e) => e.target.value && setT(i, { leadAchievementIds: [...t.leadAchievementIds, e.target.value] })}
            className={styles.wideSelect}
          >
            <option value="">+ Add an achievement from the bank…</option>
            {profile.achievements.filter((a) => !t.leadAchievementIds.includes(a.id)).map((a) => (
              <option key={a.id} value={a.id}>{achLabel(a.id)}</option>
            ))}
          </select>
          <ListField label="Skills, in the order this CV shows them" value={t.skills} onChange={(v) => setT(i, { skills: v })} error={err(`tracks.${i}.skills`)} rows={3} hint="One per line. Leave empty to use your main skills list." />
        </div>
      ))}
      <button type="button" onClick={add}>+ Add a CV track</button>
    </>
  );
}

function errorFor(err: (p: string) => string | undefined, prefix: string, n: number): string | undefined {
  for (let j = 0; j < n; j++) {
    const e = err(`${prefix}.${j}`);
    if (e) return e;
  }
  return err(prefix);
}

const COUNTRIES = Object.entries(COUNTRY_INFO).map(([code, c]) => ({ code, name: c.name })).sort((a, b) => a.name.localeCompare(b.name));

function CountrySelect({ value, onChange, exclude = [] }: { value: string; onChange: (v: string) => void; exclude?: string[] }) {
  const list = COUNTRIES.filter((c) => c.code === value || !exclude.includes(c.code));
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a country…</option>
      {value && !COUNTRY_INFO[value] && <option value={value}>{value}</option>}
      {list.map((c) => (
        <option key={c.code} value={c.code}>{c.name} ({c.code})</option>
      ))}
    </select>
  );
}

const COUNTRY_ANSWER_KEYS = [
  { key: "work_authorization", label: "Work authorization" },
  { key: "sponsorship", label: "Sponsorship" },
  { key: "relocation", label: "Relocation" },
];

/** Suggested wording from your own choices (never from guesses about your visa). You edit it. */
function suggestAnswers(m: Mobility, key: string): Record<string, string> {
  const home = countryNameThe(m.homeCountry);
  if (key === "home") return { work_authorization: `Yes, authorized to work in ${home}.`, sponsorship: "No sponsorship needed.", relocation: `Open to relocating within ${home}.` };
  if (key === "remote") return { work_authorization: `I would work remotely from ${home}.`, sponsorship: `No sponsorship needed: I'd work remotely from ${home}.`, relocation: `Not relocating; working remotely from ${home}.` };
  const t = m.targets.find((x) => x.country === key);
  const name = countryNameThe(key);
  if (t?.mode === "relocate_own_visa") return { work_authorization: `Yes, I can work in ${name} on my own visa.`, sponsorship: "No sponsorship needed.", relocation: `Yes, willing to relocate to ${name}.` };
  return { work_authorization: `Not yet authorized to work in ${name}; I would need a work visa.`, sponsorship: `Yes, I would need visa sponsorship for ${name}.`, relocation: `Yes, willing to relocate to ${name}.` };
}

/** Answers that differ by destination (home, remote, each target). Merged over the standard answers. */
export function CountryAnswers({ profile, set }: Pick<SectionProps, "profile" | "set">) {
  const m = profile.mobility;
  if (!m) return null;
  const by = m.answersByCountry ?? {};
  const keys = ["home", ...(m.remoteFromHome ? ["remote"] : []), ...m.targets.map((t) => t.country).filter(Boolean)];
  const setBy = (dest: string, k: string, v: string | undefined) => {
    const cur = { ...(by[dest] ?? {}) };
    if (v === undefined) delete cur[k];
    else cur[k] = v;
    set("mobility", { ...m, answersByCountry: { ...by, [dest]: cur } });
  };
  const title = (k: string) => (k === "home" ? `Jobs in ${countryNameThe(m.homeCountry)} (home)` : k === "remote" ? "Remote jobs from home" : `Jobs in ${countryNameThe(k)}`);
  return (
    <>
      <p className="muted small">
        These replace the standard answers when a job would put you in that place. Leave a field empty to use the standard answer.
      </p>
      {keys.map((k) => {
        const a = by[k] ?? {};
        const cvMode = a.cv_work_rights === undefined ? "auto" : a.cv_work_rights === "" ? "hide" : "custom";
        return (
          <details key={k} className={`card ${styles.countryCard}`} open={Object.keys(a).length === 0}>
            <summary>
              <strong>{title(k)}</strong> <span className="muted small">{Object.keys(a).filter((x) => x !== "cv_work_rights").length} answers</span>
            </summary>
            {COUNTRY_ANSWER_KEYS.map((q) => (
              <Text key={q.key} label={q.label} value={a[q.key]} onChange={(v) => setBy(k, q.key, v)} />
            ))}
            {k !== "home" && k !== "remote" && (
              <Field label="Work-rights line on the CV">
                <select
                  value={cvMode}
                  onChange={(e) => setBy(k, "cv_work_rights", e.target.value === "auto" ? undefined : e.target.value === "hide" ? "" : (a.cv_work_rights || "Open to relocating; requires visa sponsorship."))}
                >
                  <option value="auto">Generated from how you'd move</option>
                  <option value="custom">My own wording</option>
                  <option value="hide">Don&apos;t show one</option>
                </select>
              </Field>
            )}
            {cvMode === "custom" && <Text label="Your wording" value={a.cv_work_rights} onChange={(v) => setBy(k, "cv_work_rights", v)} />}
            <button
              type="button"
              onClick={() => {
                const s = suggestAnswers(m, k);
                set("mobility", { ...m, answersByCountry: { ...by, [k]: { ...s, ...Object.fromEntries(Object.entries(a).filter(([, v]) => v)) } } });
              }}
            >
              Fill empty fields with suggested wording
            </button>
          </details>
        );
      })}
    </>
  );
}

/** Facts the scorer needs to judge Indian postings. Optional; entered by you, never inferred. */
function HomeMarketFields({ m, setM, err }: { m: Mobility; setM: (patch: Partial<Mobility>) => void; err: (p: string) => string | undefined }) {
  const hm = m.homeMarket ?? {};
  type NumKey = "totalExperienceYears" | "relevantExperienceYears" | "noticePeriodDays" | "minCtcLpa";
  const setLabel = (v: string) => {
    const next: NonNullable<Mobility["homeMarket"]> = { ...hm, relevantExperienceLabel: v };
    if (!v.trim()) delete next.relevantExperienceLabel;
    setM({ homeMarket: Object.keys(next).length ? next : undefined });
  };
  const setHm = (k: NumKey, v: string) => {
    const next = { ...hm };
    const n = v.trim() === "" ? NaN : Number(v);
    if (Number.isFinite(n)) next[k] = n;
    else delete next[k];
    setM({ homeMarket: Object.keys(next).length ? next : undefined });
  };
  const num = (k: NumKey) => (hm[k] === undefined ? "" : String(hm[k]));
  return (
    <>
      <h3 className={styles.h3}>Your situation in India</h3>
      <p className="muted small">
        Scoring uses these to judge postings that ask for an experience band, a notice period or state pay in LPA. All optional. They are
        never sent to an employer from here; the answers you approve on applications are set under Standard answers.
      </p>
      <div className={styles.grid2}>
        <Text label="Total years of experience" type="number" value={num("totalExperienceYears")} onChange={(v) => setHm("totalExperienceYears", v)} error={err("mobility.homeMarket.totalExperienceYears")} placeholder="9" />
        <Text label="Relevant years (optional)" type="number" value={num("relevantExperienceYears")} onChange={(v) => setHm("relevantExperienceYears", v)} error={err("mobility.homeMarket.relevantExperienceYears")} hint="Years in the kind of role you want, e.g. product management. Your CV headline shows “9 yrs total · 6 yrs product” when you fill these." placeholder="6" />
        <Text label="Relevant years are in…" value={hm.relevantExperienceLabel} onChange={setLabel} error={err("mobility.homeMarket.relevantExperienceLabel")} hint="One or two words, as it reads after the number." placeholder="product" />
        <Text label="Notice period (days)" type="number" value={num("noticePeriodDays")} onChange={(v) => setHm("noticePeriodDays", v)} error={err("mobility.homeMarket.noticePeriodDays")} hint="0 if you can join immediately." placeholder="60" />
        <Text label="Lowest CTC you would consider (LPA)" type="number" value={num("minCtcLpa")} onChange={(v) => setHm("minCtcLpa", v)} error={err("mobility.homeMarket.minCtcLpa")} hint="Total per year, in lakhs. A posting that states pay clearly below this is marked down. Postings that state no pay are not." placeholder="28" />
      </div>
    </>
  );
}

function MobilityEditor({ profile, set, err, errsUnder, withAnswers = true }: SectionProps & { withAnswers?: boolean }) {
  const m = profile.mobility;
  if (!m) {
    return (
      <>
        <p>
          Not set: every job is treated as workable, with no visa or work-authorization check. Set this up if you&apos;d move abroad, or want
          remote jobs with employers in other countries.
        </p>
        <button type="button" className="primary" onClick={() => set("mobility", { homeCountry: "", targets: [], remoteFromHome: true, answersByCountry: {} })}>
          Set up where I can work
        </button>
      </>
    );
  }
  const setM = (patch: Partial<Mobility>) => set("mobility", { ...m, ...patch });
  const setTargets = (targets: Mobility["targets"]) => setM({ targets: targets.map((t, i) => ({ ...t, priority: i + 1 })) });
  return (
    <>
      <Field label="Home country (where you can work without a visa)" error={err("mobility.homeCountry")}>
        <CountrySelect value={m.homeCountry} onChange={(v) => setM({ homeCountry: v })} />
      </Field>
      <label className={styles.check}>
        <input type="checkbox" checked={m.remoteFromHome} onChange={(e) => setM({ remoteFromHome: e.target.checked })} /> Open to remote jobs with
        employers abroad, while living at home
      </label>
      {isIndia(m.homeCountry) && <HomeMarketFields m={m} setM={setM} err={err} />}
      <h3 className={styles.h3}>Countries you&apos;d move to</h3>
      <p className="muted small">Most preferred first. &ldquo;Needs sponsorship&rdquo; means the employer would have to sponsor your visa.</p>
      {m.targets.map((t, i) => (
        <div key={i} className={styles.rowFields}>
          <Field label={`Country ${i + 1}`} error={err(`mobility.targets.${i}.country`)}>
            <CountrySelect value={t.country} exclude={[m.homeCountry, ...m.targets.map((x) => x.country)]} onChange={(v) => setTargets(m.targets.map((x, j) => (j === i ? { ...x, country: v } : x)))} />
          </Field>
          <Field label="How" error={err(`mobility.targets.${i}.mode`)}>
            <select value={t.mode} onChange={(e) => setTargets(m.targets.map((x, j) => (j === i ? { ...x, mode: e.target.value as typeof x.mode } : x)))}>
              <option value="relocate_sponsored">Needs visa sponsorship</option>
              <option value="relocate_own_visa">I have my own visa / right to work</option>
            </select>
          </Field>
          <Move label={`country ${i + 1}`} onUp={i > 0 ? () => setTargets(swap(m.targets, i, i - 1)) : undefined} onDown={i < m.targets.length - 1 ? () => setTargets(swap(m.targets, i, i + 1)) : undefined} onRemove={() => setTargets(m.targets.filter((_, j) => j !== i))} />
        </div>
      ))}
      <button type="button" onClick={() => setTargets([...m.targets, { country: "", mode: "relocate_sponsored", priority: m.targets.length + 1 }])}>+ Add a country</button>
      {errsUnder("mobility.answersByCountry").map((e, i) => <p key={i} className="down small">{e.where}: {e.message}</p>)}
      {withAnswers && (
        <>
          <h3 className={styles.h3}>Answers by destination</h3>
          <CountryAnswers profile={profile} set={set} />
        </>
      )}
      <div className="actions">
        <button type="button" className="danger" onClick={() => confirm("Remove the whole work-abroad setup? Jobs will no longer be checked for work authorization.") && set("mobility", undefined)}>
          Remove: I only look at home
        </button>
      </div>
    </>
  );
}
