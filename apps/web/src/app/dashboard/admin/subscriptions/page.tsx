"use client";

import { errorText } from '@/lib/errors';
import { LoadingStatus, SkeletonListRows } from '@/components/ui/Skeleton';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import RetryPanel from '@/components/ui/RetryPanel';
import Badge from '@/components/ui/Badge';
import { Empty, money, PageHead, RefreshButton, Section, Stat, when } from '../AdminParts';

/**
 * Subscriptions as they are: who pays (a payment provider manages it), who
 * was given a plan, and the payments providers have reported. Nothing here
 * treats a subscription record as proof of payment.
 */

type RevenueClass = 'paid' | 'trial' | 'complimentary' | 'free';
interface Subs {
  generatedAt: string;
  summary: { counts: Record<RevenueClass, number>; pastDue: number; byPlan: Record<string, Record<RevenueClass, number>>; mrrByCurrency: Record<string, number> };
  subscriptions: { organizationId: string; customer: string | null; ownerEmail: string | null; plan: string; status: string; provider: string | null; interval: string; currency: string; class: RevenueClass; endsAt: string | null; cancelAtPeriodEnd: boolean; updatedAt: string }[];
  payments: { provider: string; type: string; processedAt: string; outcome: 'succeeded' | 'failed' }[];
  billingEventsEverReceived: number;
  workspacesWithoutRecord: number;
}
type Plan = {
  tier: string; displayName: string; maxBrands: number; maxSocialAccountsPerBrand: number; maxTeamMembers: number; maxMonthlyPosts: number;
  maxMonthlyAiGenerations: number; maxStorageBytes: number; autopilotLevel: string; analyticsLevel: string; businessBrainLevel: string;
  prices: Record<string, { regularMonthly: number | null; newUserMonthly: number | null }>;
};

const CLASS_LABEL: Record<RevenueClass, string> = { paid: 'Paying', trial: 'Card trial', complimentary: 'Complimentary', free: 'Lapsed / free' };
const CLASS_VARIANT: Record<RevenueClass, 'success' | 'purple' | 'neutral' | 'warning'> = { paid: 'success', trial: 'purple', complimentary: 'neutral', free: 'warning' };
const limit = (n: number) => (n < 0 ? 'Unlimited' : n.toLocaleString());
const gb = (bytes: number) => (bytes < 0 ? 'Unlimited' : `${Math.round(bytes / 1024 ** 3)} GB`);
const PLAN_ROWS: { label: string; value: (p: Plan) => string }[] = [
  { label: 'Charged (USD / month)', value: (p) => { const v = p.prices.USD?.newUserMonthly ?? p.prices.USD?.regularMonthly; return v ? `$${v}` : 'Free'; } },
  { label: 'Regular "was" price (USD / month)', value: (p) => (p.prices.USD?.regularMonthly ? `$${p.prices.USD.regularMonthly}` : '—') },
  { label: 'Posts per month', value: (p) => limit(p.maxMonthlyPosts) },
  { label: 'AI generations per month', value: (p) => limit(p.maxMonthlyAiGenerations) },
  { label: 'Brands', value: (p) => limit(p.maxBrands) },
  { label: 'Accounts per brand', value: (p) => limit(p.maxSocialAccountsPerBrand) },
  { label: 'Team members', value: (p) => limit(p.maxTeamMembers) },
  { label: 'Storage', value: (p) => gb(p.maxStorageBytes) },
  { label: 'AutoPilot', value: (p) => p.autopilotLevel },
  { label: 'Brain', value: (p) => p.businessBrainLevel },
];

export default function SubscriptionsPage() {
  const [data, setData] = useState<Subs | null>(null);
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [plansError, setPlansError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    apiFetch<Subs>('/admin/subscriptions')
      .then(setData)
      .catch((e: unknown) => setError(errorText(e) || "Couldn't load subscriptions."));
    setPlansError(null);
    apiFetch<{ plans: Plan[] }>('/admin/plans').then((d) => setPlans(d.plans)).catch((e: unknown) => { setPlans([]); setPlansError(errorText(e) || 'Plan limits could not be loaded.'); });
  }, [reload]);

  if (error) return <RetryPanel message={error} onRetry={() => setReload((v) => v + 1)} label="Retry subscriptions" />;
  if (!data) return <LoadingStatus label="Loading…" className="p-5"><SkeletonListRows count={5} /></LoadingStatus>;

  const c = data.summary.counts;
  const mrr = Object.entries(data.summary.mrrByCurrency).filter(([, v]) => v > 0);

  return (
    <div className="page-shell space-y-8">
      <PageHead title="Subscriptions" sub="Paying means a payment provider manages the subscription. Complimentary plans were granted and are never counted as revenue." right={<RefreshButton onRefresh={() => setReload((v) => v + 1)} />} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Paying" value={c.paid} sub={data.summary.pastDue ? `${data.summary.pastDue} past due` : undefined} tone={data.summary.pastDue ? 'warn' : undefined} />
        <Stat label="Card trials" value={c.trial} />
        <Stat label="Complimentary" value={c.complimentary} />
        {mrr.length ? (
          mrr.map(([cur, v]) => <Stat key={cur} label={`MRR (${cur})`} value={money(v, cur)} sub="charged price" />)
        ) : (
          <Stat label="MRR" value="None yet" sub="No provider-billed subscriptions" />
        )}
      </div>

      {data.workspacesWithoutRecord > 0 && (
        <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
          {data.workspacesWithoutRecord} workspace{data.workspacesWithoutRecord === 1 ? ' has' : 's have'} no subscription record yet and count{data.workspacesWithoutRecord === 1 ? 's' : ''} as Free ({c.free} Free in total). The record is created the first time {data.workspacesWithoutRecord === 1 ? 'it uses' : 'they use'} a limited feature.
        </p>
      )}

      <Section title="Payments">
        {data.billingEventsEverReceived === 0 ? (
          <Empty>No payment has been recorded yet. Payment history appears here once Stripe or Paystack reports a payment through its webhook.</Empty>
        ) : data.payments.length === 0 ? (
          <Empty>Billing events have been received, but none of them is a payment.</Empty>
        ) : (
          <div className="exec-card card-pad overflow-x-auto">
            <table className="w-full text-body-sm min-w-[420px]">
              <tbody>
                {data.payments.map((p, i) => (
                  <tr key={i} className="border-t first:border-t-0" style={{ borderColor: 'var(--card-border)' }}>
                    <td className="py-1.5 pr-2" style={{ color: 'var(--text-secondary)' }}>{when(p.processedAt)}</td>
                    <td className="py-1.5 pr-2">{p.provider}</td>
                    <td className="py-1.5 pr-2" style={{ color: 'var(--text-muted)' }}>{p.type}</td>
                    <td className="py-1.5 text-right"><Badge variant={p.outcome === 'succeeded' ? 'success' : 'warning'}>{p.outcome === 'succeeded' ? 'Paid' : 'Failed'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={`Plans in use (${data.subscriptions.length})`} note="Change a complimentary plan from the customer's page. Provider-billed plans are changed in Stripe or Paystack.">
        {data.subscriptions.length === 0 ? (
          <Empty>Every customer is on Free.</Empty>
        ) : (
          <div className="space-y-2">
            {data.subscriptions.map((s) => (
              <Link
                key={s.organizationId}
                href={`/dashboard/admin/customers/${s.organizationId}`}
                className="exec-card card-pad flex items-center justify-between gap-3 flex-wrap"
              >
                <div className="min-w-0">
                  <p className="text-body-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{s.customer || 'Unnamed workspace'}</p>
                  <p className="text-caption truncate" style={{ color: 'var(--text-muted)' }}>{s.ownerEmail || '–'}</p>
                </div>
                <div className="flex items-center gap-2 flex-wrap text-caption" style={{ color: 'var(--text-muted)' }}>
                  <Badge variant="purple">{s.plan}</Badge>
                  <Badge variant={CLASS_VARIANT[s.class]}>{CLASS_LABEL[s.class]}</Badge>
                  <span>{s.provider ? `${s.provider} · ${s.interval.toLowerCase()}` : 'no payment'}</span>
                  <span>{s.endsAt ? `${s.class === 'free' ? 'ended' : 'ends'} ${new Date(s.endsAt).toLocaleDateString()}` : 'no end date'}</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </Section>

      <Section title="Plan limits" note="Read only. Limits are what entitlements enforce (plans.config). Prices include changes made on the Pricing page.">
        {!plans ? (
          <SkeletonListRows count={2} />
        ) : plans.length === 0 ? (
          <Empty>{plansError || 'Plan limits are not available.'}</Empty>
        ) : (
          <div className="exec-card card-pad overflow-x-auto">
            <table className="w-full text-body-sm min-w-[640px]">
              <thead>
                <tr className="text-left text-caption" style={{ color: 'var(--text-muted)' }}>
                  <th className="py-1.5 pr-2 font-medium">Limit</th>
                  {plans.map((p) => <th key={p.tier} className="py-1.5 pr-2 font-medium text-right">{p.displayName}</th>)}
                </tr>
              </thead>
              <tbody>
                {PLAN_ROWS.map((row) => (
                  <tr key={row.label} className="border-t" style={{ borderColor: 'var(--card-border)' }}>
                    <td className="py-1.5 pr-2" style={{ color: 'var(--text-secondary)' }}>{row.label}</td>
                    {plans.map((p) => <td key={p.tier} className="py-1.5 pr-2 text-right tabular-nums">{row.value(p)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
