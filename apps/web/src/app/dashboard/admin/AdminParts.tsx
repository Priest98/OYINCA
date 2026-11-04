"use client";

import React from 'react';
import { RefreshCw } from 'lucide-react';
import { invalidateApiCache } from '@/lib/api';

/** Small shared pieces for the internal admin pages. No generics: the deployed type check is sensitive to them. */

export type Tone = 'error' | 'warn' | 'ok' | undefined;

const TONE_COLOR: Record<string, string> = {
  error: 'var(--accent-error)',
  warn: 'var(--accent-warning)',
  ok: 'var(--accent-success)',
};

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: Tone }) {
  return (
    <div className="exec-card card-pad min-w-0">
      <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{label}</p>
      <p className="text-h2 mt-1.5 tabular-nums" style={{ color: tone ? TONE_COLOR[tone] : 'var(--text-primary)' }}>{value}</p>
      {sub ? <p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>{sub}</p> : null}
    </div>
  );
}

/** "12 vs 9 last week" with the direction in words, never colour alone. */
export function Versus({ thisWeek, lastWeek, goodWhenUp = true }: { thisWeek: number; lastWeek: number; goodWhenUp?: boolean }) {
  const diff = thisWeek - lastWeek;
  const word = diff === 0 ? 'same as' : diff > 0 ? `up ${diff} on` : `down ${Math.abs(diff)} on`;
  const good = diff === 0 ? null : (diff > 0) === goodWhenUp;
  return (
    <span style={{ color: good === null ? 'var(--text-muted)' : good ? 'var(--accent-success)' : 'var(--accent-warning)' }}>
      {word} last week ({lastWeek})
    </span>
  );
}

export function Section({ title, note, children, action }: { title: string; note?: React.ReactNode; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <h2 className="text-overline" style={{ color: 'var(--text-muted)' }}>{title}</h2>
        {action}
      </div>
      {children}
      {note ? <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{note}</p> : null}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="exec-card card-pad text-body-sm" style={{ color: 'var(--text-secondary)' }}>{children}</div>
  );
}

export function PageHead({ title, sub, right }: { title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between flex-wrap gap-3">
      <div className="min-w-0">
        <h1 className="text-h1" style={{ color: 'var(--text-primary)' }}>{title}</h1>
        {sub ? <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>{sub}</p> : null}
      </div>
      {right}
    </div>
  );
}

export const money = (n: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: n < 10 ? 2 : 0 }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
};

/** AI costs are often fractions of a cent. */
export const usd = (n: number | null | undefined) => {
  if (n === null || n === undefined) return '–';
  if (n === 0) return '$0';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
};

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '–';

export const ago = (iso: string | null | undefined) => {
  if (!iso) return '–';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
};

/** A required-reason confirm form used by every admin change. */
export function ReasonField({ id, value, onChange, placeholder }: { id: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-overline block">Reason (kept in the audit log)</label>
      <textarea
        id={id}
        className="input-field w-full text-body px-3.5 py-3 min-h-[88px]"
        value={value}
        maxLength={500}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/**
 * Reloads a page's data from the server. Clears the 15-second read cache
 * first, so a refresh never shows the figures it already had.
 */
export function RefreshButton({ onRefresh, busy }: { onRefresh: () => void; busy?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => { invalidateApiCache(); onRefresh(); }}
      disabled={busy}
      className="btn-secondary inline-flex items-center gap-2 min-h-[44px] px-4 rounded-[var(--radius-md)] text-caption font-semibold disabled:opacity-60"
    >
      <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
    </button>
  );
}
