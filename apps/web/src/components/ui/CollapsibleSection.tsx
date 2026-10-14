"use client";

import React, { useId, useState } from "react";
import { ChevronDown } from "lucide-react";

interface CollapsibleSectionProps {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
}

/**
 * Compact disclosure: the whole header is one button (touch and keyboard),
 * the chevron sits in its own circular chip and rotates to show state, and
 * the body animates its height with a grid-rows transition that is disabled
 * under reduced motion. Content stays mounted so it is never lost.
 */
export default function CollapsibleSection({ title, children, defaultOpen = false, className = "" }: CollapsibleSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return (
    <section className={`exec-card ${className}`}>
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
          className="w-full min-h-[52px] px-4 sm:px-5 flex items-center justify-between gap-3 text-left rounded-[var(--radius-lg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <span className="text-body-sm sm:text-base font-semibold" style={{ color: "var(--text-primary)" }}>{title}</span>
          <span
            aria-hidden
            className="h-8 w-8 shrink-0 rounded-full border grid place-items-center"
            style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--surface-recessed)", color: "var(--text-secondary)" }}
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ease-out motion-reduce:transition-none ${open ? "rotate-180" : "rotate-0"}`}
              strokeWidth={2.25}
            />
          </span>
        </button>
      </h2>
      <div
        id={bodyId}
        role="region"
        aria-label={title}
        className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      >
        <div className="overflow-hidden" inert={!open || undefined}>
          <div className="px-4 sm:px-5 pb-4 sm:pb-5">{children}</div>
        </div>
      </div>
    </section>
  );
}
