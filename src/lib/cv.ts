import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Profile } from "./types";
import type { TailoredCv } from "./tailor";
import { chooseTitle } from "./tracks";
import { CONVENTIONS, formatCvDate, type CvConvention } from "./conventions";

export interface CvOptions {
  /** Appended to your location, e.g. "relocating to Singapore". */
  locationNote?: string;
  /** Destination conventions (date style). Default: international. */
  convention?: CvConvention;
  /** A line under the contact details, e.g. "Relocating to Singapore; requires sponsorship for an Employment Pass". */
  workRights?: string | null;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");


/** "9 yrs total, 6 yrs product", from what you entered; null when you haven't. */
export function experienceYears(profile: Profile): string | null {
  const hm = profile.mobility?.homeMarket;
  const yrs = (n: number) => `${n} yr${n === 1 ? "" : "s"}`;
  const total = hm?.totalExperienceYears;
  const rel = hm?.relevantExperienceYears;
  const label = hm?.relevantExperienceLabel?.trim() || "relevant";
  if (total !== undefined && rel !== undefined) return `${yrs(total)} total · ${yrs(rel)} ${label}`;
  if (total !== undefined) return `${yrs(total)} experience`;
  if (rel !== undefined) return `${yrs(rel)} ${label}`;
  return null;
}

/** "Notice period: 60 days" from your own stored value, when you chose to show it. Never generated. */
export function noticeLine(profile: Profile): string | null {
  if (!profile.cvSettings?.noticeOnCv) return null;
  const days = profile.mobility?.homeMarket?.noticePeriodDays;
  if (days !== undefined) return days === 0 ? "Notice period: can join immediately" : `Notice period: ${days} days`;
  const own = profile.standardAnswers.notice_period?.trim();
  return own && own.length <= 40 ? `Notice period: ${own}` : null;
}

/**
 * Whether the market title departs from the company title: it leaves out a word of it. A market title
 * that keeps every word and only adds a domain ("Senior Product Manager, AI" → "Senior Product Manager
 * (Generative AI)") reads as the same title to a background check; one that renames the job
 * ("Manager, Digital Products" → "Product Manager (AI/ML)") gets the company title printed beside it.
 */
export function departsFrom(market: string, real: string): boolean {
  const words = (t: string) => t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const m = new Set(words(market));
  return words(real).some((w) => !m.has(w));
}

/**
 * Single-column, text-first layout: ATS parsers read it top to bottom with no tables,
 * columns, icons or images to trip over.
 *
 * The top third is built for the recruiter's first ten seconds: name, headline with years of
 * experience, contact (and notice period if you chose it), a one-line positioning summary, then
 * "Selected impact" (up to three quantified wins), then the most recent role.
 *
 * Titles: a role shows the title the draft chose, but only if it is the company title or your market
 * title from the profile; anything else falls back to the company title. When the market title is
 * shown and really differs, the company title is printed beside it, so the CV and a background
 * check name the same job.
 */
/**
 * The employer an impact line's result belongs to, as " (Company)" in muted type. The numbers lead the page in
 * "Selected impact", so the reader needs to know which job produced each one. Taken from the cited
 * achievements' role, never from the model: shown only when they all point to one role, and not when
 * the line already names the company.
 */
function impactEmployer(profile: Profile, achievementIds: string[] | undefined, text: string): string {
  const roleIds = new Set((achievementIds ?? []).map((id) => profile.achievements.find((a) => a.id === id)?.roleId).filter(Boolean));
  if (roleIds.size !== 1) return "";
  const company = profile.roles.find((r) => r.id === [...roleIds][0])?.company?.trim();
  if (!company || text.toLowerCase().includes(company.toLowerCase())) return "";
  return ` <span class="at">(${esc(company)})</span>`;
}

export function renderCvHtml(profile: Profile, cv: TailoredCv, opts: CvOptions = {}): string {
  const { locationNote, workRights } = opts;
  const convention = opts.convention ?? CONVENTIONS.intl;
  const fmtDate = (d: string | null) => formatCvDate(d, convention.dateStyle);
  const c = profile.contact;
  const location = locationNote ? `${c.location} (${locationNote})` : c.location;
  const notice = noticeLine(profile);
  const contact = [c.email, c.phone, location, c.linkedin, c.website, c.github, notice].filter(Boolean).map((x) => esc(x!)).join(" · ");
  const years = experienceYears(profile);
  const roles = profile.roles
    .map((role) => {
      const drafted = cv.roles.find((r) => r.roleId === role.id);
      const bullets = drafted?.bullets ?? [];
      const title = chooseTitle(role, drafted?.title);
      const official = title !== role.title && departsFrom(title, role.title) ? ` <span class="official">(company title: ${esc(role.title)})</span>` : "";
      return `<section class="role">
  <div class="role-head"><span><strong>${esc(title)}</strong>, ${esc(role.company)}${official}</span><span class="dates">${esc(fmtDate(role.start))} – ${esc(fmtDate(role.end))}</span></div>
  ${bullets.length ? `<ul>${bullets.map((b) => `<li>${esc(b.text)}</li>`).join("")}</ul>` : ""}
</section>`;
    })
    .join("\n");
  const languages = (profile.languages ?? []).map((l) => `${esc(l.language)} (${esc(l.level)})`).join(", ");
  const education = profile.education
    .map((e) => `<div>${esc(e.degree)}, ${esc(e.school)}${e.year ? ` (${esc(e.year)})` : ""}</div>`)
    .join("");
  const educationSection = education ? `<h2>Education</h2>${education}` : "";
  const educationTop = profile.cvSettings?.educationPlacement === "top";
  const impact = (cv.impact ?? []).filter((b) => b.text.trim());

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(profile.name)} – CV</title>
<style>
  @page { size: A4; margin: 16mm 16mm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; line-height: 1.38; color: #111; margin: 0; }
  h1 { font-size: 20pt; margin: 0 0 2pt; }
  .headline { font-size: 11.5pt; margin: 0 0 4pt; }
  .headline .years { color: #333; }
  .contact { font-size: 9.5pt; color: #333; margin-bottom: 8pt; }
  .summary { margin: 0 0 4pt; }
  h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: .04em; border-bottom: 1px solid #999; padding-bottom: 2pt; margin: 12pt 0 6pt; }
  .impact li { margin-bottom: 3pt; }
  .impact .at { color: #555; }
  .role { margin-bottom: 8pt; page-break-inside: avoid; }
  .role-head { display: flex; justify-content: space-between; gap: 12pt; }
  .role-head .dates { color: #333; white-space: nowrap; }
  .role-head .official { color: #333; font-size: 9.5pt; }
  @media screen { body { max-width: 780px; margin: 24px auto; padding: 0 16px; } }
  ul { margin: 3pt 0 0 14pt; padding: 0; }
  li { margin-bottom: 2pt; }
</style></head>
<body>
  <h1>${esc(profile.name)}</h1>
  <p class="headline">${esc(cv.headline)}${years ? ` <span class="years">· ${esc(years)}</span>` : ""}</p>
  <div class="contact">${contact}${workRights ? `<br>Work rights: ${esc(workRights)}` : ""}</div>
  ${cv.summary.trim() ? `<p class="summary">${esc(cv.summary)}</p>` : ""}
  ${educationTop ? educationSection : ""}
  ${impact.length ? `<h2>Selected impact</h2><ul class="impact">${impact.map((b) => `<li>${esc(b.text)}${impactEmployer(profile, b.achievementIds, b.text)}</li>`).join("")}</ul>` : ""}
  <h2>Experience</h2>
  ${roles}
  ${cv.skills.length ? `<h2>Skills</h2><p>${cv.skills.map(esc).join(", ")}</p>` : ""}
  ${educationTop ? "" : educationSection}
  ${languages ? `<h2>Languages</h2><p>${languages}</p>` : ""}
</body></html>`;
}

/** Renders the HTML CV to an A4 PDF with Playwright's Chromium. Set CHROMIUM_PATH to use a specific browser binary. */
export async function renderCvPdf(html: string, outFile: string): Promise<string> {
  const { chromium } = await import("playwright");
  mkdirSync(path.dirname(outFile), { recursive: true });
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.pdf({ path: outFile, format: "A4", printBackground: true, preferCSSPageSize: true });
    return outFile;
  } finally {
    await browser.close();
  }
}
