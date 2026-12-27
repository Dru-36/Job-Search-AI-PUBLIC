import type { Profile, Track } from "./types";
import type { TailoredBullet, TailoredCv } from "./tailor";

const has = (title: string, kw: string) => title.toLowerCase().includes(kw.toLowerCase());

/**
 * The track whose title keywords best match a job title (most keywords matched; ties go to
 * the earlier track). Null when no track matches: the job uses the master CV.
 */
export function matchTrack(profile: Profile, title: string): Track | null {
  let best: Track | null = null;
  let bestHits = 0;
  for (const t of profile.tracks) {
    const hits = t.titleKeywords.filter((k) => has(title, k)).length;
    if (hits > bestHits) {
      best = t;
      bestHits = hits;
    }
  }
  return best;
}

export function trackById(profile: Profile, id: string | null | undefined): Track | null {
  return id ? (profile.tracks.find((t) => t.id === id) ?? null) : null;
}

/* ---------- Titles ---------- */

type Role = Profile["roles"][number];

/** The only titles a role may show: the company title, and your market title if you entered one. */
export function allowedTitles(role: Role): string[] {
  const market = role.marketTitle?.trim();
  return market && market !== role.title ? [role.title, market] : [role.title];
}

const titleKey = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

/** The allowed title the model (or an old draft, or an edit) asked for; anything else gets the company title. */
export function chooseTitle(role: Role, wanted: string | undefined): string {
  if (!wanted) return role.title;
  return allowedTitles(role).find((t) => titleKey(t) === titleKey(wanted)) ?? role.title;
}

/* ---------- Bullet caps by how recent a role is ---------- */

/** Roles most recent first: current roles (no end date) first, then by end date, then start date. */
export function rolesByRecency(profile: Profile): Profile["roles"] {
  const key = (r: Profile["roles"][number]) => `${r.end ?? "9999-99"}|${r.start}`;
  return [...profile.roles].sort((a, b) => key(b).localeCompare(key(a)));
}

/** "Ended more than about eight years ago": old roles get one or two lines. */
const OLD_ROLE_YEARS = 8;

/**
 * Most bullets a role may carry: the most recent role 5, the one before it 3, anything that ended
 * more than ~8 years ago 2, and roles in between 2. The last three years carry the weight.
 */
export function roleBulletCap(profile: Profile, roleId: string, now = new Date()): number {
  const order = rolesByRecency(profile);
  const i = order.findIndex((r) => r.id === roleId);
  if (i < 0) return 0;
  const role = order[i];
  const cutoff = new Date(now.getTime() - OLD_ROLE_YEARS * 365.25 * 864e5).toISOString().slice(0, 7);
  if (role.end && role.end < cutoff) return 2;
  if (i === 0 || !role.end) return 5;
  if (i === 1) return 3;
  return 2;
}

/** Keeps the first N bullets of each role (the model and baseCv put the most relevant first). */
export function capBullets<T extends { roleId: string; bullets: unknown[] }>(profile: Profile, roles: T[], now = new Date()): T[] {
  return roles.map((r) => ({ ...r, bullets: r.bullets.slice(0, roleBulletCap(profile, r.roleId, now)) }));
}

/* ---------- Selected impact ---------- */

export const MAX_IMPACT = 3;

/** Achievements that carry a real metric: the only ones an impact line may come from. */
export const metricAchievements = (profile: Profile) => profile.achievements.filter((a) => a.metric?.trim());

/**
 * Keeps impact lines that cite only known achievements with a metric, each led by an achievement
 * not already used by an earlier line, at most three. A bank with fewer metrics gives fewer lines.
 */
export function validImpact(profile: Profile, lines: TailoredBullet[]): TailoredBullet[] {
  const withMetric = new Set(metricAchievements(profile).map((a) => a.id));
  const used = new Set<string>();
  const out: TailoredBullet[] = [];
  for (const line of lines) {
    if (out.length >= MAX_IMPACT) break;
    const ids = [...new Set(line.achievementIds)];
    if (!line.text.trim() || ids.length === 0 || !ids.every((id) => withMetric.has(id))) continue;
    if (ids.every((id) => used.has(id))) continue;
    ids.forEach((id) => used.add(id));
    out.push({ text: line.text.trim(), achievementIds: ids });
  }
  return out;
}

/**
 * Within each role, bullets whose achievements are all already shown in Selected impact go after the
 * bullets that add something new (stable order otherwise). The fact stays in Experience, where a
 * recruiter looks for where and when it happened, but the first lines under a role no longer repeat
 * the impact block above. Runs after the per-role cap so no bullet is dropped by it.
 */
export function sinkImpactDuplicates<T extends { bullets: TailoredBullet[] }>(roles: T[], impact: TailoredBullet[]): T[] {
  const shown = new Set(impact.flatMap((b) => b.achievementIds));
  if (shown.size === 0) return roles;
  const dup = (b: TailoredBullet) => b.achievementIds.length > 0 && b.achievementIds.every((id) => shown.has(id));
  return roles.map((r) => ({ ...r, bullets: [...r.bullets.filter((b) => !dup(b)), ...r.bullets.filter(dup)] }));
}

/**
 * The untailored CV for a track (or the master CV when track is null): achievements grouped under
 * their role with the track's lead achievements first, cut to each role's bullet cap, and up to three
 * "Selected impact" lines from achievements that have a metric. This is what tailoring starts from,
 * and what the CV preview pages show.
 */
export function baseCv(profile: Profile, track: Track | null, now = new Date()): TailoredCv {
  const lead = track?.leadAchievementIds ?? [];
  const rank = (id: string) => (lead.includes(id) ? lead.indexOf(id) : lead.length + profile.achievements.findIndex((a) => a.id === id));
  const recency = rolesByRecency(profile).map((r) => r.id);
  const roleRank = (roleId?: string) => (roleId && recency.includes(roleId) ? recency.indexOf(roleId) : recency.length);
  const impactRank = (a: Profile["achievements"][number]) =>
    lead.includes(a.id) ? lead.indexOf(a.id) : 1000 * (1 + roleRank(a.roleId)) + profile.achievements.indexOf(a);
  const impact = metricAchievements(profile)
    // The track's lead achievements first, then the most recent role's, then bank order.
    .sort((a, b) => impactRank(a) - impactRank(b))
    .slice(0, MAX_IMPACT)
    .map((a) => ({ text: `${a.metric!.trim()}: ${a.text}`, achievementIds: [a.id] }));
  const rolesOut = capBullets(
    profile,
    profile.roles.map((role) => ({
      roleId: role.id,
      bullets: profile.achievements
        .filter((a) => a.roleId === role.id)
        .sort((a, b) => rank(a.id) - rank(b.id))
        .map((a) => ({ text: a.metric ? `${a.text}: ${a.metric}` : a.text, achievementIds: [a.id] })),
    })),
    now,
  );
  return {
    headline: track?.headline ?? profile.headline,
    summary: track?.summary ?? profile.summary,
    impact,
    roles: rolesOut,
    skills: track?.skills.length ? track.skills : profile.skills,
  };
}
