'use client';
import React, { useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import Badge from '@/components/ui/Badge';
import { GrowthNav, Notice, growthSend, useGrowth, when, num, TIER_LABEL } from '@/components/growth/GrowthParts';
import { errorText } from '@/lib/errors';

/**
 * The ten agents: what each can and can't do, how it is doing, and a form to give it work.
 * A run needs your approval first when the agent could contact someone (or when you made it so under Limits).
 */
type Agent = { key: string; number: string; name: string; role: string; can: string[]; cannot: string[]; usesAi: boolean; searchesWeb: boolean; tier: string; enabled: boolean; status: string; currentAssignment: string | null; lastExecution: string | null; completed: number; failed: number; waiting: number; pending: number; successRate: number | null; tokens: number; mission?: string; primaryBook?: string; learnedProcedures?: number };

const PILLARS = ['creator_struggles', 'social_media_problems', 'product_demo', 'founder_journey', 'creator_education', 'customer_stories', 'product_updates'];
const label = (s: string) => s.replace(/_/g, ' ');

export default function GrowthAgents() {
  const agents = useGrowth<{ agents: Agent[] }>('/agents');
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const toggle = async (a: Agent) => {
    if (busy) return;
    setBusy(a.key); setNotice(null);
    try { await growthSend(`/agents/${a.key}`, 'PATCH', { enabled: !a.enabled }); await agents.reload(); }
    catch (e) { setNotice({ text: errorText(e) || 'Couldn’t change that agent.', tone: 'error' }); } finally { setBusy(null); }
  };

  const run = async (a: Agent, now: boolean) => {
    if (busy) return;
    setBusy(a.key); setNotice(null);
    try {
      const body: Record<string, unknown> = {};
      const f = (k: string) => form[`${a.key}.${k}`] ?? '';
      const mode = f('mode');
      if (mode) { body.mode = mode; if (mode === 'interview') body.focus = f('focus'); }
      else if (a.key === 'market_intel') body.question = f('question');
      if (a.key === 'content_strategy') { body.brief = f('brief'); body.count = Number(f('count') || 3); body.pillar = f('pillar'); }
      if (a.key === 'lead_gen') { body.brief = f('brief'); body.niche = f('niche'); body.country = f('country'); body.count = Number(f('count') || 10); body.leadType = f('leadType') || 'CUSTOMER'; }
      if (a.key === 'outreach' || a.key === 'partnership') body.minScore = Number(f('minScore') || (a.key === 'outreach' ? 50 : 40));
      if (a.key === 'customer_success') body.supportText = f('supportText');
      if (a.key === 'product_intel') body.feedback = f('feedback');
      const task = await growthSend<{ status: string }>(`/agents/${a.key}/run`, 'POST', body);
      if (task.status === 'WAITING_FOR_APPROVAL') setNotice({ text: `${a.name} is queued and waits for your approval on the Approvals page.`, tone: 'success' });
      else if (now) {
        const out = await growthSend<{ ran: boolean; blocked?: string; status?: string }>('/run-next', 'POST');
        setNotice({ text: out.ran ? `${a.name} ran (${(out.status ?? '').toLowerCase()}). Results are in Studio, Prospects or Tasks.` : `Queued. ${out.blocked ?? 'It will run on the next step.'}`, tone: 'success' });
      } else setNotice({ text: `${a.name} is queued. Run the next step from the command centre, or let the schedule pick it up.`, tone: 'success' });
      await agents.reload();
    } catch (e) { setNotice({ text: errorText(e) || 'Couldn’t start that run. Nothing was queued.', tone: 'error' }); } finally { setBusy(null); }
  };

  if (agents.loading || agents.error || !agents.data) return <PageStatus title="Agents" subtitle="The ten agents." error={agents.error} onRetry={() => void agents.reload()} retryLabel="Try again" />;

  const modeSelect = (a: Agent, options: [string, string][]) => (
    <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Task
      <select value={form[`${a.key}.mode`] ?? ''} onChange={(e) => set(`${a.key}.mode`, e.target.value)} className="input-field w-full h-11 px-3.5 mt-2">{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  );
  const fields = (a: Agent) => {
    const id = (k: string) => `${a.key}.${k}`;
    const input = (k: string, text: string, ph = '') => (
      <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>{text}
        <input value={form[id(k)] ?? ''} onChange={(e) => set(id(k), e.target.value)} placeholder={ph} className="input-field w-full h-11 px-3.5 mt-2" />
      </label>
    );
    const area = (k: string, text: string, ph = '', rows = 4) => (
      <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>{text}
        <textarea value={form[id(k)] ?? ''} onChange={(e) => set(id(k), e.target.value)} rows={rows} placeholder={ph} className="input-field w-full text-body px-3.5 py-3 mt-2" />
      </label>
    );
    switch (a.key) {
      case 'growth_manager': return <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>Writes a strategy brief from measured numbers: the main obstacle, a guiding policy, at most three actions and what not to do. For a new goal, use “Give an instruction” on the command centre.</p>;
      case 'market_intel': return (<>{modeSelect(a, [['', 'Web research'], ['interview', 'Customer interview guide']])}{(form[id('mode')] ?? '') === 'interview' ? input('focus', 'What should the interviews explore?', 'How creators caption and schedule videos today') : area('question', 'What should it research?', 'Which creator niches in Nigeria struggle most with posting consistently?', 3)}</>);
      case 'content_strategy': return (<>{area('brief', 'What is the content for?', 'Launch week for early access', 3)}<div className="grid gap-3 sm:grid-cols-2">{input('count', 'How many ideas (1 to 5)', '3')}
        <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Pillar
          <select value={form[id('pillar')] ?? ''} onChange={(e) => set(id('pillar'), e.target.value)} className="input-field w-full h-11 px-3.5 mt-2"><option value="">Any</option>{PILLARS.map((p) => <option key={p} value={p}>{label(p)}</option>)}</select></label></div></>);
      case 'lead_gen': return (<>{area('brief', 'Who should it look for?', 'Education creators who post study tips on TikTok', 3)}<div className="grid gap-3 sm:grid-cols-3">{input('niche', 'Niche', 'education')}{input('country', 'Country', 'Nigeria')}{input('count', 'How many (up to 20)', '10')}</div>
        <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Looking for
          <select value={form[id('leadType')] ?? 'CUSTOMER'} onChange={(e) => set(id('leadType'), e.target.value)} className="input-field w-full h-11 px-3.5 mt-2"><option value="CUSTOMER">Customers</option><option value="PARTNER">Creator partners</option></select></label></>);
      case 'outreach': case 'partnership': return input('minScore', 'Lowest prospect score to draft for (0 to 100)', a.key === 'outreach' ? '50' : '40');
      case 'customer_success': return (<>{modeSelect(a, [['', 'Help messages and support triage'], ['friction', 'Onboarding friction review']])}{(form[id('mode')] ?? '') === 'friction' ? null : area('supportText', 'Support messages to sort (optional, one per line)', 'I was charged twice\nHow do I connect TikTok?')}</>);
      case 'product_intel': return area('feedback', 'User feedback, one message per line', 'The TikTok connect button did nothing for me', 6);
      default: return <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>{a.key === 'content_ops' ? 'Puts approved content ideas on free calendar days. Needs no input.' : 'Needs no input.'}</p>;
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Agents" subtitle="Ten agents with fixed limits. None of them can send a message or publish a post." />
      <GrowthNav />
      <Notice notice={notice} />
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
              {TIER_LABEL[a.tier] ?? a.tier}{a.searchesWeb ? ' · searches the web' : ''}{a.usesAi ? '' : ' · no AI model'}
            </p>
            <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>
              {a.completed} done · {a.failed} failed · {a.waiting} waiting · success {a.successRate == null ? '–' : `${a.successRate}%`} · {num(a.tokens)} tokens · last run {when(a.lastExecution)}
            </p>
            {a.currentAssignment && <p className="text-caption m-0" style={{ color: 'var(--text-secondary)' }}>Now: {a.currentAssignment}</p>}
            {a.mission && <p className="text-body-sm m-0" style={{ color: 'var(--text-primary)' }}>Mission: {a.mission}</p>}
            {a.primaryBook && <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>Primary book: {a.primaryBook}{a.learnedProcedures ? ` · ${a.learnedProcedures} learned procedure(s)` : ''}</p>}
            <details>
              <summary className="text-body-sm font-semibold cursor-pointer min-h-[44px] flex items-center" style={{ color: 'var(--text-secondary)' }}>What it can and can’t do</summary>
              <ul className="text-body-sm mt-2 pl-5 list-disc" style={{ color: 'var(--text-primary)' }}>
                {a.can.map((c) => <li key={c}>{c}</li>)}
                {a.cannot.map((c) => <li key={c} style={{ color: 'var(--text-secondary)' }}>Can’t: {c}</li>)}
              </ul>
            </details>
            {open === a.key && (
              <div className="space-y-3 pt-1">
                {fields(a)}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy !== null || !a.enabled} onClick={() => void run(a, true)} aria-busy={busy === a.key} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Run now</button>
                  <button type="button" disabled={busy !== null || !a.enabled} onClick={() => void run(a, false)} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Queue it</button>
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {<button type="button" onClick={() => { setOpen(open === a.key ? null : a.key); if (a.key === 'growth_manager') set('growth_manager.mode', 'strategy'); }} aria-expanded={open === a.key} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">{open === a.key ? 'Hide form' : a.key === 'growth_manager' ? 'Strategy brief' : 'Give it work'}</button>}
              <button type="button" disabled={busy !== null} onClick={() => void toggle(a)} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">{a.enabled ? 'Switch off' : 'Switch on'}</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
