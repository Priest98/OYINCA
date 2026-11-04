"use client";

import { errorText } from '@/lib/errors';
import { LoadingStatus, SkeletonListRows } from '@/components/ui/Skeleton';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import Badge from '@/components/ui/Badge';
import RetryPanel from '@/components/ui/RetryPanel';
import { RefreshButton } from '../AdminParts';

interface CustomerRow {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  owner: { id: string; email: string; fullName: string | null } | null;
  brandCount: number;
  memberCount: number;
  plan: 'FREE' | 'PRO' | 'CREATOR' | 'AGENCY';
  subscriptionStatus: string | null;
  currency: string | null;
}

interface CustomersResponse {
  total: number;
  page: number;
  limit: number;
  customers: CustomerRow[];
}

const PLAN_VARIANT: Record<string, 'neutral' | 'purple' | 'success'> = {
  FREE: 'neutral',
  PRO: 'purple',
  CREATOR: 'purple',
  AGENCY: 'success',
};

export default function CustomersPage() {
  const [data, setData] = useState<CustomersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [plan, setPlan] = useState('');
  const [status, setStatus] = useState('');
  const [retry, setRetry] = useState(0);

  // Wait until typing pauses, so each keystroke isn't its own request.
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    // Only the latest request may update the list: a slower response for an
    // earlier search must not replace newer results.
    let active = true;
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ page: String(page), limit: '25', ...(query ? { search: query } : {}), ...(plan ? { plan } : {}), ...(status ? { status } : {}) });
    apiFetch<CustomersResponse>(`/admin/customers?${qs.toString()}`)
      .then((d) => { if (active) setData(d); })
      .catch((e: unknown) => { if (active) setError(errorText(e) || "Couldn't load customers."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, query, plan, status, retry]);

  return (
    <div className="page-shell space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
        <h1 className="text-h1" style={{ color: 'var(--text-primary)' }}>Customers</h1>
        <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>Every organization on the platform.</p>
      </div>
        <RefreshButton onRefresh={() => setRetry((v) => v + 1)} />
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          aria-label="Search customers"
          type="search"
          placeholder="Search by email, name or workspace…"
          value={search}
          maxLength={100}
          onChange={(e) => {
            setPage(1);
            setSearch(e.target.value);
          }}
          className="w-full max-w-sm rounded-[var(--radius-md)] border px-3 py-2 text-body-sm"
          style={{ borderColor: 'var(--glass-card-border)', backgroundColor: 'var(--glass-card-bg)', color: 'var(--text-primary)' }}
        />
        <select aria-label="Filter by plan" value={plan} onChange={(e) => { setPage(1); setPlan(e.target.value); }} className="rounded-[var(--radius-md)] border px-3 py-2 text-body-sm" style={{ borderColor: 'var(--glass-card-border)', backgroundColor: 'var(--glass-card-bg)', color: 'var(--text-primary)' }}>
          <option value="">All plans</option>
          <option value="FREE">Free</option>
          <option value="PRO">Pro</option>
          <option value="CREATOR">Creator</option>
          <option value="AGENCY">Agency</option>
        </select>
        <select aria-label="Filter by subscription status" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} className="rounded-[var(--radius-md)] border px-3 py-2 text-body-sm" style={{ borderColor: 'var(--glass-card-border)', backgroundColor: 'var(--glass-card-bg)', color: 'var(--text-primary)' }}>
          <option value="">Any status</option>
          <option value="ACTIVE">Active</option>
          <option value="TRIALING">Trial / time-limited</option>
          <option value="PAST_DUE">Past due</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="EXPIRED">Expired</option>
        </select>
      </div>
      {data && !loading && <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{data.total} customer{data.total === 1 ? '' : 's'}</p>}

      {loading ? (
        <LoadingStatus label="Loading…" className="p-5"><SkeletonListRows count={5} /></LoadingStatus>
      ) : error || !data ? (
        <RetryPanel message={error || 'Customers are not available.'} onRetry={() => setRetry((value) => value + 1)} label="Retry customers" />
      ) : data.customers.length === 0 ? (
        <div className="exec-card card-pad text-center text-body-sm" style={{ color: 'var(--text-secondary)' }}>
          No customers match.
        </div>
      ) : (
        <div className="space-y-2">
          {data.customers.map((c) => (
            <Link
              key={c.id}
              href={`/dashboard/admin/customers/${c.id}`}
              className="exec-card exec-card-interactive card-pad flex items-center justify-between gap-3 flex-wrap"
            >
              <div>
                <p className="text-body font-semibold" style={{ color: 'var(--text-primary)' }}>{c.name}</p>
                <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                  {c.owner?.email || 'No owner on record'} · {c.brandCount} brand{c.brandCount === 1 ? '' : 's'} · {c.memberCount} member{c.memberCount === 1 ? '' : 's'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={PLAN_VARIANT[c.plan] || 'neutral'}>{c.plan}</Badge>
                {c.subscriptionStatus && c.subscriptionStatus !== 'ACTIVE' && (
                  <Badge variant="warning">{c.subscriptionStatus}</Badge>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}

      {data && data.total > data.limit && (
        <div className="flex items-center justify-between">
          <button
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="text-caption font-semibold disabled:opacity-40"
            style={{ color: 'var(--text-secondary)' }}
          >
            Previous
          </button>
          <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
            Page {data.page} of {Math.ceil(data.total / data.limit)}
          </span>
          <button
            disabled={page >= Math.ceil(data.total / data.limit)}
            onClick={() => setPage((p) => p + 1)}
            className="text-caption font-semibold disabled:opacity-40"
            style={{ color: 'var(--text-secondary)' }}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
