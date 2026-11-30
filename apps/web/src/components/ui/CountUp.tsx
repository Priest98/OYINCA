"use client";

import React, { useEffect, useRef, useState } from 'react';
import { useInView, useReducedMotion } from 'framer-motion';

/**
 * Animated number that counts up from 0 once it scrolls into view.
 * Originally landing-page-only (components/landing/shared.tsx); moved here
 * so dashboard pages (StatCard etc.) can share the same animated-counter
 * treatment without importing from the landing-specific folder. Landing's
 * shared.tsx re-exports this for backward compatibility, matching the
 * existing pattern used for Reveal.
 */
export function CountUp({
  value,
  suffix = '',
  prefix = '',
  duration = 1.2,
  decimals = 0,
  group = false,
  fromPrevious = false,
  formatValue,
}: {
  value: number;
  suffix?: string;
  prefix?: string;
  duration?: number;
  decimals?: number;
  /** Thousands separators (1,234). Off by default; only for client-rendered numbers, so server and browser can't disagree on the locale. */
  group?: boolean;
  /** When the value changes later (a refresh), count on from the old value instead of from 0. */
  fromPrevious?: boolean;
  /** Custom display (e.g. 1.2K). Overrides decimals/group; the count still runs on the real number. */
  formatValue?: (n: number) => string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '-20px 0px' });
  // Until it is seen, the real value is shown (screen readers, print, an
  // off-screen card); the count-up only plays as it scrolls into view.
  const [display, setDisplay] = useState<number | null>(null);
  const reduceMotion = useReducedMotion();
  // The value last counted up to, so a refresh can continue from it.
  const lastValue = useRef<number | null>(null);
  const format = (n: number) => (formatValue ? formatValue(n) : group
    ? n.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : n.toFixed(decimals));

  useEffect(() => {
    if (!inView) return;
    if (reduceMotion) { lastValue.current = value; setDisplay(null); return; }
    const from = fromPrevious && lastValue.current != null ? lastValue.current : 0;
    let raf: number;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min((now - start) / (duration * 1000), 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (value - from) * eased);
      if (progress < 1) raf = requestAnimationFrame(tick);
      else lastValue.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [inView, value, duration, reduceMotion, fromPrevious]);

  const shown = display ?? value;
  return (
    <span ref={ref}>
      <span className="sr-only">{prefix}{format(value)}{suffix}</span>
      <span aria-hidden="true">{prefix}{format(shown)}{suffix}</span>
    </span>
  );
}
