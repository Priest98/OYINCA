"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { Monogram } from "@/components/logo";

const NAV_LINKS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#control", label: "Approval" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

export default function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="ls-nav" data-scrolled={scrolled}>
      <nav className="ls-container ls-nav-inner" aria-label="Main">
        <Link href="/" className="ls-brand" aria-label="Oyinca home">
          <Monogram className="h-7 w-7" aria-hidden="true" />
          <span translate="no">OYINCA</span>
        </Link>
        <div className="ls-nav-links">
          {NAV_LINKS.map((l) => <a key={l.href} href={l.href}>{l.label}</a>)}
        </div>
        <div className="ls-nav-actions">
          <Link href="/login" className="ls-nav-signin">Sign in</Link>
          <Link href="/register?plan=FREE" className="ls-btn ls-btn-primary">Start free</Link>
          <button
            type="button"
            className="ls-menu-btn"
            aria-expanded={open}
            aria-controls="mobile-navigation"
            aria-label={open ? "Close navigation" : "Open navigation"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </nav>
      <div id="mobile-navigation" className="ls-mobile-nav" hidden={!open}>
        {NAV_LINKS.map((l) => <a key={l.href} href={l.href} onClick={() => setOpen(false)}>{l.label}</a>)}
        <Link href="/login" onClick={() => setOpen(false)}>Sign in</Link>
        <Link href="/register?plan=FREE" className="ls-btn ls-btn-primary" onClick={() => setOpen(false)}>Start free</Link>
      </div>
    </header>
  );
}
