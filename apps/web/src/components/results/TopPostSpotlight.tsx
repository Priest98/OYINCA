'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { Trophy } from 'lucide-react';
import { CountUp } from '@/components/ui/CountUp';
import { Sparkline } from '@/components/charts/Sparkline';
import { shareOfTop } from '@/lib/results-motion';
import { ease, stagger } from '@/lib/motion';

export type SpotlightPost = { id: string; caption: string; views: number; series: number[] };

/**
 * The best post on the page lifted into a card with a soft warm glow, its
 * views counting up beside its own trend line, and the next best posts as
 * bars that fill toward it. Every number comes from the latest TikTok counts
 * Oyinca has saved; the bars only compare posts with each other.
 */
export default function TopPostSpotlight({ top, others }: { top: SpotlightPost; others: SpotlightPost[] }) {
  return (
    <section
      aria-labelledby="top-post-title"
      className="exec-card card-pad space-y-5"
      style={{ boxShadow: '0 0 0 1px color-mix(in srgb, var(--accent-warm) 30%, transparent), 0 14px 40px -16px color-mix(in srgb, var(--accent-warm) 45%, transparent)' }}
    >
      <div className="flex items-start gap-3">
        <span className="h-9 w-9 shrink-0 rounded-[var(--radius-lg)] flex items-center justify-center" style={{ background: 'color-mix(in srgb, var(--accent-warm) 16%, transparent)', color: 'var(--accent-warm-deep)' }}>
          <Trophy className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 id="top-post-title" className="text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Your top post</h2>
          <p className="text-body-sm mt-0.5 line-clamp-2" style={{ color: 'var(--text-primary)' }}>{top.caption || 'No caption'}</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
        <p className="text-4xl font-bold tracking-tight text-numeric" style={{ color: 'var(--text-primary)' }}>
          <CountUp value={top.views} group fromPrevious />
          <span className="ml-2 text-body-sm font-medium" style={{ color: 'var(--text-secondary)' }}>views</span>
        </p>
        {top.series.length >= 2 && <Sparkline values={top.series} width={320} height={56} pulse strokeWidth={2.5} className="w-full h-auto max-w-[420px] sm:justify-self-end" />}
      </div>

      {others.length > 0 && (
        <ol className="space-y-2.5" aria-label="Next best posts">
          {others.map((p, i) => (
            <li key={p.id} className="grid items-center gap-x-3 gap-y-1" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
              <span className="text-body-sm truncate" style={{ color: 'var(--text-primary)' }} title={p.caption}>{p.caption || 'No caption'}</span>
              <span className="text-body-sm tabular-nums text-right" style={{ color: 'var(--text-secondary)' }}>{p.views.toLocaleString()}</span>
              <span className="col-span-2 block h-2 rounded-full overflow-hidden" style={{ background: 'var(--bg-surface-sunken)' }} aria-hidden="true">
                <motion.span
                  className="block h-full rounded-full"
                  style={{ width: `${Math.max(shareOfTop(p.views, top.views) * 100, 2)}%`, background: 'var(--accent-secondary)', transformOrigin: 'left center' }}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.7, ease: ease.premium, delay: 0.25 + i * stagger }}
                />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
