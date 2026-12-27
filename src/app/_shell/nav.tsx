/** Navigation contract for the app shell. Groups and routes are fixed; other pages rely on them. */

export type IconName =
  | "today" | "apps" | "pipeline" | "shortlist" | "add" | "sources" | "companies"
  | "search" | "cv" | "network" | "found" | "profile" | "setup" | "automation" | "engines" | "compare" | "settings" | "overview" | "more";

export interface NavItem { href: string; label: string; icon: IconName; short?: string }
export interface NavGroup { title: string; items: NavItem[] }

export const NAV: NavGroup[] = [
  {
    title: "Daily",
    items: [
      { href: "/today", label: "Today", icon: "today" },
      { href: "/applications", label: "Applications", icon: "apps", short: "Apps" },
      { href: "/insights", label: "Pipeline", icon: "pipeline" },
    ],
  },
  {
    title: "Find jobs",
    items: [
      { href: "/shortlist", label: "Shortlist", icon: "shortlist" },
      { href: "/jobs/new", label: "Add a job", icon: "add" },
      { href: "/searches", label: "Job searches", icon: "search", short: "Searches" },
      { href: "/sources", label: "Sources", icon: "sources" },
      { href: "/companies", label: "Companies", icon: "companies" },
    ],
  },
  {
    title: "You",
    items: [
      { href: "/cv", label: "Master CV", icon: "cv" },
      { href: "/profile", label: "Profile", icon: "profile" },
      { href: "/network", label: "People you know", icon: "network", short: "Network" },
      { href: "/get-found", label: "Get found by recruiters", icon: "found", short: "Get found" },
      { href: "/setup", label: "Setup guide", icon: "setup" },
    ],
  },
  {
    title: "System",
    items: [
      { href: "/automation", label: "Automation", icon: "automation" },
      { href: "/engines", label: "Engines", icon: "engines" },
      { href: "/compare", label: "Claude vs local", icon: "compare" },
      { href: "/settings", label: "Settings", icon: "settings" },
      { href: "/", label: "Overview", icon: "overview" },
    ],
  },
];

/** The four destinations on the phone tab bar; everything else lives under "More". */
export const TABS = ["/today", "/applications", "/shortlist", "/insights"];

const ALL = NAV.flatMap((g) => g.items);
export const item = (href: string) => ALL.find((i) => i.href === href)!;

/** Which nav item a pathname belongs to. Job detail pages count as Shortlist. */
export function activeHref(pathname: string): string | null {
  if (pathname === "/") return "/";
  if (pathname.startsWith("/jobs/") && !pathname.startsWith("/jobs/new")) return "/shortlist";
  const match = ALL.filter((i) => i.href !== "/" && (pathname === i.href || pathname.startsWith(i.href + "/")))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return match?.href ?? null;
}

export function titleFor(pathname: string): string {
  const href = activeHref(pathname);
  return href ? item(href).label : "Job Search AI";
}

/** Small stroke icons drawn from simple shapes (no icon library dependency). Decorative: aria-hidden. */
export function Icon({ name }: { name: IconName }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const shapes: Record<IconName, React.ReactNode> = {
    today: <><circle cx="12" cy="12" r="4" {...p} /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" {...p} /></>,
    apps: <><rect x="4" y="3.5" width="16" height="17" rx="2.5" {...p} /><path d="M8 8.5h8M8 12h8M8 15.5h5" {...p} /></>,
    pipeline: <path d="M4 20V10M10 20V4M16 20v-7M21 20H3" {...p} />,
    shortlist: <><path d="M9 6h11M9 12h11M9 18h11" {...p} /><path d="m3.5 6 1.2 1.2L7 5M3.5 12l1.2 1.2L7 11M3.5 18l1.2 1.2L7 17" {...p} /></>,
    add: <><circle cx="12" cy="12" r="8.5" {...p} /><path d="M12 8v8M8 12h8" {...p} /></>,
    sources: <><ellipse cx="12" cy="6" rx="7.5" ry="2.8" {...p} /><path d="M4.5 6v6c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12v6c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-6" {...p} /></>,
    companies: <><rect x="4" y="4" width="10" height="16.5" rx="1.5" {...p} /><path d="M14 9.5h4.5a1.5 1.5 0 0 1 1.5 1.5v9.5H14M7.5 8h3M7.5 12h3M7.5 16h3" {...p} /></>,
    search: <><circle cx="10.5" cy="10.5" r="6" {...p} /><path d="m15 15 5 5" {...p} /></>,
    cv: <><path d="M7 3.5h7l4 4v13H7a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 7 3.5Z" {...p} /><path d="M14 3.5v4h4M9 12h6M9 15.5h6" {...p} /></>,
    network: <><circle cx="9" cy="8.5" r="3.2" {...p} /><circle cx="17.5" cy="9.5" r="2.5" {...p} /><path d="M3 19.5c.8-3.2 3.1-4.8 6-4.8s5.2 1.6 6 4.8M16 15.2c2.4-.2 4.4 1.1 5 4.3" {...p} /></>,
    found: <><path d="M12 4.5c-4.6 0-8.2 3.4-9.5 7.5 1.3 4.1 4.9 7.5 9.5 7.5s8.2-3.4 9.5-7.5C20.2 7.9 16.6 4.5 12 4.5Z" {...p} /><circle cx="12" cy="12" r="3" {...p} /></>,
    profile: <><circle cx="12" cy="8.5" r="3.8" {...p} /><path d="M4.5 20c1.2-3.6 4-5.3 7.5-5.3s6.3 1.7 7.5 5.3" {...p} /></>,
    setup: <><circle cx="12" cy="12" r="8.5" {...p} /><path d="m9 12.2 2.2 2.2L15.5 10" {...p} /></>,
    automation: <><circle cx="12" cy="12" r="8.5" {...p} /><path d="M12 7.5V12l3 2" {...p} /></>,
    engines: <><rect x="6" y="6" width="12" height="12" rx="2" {...p} /><path d="M9.5 3v3M14.5 3v3M9.5 18v3M14.5 18v3M3 9.5h3M3 14.5h3M18 9.5h3M18 14.5h3" {...p} /></>,
    compare: <path d="M7 4v16M17 4v16M7 8h-3M7 16H4M17 8h3M17 16h3M10 12h4" {...p} />,
    settings: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" {...p} /><circle cx="16" cy="7" r="2" {...p} /><circle cx="8" cy="17" r="2" {...p} /></>,
    overview: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" {...p} /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" {...p} /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" {...p} /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" {...p} /></>,
    more: <><circle cx="6" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="18" cy="12" r="1.3" fill="currentColor" /></>,
  };
  return <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{shapes[name]}</svg>;
}
