'use client';
import React, { useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import Badge from '@/components/ui/Badge';
import { Stat } from '../AdminParts';
import { GrowthNav, Notice, growthSend, useGrowth, when, num } from '@/components/growth/GrowthParts';
import { errorText } from '@/lib/errors';

/**
 * Growth OS command centre (admin only). Give a goal; the Growth Manager plans it,
 * the other agents do their part, and anything that leaves Oyinca waits for you.
 * Only measured counts are shown. Nothing here sends a message.
 */
type Overview = {
  paused: boolean; prospects: number; draftsWaiting: number; approvedToSend: number; sentByYou: number; replied: number; interested: number; optedOut: number;
  tasks: Record<string, number>; pendingApprovals: number; activeCampaigns: number; registeredUsers: number | null; notTrackedYet: string[];
  spend: { dayTokens: number; monthTokens: number; dayUsd: number; monthUsd: number; dailyTokenBudget: number | null; monthlyTokenBudget: number | null };
};
type Agent = { key: string; number: string; name: string; role: string; can: string[]; cannot: string[]; enabled: boolean; status: string; currentAssignment: string | null; lastExecution: string | null; completed: number; failed: number; waiting: number; pending: number; successRate: number | null; tokens: number; costUsd: number | null };
type Agents = { agents: Agent[]; planned: { number: string; name: string; phase: number }[] };

export default function GrowthCommandCentre() {
  const overview = useGrowth<Overview>('/overview');
  const agents = useGrowth<Agents>('/agents');
  const [objective, setObjective] = useState('');
  const [niches, setNiches] = useState('');
  const [markets, setMarkets] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const refresh = () => { void overview.reload(); void agents.reload(); };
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

  const toggle = async (a: Agent) => {
    if (busy) return;
    setBusy(a.key); setNotice(null);
    try { await growthSend(`/agents/${a.key}`, 'PATCH', { enabled: !a.enabled }); refresh(); }
    catch (err) { setNotice({ text: errorText(err) || 'Couldn’t change that agent.', tone: 'error' }); } finally { setBusy(null); }
  };

  if (overview.loading || agents.loading || overview.error || agents.error || !overview.data || !agents.data) {
    return <PageStatus title="Growth OS" subtitle="Oyinca’s own customer acquisition." error={overview.error || agents.error} onRetry={refresh} retryLabel="Try again" />;
  }
  const o = overview.data;

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Growth OS" subtitle="Give a goal. Agents research, qualify and draft. You approve everything that leaves Oyinca." />
      <GrowthNav />
      <Notice notice={notice} />
      {o.paused && <p role="status" className="text-body-sm font-semibold m-0" style={{ color: 'var(--accent-warning)' }}>Growth OS is paused. Nothing will run until you turn it back on under Limits.</p>}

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

      <section aria-label="Measured results" className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="Prospects" value={num(o.prospects)} />
        <Stat label="Drafts waiting for you" value={num(o.draftsWaiting)} tone={o.draftsWaiting ? 'warn' : undefined} />
        <Stat label="Approved, ready to send" value={num(o.approvedToSend)} sub="You send these yourself" />
        <Stat label="Recorded as sent" value={num(o.sentByYou)} />
        <Stat label="Replies" value={num(o.replied)} />
        <Stat label="Interested" value={num(o.interested)} />
        <Stat label="Opted out" value={num(o.optedOut)} />
        <Stat label="Waiting for approval" value={num(o.pendingApprovals)} tone={o.pendingApprovals ? 'warn' : undefined} />
        <Stat label="Active campaigns" value={num(o.activeCampaigns)} />
        <Stat label="Registered users" value={num(o.registeredUsers)} sub="All time, from the app" />
        <Stat label="Tokens today" value={num(o.spend.dayTokens)} sub={o.spend.dailyTokenBudget != null ? `Limit ${num(o.spend.dailyTokenBudget)}` : 'No daily limit set'} />
        <Stat label="Tokens this month" value={num(o.spend.monthTokens)} sub={o.spend.monthlyTokenBudget != null ? `Limit ${num(o.spend.monthlyTokenBudget)}` : 'No monthly limit set'} />
      </section>
      <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>
        Not tracked yet: {o.notTrackedYet.join(', ')}. They arrive with the Growth Analytics agent. Token counts are exact; dollar cost is only an estimate when the model has a known price{o.spend.monthUsd ? ` (about $${o.spend.monthUsd.toFixed(2)} this month)` : ''}.
      </p>

      <section aria-label="Agents" className="space-y-3">
        <h2 className="text-h3 m-0" style={{ color: 'var(--text-primary)' }}>Agents</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {agents.data.agents.map((a) => (
            <div key={a.key} className="exec-card p-4 space-y-2" style={{ opacity: busy === a.key ? 0.6 : 1 }}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-body font-semibold m-0" style={{ color: 'var(--text-primary)' }}>{a.number} · {a.name}</p>
                  <p className="text-body-sm mt-1 mb-0" style={{ color: 'var(--text-secondary)' }}>{a.role}</p>
                </div>
                <Badge variant={a.status === 'RUNNING' ? 'success' : a.status === 'IDLE' ? 'neutral' : 'warning'}>{a.status === 'IDLE' ? 'Idle' : a.status === 'RUNNING' ? 'Running' : a.status === 'PAUSED' ? 'Paused' : 'Off'}</Badge>
              </div>
              <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>
                {a.completed} done · {a.failed} failed · {a.waiting} waiting · success {a.successRate == null ? '–' : `${a.successRate}%`} · {num(a.tokens)} tokens · last run {when(a.lastExecution)}
              </p>
              {a.currentAssignment && <p className="text-caption m-0" style={{ color: 'var(--text-secondary)' }}>Now: {a.currentAssignment}</p>}
              <details>
                <summary className="text-body-sm font-semibold cursor-pointer" style={{ color: 'var(--text-secondary)' }}>What it can and can’t do</summary>
                <ul className="text-body-sm mt-2 pl-5 list-disc" style={{ color: 'var(--text-primary)' }}>
                  {a.can.map((c) => <li key={c}>{c}</li>)}
                  {a.cannot.map((c) => <li key={c} style={{ color: 'var(--text-secondary)' }}>Can’t: {c}</li>)}
                </ul>
              </details>
              <button type="button" disabled={busy !== null} onClick={() => void toggle(a)} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">{a.enabled ? 'Switch off' : 'Switch on'}</button>
            </div>
          ))}
        </div>
        <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>Coming later: {agents.data.planned.map((p) => `${p.number} ${p.name} (phase ${p.phase})`).join(', ')}.</p>
      </section>
    </div>
  );
}
