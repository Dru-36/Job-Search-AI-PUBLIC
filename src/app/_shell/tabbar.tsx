"use client";

import Link from "next/link";
import mark from "./mark.png";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { activeHref, Icon, item, TABS, titleFor } from "./nav";
import { NavList, type SetupProgress } from "./sidebar";

/** Phone-only top bar with the current page name. */
export function AppBar() {
  const pathname = usePathname();
  return (
    <header className="appbar">
      <Link href="/today" className="brand" aria-label="Job Search AI, go to Today">
        <img className="brand-mark" src={mark.src} width={26} height={26} alt="" />
      </Link>
      <span className="appbar-title">{titleFor(pathname)}</span>
    </header>
  );
}

/** Phone-only bottom tab bar: four destinations plus a "More" sheet with the full navigation. */
export function TabBar({ setup }: { setup?: SetupProgress | null }) {
  const pathname = usePathname();
  const active = activeHref(pathname);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const inMore = active !== null && !TABS.includes(active);

  // Close the sheet whenever the route changes.
  useEffect(() => {
    dialog.current?.close();
  }, [pathname]);

  const show = () => {
    dialog.current?.showModal();
    setOpen(true);
  };
  const close = () => dialog.current?.close();

  return (
    <>
      <nav className="tabbar" aria-label="Main tabs">
        {TABS.map((href) => {
          const i = item(href);
          return (
            <Link key={href} href={href} className="tab" aria-current={active === href ? "page" : undefined}>
              <Icon name={i.icon} />
              <span>{i.short ?? i.label}</span>
            </Link>
          );
        })}
        <button type="button" className="tab" aria-haspopup="dialog" aria-expanded={open} aria-current={inMore ? "page" : undefined} onClick={show}>
          <Icon name="more" />
          <span>More{setup && <span className="visually-hidden"> (setup not finished)</span>}</span>
          {setup && <span className="tab-dot" aria-hidden="true" />}
        </button>
      </nav>
      <dialog
        ref={dialog}
        className="sheet"
        aria-label="All pages"
        onClose={() => setOpen(false)}
        onClick={(e) => { if (e.target === dialog.current) close(); }}
      >
        <div className="sheet-inner">
          <div className="sheet-grip" aria-hidden="true" />
          <div className="sheet-head">
            <strong>All pages</strong>
            <button type="button" className="ghost" onClick={close}>Done</button>
          </div>
          <NavList onNavigate={close} setup={setup} />
        </div>
      </dialog>
    </>
  );
}
