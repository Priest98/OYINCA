'use client';
import React, { useEffect, useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import { GrowthNav, Notice, growthSend, useGrowth, AGENT_NAME } from '@/components/growth/GrowthParts';
import { errorText } from '@/lib/errors';

/** Limits and the pause switch. Spending stops by itself when a limit is reached. Only OWNER and ADMIN roles can change these. */
type Settings = { paused: boolean; dailyTokenBudget: number | null; monthlyTokenBudget: number | null; dailyUsdBudget: number | null; monthlyUsdBudget: number | null; maxTokensPerTask: number; maxSubtasks: number; maxDepth: number; taskTimeoutSeconds: number; contactCooldownDays: number; dailySearchLimit: number; recurringEnabled: boolean; policyOverrides: Record<string, string> | null };
type Agents = { agents: { key: string; enabled: boolean; dailyTokenBudget: number | null }[] };

const FIELDS: { key: keyof Settings; label: string; hint: string; nullable?: boolean }[] = [
  { key: 'dailyTokenBudget', label: 'Daily token limit', hint: 'Blank means no limit.', nullable: true },
  { key: 'monthlyTokenBudget', label: 'Monthly token limit', hint: 'Blank means no limit.', nullable: true },
  { key: 'dailyUsdBudget', label: 'Daily spend limit (US$)', hint: 'Counts only calls with a known price.', nullable: true },
  { key: 'monthlyUsdBudget', label: 'Monthly spend limit (US$)', hint: 'Counts only calls with a known price.', nullable: true },
  { key: 'maxTokensPerTask', label: 'Most tokens per step', hint: '500 to 16,000.' },
  { key: 'maxSubtasks', label: 'Most steps in a plan', hint: '1 to 6.' },
  { key: 'maxDepth', label: 'Most levels of hand-off', hint: '1 to 3. Stops agents passing work around forever.' },
  { key: 'taskTimeoutSeconds', label: 'Step time limit (seconds)', hint: '30 to 300.' },
  { key: 'dailySearchLimit', label: 'Web searches a day', hint: '0 to 500. Each search is one grounded model call. 0 turns web research off.' },
  { key: 'contactCooldownDays', label: 'Days before the same person can be drafted again', hint: '7 to 365.' },
];

/** Mirrors the server's built-in tiers. The server is the authority: it ignores any attempt to make an action less strict. */
const AUTOMATIC_ACTIONS: [string, string][] = [
  ['market_research', 'Market research'], ['lead_discovery', 'Finding prospects'], ['data_classification', 'Sorting support messages'], ['report_generation', 'Writing reports'],
  ['internal_assignment', 'Assigning work between agents'], ['analytics', 'Analytics'], ['content_ideation', 'Content ideas'], ['internal_recommendation', 'Internal recommendations'],
];
const APPROVAL_ACTIONS = ['Sending external messages', 'Publishing marketing content', 'Launching campaigns', 'Contacting prospects and influencers', 'Sending partnership proposals', 'Committing money', 'Changing important campaign settings'];
const HUMAN_ACTIONS = ['Financial commitments', 'Contracts', 'Refunds', 'Production database changes', 'Pricing changes', 'Sensitive customer decisions', 'Production deployment approvals'];

export default function GrowthSettings() {
  const s = useGrowth<Settings>('/settings');
  const agents = useGrowth<Agents>('/agents');
  const [form, setForm] = useState<Record<string, string>>({});
  const [agentForm, setAgentForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  useEffect(() => {
    if (s.data) setForm(Object.fromEntries(FIELDS.map((f) => [f.key, s.data![f.key] == null ? '' : String(s.data![f.key])])));
  }, [s.data]);
  useEffect(() => {
    if (agents.data) setAgentForm(Object.fromEntries(agents.data.agents.map((a) => [a.key, a.dailyTokenBudget == null ? '' : String(a.dailyTokenBudget)])));
  }, [agents.data]);

  const toNum = (v: string) => (v.trim() === '' ? null : Number(v));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setNotice(null);
    try {
      const body: Record<string, number | null> = {};
      for (const f of FIELDS) body[f.key] = f.nullable ? toNum(form[f.key] ?? '') : Number(form[f.key]);
      await growthSend('/settings', 'PATCH', body);
      for (const a of agents.data?.agents ?? []) {
        const next = toNum(agentForm[a.key] ?? '');
        if (next !== a.dailyTokenBudget) await growthSend(`/agents/${a.key}`, 'PATCH', { dailyTokenBudget: next });
      }
      setNotice({ text: 'Saved.', tone: 'success' });
      await s.reload(); await agents.reload();
    } catch (err) { setNotice({ text: errorText(err) || 'Couldn’t save. Nothing was changed.', tone: 'error' }); } finally { setBusy(false); }
  };
  const saveFlag = async (body: Record<string, unknown>, done: string) => {
    if (busy) return;
    setBusy(true); setNotice(null);
    try { await growthSend('/settings', 'PATCH', body); await s.reload(); setNotice({ text: done, tone: 'success' }); }
    catch (err) { setNotice({ text: errorText(err) || 'Couldn’t change that.', tone: 'error' }); } finally { setBusy(false); }
  };
  const toggleAsk = (action: string) => {
    const cur = { ...(s.data?.policyOverrides ?? {}) };
    if (cur[action] === 'APPROVAL') delete cur[action]; else cur[action] = 'APPROVAL';
    void saveFlag({ policyOverrides: cur }, 'Saved.');
  };
  const togglePause = async () => {
    if (busy || !s.data) return;
    setBusy(true); setNotice(null);
    try { await growthSend('/settings', 'PATCH', { paused: !s.data.paused }); await s.reload(); setNotice({ text: s.data.paused ? 'Growth OS resumed.' : 'Growth OS paused. Nothing will run.', tone: 'success' }); }
    catch (err) { setNotice({ text: errorText(err) || 'Couldn’t change that.', tone: 'error' }); } finally { setBusy(false); }
  };

  if (s.loading || agents.loading || s.error || agents.error || !s.data || !agents.data) return <PageStatus title="Limits" subtitle="Spending and safety limits." error={s.error || agents.error} onRetry={() => { void s.reload(); void agents.reload(); }} retryLabel="Try again" />;

  return (
    <div className="space-y-6 max-w-3xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Limits" subtitle="Spending stops by itself when a limit is reached." />
      <GrowthNav />
      <Notice notice={notice} />
      <section className="exec-card p-4 sm:p-5 space-y-3">
        <h2 className="text-h3 m-0">Pause everything</h2>
        <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>{s.data.paused ? 'Growth OS is paused. Nothing runs, including scheduled runs.' : 'Growth OS is running. Pausing stops all agent work straight away.'}</p>
        <button type="button" disabled={busy} onClick={() => void togglePause()} className="btn-secondary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">{s.data.paused ? 'Resume' : 'Pause'}</button>
      </section>
      <section className="exec-card p-4 sm:p-5 space-y-3">
        <h2 className="text-h3 m-0">Scheduled runs</h2>
        <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>{s.data.recurringEnabled ? 'On. Each day the scheduler adds the calendar step and prospect searches for running campaigns, and each week a growth report. Every one still obeys your limits and approvals.' : 'Off. Only steps you start run. Turning this on lets the scheduler add the daily and weekly steps above.'}</p>
        <button type="button" disabled={busy} onClick={() => void saveFlag({ recurringEnabled: !s.data!.recurringEnabled }, s.data!.recurringEnabled ? 'Scheduled runs are off.' : 'Scheduled runs are on.')} className="btn-secondary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">{s.data.recurringEnabled ? 'Turn off' : 'Turn on'}</button>
      </section>
      <section className="exec-card p-4 sm:p-5 space-y-3" aria-label="What needs your approval">
        <h2 className="text-h3 m-0">What needs your approval</h2>
        <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>You can make an automatic action ask first. You can’t make a stricter one looser; that is fixed in code.</p>
        <fieldset className="m-0 p-0 border-0 space-y-1"><legend className="text-body-sm font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>Runs on its own unless you tick “ask me first”</legend>
          {AUTOMATIC_ACTIONS.map(([k, t]) => (
            <label key={k} className="flex items-center gap-3 min-h-[44px] text-body-sm"><input type="checkbox" checked={s.data!.policyOverrides?.[k] === 'APPROVAL'} disabled={busy} onChange={() => toggleAsk(k)} className="h-5 w-5" />{t}: ask me first</label>
          ))}
        </fieldset>
        <div><p className="text-body-sm font-semibold m-0" style={{ color: 'var(--text-secondary)' }}>Always needs your approval</p><ul className="text-body-sm pl-5 list-disc m-0">{APPROVAL_ACTIONS.map((a) => <li key={a}>{a}</li>)}</ul></div>
        <div><p className="text-body-sm font-semibold m-0" style={{ color: 'var(--text-secondary)' }}>People only. No agent or route can do these</p><ul className="text-body-sm pl-5 list-disc m-0">{HUMAN_ACTIONS.map((a) => <li key={a}>{a}</li>)}</ul></div>
      </section>
      <form onSubmit={save} className="exec-card p-4 sm:p-5 space-y-3">
        <h2 className="text-h3 m-0">Limits</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map((f) => (
            <label key={f.key} className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>{f.label}
              <input value={form[f.key] ?? ''} onChange={(e) => setForm((x) => ({ ...x, [f.key]: e.target.value.replace(/[^\d.]/g, '') }))} inputMode="decimal" className="input-field w-full h-11 px-3.5 mt-2" />
              <span className="text-caption font-normal block mt-1" style={{ color: 'var(--text-muted)' }}>{f.hint}</span>
            </label>
          ))}
        </div>
        <h3 className="text-body font-semibold m-0 pt-2">Daily token limit per agent</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {agents.data.agents.map((a) => (
            <label key={a.key} className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>{AGENT_NAME[a.key] ?? a.key}
              <input value={agentForm[a.key] ?? ''} onChange={(e) => setAgentForm((x) => ({ ...x, [a.key]: e.target.value.replace(/\D/g, '') }))} inputMode="numeric" placeholder="No limit" className="input-field w-full h-11 px-3.5 mt-2" />
            </label>
          ))}
        </div>
        <button type="submit" disabled={busy} aria-busy={busy} className="btn-primary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Save limits</button>
      </form>
    </div>
  );
}
