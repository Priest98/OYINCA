"use client";

import { errorText } from '@/lib/errors';
import { LoadingStatus, SkeletonListRows } from '@/components/ui/Skeleton';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, OctagonAlert } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import RetryPanel from '@/components/ui/RetryPanel';
import { Empty, money, PageHead, RefreshButton, Section, Stat, usd, Versus } from './AdminParts';

/**
 * "What is happening inside Oyinca right now?" Every figure is a real query
 * with its definition shown (admin.service.ts getOverview). Revenue counts
 * only subscriptions a payment provider manages; complimentary plans are
 * shown separately and never as money.
 */

type Pair = { thisWeek: number; lastWeek: number };
type RevenueClass = 'paid' | 'trial' | 'complimentary' | 'free';
interface AdminOverview {
  generatedAt: string;
  definitions: { week: string; activeUser: string; mrr: string; aiCost: string };
  users: { total: number; active7d: number; active30d: number; newUsers: Pair; suspended: number; organizations: number };
  revenue: {
    counts: Record<RevenueClass, number>;
    pastDue: number;
    mrrByCurrency: Record<string, number>;
    payments: { succeeded30d: number; failed30d: number; eventsEverReceived: number };
  };
  posts: { created: Pair; published: Pair; failedAttempts: Pair; failedNow: number; failedOlder: number; failedWindowDays: number };
  uploads: { created: Pair; failed7d: number; stuck: number };
  ai: { calls7d: number; failures7d: number; estimatedCostUsd7d: number; unpricedCalls7d: number; trackedSince: string | null; keys: number; keysCoolingDown: number };
  connections: { expired: number };
  switchesOff: { key: string; label: string }[];
  health: { status: 'ok' | 'attention' | 'critical'; reasons: string[] };
}

function HealthBanner({ health }: { health: AdminOverview['health'] }) {
  const ok = health.status === 'ok';
  const critical = health.status === 'critical';
  const color = ok ? 'var(--accent-success)' : critical ? 'var(--accent-error)' : 'var(--accent-warning)';
  const Icon = ok ? CheckCircle2 : critical ? OctagonAlert : AlertTriangle;
  return (
    <div className="exec-card card-pad flex items-start gap-3" style={{ borderColor: `color-mix(in srgb, ${color} 40%, var(--card-border))` }} role="status">
      <Icon className="h-5 w-5 mt-0.5 shrink-0" style={{ color }} aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          {ok ? 'Everything is running normally' : critical ? 'Needs action now' : 'Needs attention'}
        </p>
        {!ok && (
          <ul className="mt-1 space-y-0.5">
            {health.reasons.map((r) => (
              <li key={r} className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>{r}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function AdminOverviewPage() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    setLoading(true);
    setError(null);
    apiFetch<AdminOverview>('/admin/overview')
      .then(setData)
      .catch((e: unknown) => setError(errorText(e) || "Couldn't load the admin overview."))
      .finally(() => setLoading(false));
  }, [retry]);

  if (loading) {
    return <LoadingStatus label="Loading…" className="p-5"><SkeletonListRows count={5} /></LoadingStatus>;
  }
  if (error || !data) {
    return <RetryPanel message={error || 'The admin overview is not available.'} onRetry={() => setRetry((v) => v + 1)} label="Retry overview" />;
  }

  const mrr = Object.entries(data.revenue.mrrByCurrency).filter(([, v]) => v > 0);
  const c = data.revenue.counts;
  const aiFailRate = data.ai.calls7d ? Math.round((data.ai.failures7d / data.ai.calls7d) * 100) : 0;

  return (
    <div className="page-shell space-y-8">
      <PageHead title="Overview" sub={`Updated ${new Date(data.generatedAt).toLocaleString()}. ${data.definitions.week}`} right={<RefreshButton onRefresh={() => setRetry((v) => v + 1)} />} />
      <HealthBanner health={data.health} />

      <Section title="Users" note={`Active: ${data.definitions.activeUser}`}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Registered" value={data.users.total} sub={`${data.users.organizations} workspaces`} />
          <Stat label="Active, 7 days" value={data.users.active7d} sub={`${data.users.active30d} in 30 days`} />
          <Stat label="New this week" value={data.users.newUsers.thisWeek} sub={<Versus {...data.users.newUsers} />} />
          <Stat label="Suspended" value={data.users.suspended} tone={data.users.suspended ? 'warn' : undefined} />
        </div>
      </Section>

      <Section
        title="Revenue"
        note={data.definitions.mrr}
        action={<Link href="/dashboard/admin/subscriptions" className="text-caption font-semibold" style={{ color: 'var(--accent-primary)' }}>Subscriptions</Link>}
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {mrr.length ? (
            mrr.map(([cur, v]) => <Stat key={cur} label={`MRR (${cur})`} value={money(v, cur)} sub="charged price, provider-billed" />)
          ) : (
            <Stat label="MRR" value="None yet" sub="No provider-billed subscriptions" />
          )}
          <Stat label="Paying" value={c.paid} sub={data.revenue.pastDue ? `${data.revenue.pastDue} past due` : `${c.trial} on a card trial`} tone={data.revenue.pastDue ? 'warn' : undefined} />
          <Stat label="Complimentary" value={c.complimentary} sub="Granted plans, no payment" />
          <Stat label="Free" value={c.free} />
        </div>
        {data.revenue.payments.eventsEverReceived === 0 ? (
          <Empty>No payment has been recorded yet. Payments appear here once Stripe or Paystack reports them.</Empty>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Payments, 30 days" value={data.revenue.payments.succeeded30d} sub="as reported by the provider" />
            <Stat label="Failed payments, 30 days" value={data.revenue.payments.failed30d} tone={data.revenue.payments.failed30d ? 'warn' : undefined} />
          </div>
        )}
      </Section>

      <Section
        title="Posts"
        action={<Link href="/dashboard/admin/operations" className="text-caption font-semibold" style={{ color: 'var(--accent-primary)' }}>Operations</Link>}
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Uploads this week" value={data.uploads.created.thisWeek} sub={<Versus {...data.uploads.created} />} />
          <Stat label="Posts prepared" value={data.posts.created.thisWeek} sub={<Versus {...data.posts.created} />} />
          <Stat label="Published" value={data.posts.published.thisWeek} sub={<Versus {...data.posts.published} />} />
          <Stat
            label="Failed publish attempts"
            value={data.posts.failedAttempts.thisWeek}
            sub={<Versus {...data.posts.failedAttempts} goodWhenUp={false} />}
            tone={data.posts.failedAttempts.thisWeek ? 'warn' : undefined}
          />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label={`Posts failed, ${data.posts.failedWindowDays} days`} value={data.posts.failedNow} sub={data.posts.failedOlder ? `${data.posts.failedOlder} older, not listed` : 'listed on Operations'} tone={data.posts.failedNow ? 'warn' : undefined} />
          <Stat label="Uploads failed, 7 days" value={data.uploads.failed7d} tone={data.uploads.failed7d ? 'warn' : undefined} />
          <Stat label="Uploads stuck" value={data.uploads.stuck} sub="processing over 15 min" tone={data.uploads.stuck ? 'error' : undefined} />
          <Stat label="TikTok connections expired" value={data.connections.expired} tone={data.connections.expired ? 'warn' : undefined} />
        </div>
      </Section>

      <Section
        title="AI, last 7 days"
        note={`${data.definitions.aiCost}${data.ai.trackedSince ? ` Tracked since ${new Date(data.ai.trackedSince).toLocaleDateString()}.` : ' Tracking starts with the next AI call.'}`}
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="AI calls" value={data.ai.calls7d} />
          <Stat label="Failed calls" value={data.ai.failures7d} sub={data.ai.calls7d ? `${aiFailRate}% of calls` : undefined} tone={aiFailRate > 20 ? 'warn' : undefined} />
          <Stat label="Estimated cost" value={usd(data.ai.estimatedCostUsd7d)} sub={data.ai.unpricedCalls7d ? `${data.ai.unpricedCalls7d} calls with no known price` : undefined} />
          <Stat label="AI keys" value={`${data.ai.keys - data.ai.keysCoolingDown} of ${data.ai.keys}`} sub="ready now" tone={data.ai.keys && data.ai.keysCoolingDown === data.ai.keys ? 'error' : undefined} />
        </div>
      </Section>

      {data.switchesOff.length > 0 && (
        <Section title="Switched off">
          <Empty>
            {data.switchesOff.map((s) => s.label).join(', ')}.{' '}
            <Link href="/dashboard/admin/controls" style={{ color: 'var(--accent-primary)' }} className="font-semibold">Controls</Link>
          </Empty>
        </Section>
      )}
    </div>
  );
}
