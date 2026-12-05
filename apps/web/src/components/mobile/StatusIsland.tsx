"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, WifiOff, X } from 'lucide-react';
import { useEngineEvents } from '@/lib/EngineEventsContext';
import { useDashboardData } from '@/lib/DashboardDataContext';
import { invalidateApiCache } from '@/lib/api';
import { activityFromEngineEvent, kayoPose, pickActivity, type IslandActivity } from '@/lib/island';
import { useActivities } from '@/lib/useActivities';
import KayoArt from '@/components/kayo/KayoArt';

const SPRING = { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.8 };

/** Kayo's face for the activity, inside a progress ring when the amount is known. */
function Glyph({ a, size = 30 }: { a: IslandActivity; size?: number }) {
  const r = 18; const c = 2 * Math.PI * r;
  const pct = a.kind === 'progress' && a.progress != null ? Math.min(100, Math.max(0, a.progress)) : null;
  return (
    <span className="m-island-kayo" style={{ width: size, height: size }} aria-hidden>
      <KayoArt crop="face" pose={kayoPose(a)} />
      {pct != null && (
        <svg viewBox="0 0 40 40" className="m-island-ring">
          <circle cx="20" cy="20" r={r} fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="3" />
          <circle cx="20" cy="20" r={r} fill="none" stroke="var(--m-terra)" strokeWidth="3" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} transform="rotate(-90 20 20)" style={{ transition: 'stroke-dashoffset .3s' }} />
        </svg>
      )}
      {pct == null && a.kind === 'progress' && <span className="m-island-spin m-island-ring" />}
      {a.id === 'offline' && <span className="m-island-dot err m-island-badge"><WifiOff className="h-2.5 w-2.5" /></span>}
      {a.kind === 'error' && a.id !== 'offline' && <span className="m-island-dot err m-island-badge"><AlertTriangle className="h-2.5 w-2.5" /></span>}
      {a.kind === 'success' && (
        <span className="m-island-dot ok m-island-badge">
          <svg width="9" height="9" viewBox="0 0 12 12"><path className="m-island-check" d="M2.5 6.3 5 8.6l4.5-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
      )}
    </span>
  );
}

/**
 * The status island (see lib/island.ts). Compact by default; tap to expand it
 * for one more line and an action. It disappears when nothing is happening.
 */
export default function StatusIsland() {
  const pathname = usePathname() || '';
  const { refreshBootstrap, refreshStats } = useDashboardData();
  const { items, put, drop } = useActivities();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const offline = () => put({ id: 'offline', kind: 'error', title: 'You’re offline', detail: 'Syncs when you’re back.', ttl: 24 * 3600e3 });
    const online = () => { drop('offline'); put({ id: 'online', kind: 'success', title: 'Back online', ttl: 2500 }); invalidateApiCache(); void refreshBootstrap(); };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) offline();
    return () => { window.removeEventListener('offline', offline); window.removeEventListener('online', online); };
  }, [put, drop, refreshBootstrap]);

  useEngineEvents((e) => {
    const a = activityFromEngineEvent(e);
    if (!a) return;
    put(a);
    // The server changed something; skip the short read cache so screens catch up.
    const terminal = ['PUBLISH_SUCCEEDED', 'PUBLISH_FAILED', 'APPROVAL_QUEUED', 'AUTO_SCHEDULED'].includes(e.type);
    if (terminal) invalidateApiCache();
    if (e.type === 'PUBLISH_SUCCEEDED' || e.type === 'PUBLISH_FAILED') void refreshBootstrap();
    if (e.type === 'APPROVAL_QUEUED' || e.type === 'AUTO_SCHEDULED') void refreshStats();
  });

  // The Create screen already shows upload and preparation step by step.
  const visible = items.filter((x) => !(pathname === '/app/create' && (x.id === 'upload' || x.id.startsWith('prep'))));
  const current = pickActivity(visible);

  useEffect(() => { if (!current) setOpen(false); }, [current]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false); };
    const t = window.setTimeout(() => setOpen(false), 6000);
    window.addEventListener('pointerdown', close);
    return () => { window.clearTimeout(t); window.removeEventListener('pointerdown', close); };
  }, [open, current?.id]);

  const trailing = current?.kind === 'progress' && current.progress != null ? `${Math.round(current.progress)}%` : null;

  return (
    <div className="m-island-wrap" ref={wrapRef}>
      {/* Screen readers hear each new title once; the pill itself is a button. */}
      <span className="sr-only" role="status" aria-live="polite">{current ? `${current.title}${current.detail ? `. ${current.detail}` : ''}` : ''}</span>
      <AnimatePresence>
        {current && (
          <motion.div
            key="island"
            layout
            initial={{ opacity: 0, scale: 0.6, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.7, y: -12 }}
            transition={SPRING}
            className={`m-island ${open ? 'open' : ''} ${current.kind}`}
            style={{ borderRadius: open ? 28 : 999 }}
          >
            {!open ? (
              <motion.button layout="position" type="button" className="m-island-compact" onClick={() => setOpen(true)} aria-expanded={false} aria-label={`${current.title}. Show details`}>
                <Glyph key={`${current.id}-${current.kind}`} a={current} />
                <span className="truncate">{current.title}</span>
                {trailing && <span className="m-island-trail m-num">{trailing}</span>}
              </motion.button>
            ) : (
              <motion.div layout="position" className="m-island-full" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18, delay: 0.06 }}>
                <div className="flex items-start gap-3">
                  <KayoArt key={`${current.id}-${current.kind}`} pose={kayoPose(current)} className="m-island-hero" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-semibold leading-snug">{current.title}{trailing && <span className="m-island-trail m-num ml-2">{trailing}</span>}</div>
                    {current.detail && <p className="mt-1 text-[14px] leading-snug" style={{ color: 'rgba(255,255,255,.72)' }}>{current.detail}</p>}
                  </div>
                  <button type="button" className="m-island-x" aria-label="Close" onClick={() => { setOpen(false); if (current.kind !== 'progress' && current.id !== 'offline') drop(current.id); }}><X className="h-4 w-4" aria-hidden /></button>
                </div>
                {current.href && (
                  <Link href={current.href} className="m-island-action" onClick={() => { setOpen(false); drop(current.id); }}>{current.actionLabel || 'Open'}</Link>
                )}
              </motion.div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
