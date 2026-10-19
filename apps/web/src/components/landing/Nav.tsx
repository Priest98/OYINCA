"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Monogram } from "@/components/logo";

const NAV_LINKS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#control", label: "Approval" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

/** `onHome` false: section links point back to the home page (/#pricing) instead of this page. */
export default function Nav({ onHome = true }: { onHome?: boolean } = {}) {
  const sectionHref = (href: string) => (onHome ? href : `/${href}`);
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Island open: Escape closes and returns focus to the toggle; focus moves into the menu.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); toggleRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    const first = panelRef.current?.querySelector<HTMLElement>("a");
    const t = window.setTimeout(() => first?.focus({ preventScroll: true }), 120);
    return () => { window.removeEventListener("keydown", onKey); window.clearTimeout(t); };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <>
      {/* Desktop and tablet-landscape: the full bar */}
      <header className="ls-nav" data-scrolled={scrolled}>
        <nav className="ls-container ls-nav-inner" aria-label="Main">
          <Link href="/" className="ls-brand" aria-label="Oyinca home">
            <Monogram className="h-7 w-7" aria-hidden="true" />
            <span translate="no">OYINCA</span>
          </Link>
          <div className="ls-nav-links">
            {NAV_LINKS.map((l) => <a key={l.href} href={sectionHref(l.href)}>{l.label}</a>)}
          </div>
          <div className="ls-nav-actions">
            <Link href="/login" className="ls-nav-signin">Sign in</Link>
            <Link href="/register?plan=FREE" className="ls-btn ls-btn-primary">Start free</Link>
          </div>
        </nav>
      </header>

      {/* Phones: a Dynamic Island. A black pill holding the mark and the menu
          that springs open into the full navigation. */}
      <div className="ls-island-wrap" data-open={open || undefined}>
        <div className="ls-island-scrim" aria-hidden="true" onClick={close} />
        <nav className="ls-island" aria-label="Main">
          <div className="ls-island-bar">
            <Link href="/" className="ls-island-brand" aria-label="Oyinca home" onClick={close}>
              <Monogram className="h-6 w-6" aria-hidden="true" />
              <span translate="no">OYINCA</span>
            </Link>
            <button
              ref={toggleRef}
              type="button"
              className="ls-island-toggle"
              aria-expanded={open}
              aria-controls="mobile-navigation"
              aria-label={open ? "Close navigation" : "Open navigation"}
              onClick={() => setOpen((v) => !v)}
            >
              <i aria-hidden="true" /><i aria-hidden="true" />
            </button>
          </div>
          <div id="mobile-navigation" ref={panelRef} className="ls-island-panel" inert={!open}>
            <div className="ls-island-links">
              {NAV_LINKS.map((l) => <a key={l.href} href={sectionHref(l.href)} onClick={close}>{l.label}</a>)}
              <Link href="/login" onClick={close}>Sign in</Link>
              <Link href="/register?plan=FREE" className="ls-island-cta" onClick={close}>Start free</Link>
            </div>
          </div>
        </nav>
      </div>
    </>
  );
}
