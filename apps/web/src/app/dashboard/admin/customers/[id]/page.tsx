"use client";

import { errorText } from '@/lib/errors';
import { LoadingStatus, SkeletonListRows } from '@/components/ui/Skeleton';
import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import Badge from '@/components/ui/Badge';
import RetryPanel from '@/components/ui/RetryPanel';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { ReasonField } from '../../AdminParts';

interface CustomerDetail {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  held?: { waiting: number; late: number };
  owner: { id: string; email: string; fullName: string | null; lastLogin: string | null; createdAt: string; suspendedAt?: string | null; suspendedReason?: string | null } | null;
  subscription: {
    plan: 'FREE' | 'PRO' | 'CREATOR' | 'AGENCY';
    status: string;
    provider?: string | null;
    currency: string;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  brands: { id: string; name: string; industry: string | null; timezone: string; createdAt: string }[];
  members: {
    id: string;
    userId: string;
    role: string;
    createdAt: string;
    user: { id: string; email: string; fullName: string | null; lastLogin: string | null };
  }[];
  activity: {
    failedPostsAllTime: number;
    publishedLast7d: number;
    publishedLast30d?: number;
    publishedAllTime?: number;
    expiredConnections: number;
    lastActivityAt: string | null;
  };
}

type CustomerPost = {
  id: string; brand: string; caption: string; status: string; postType: string; platform: string | null;
  scheduledAt: string | null; publishedAt: string | null; createdAt: string;
  stats: { views: number; likes: number; comments: number; shares: number; syncedAt: string } | null;
};
type PostPage = { items: CustomerPost[]; total: number; page: number; limit: number };

const RANGES = [
  { key: '7', label: '7 days' },
  { key: '30', label: '30 days' },
  { key: '90', label: '90 days' },
  { key: 'all', label: 'All time' },
] as const;
const STATUSES = [
  { key: '', label: 'All' },
  { key: 'PUBLISHED', label: 'Published' },
  { key: 'SCHEDULED', label: 'Scheduled' },
  { key: 'NEEDS_APPROVAL', label: 'Needs approval' },
  { key: 'FAILED', label: 'Failed' },
] as const;
const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'neutral' | 'purple'> = { PUBLISHED: 'success', FAILED: 'warning', SCHEDULED: 'purple' };
const compact = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

function Chips({ options, value, onChange, label }: { options: readonly { key: string; label: string }[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.key || 'all'}
          type="button"
          role="radio"
          aria-checked={value === o.key}
          onClick={() => onChange(o.key)}
          className="min-h-[36px] px-3 rounded-full text-caption font-semibold border"
          style={{
            borderColor: value === o.key ? 'var(--accent-primary)' : 'var(--card-border)',
            background: value === o.key ? 'var(--accent-primary)' : 'transparent',
            color: value === o.key ? 'var(--text-on-accent)' : 'var(--text-secondary)',
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

type ActionKind = 'plan' | 'suspend' | 'reactivate';
const PLAN_OPTIONS = ['FREE', 'PRO', 'CREATOR', 'AGENCY'] as const;

/**
 * Change a complimentary plan, suspend or reactivate. Every action needs a
 * reason and is audited on the server; a provider-billed plan is refused
 * there too, so this panel only explains it.
 */
function AccountActions({ data, onDone }: { data: CustomerDetail; onDone: () => void }) {
  const [kind, setKind] = useState<ActionKind | null>(null);
  const [plan, setPlan] = useState<string>(data.subscription?.plan || 'FREE');
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [minDate] = useState(() => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
  const suspended = !!data.owner?.suspendedAt;
  const billed = !!data.subscription?.provider;
  const otherMembers = data.members.filter((m) => m.userId !== data.owner?.id);

  const open = (k: ActionKind) => { setKind(k); setReason(''); setErr(null); setPlan(data.subscription?.plan || 'FREE'); setUntil(''); };
  const submit = async () => {
    if (!kind) return;
    setSaving(true);
    setErr(null);
    try {
      const body = kind === 'plan' ? { plan, until: plan === 'FREE' || !until ? undefined : new Date(`${until}T23:59:59`).toISOString(), reason } : { reason };
      await apiFetch(`/admin/customers/${data.id}/${kind}`, { method: 'POST', body: JSON.stringify(body) });
      setKind(null);
      onDone();
    } catch (e: unknown) {
      setErr(errorText(e) || 'That change did not go through.');
    } finally {
      setSaving(false);
    }
  };
  const title = kind === 'plan' ? 'Change plan' : kind === 'suspend' ? 'Suspend this account?' : kind === 'reactivate' ? 'Reactivate this account?' : undefined;

  return (
    <div className="exec-card card-pad space-y-3">
      <h2 className="text-overline" style={{ color: 'var(--text-muted)' }}>Account actions</h2>
      {suspended && (
        <p className="text-body-sm" role="status" style={{ color: 'var(--accent-warning)' }}>
          Suspended {new Date(data.owner!.suspendedAt!).toLocaleString()}{data.owner?.suspendedReason ? `: ${data.owner.suspendedReason}` : ''}. The owner can&rsquo;t sign in and nothing from this workspace is posted{data.held?.waiting ? ` (${data.held.waiting} scheduled post${data.held.waiting === 1 ? '' : 's'} waiting)` : ''}.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={billed} onClick={() => open('plan')}>Change plan</Button>
        {suspended ? (
          <Button size="sm" variant="primary" onClick={() => open('reactivate')}>Reactivate</Button>
        ) : (
          <Button size="sm" variant="danger" onClick={() => open('suspend')}>Suspend</Button>
        )}
      </div>
      {billed && (
        <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
          This plan is billed through {data.subscription?.provider}. Change it there so billing and access stay in step.
        </p>
      )}

      <Modal open={!!kind} onClose={() => setKind(null)} title={title}>
        <div className="space-y-4">
          {kind === 'plan' && (
            <>
              <div className="space-y-1.5">
                <span className="text-overline block">Plan</span>
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Plan">
                  {PLAN_OPTIONS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      role="radio"
                      aria-checked={plan === p}
                      onClick={() => setPlan(p)}
                      className="min-h-[44px] px-4 rounded-full text-caption font-semibold border"
                      style={{
                        borderColor: plan === p ? 'var(--accent-primary)' : 'var(--card-border)',
                        background: plan === p ? 'var(--accent-primary)' : 'transparent',
                        color: plan === p ? 'var(--text-on-accent)' : 'var(--text-secondary)',
                      }}
                    >
                      {p === 'FREE' ? 'Free' : p.charAt(0) + p.slice(1).toLowerCase()}
                    </button>
                  ))}
                </div>
              </div>
              {plan !== 'FREE' && (
                <div className="space-y-1.5">
                  <label htmlFor="plan-until" className="text-overline block">Ends on (optional)</label>
                  <input id="plan-until" type="date" min={minDate} value={until} onChange={(e) => setUntil(e.target.value)} className="input-field w-full text-body px-3.5 py-3" />
                  <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Complimentary, no payment taken. With an end date it returns to Free on its own.</p>
                </div>
              )}
            </>
          )}
          {kind === 'suspend' && (
            <div className="space-y-2 text-body-sm" style={{ color: 'var(--text-secondary)' }}>
              <p>{data.owner?.email} is signed out everywhere and can&rsquo;t sign in. Nothing from this workspace is posted: scheduled posts wait, and Publish Now is refused for every member. Nothing is deleted.</p>
              {otherMembers.length > 0 && (
                <p>
                  {otherMembers.length} other member{otherMembers.length === 1 ? '' : 's'} ({otherMembers.slice(0, 3).map((m) => m.user.email).join(', ')}{otherMembers.length > 3 ? '…' : ''}) can still sign in, because they may belong to other workspaces too, but can&rsquo;t post from this one.
                </p>
              )}
            </div>
          )}
          {kind === 'reactivate' && (
            <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
              They can sign in again. Held posts that are still on time go out as scheduled.
              {data.held?.late ? ` ${data.held.late} post${data.held.late === 1 ? ' is' : 's are'} more than an hour late and will go back to their approval queue, so they choose when ${data.held.late === 1 ? 'it posts' : 'they post'}.` : ''}
            </p>
          )}
          <ReasonField id="action-reason" value={reason} onChange={setReason} />
          {err && <p className="text-body-sm" role="alert" style={{ color: 'var(--accent-error)' }}>{err}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setKind(null)}>Cancel</Button>
            <Button variant={kind === 'suspend' ? 'danger' : 'primary'} loading={saving} disabled={reason.trim().length < 5} onClick={submit}>
              {kind === 'plan' ? 'Save plan' : kind === 'suspend' ? 'Suspend' : 'Reactivate'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/** Every post this customer has, filtered by age and status. */
function CustomerPosts({ id }: { id: string }) {
  const [range, setRange] = useState<string>('all');
  const [status, setStatus] = useState<string>('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PostPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const q = new URLSearchParams({ page: String(page), limit: '50' });
    if (range !== 'all') q.set('days', range);
    if (status) q.set('status', status);
    apiFetch<PostPage>(`/admin/customers/${id}/posts?${q.toString()}`)
      .then((d) => { if (active) { setData(d); setError(null); } })
      .catch((e: unknown) => { if (active) setError(errorText(e) || "Couldn't load posts."); });
    return () => { active = false; };
  }, [id, range, status, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const when = (p: CustomerPost) => {
    const d = p.publishedAt || p.scheduledAt || p.createdAt;
    return new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-overline" style={{ color: 'var(--text-muted)' }}>Posts{data ? ` (${data.total})` : ''}</h2>
        <Chips label="Time range" options={RANGES} value={range} onChange={(v) => { setRange(v); setPage(1); }} />
      </div>
      <Chips label="Status" options={STATUSES} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
      {error ? (
        <p className="text-body-sm" style={{ color: 'var(--accent-warning)' }}>{error}</p>
      ) : !data ? (
        <SkeletonListRows count={3} />
      ) : data.items.length === 0 ? (
        <p className="text-body-sm" style={{ color: 'var(--text-muted)' }}>No posts in this range.</p>
      ) : (
        <div className="exec-card card-pad overflow-x-auto">
          <table className="w-full text-body-sm min-w-[720px]">
            <thead>
              <tr className="text-left text-caption" style={{ color: 'var(--text-muted)' }}>
                <th className="py-2 pr-2 font-medium">Date</th>
                <th className="py-2 pr-2 font-medium">Post</th>
                <th className="py-2 pr-2 font-medium">Status</th>
                <th className="py-2 pr-2 font-medium text-right">Views</th>
                <th className="py-2 pr-2 font-medium text-right">Likes</th>
                <th className="py-2 pr-2 font-medium text-right">Comments</th>
                <th className="py-2 font-medium text-right">Shares</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id} className="border-t align-top" style={{ borderColor: 'var(--card-border)' }}>
                  <td className="py-2 pr-2 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>{when(p)}</td>
                  <td className="py-2 pr-2 max-w-[340px]">
                    <span className="line-clamp-2" style={{ color: 'var(--text-primary)' }} title={p.caption}>{p.caption || '(no caption)'}</span>
                    <span className="text-caption" style={{ color: 'var(--text-muted)' }}>{[p.platform, p.postType === 'CAROUSEL' ? 'Carousel' : null, p.brand].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="py-2 pr-2"><Badge variant={STATUS_VARIANT[p.status] ?? 'neutral'}>{p.status.replace('_', ' ')}</Badge></td>
                  <td className="py-2 pr-2 text-right tabular-nums font-semibold" style={{ color: 'var(--text-primary)' }}>{p.stats ? compact(p.stats.views) : '–'}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{p.stats ? compact(p.stats.likes) : '–'}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{p.stats ? compact(p.stats.comments) : '–'}</td>
                  <td className="py-2 text-right tabular-nums">{p.stats ? compact(p.stats.shares) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && (
            <div className="mt-3 flex items-center justify-end gap-2 text-caption">
              <button type="button" className="btn-secondary min-h-[36px] px-3 rounded-[var(--radius-md)]" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
              <span style={{ color: 'var(--text-muted)' }}>Page {page} of {pages}</span>
              <button type="button" className="btn-secondary min-h-[36px] px-3 rounded-[var(--radius-md)]" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function CustomerDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const [data, setData] = useState<CustomerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    setError(null);
    apiFetch<CustomerDetail>(`/admin/customers/${id}`)
      .then(setData)
      .catch((e: unknown) => setError(errorText(e) || "Couldn't load this customer."))
      .finally(() => setLoading(false));
  }, [id, retry]);

  if (loading) {
    return <LoadingStatus label="Loading…" className="p-5"><SkeletonListRows count={5} /></LoadingStatus>;
  }

  if (error || !data) {
    return (
      <RetryPanel message={error || 'This customer is not available.'} onRetry={() => setRetry((value) => value + 1)} label="Retry customer" />
    );
  }

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-h1" style={{ color: 'var(--text-primary)' }}>{data.name}</h1>
        <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          {data.slug} · created {new Date(data.createdAt).toLocaleDateString()}
        </p>
      </div>

      <div className="exec-card card-pad space-y-2">
        <h2 className="text-overline" style={{ color: 'var(--text-muted)' }}>Subscription</h2>
        {data.subscription ? (
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant={data.subscription.plan === 'FREE' ? 'neutral' : data.subscription.plan === 'AGENCY' ? 'success' : 'purple'}>
              {data.subscription.plan}
            </Badge>
            <Badge variant={data.subscription.status === 'ACTIVE' ? 'success' : 'warning'}>{data.subscription.status}</Badge>
            <span className="text-caption" style={{ color: 'var(--text-muted)' }}>{data.subscription.provider ? `${data.subscription.provider} · ${data.subscription.currency}` : data.subscription.plan === 'FREE' ? 'No payment' : 'Complimentary, no payment'}</span>
            {data.subscription.currentPeriodEnd && (
              <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                {data.subscription.provider ? 'renews' : 'ends'} {new Date(data.subscription.currentPeriodEnd).toLocaleDateString()}
              </span>
            )}
            {data.subscription.cancelAtPeriodEnd && <Badge variant="warning">Cancels at period end</Badge>}
          </div>
        ) : (
          <p className="text-body-sm" style={{ color: 'var(--text-muted)' }}>Data unavailable.</p>
        )}
      </div>

      <div className="exec-card card-pad space-y-2">
        <h2 className="text-overline" style={{ color: 'var(--text-muted)' }}>Owner</h2>
        {data.owner ? (
          <div>
            <p className="text-body-sm" style={{ color: 'var(--text-primary)' }}>{data.owner.fullName || data.owner.email}</p>
            <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
              {data.owner.email} · last login {data.owner.lastLogin ? new Date(data.owner.lastLogin).toLocaleString() : 'never'}
            </p>
          </div>
        ) : (
          <p className="text-body-sm" style={{ color: 'var(--text-muted)' }}>Data unavailable.</p>
        )}
      </div>

      <AccountActions data={data} onDone={() => setRetry((value) => value + 1)} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="exec-card card-pad">
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Failed posts (all-time)</p>
          <p className="text-h1 mt-2" style={{ color: data.activity.failedPostsAllTime > 0 ? 'var(--accent-warning)' : 'var(--text-primary)' }}>
            {data.activity.failedPostsAllTime}
          </p>
        </div>
        <div className="exec-card card-pad">
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Published</p>
          <p className="text-h1 mt-2" style={{ color: 'var(--text-primary)' }}>{data.activity.publishedAllTime ?? data.activity.publishedLast7d}</p>
          <p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>
            {data.activity.publishedLast7d} in 7 days · {data.activity.publishedLast30d ?? '–'} in 30 days
          </p>
        </div>
        <div className="exec-card card-pad">
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Expired connections</p>
          <p className="text-h1 mt-2" style={{ color: data.activity.expiredConnections > 0 ? 'var(--accent-warning)' : 'var(--text-primary)' }}>
            {data.activity.expiredConnections}
          </p>
        </div>
        <div className="exec-card card-pad">
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Last activity</p>
          <p className="text-body-sm mt-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
            {data.activity.lastActivityAt ? new Date(data.activity.lastActivityAt).toLocaleString() : 'No activity yet'}
          </p>
        </div>
      </div>

      <CustomerPosts id={data.id} />

      <div className="space-y-3">
        <h2 className="text-overline" style={{ color: 'var(--text-muted)' }}>Brands ({data.brands.length})</h2>
        {data.brands.length === 0 ? (
          <p className="text-body-sm" style={{ color: 'var(--text-muted)' }}>No brands yet.</p>
        ) : (
          <div className="space-y-2">
            {data.brands.map((b) => (
              <div key={b.id} className="exec-card card-pad flex items-center justify-between">
                <p className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{b.name}</p>
                <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{b.industry || 'No industry set'} · {b.timezone}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-overline" style={{ color: 'var(--text-muted)' }}>Members ({data.members.length})</h2>
        {data.members.length === 0 ? (
          <p className="text-body-sm" style={{ color: 'var(--text-muted)' }}>No members yet.</p>
        ) : (
          <div className="space-y-2">
            {data.members.map((m) => (
              <div key={m.id} className="exec-card card-pad flex items-center justify-between flex-wrap gap-1">
                <p className="text-body-sm" style={{ color: 'var(--text-primary)' }}>{m.user.fullName || m.user.email}</p>
                <div className="flex items-center gap-2">
                  <Badge variant="neutral">{m.role}</Badge>
                  <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                    {m.user.lastLogin ? `last seen ${new Date(m.user.lastLogin).toLocaleDateString()}` : 'never logged in'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
