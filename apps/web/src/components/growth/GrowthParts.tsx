'use client';
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Badge from '@/components/ui/Badge';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';

/** Shared pieces for the Growth OS admin pages (Oyinca's own acquisition workspace). */
export const GROWTH_BASE = '/admin/growth-os';

const TABS = [
  { href: '/dashboard/admin/growth', label: 'Command centre' },
  { href: '/dashboard/admin/growth/agents', label: 'Agents' },
  { href: '/dashboard/admin/growth/tasks', label: 'Tasks' },
  { href: '/dashboard/admin/growth/crm', label: 'Prospects' },
  { href: '/dashboard/admin/growth/campaigns', label: 'Campaigns' },
  { href: '/dashboard/admin/growth/studio', label: 'Studio' },
  { href: '/dashboard/admin/growth/approvals', label: 'Approvals' },
  { href: '/dashboard/admin/growth/analytics', label: 'Analytics' },
  { href: '/dashboard/admin/growth/knowledge', label: 'Knowledge' },
  { href: '/dashboard/admin/growth/settings', label: 'Limits' },
];

export function GrowthNav() {
  const path = usePathname();
  return (
    <nav aria-label="Growth OS" className="flex flex-wrap gap-2">
      {TABS.map((t) => {
        const current = path === t.href;
        return (
          <Link key={t.href} href={t.href} aria-current={current ? 'page' : undefined}
            className={`${current ? 'btn-primary' : 'btn-secondary'} px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target`}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export const TASK_LABEL: Record<string, string> = {
  PENDING: 'Queued', RUNNING: 'Running', WAITING_FOR_APPROVAL: 'Needs your approval', NEEDS_INPUT: 'Needs prospects',
  COMPLETED: 'Done', FAILED: 'Failed', CANCELLED: 'Cancelled',
};
export const TIER_LABEL: Record<string, string> = { AUTOMATIC: 'Runs on its own', APPROVAL: 'Needs your approval first', HUMAN_ONLY: 'People only' };

export function TaskBadge({ status }: { status: string }) {
  const variant = status === 'COMPLETED' ? 'success' : status === 'FAILED' || status === 'WAITING_FOR_APPROVAL' || status === 'NEEDS_INPUT' ? 'warning' : 'neutral';
  return <Badge variant={variant}>{TASK_LABEL[status] ?? status}</Badge>;
}

export const AGENT_NAME: Record<string, string> = {
  growth_manager: 'Growth Manager', market_intel: 'Market Intelligence', content_strategy: 'Content Strategy', content_ops: 'Content Operations', lead_gen: 'Lead Generation',
  outreach: 'Outreach', partnership: 'Partnerships', customer_success: 'Customer Success', analytics: 'Growth Analytics', product_intel: 'Product Intelligence',
};

/** Loads one admin route and lets the page reload it after a change. */
export function useGrowth<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setError(null);
    try {
      setData(await apiFetch<T>(`${GROWTH_BASE}${path}`));
    } catch (e) {
      setError(errorText(e) || 'Couldn’t load. Nothing was changed.');
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload };
}

export async function growthSend<T>(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<T> {
  return apiFetch<T>(`${GROWTH_BASE}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

export function Notice({ notice }: { notice: { text: string; tone: 'success' | 'error' } | null }) {
  if (!notice) return null;
  return (
    <p role={notice.tone === 'error' ? 'alert' : 'status'} className="text-body-sm font-semibold m-0" style={{ color: notice.tone === 'error' ? 'var(--accent-error)' : 'var(--accent-success)' }}>
      {notice.text}
    </p>
  );
}

export const when = (d: string | null | undefined) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–');
export const num = (n: number | null | undefined) => (n == null ? '–' : n.toLocaleString('en-US'));

/** A rate from the measured data: null means there was nothing to divide by, shown as "no data", never as 0. */
export const rate = (r: { value: number | null; of: number } | undefined) => (!r || r.value == null ? 'No data yet' : `${r.value}% of ${num(r.of)}`);
