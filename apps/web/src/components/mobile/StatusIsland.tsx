"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, WifiOff, X } from 'lucide-react';
import { useEngineEvents } from '@/lib/EngineEventsContext';
import { useDashboardData } from '@/lib/DashboardDataContext';
import { invalidateApiCache } from '@/lib/api';
import { ISLAND_EVENT, activityFromEngineEvent, pickActivity, type IslandActivity } from '@/lib/island';

type Live = IslandActivity & { at: number; until: number };

const SPRING = { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.8 };

function Ring({ progress }: { progress?: number }) {
  const r = 8; const c = 2 * Math.PI * r;
  if (progress == null) return <span className="m-island-spin" aria-hidden />;
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden className="flex-none">
      <circle cx="10" cy="10" r={r} fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="2.5" />
      <circle cx="10" cy="10" r={r} fill="none" stroke="var(--m-terra)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, Math.max(0, progress)) / 100)} transform="rotate(-90 10 10)" style={{ transition: 'stroke-dashoffset .3s' }} />
    </svg>
  );
}

function Glyph({ a }: { a: IslandActivity }) {
  if (a.kind === 'progress') return <Ring progress={a.progress} />;
  if (a.kind === 'error') return <span className="m-island-dot err" aria-hidden>{a.id === 'offline' ? <WifiOff className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}</span>;
  return (
    <span className="m-island-dot ok" aria-hidden>
      <svg width="12" height="12" viewBox="0 0 12 12"><path className="m-island-check" d="M2.5 6.3 5 8.6l4.5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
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
  const [items, setItems] = useState<Live[]>([]);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const wrapRef = useRef<HTMLDivElement>(null);

  const put = useCallback((a: IslandActivity) => {
    const t = Date.now();
    const ttl = a.ttl ?? (a.kind === 'progress' ? 180000 : 5000);
    setItems((prev) => [...prev.filter((x) => x.id !== a.id), { ...a, at: t, until: t + ttl }]);
  }, []);
  const drop = useCallback((id: string) => setItems((prev) => prev.filter((x) => x.id !== id)), []);

  useEffect(() => {
    const onIsland = (e: Event) => {
      const d = (e as CustomEvent).detail as (IslandActivity & { clear?: boolean }) | undefined;
      if (!d?.id) return;
      if (d.clear) drop(d.id); else put(d);
    };
    const offline = () => put({ id: 'offline', kind: 'error', title: 'You’re offline', detail: 'Syncs when you’re back.', ttl: 24 * 3600e3 });
    const online = () => { drop('offline'); put({ id: 'online', kind: 'success', title: 'Back online', ttl: 2500 }); invalidateApiCache(); void refreshBootstrap(); };
    window.addEventListener(ISLAND_EVENT, onIsland);
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) offline();
    return () => { window.removeEventListener(ISLAND_EVENT, onIsland); window.removeEventListener('offline', offline); window.removeEventListener('online', online); };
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

  // Expire finished activities; tick only while something is showing.
  useEffect(() => {
    if (!items.length) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [items.length]);
  useEffect(() => { setItems((prev) => (prev.some((x) => x.until <= now) ? prev.filter((x) => x.until > now) : prev)); }, [now]);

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
                  <span className="mt-0.5"><Glyph a={current} /></span>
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
