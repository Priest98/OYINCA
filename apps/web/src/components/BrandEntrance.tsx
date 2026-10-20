'use client';

import { useEffect, useState } from 'react';

/** sessionStorage key: set once the entrance has played in this tab. */
export const ENTRANCE_SEEN_KEY = 'oyinca_entrance_seen';

/** Never shorter than the mark needs to read as intentional, never longer than this. */
const MIN_MS = 500;
const MAX_MS = 700;
const LEAVE_MS = 180;

/**
 * Whether the entrance should play: once per browser tab, on the way into
 * the dashboard after signing in. Reloads and in-app navigation skip it.
 */
export function shouldPlayEntrance(): boolean {
  try {
    if (window.sessionStorage.getItem(ENTRANCE_SEEN_KEY)) return false;
    window.sessionStorage.setItem(ENTRANCE_SEEN_KEY, '1');
    return true;
  } catch {
    return false; // storage blocked: skip the flourish rather than risk replaying it
  }
}

/** The first-run setup screen already introduced Oyinca in this tab; don't play the entrance on top of it. */
export function markEntranceSeen() {
  try { window.sessionStorage.setItem(ENTRANCE_SEEN_KEY, '1'); } catch { /* storage blocked: the entrance is skipped anyway */ }
}

/** Lets the next sign-in in this tab play the entrance again. */
export function resetEntrance() {
  try { window.sessionStorage.removeItem(ENTRANCE_SEEN_KEY); } catch { /* nothing to reset */ }
}

/**
 * Oyinca's entrance: the Latch draws itself (the open ring, then the dot
 * settling into its gap), and the wordmark follows. It covers only the
 * moment the workspace is loading and leaves as soon as the data is ready,
 * held between MIN_MS and MAX_MS; after MAX_MS the dashboard's own skeletons
 * take over, so it never hides a slow backend. Reduced motion: the mark
 * appears drawn, with no movement.
 */
export default function BrandEntrance({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const [startedAt] = useState(() => Date.now());
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (leaving) return;
    const elapsed = Date.now() - startedAt;
    const wait = ready ? Math.max(0, MIN_MS - elapsed) : Math.max(0, MAX_MS - elapsed);
    const timer = window.setTimeout(() => setLeaving(true), wait);
    return () => window.clearTimeout(timer);
  }, [ready, leaving, startedAt]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(onDone, LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, onDone]);

  return (
    <div className="oy-entrance" data-leaving={leaving || undefined} role="status" aria-label="Preparing your workspace">
      <div className="oy-entrance-inner">
        <svg viewBox="0 0 40 40" className="oy-entrance-mark" aria-hidden="true">
          <rect className="oy-entrance-tile" width="40" height="40" rx="11" fill="#2E3D37" />
          <path className="oy-entrance-ring" d="M31.05 16.83A11.5 11.5 0 1 1 24.31 9.34" pathLength={1} stroke="#F1E4D0" strokeWidth="4.6" fill="none" />
          <circle className="oy-entrance-dot" cx="28.55" cy="12.3" r="3.7" fill="#C98552" />
        </svg>
        <span className="oy-entrance-word">Oyinca</span>
        <span className="oy-entrance-note">Preparing your workspace</span>
      </div>
    </div>
  );
}
