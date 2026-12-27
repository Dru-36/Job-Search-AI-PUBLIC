"use client";

import Link from "next/link";
import mark from "./mark.png";
import { usePathname } from "next/navigation";
import { activeHref, Icon, NAV } from "./nav";

/** Setup progress shown next to "Setup guide" until every required step is done. */
export interface SetupProgress { done: number; total: number }

/** Grouped navigation list, shared by the desktop sidebar and the phone "More" sheet. */
export function NavList({ onNavigate, setup }: { onNavigate?: () => void; setup?: SetupProgress | null }) {
  const active = activeHref(usePathname());
  return (
    <nav className="nav" aria-label="Main">
      {NAV.map((g) => (
        <div key={g.title} className="nav-group" role="group" aria-labelledby={`nav-${g.title}`}>
          <div className="nav-heading" id={`nav-${g.title}`}>{g.title}</div>
          {g.items.map((i) => (
            <Link key={i.href} href={i.href} className="nav-link" aria-current={active === i.href ? "page" : undefined} onClick={onNavigate}>
              <Icon name={i.icon} />
              <span>{i.label}</span>
              {i.href === "/setup" && setup && (
                <span className="nav-badge"><span className="visually-hidden">Setup progress: </span>{setup.done} of {setup.total}</span>
              )}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({ setup, owner }: { setup?: SetupProgress | null; /** Whose search this is, from the saved profile. */ owner?: { name: string; headline: string } | null }) {
  return (
    <aside className="sidebar" aria-label="Sidebar">
      <div className="sidebar-top">
        <Link href="/today" className="brand" aria-label="Job Search AI, go to Today">
          <img className="brand-mark" src={mark.src} width={26} height={26} alt="" />
          <span className="brand-text">Job Search AI</span>
        </Link>
      </div>
      <NavList setup={setup} />
      {owner && <div className="sidebar-foot"><Link href="/cv"><strong>{owner.name}</strong>{owner.headline}</Link></div>}
    </aside>
  );
}
