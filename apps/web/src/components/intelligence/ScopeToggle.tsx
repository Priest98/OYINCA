'use client';

import React from 'react';
import { CountUp } from '@/components/ui/CountUp';

export type VideoScope = 'all' | 'before' | 'since';

const OPTIONS: { key: VideoScope; label: string }[] = [
  { key: 'all', label: 'Everything' },
  { key: 'before', label: 'Before Oyinca' },
  { key: 'since', label: 'Since Oyinca' },
];

/** Switch between all videos, those posted before joining Oyinca, and those since. */
export function ScopeToggle({ value, onChange, disabled }: { value: VideoScope; onChange: (s: VideoScope) => void; disabled?: boolean }) {
  return (
    <div className="inline-flex flex-wrap gap-1 p-1 rounded-full" role="radiogroup" aria-label="Which videos" style={{ background: 'var(--bg-surface-sunken)' }}>
      {OPTIONS.map((o) => {
        const on = value === o.key;
        return (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.key)}
            className="min-h-[36px] px-3.5 rounded-full text-caption font-semibold transition-colors"
            style={{ background: on ? 'var(--accent-primary)' : 'transparent', color: on ? 'var(--text-on-accent)' : 'var(--text-secondary)' }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Counts up when seen; big numbers stay abbreviated and static. */
const Stat = ({ value }: { value: number }) => (value < 10_000 ? <CountUp value={value} group /> : <>{fmt(value)}</>);
const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n)));

export type Comparison = {
  before: { videos: number; medianViews: number; engagementRate: number };
  since: { videos: number; medianViews: number; engagementRate: number };
  change: number | null;
};

/** Typical views before vs since Oyinca, with the change when both sides have 3+ videos. */
export function BeforeSinceCard({ c, title = 'Before and since Oyinca' }: { c: Comparison; title?: string }) {
  const up = c.change !== null && c.change >= 0;
  return (
    <section className="exec-card card-pad">
      <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>{title}</h3>
      <div className="mt-3 grid grid-cols-3 gap-3">
        <div>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Before · {c.before.videos} videos</p>
          <p className="text-h2 mt-1 tabular-nums" style={{ color: 'var(--text-primary)' }}>{c.before.videos ? <Stat value={c.before.medianViews} /> : '–'}</p>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>typical views</p>
        </div>
        <div>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Since · {c.since.videos} videos</p>
          <p className="text-h2 mt-1 tabular-nums" style={{ color: 'var(--text-primary)' }}>{c.since.videos ? <Stat value={c.since.medianViews} /> : '–'}</p>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>typical views</p>
        </div>
        <div>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Change</p>
          <p className="text-h2 mt-1 tabular-nums" style={{ color: c.change === null ? 'var(--text-muted)' : up ? 'var(--accent-success)' : 'var(--accent-error)' }}>
            {c.change === null ? '–' : <CountUp value={Math.round(Math.abs(c.change) * 100)} prefix={up ? '+' : '−'} suffix="%" />}
          </p>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{c.change === null ? 'Needs 3+ videos on each side' : 'in typical views'}</p>
        </div>
      </div>
    </section>
  );
}
