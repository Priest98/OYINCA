'use client';
import React, { useEffect, useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import { GrowthNav, Notice, growthSend, useGrowth, AGENT_NAME } from '@/components/growth/GrowthParts';
import { errorText } from '@/lib/errors';

/** Limits and the pause switch. Spending stops by itself when a limit is reached. Only OWNER and ADMIN roles can change these. */
type Settings = { paused: boolean; dailyTokenBudget: number | null; monthlyTokenBudget: number | null; dailyUsdBudget: number | null; monthlyUsdBudget: number | null; maxTokensPerTask: number; maxSubtasks: number; maxDepth: number; taskTimeoutSeconds: number; contactCooldownDays: number };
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
  { key: 'contactCooldownDays', label: 'Days before the same person can be drafted again', hint: '7 to 365.' },
];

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

  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setNotice(null);
    try {
      const body: Record<string, number | null> = {};
      for (const f of FIELDS) body[f.key] = f.nullable ? num(form[f.key] ?? '') : Number(form[f.key]);
      await growthSend('/settings', 'PATCH', body);
      for (const a of agents.data?.agents ?? []) {
        const next = num(agentForm[a.key] ?? '');
        if (next !== a.dailyTokenBudget) await growthSend(`/agents/${a.key}`, 'PATCH', { dailyTokenBudget: next });
      }
      setNotice({ text: 'Saved.', tone: 'success' });
      await s.reload(); await agents.reload();
    } catch (err) { setNotice({ text: errorText(err) || 'Couldn’t save. Nothing was changed.', tone: 'error' }); } finally { setBusy(false); }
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
