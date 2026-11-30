'use client';

import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { milestoneLabel, milestoneReached, newMilestone, seenViewsKey } from '@/lib/results-motion';
import { spring } from '@/lib/motion';

const BURST = [0, 1, 2, 3, 4, 5].map((i) => {
  const angle = (i / 6) * Math.PI * 2 - Math.PI / 2;
  return { x: Math.cos(angle) * 16, y: Math.sin(angle) * 16 };
});

/**
 * "200+ views" badge for the highest milestone a post has reached. It pops,
 * with a small burst, only when the post's views really passed a milestone
 * since this browser last looked (the last-seen views are kept in
 * localStorage; storage that is missing or blocked just means no pop). The
 * badge itself is plain text, so nothing depends on the animation.
 */
export function MilestoneBadge({ postId, views }: { postId: string; views: number }) {
  const reduce = useReducedMotion();
  const reached = milestoneReached(views);
  const [popped, setPopped] = useState<number | null>(null);

  useEffect(() => {
    let previous: number | null = null;
    try {
      const raw = window.localStorage.getItem(seenViewsKey(postId));
      previous = raw == null ? null : Number(raw);
    } catch { /* storage unavailable: no pop, badge still shows */ }
    const passed = newMilestone(previous, views);
    // Never clear an earlier pop (React's dev double-run reads the value just written).
    if (passed != null) setPopped(passed);
    try { window.localStorage.setItem(seenViewsKey(postId), String(views)); } catch { /* ignore */ }
  }, [postId, views]);

  if (reached == null) return null;
  const isNew = popped != null && popped === reached && !reduce;
  return (
    <motion.span
      className="relative inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-semibold"
      style={{ background: 'var(--accent-warm-subtle, color-mix(in srgb, var(--accent-warm) 16%, transparent))', color: 'var(--accent-warm-deep)' }}
      initial={isNew ? { scale: 0.6, opacity: 0 } : false}
      animate={{ scale: 1, opacity: 1 }}
      transition={spring.snappy}
    >
      <Sparkles className="h-3 w-3" aria-hidden="true" />
      <span>{milestoneLabel(reached)}+ views</span>
      {isNew && (
        <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2">
          {BURST.map((b, i) => (
            <motion.span
              key={i}
              className="absolute block h-1.5 w-1.5 rounded-full"
              style={{ background: 'var(--accent-warm)' }}
              initial={{ x: 0, y: 0, opacity: 0.9, scale: 1 }}
              animate={{ x: b.x, y: b.y, opacity: 0, scale: 0.4 }}
              transition={{ duration: 0.7, ease: 'easeOut', delay: 0.05 }}
            />
          ))}
        </span>
      )}
    </motion.span>
  );
}
