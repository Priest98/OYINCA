'use client';
import React, { useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import { Stat } from '../AdminParts';
import { GrowthNav, Notice, growthSend, useGrowth, num } from '@/components/growth/GrowthParts';
import { errorText } from '@/lib/errors';

/**
 * Growth OS command centre (admin only). Give a goal; the Growth Manager plans it,
 * the other agents do their part, and anything that leaves Oyinca waits for you.
 * Only measured counts are shown. Nothing here sends a message.
 */
type Overview = {
  paused: boolean; prospects: number; draftsWaiting: number; approvedToSend: number; sentByYou: number; replied: number; interested: number; optedOut: number;
  tasks: Record<string, number>; pendingApprovals: number; activeCampaigns: number; registeredUsers: number | null; notAvailable: string[];
  alerts: { level: 'warning' | 'critical'; text: string }[]; recurringEnabled: boolean; growthOsFlag: boolean;
  doctrine?: { docs: number; constitutions: number; pendingProposals: number; outcomes30d: number };
  measured: { websiteSessions30d: number; earlyAccessSignups: number; accounts: number; tiktokConnected: number; contentSubmitted: number; activated: number; repeatPublishers: number; payingCustomers: number; trialing: number };
  estimated: { monthlyRecurringRevenue: Record<string, { low: number; high: number }>; mrrBasis: string; unpricedSubscriptions: number };
  spend: { dayTokens: number; monthTokens: number; dayUsd: number; monthUsd: number; dailyTokenBudget: number | null; monthlyTokenBudget: number | null };
};

export default function GrowthCommandCentre() {
  const overview = useGrowth<Overview>('/overview');
  const [objective, setObjective] = useState('');
  const [niches, setNiches] = useState('');
  const [markets, setMarkets] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const refresh = () => { void overview.reload(); };
  const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);

  const instruct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || objective.trim().length < 10) return;
    setBusy('goal'); setNotice(null);
    try {
      await growthSend('/instruct', 'POST', { objective, niches: list(niches), markets: list(markets) });
      setObjective(''); setNotice({ text: 'Goal received. Run the next step to let the Growth Manager plan it.', tone: 'success' });
      refresh();
    } catch (err) { setNotice({ text: errorText(err) || 'Couldn’t save that goal.', tone: 'error' }); } finally { setBusy(null); }
  };

  const run = async (times: number) => {
    if (busy) return;
    setBusy('run'); setNotice(null);
    try {
      let ran = 0; let last = '';
      for (let i = 0; i < times; i++) {
        const out = await growthSend<{ ran: boolean; blocked?: string; status?: string }>('/run-next', 'POST');
        if (!out.ran) { last = out.blocked ?? ''; break; }
        ran++;
      }
      setNotice({ text: ran ? `${ran} step${ran === 1 ? '' : 's'} run.${last ? ` Stopped: ${last}` : ''}` : last ? `Nothing ran: ${last}` : 'Nothing is waiting to run.', tone: 'success' });
      refresh();
    } catch (err) { setNotice({ text: errorText(err) || 'Couldn’t run the next step.', tone: 'error' }); } finally { setBusy(null); }
  };

  const activate = async () => {
    if (busy) return;
    setBusy('activate'); setNotice(null);
    try {
      const r = await growthSend<{ agents: number; queued: number; doctrineDocs: number; campaign: { name: string } | null; budgetWarning: string | null }>('/activate', 'POST', { launchFirst100: true });
      setNotice({ text: `All ${r.agents} agents are on with their missions. ${r.queued} task(s) queued${r.campaign ? `; “${r.campaign.name}” is running` : ''}. Outreach and partnerships still wait for your approval, and nothing is ever sent for you.${r.budgetWarning ? ` ${r.budgetWarning}` : ''}`, tone: r.budgetWarning ? 'error' : 'success' });
      refresh();
    } catch (err) { setNotice({ text: errorText(err) || 'Couldn’t activate the agents.', tone: 'error' }); } finally { setBusy(null); }
  };

  if (overview.loading || overview.error || !overview.data) {
    return <PageStatus title="Growth OS" subtitle="Oyinca’s own customer acquisition." error={overview.error} onRetry={refresh} retryLabel="Try again" />;
  }
  const o = overview.data;

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Growth OS" subtitle="Give a goal. Agents research, qualify and draft. You approve everything that leaves Oyinca." />
      <GrowthNav />
      <Notice notice={notice} />
      {o.paused && <p role="status" className="text-body-sm font-semibold m-0" style={{ color: 'var(--accent-warning)' }}>Growth OS is paused. Nothing will run until you turn it back on under Limits.</p>}

      {(!o.recurringEnabled || !o.doctrine?.constitutions) && (
        <section aria-label="Activate" className="exec-card p-4 sm:p-5 space-y-2">
          <h2 className="text-h3 m-0" style={{ color: 'var(--text-primary)' }}>Activate all ten agents</h2>
          <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>Switches every agent on with its constitution and knowledge library, starts their daily and weekly missions and weekly learning reviews, and launches the first-100 campaign. Outreach and partnerships still wait for your approval; every draft still waits for review; nothing is sent. Set a daily budget under Limits first.</p>
          <button type="button" disabled={busy !== null} onClick={() => void activate()} aria-busy={busy === 'activate'} className="btn-primary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Activate all agents</button>
        </section>
      )}

      <form onSubmit={instruct} className="exec-card p-4 sm:p-5 space-y-3">
        <h2 className="text-h3 m-0" style={{ color: 'var(--text-primary)' }}>Give a goal</h2>
        <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>
          What should the agents work on?
          <textarea value={objective} onChange={(e) => setObjective(e.target.value)} rows={3} maxLength={600} placeholder="Find education creators in Nigeria and the UK who post often and could use help scheduling." className="input-field w-full text-body px-3.5 py-3 mt-2" />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Target niches (comma separated)
            <input value={niches} onChange={(e) => setNiches(e.target.value)} placeholder="education, coaching" className="input-field w-full h-11 px-3.5 mt-2" />
          </label>
          <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Markets (comma separated)
            <input value={markets} onChange={(e) => setMarkets(e.target.value)} placeholder="Nigeria, UK" className="input-field w-full h-11 px-3.5 mt-2" />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy !== null || objective.trim().length < 10} aria-busy={busy === 'goal'} className="btn-primary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Save goal</button>
          <button type="button" disabled={busy !== null} onClick={() => void run(1)} aria-busy={busy === 'run'} className="btn-secondary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Run next step</button>
          <button type="button" disabled={busy !== null} onClick={() => void run(5)} className="btn-secondary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Run up to 5 steps</button>
        </div>
        <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>Each run does one step. Steps that would contact anyone stop and wait for your approval first.</p>
      </form>

      {o.alerts.length > 0 && (
        <section aria-label="Alerts" className="space-y-1">
          {o.alerts.map((al) => (
            <p key={al.text} role={al.level === 'critical' ? 'alert' : 'status'} className="text-body-sm font-semibold m-0" style={{ color: al.level === 'critical' ? 'var(--accent-error)' : 'var(--accent-warning)' }}>{al.text}</p>
          ))}
        </section>
      )}
      {!o.growthOsFlag && <p role="status" className="text-body-sm font-semibold m-0" style={{ color: 'var(--accent-warning)' }}>The Growth OS switch is off in Feature switches, so nothing will run.</p>}

      <section aria-label="Measured results" className="space-y-2">
        <h2 className="text-h3 m-0" style={{ color: 'var(--text-primary)' }}>Measured from Oyinca</h2>
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          <Stat label="Registered users" value={num(o.registeredUsers)} sub="All time" />
          <Stat label="TikTok connected" value={num(o.measured.tiktokConnected)} sub={`of ${num(o.measured.accounts)} accounts`} />
          <Stat label="Activated" value={num(o.measured.activated)} sub="Published at least once" />
          <Stat label="Paying customers" value={num(o.measured.payingCustomers)} sub={o.measured.trialing ? `${o.measured.trialing} on trial` : undefined} />
          <Stat label="Site sessions (30 days)" value={num(o.measured.websiteSessions30d)} sub="Tracked page views only" />
          <Stat label="Early-access sign-ups" value={num(o.measured.earlyAccessSignups)} />
          <Stat label="Repeat publishers" value={num(o.measured.repeatPublishers)} sub="Two or more posts" />
          <Stat label="Monthly revenue (estimate)" value={Object.entries(o.estimated.monthlyRecurringRevenue).map(([c, r]) => `${c} ${num(r.low)}–${num(r.high)}`).join(' · ') || '–'} sub="List-price range, not payments" />
        </div>
      </section>

      <section aria-label="Acquisition work" className="space-y-2">
        <h2 className="text-h3 m-0" style={{ color: 'var(--text-primary)' }}>Acquisition work</h2>
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          <Stat label="Prospects" value={num(o.prospects)} />
          <Stat label="Drafts waiting for you" value={num(o.draftsWaiting)} tone={o.draftsWaiting ? 'warn' : undefined} />
          <Stat label="Approved, ready to send" value={num(o.approvedToSend)} sub="You send these yourself" />
          <Stat label="Recorded as sent" value={num(o.sentByYou)} />
          <Stat label="Replies" value={num(o.replied)} />
          <Stat label="Interested" value={num(o.interested)} />
          <Stat label="Opted out" value={num(o.optedOut)} />
          <Stat label="Waiting for approval" value={num(o.pendingApprovals)} tone={o.pendingApprovals ? 'warn' : undefined} />
          <Stat label="Active campaigns" value={num(o.activeCampaigns)} />
          <Stat label="Tokens today" value={num(o.spend.dayTokens)} sub={o.spend.dailyTokenBudget != null ? `Limit ${num(o.spend.dailyTokenBudget)}` : 'No daily limit set'} />
          <Stat label="Tokens this month" value={num(o.spend.monthTokens)} sub={o.spend.monthlyTokenBudget != null ? `Limit ${num(o.spend.monthlyTokenBudget)}` : 'No monthly limit set'} />
          <Stat label="Scheduled runs" value={o.recurringEnabled ? 'On' : 'Off'} sub="Switch under Limits" />
          {o.doctrine && <Stat label="Knowledge in use" value={num(o.doctrine.docs)} sub={`${o.doctrine.constitutions} constitutions`} />}
          {o.doctrine && <Stat label="Learning proposals" value={num(o.doctrine.pendingProposals)} sub={`${num(o.doctrine.outcomes30d)} outcomes in 30 days`} tone={o.doctrine.pendingProposals ? 'warn' : undefined} />}
        </div>
      </section>
      <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>
        Cannot be measured yet: {o.notAvailable.join('; ')}. Token counts are exact; dollar cost is only an estimate when the model has a known price{o.spend.monthUsd ? ` (about $${o.spend.monthUsd.toFixed(2)} this month)` : ''}.
      </p>
    </div>
  );
}
