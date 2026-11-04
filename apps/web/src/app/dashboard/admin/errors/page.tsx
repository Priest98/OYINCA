"use client";

import { errorText } from '@/lib/errors';
import { RefreshButton } from '../AdminParts';
import { LoadingStatus, SkeletonListRows } from '@/components/ui/Skeleton';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import Badge from '@/components/ui/Badge';
import RetryPanel from '@/components/ui/RetryPanel';

interface ErrorGroupRow {
  id: string;
  title: string;
  service: string | null;
  severity: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';
  occurrenceCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  resolved: boolean;
  status: 'OPEN' | 'INVESTIGATING' | 'IDENTIFIED' | 'FIX_IN_PROGRESS' | 'RESOLVED' | 'IGNORED';
  subsystem: string | null;
  source: 'EXCEPTION' | 'HEALTH_CHECK';
}

interface ErrorsResponse {
  total: number;
  page: number;
  limit: number;
  groups: ErrorGroupRow[];
}

const SEVERITY_VARIANT: Record<string, 'neutral' | 'warning' | 'success'> = {
  DEBUG: 'neutral',
  INFO: 'neutral',
  WARN: 'warning',
  ERROR: 'warning',
  FATAL: 'warning',
};

export default function ErrorsPage() {
  const [data, setData] = useState<ErrorsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [showResolved, setShowResolved] = useState(false);
  const [subsystem, setSubsystem] = useState('');
  const [source, setSource] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ page: String(page), limit: '25', resolved: String(showResolved) });
    if (subsystem) qs.set('subsystem', subsystem);
    if (source) qs.set('source', source);
    let active = true;
    apiFetch<ErrorsResponse>(`/admin/errors?${qs.toString()}`)
      .then((d) => { if (active) setData(d); })
      .catch((e: unknown) => { if (active) setError(errorText(e) || "Couldn't load errors."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, showResolved, subsystem, source, retry]);

  return (
    <div className="page-shell space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-h1" style={{ color: 'var(--text-primary)' }}>Incidents & errors</h1>
          <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            Deduplicated exceptions and proactive Health Engine incidents, in one list.
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <RefreshButton onRefresh={() => setRetry((v) => v + 1)} />
          <select
            aria-label="Filter by source"
            value={source}
            onChange={(e) => { setPage(1); setSource(e.target.value); }}
            className="text-caption px-2 py-1.5 rounded-[var(--radius-md)] border bg-transparent"
            style={{ borderColor: 'var(--glass-card-border)', color: 'var(--text-primary)' }}
          >
            <option value="">All sources</option>
            <option value="EXCEPTION">Exceptions</option>
            <option value="HEALTH_CHECK">Health checks</option>
          </select>
          <select
            aria-label="Filter by subsystem"
            value={subsystem}
            onChange={(e) => { setPage(1); setSubsystem(e.target.value); }}
            className="text-caption px-2 py-1.5 rounded-[var(--radius-md)] border bg-transparent"
            style={{ borderColor: 'var(--glass-card-border)', color: 'var(--text-primary)' }}
          >
            <option value="">All subsystems</option>
            <option value="database">Database</option>
            <option value="ai">AI</option>
            <option value="instagram">Instagram</option>
            <option value="tiktok">TikTok</option>
            <option value="scheduler">Scheduler</option>
            <option value="autopilot">AutoPilot</option>
          </select>
          <label className="flex items-center gap-2 text-caption" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={showResolved}
              onChange={(e) => {
                setPage(1);
                setShowResolved(e.target.checked);
              }}
            />
            Show resolved
          </label>
        </div>
      </div>

      {loading ? (
        <LoadingStatus label="Loading…" className="p-5"><SkeletonListRows count={5} /></LoadingStatus>
      ) : error || !data ? (
        <RetryPanel message={error || 'Incidents are not available.'} onRetry={() => setRetry((value) => value + 1)} label="Retry incidents" />
      ) : data.groups.length === 0 ? (
        <div className="exec-card card-pad text-center text-body-sm" style={{ color: 'var(--text-secondary)' }}>
          {showResolved ? 'No resolved errors.' : 'No unresolved errors.'}
        </div>
      ) : (
        <div className="space-y-2">
          {data.groups.map((g) => (
            <Link
              key={g.id}
              href={`/dashboard/admin/errors/${g.id}`}
              className="exec-card exec-card-interactive card-pad flex items-center justify-between gap-3 flex-wrap"
            >
              <div className="min-w-0">
                <p className="text-body-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{g.title}</p>
                <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                  {g.subsystem || g.service || 'unknown'} · {g.source === 'HEALTH_CHECK' ? 'health check' : 'exception'} · last seen {new Date(g.lastSeenAt).toLocaleString()}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Badge variant={SEVERITY_VARIANT[g.severity] || 'neutral'}>{g.severity}</Badge>
                <span className="text-caption font-bold" style={{ color: 'var(--text-primary)' }}>×{g.occurrenceCount}</span>
                {g.status === 'IGNORED' ? <Badge variant="neutral">Ignored</Badge> : g.resolved && <Badge variant="success">Resolved</Badge>}
              </div>
            </Link>
          ))}
        </div>
      )}

      {data && data.total > data.limit && (
        <div className="flex items-center justify-between">
          <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="text-caption font-semibold disabled:opacity-40" style={{ color: 'var(--text-secondary)' }}>
            Previous
          </button>
          <span className="text-caption" style={{ color: 'var(--text-muted)' }}>Page {data.page} of {Math.ceil(data.total / data.limit)}</span>
          <button disabled={page >= Math.ceil(data.total / data.limit)} onClick={() => setPage((p) => p + 1)} className="text-caption font-semibold disabled:opacity-40" style={{ color: 'var(--text-secondary)' }}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}
