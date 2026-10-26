"use client";

import { useEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { invalidateApiCache } from '@/lib/api';

const TRIGGER = 72;
const MAX = 112;

/**
 * Pull down from the top of a screen to reload it. Touch only; the content
 * stays put and a small indicator follows the finger, so nothing jumps.
 * Each screen keeps its own Retry button for people who don't pull.
 */
export default function PullToRefresh({ onRefresh }: { onRefresh: () => Promise<unknown> | void }) {
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const start = useRef<number | null>(null);
  const pullRef = useRef(0);
  const busyRef = useRef(false);
  const cb = useRef(onRefresh);
  useEffect(() => { cb.current = onRefresh; });

  useEffect(() => {
    const down = (e: TouchEvent) => {
      if (busyRef.current || window.scrollY > 0 || e.touches.length !== 1) { start.current = null; return; }
      // Not when the touch starts inside something that scrolls sideways or is a field.
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, .m-chips, .m-island-wrap, [role="dialog"]')) { start.current = null; return; }
      start.current = e.touches[0].clientY;
    };
    const move = (e: TouchEvent) => {
      if (start.current == null) return;
      const dy = e.touches[0].clientY - start.current;
      if (dy <= 0 || window.scrollY > 0) { if (pullRef.current) { pullRef.current = 0; setPull(0); } return; }
      const p = Math.min(MAX, dy * 0.5);
      pullRef.current = p; setPull(p); setDragging(true);
      if (e.cancelable && p > 4) e.preventDefault();
    };
    const up = async () => {
      if (start.current == null) return;
      start.current = null; setDragging(false);
      const p = pullRef.current; pullRef.current = 0;
      if (p < TRIGGER) { setPull(0); return; }
      busyRef.current = true; setBusy(true); setPull(TRIGGER);
      const minWait = new Promise((r) => setTimeout(r, 600));
      // A pull means "from the server", not the 15-second read cache.
      invalidateApiCache();
      try { await Promise.all([Promise.resolve(cb.current()), minWait]); } catch { /* the screen shows its own error */ }
      busyRef.current = false; setBusy(false); setPull(0);
    };
    window.addEventListener('touchstart', down, { passive: true });
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', up);
    window.addEventListener('touchcancel', up);
    return () => {
      window.removeEventListener('touchstart', down);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', up);
      window.removeEventListener('touchcancel', up);
    };
  }, []);

  const shown = pull > 0 || busy;
  const ready = pull >= TRIGGER;
  return (
    <div className="m-ptr" aria-hidden={!busy} style={{ transform: `translate(-50%, ${shown ? pull - 52 : -64}px)`, opacity: shown ? Math.min(1, pull / 40) : 0, transition: dragging ? 'none' : 'transform .25s, opacity .2s' }}>
      <span className={`m-ptr-ball ${ready ? 'ready' : ''}`} role={busy ? 'status' : undefined} aria-label={busy ? 'Refreshing' : undefined}>
        <RotateCw className={`h-5 w-5 ${busy ? 'm-spin' : ''}`} style={busy ? undefined : { transform: `rotate(${pull * 3}deg)` }} aria-hidden />
      </span>
    </div>
  );
}
