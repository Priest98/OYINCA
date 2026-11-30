import React from 'react';

/**
 * Small, dependency-free charts in the app's theme tokens (light and dark).
 * Every chart carries its numbers as text too, so nothing depends on colour
 * or on seeing the bars.
 */

export type Datum = { label: string; value: number; note?: string; tone?: 'good' | 'bad' | 'neutral' };

const TONE: Record<NonNullable<Datum['tone']>, string> = {
  good: 'var(--accent-success)',
  bad: 'var(--accent-error)',
  neutral: 'var(--accent-secondary)',
};

/** Horizontal bars: label, bar, value. Good for categories and share-of-total. */
export function BarList({ data, format = (v) => String(v), showShare = false, empty = 'No answers yet.' }: {
  data: Datum[];
  format?: (v: number) => string;
  showShare?: boolean;
  empty?: string;
}) {
  if (!data.length) return <p className="text-body-sm" style={{ color: 'var(--text-muted)' }}>{empty}</p>;
  const max = Math.max(...data.map((d) => d.value), 1);
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  return (
    <ul className="space-y-2.5" role="list">
      {data.map((d, index) => (
        <li key={d.label} className="grid items-center gap-x-3 gap-y-1" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
          <span className="text-body-sm truncate" style={{ color: 'var(--text-primary)' }} title={d.label}>{d.label}</span>
          <span className="text-body-sm tabular-nums text-right" style={{ color: 'var(--text-secondary)' }}>
            {format(d.value)}{showShare ? ` · ${Math.round((d.value / total) * 100)}%` : ''}{d.note ? ` · ${d.note}` : ''}
          </span>
          <span className="col-span-2 block h-2 rounded-full overflow-hidden" style={{ background: 'var(--bg-surface-sunken)' }} aria-hidden="true">
            <span
              className="block h-full rounded-full oy-bar-fill"
              style={{ width: `${Math.max((d.value / max) * 100, d.value > 0 ? 2 : 0)}%`, background: TONE[d.tone ?? 'neutral'], animationDelay: `${index * 50}ms` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Vertical columns for a series over time (days, months). */
export function ColumnChart({ data, height = 120, format = (v) => String(v), label, showTotal = true }: {
  data: Datum[];
  height?: number;
  format?: (v: number) => string;
  label: string;
  /** Off for series where a sum means nothing (medians, rates). */
  showTotal?: boolean;
}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <figure className="m-0">
      <div className={`flex items-end gap-[3px] ${data.length <= 6 ? 'justify-center' : ''}`} style={{ height }} role="img" aria-label={`${label}: ${data.map((d) => `${d.label} ${format(d.value)}`).join(', ')}`}>
        {data.map((d, index) => (
          <div key={d.label} className="flex-1 min-w-0 h-full flex flex-col justify-end" style={data.length <= 6 ? { maxWidth: 96 } : undefined} title={`${d.label}: ${format(d.value)}`}>
            <div
              className="w-full rounded-t-[3px] oy-col-rise"
              style={{ height: `${(d.value / max) * 100}%`, minHeight: d.value > 0 ? 3 : 1, background: d.value > 0 ? TONE[d.tone ?? 'neutral'] : 'var(--bg-surface-sunken)', animationDelay: `${index * 40}ms` }}
            />
          </div>
        ))}
      </div>
      <figcaption className="mt-2 flex justify-between text-caption" style={{ color: 'var(--text-muted)' }}>
        <span>{data[0]?.label}</span>
        <span>{showTotal && total ? `Total ${format(total)}` : ''}</span>
        <span>{data[data.length - 1]?.label}</span>
      </figcaption>
    </figure>
  );
}

/** A card frame for one chart. */
export function ChartCard({ title, subtitle, children, className = '' }: { title: string; subtitle?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`exec-card card-pad ${className}`}>
      <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>{title}</h3>
      {subtitle && <p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>{subtitle}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
