'use client';
import React, { useState } from 'react';
import Link from 'next/link';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import { Stat } from '../../AdminParts';
import { GrowthNav, Notice, growthSend, useGrowth, num, rate } from '@/components/growth/GrowthParts';
import { errorText } from '@/lib/errors';

/** Measured numbers from Oyinca's own tables. Estimates and gaps are labelled; nothing here comes from a model. */
type Pct = { value: number | null; of: number };
type Metrics = {
  asOf: string;
  measured: { websiteSessions30d: number; earlyAccessSignups: number; registeredUsers: number; registered7d: number; registered30d: number; accounts: number; tiktokConnected: number; contentSubmitted: number; activated: number; repeatPublishers: number; payingCustomers: number; trialing: number; pastDue: number; medianHoursToFirstPublication: number | null };
  rates: Record<'registrationToConnection' | 'connectionToActivation' | 'activation' | 'repeatPublishing' | 'stillPublishing7d' | 'stillPublishing30d' | 'freeToPaid', Pct>;
  estimated: { monthlyRecurringRevenue: Record<string, { low: number; high: number }>; mrrBasis: string; unpricedSubscriptions: number };
  notAvailable: string[];
};
type History = { day: string; measured?: { registeredUsers: number; activated: number; payingCustomers: number; tiktokConnected: number } }[];

const RATE_ROWS: [keyof Metrics['rates'], string][] = [
  ['registrationToConnection', 'Accounts that connected TikTok'], ['connectionToActivation', 'Connected accounts that published'], ['activation', 'Accounts that published at least once'],
  ['repeatPublishing', 'Publishers who posted again'], ['stillPublishing7d', 'Still publishing in the last 7 days (activated 7+ days ago)'], ['stillPublishing30d', 'Still publishing in the last 30 days (activated 30+ days ago)'], ['freeToPaid', 'Accounts on a paid plan'],
];

export default function GrowthAnalytics() {
  const m = useGrowth<Metrics>('/metrics');
  const h = useGrowth<History>('/metrics/history?days=30');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const report = async () => {
    if (busy) return;
    setBusy(true); setNotice(null);
    try {
      await growthSend('/agents/analytics/run', 'POST', {});
      const out = await growthSend<{ ran: boolean; blocked?: string }>('/run-next', 'POST');
      setNotice({ text: out.ran ? 'Report written. Find it in Studio under Reports.' : `Queued. ${out.blocked ?? ''}`, tone: 'success' });
    } catch (e) { setNotice({ text: errorText(e) || 'Couldn’t start the report.', tone: 'error' }); } finally { setBusy(false); }
  };

  if (m.loading || h.loading || m.error || h.error || !m.data || !h.data) return <PageStatus title="Analytics" subtitle="Measured growth." error={m.error || h.error} onRetry={() => { void m.reload(); void h.reload(); }} retryLabel="Try again" />;
  const x = m.data.measured;

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Analytics" subtitle="Measured from Oyinca’s own records. Estimates and gaps are labelled." />
      <GrowthNav />
      <Notice notice={notice} />

      <section aria-label="Measured" className="space-y-2">
        <h2 className="text-h3 m-0">Measured</h2>
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          <Stat label="Site sessions (30 days)" value={num(x.websiteSessions30d)} sub="Tracked page views only" />
          <Stat label="Early-access sign-ups" value={num(x.earlyAccessSignups)} />
          <Stat label="Registered users" value={num(x.registeredUsers)} sub={`${num(x.registered7d)} in 7 days · ${num(x.registered30d)} in 30`} />
          <Stat label="Accounts" value={num(x.accounts)} />
          <Stat label="TikTok connected" value={num(x.tiktokConnected)} />
          <Stat label="Submitted content" value={num(x.contentSubmitted)} />
          <Stat label="Activated" value={num(x.activated)} sub="Published at least once" />
          <Stat label="Repeat publishers" value={num(x.repeatPublishers)} />
          <Stat label="Paying" value={num(x.payingCustomers)} sub={`${x.trialing} trial · ${x.pastDue} past due`} />
          <Stat label="Median time to first post" value={x.medianHoursToFirstPublication == null ? '–' : `${x.medianHoursToFirstPublication} h`} sub="Sign-up to first publication" />
        </div>
      </section>

      <section aria-label="Conversion" className="exec-card p-4 sm:p-5 space-y-2">
        <h2 className="text-h3 m-0">Conversion</h2>
        <dl className="m-0 divide-y" style={{ borderColor: 'var(--border-light)' }}>
          {RATE_ROWS.map(([k, text]) => (
            <div key={k} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
              <dt className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>{text}</dt>
              <dd className="text-body-sm font-semibold m-0 tabular-nums" style={{ color: 'var(--text-primary)' }}>{rate(m.data!.rates[k])}</dd>
            </div>
          ))}
        </dl>
        <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>“Still publishing” is not a retention curve; it only checks whether an activated account posted recently.</p>
      </section>

      <section aria-label="Estimate" className="exec-card p-4 sm:p-5 space-y-2">
        <h2 className="text-h3 m-0">Revenue (estimate)</h2>
        <p className="text-body m-0" style={{ color: 'var(--text-primary)' }}>{Object.entries(m.data.estimated.monthlyRecurringRevenue).map(([c, r]) => `${c} ${num(r.low)} to ${num(r.high)} a month`).join(' · ') || 'No paid subscriptions priced.'}</p>
        <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>{m.data.estimated.mrrBasis}{m.data.estimated.unpricedSubscriptions ? ` ${m.data.estimated.unpricedSubscriptions} subscription(s) could not be priced and are not counted.` : ''}</p>
      </section>

      <section aria-label="Not available" className="space-y-1">
        <h2 className="text-h3 m-0">Not available yet</h2>
        <ul className="text-body-sm pl-5 list-disc m-0" style={{ color: 'var(--text-secondary)' }}>{m.data.notAvailable.map((n) => <li key={n}>{n}</li>)}</ul>
      </section>

      <section aria-label="History" className="space-y-2">
        <h2 className="text-h3 m-0">Daily snapshots</h2>
        {h.data.length === 0 ? <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>The first snapshot is saved the next time the scheduler runs. Trends build from there.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-body-sm">
              <caption className="sr-only">Measured counts by day</caption>
              <thead><tr style={{ color: 'var(--text-muted)' }}><th scope="col" className="text-left py-2 pr-3">Day</th><th scope="col" className="text-right pr-3">Users</th><th scope="col" className="text-right pr-3">Connected</th><th scope="col" className="text-right pr-3">Activated</th><th scope="col" className="text-right">Paying</th></tr></thead>
              <tbody>{[...h.data].reverse().map((r) => (
                <tr key={r.day}><th scope="row" className="text-left font-normal py-1.5 pr-3">{r.day}</th><td className="text-right pr-3 tabular-nums">{num(r.measured?.registeredUsers)}</td><td className="text-right pr-3 tabular-nums">{num(r.measured?.tiktokConnected)}</td><td className="text-right pr-3 tabular-nums">{num(r.measured?.activated)}</td><td className="text-right tabular-nums">{num(r.measured?.payingCustomers)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <div className="flex flex-wrap gap-2 items-center">
        <button type="button" disabled={busy} onClick={() => void report()} aria-busy={busy} className="btn-primary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Write a growth report</button>
        <Link href="/dashboard/admin/growth/studio" className="link-neutral inline-flex min-h-[44px] items-center text-body-sm font-semibold hover:underline">Open past reports in Studio</Link>
      </div>
    </div>
  );
}
