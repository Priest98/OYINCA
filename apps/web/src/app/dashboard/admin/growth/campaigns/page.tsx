'use client';
import React, { useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import Badge from '@/components/ui/Badge';
import { GrowthNav, Notice, growthSend, useGrowth, when, num } from '@/components/growth/GrowthParts';
import { errorText } from '@/lib/errors';

/** Campaigns, with targets shown as goals next to what was actually counted. Launching is your click, never an agent’s. */
type Row = { key: string; label: string; target: number | number[]; actual: number; percentOfTarget: number | null; source: string };
type Campaign = {
  id: string; name: string; objective: string; status: string; markets: string[]; audiences: string[]; leads: number; startsAt: string | null; endsAt: string | null;
  progress: null | { daysLeft: number | null; rows: Row[]; conversion: { prospectToContacted: number | null; contactedToReplied: number | null; repliedToInterested: number | null }; note: string };
};
const target = (t: number | number[]) => (Array.isArray(t) ? `${num(t[0])}–${num(t[1])}` : num(t));
const pc = (n: number | null) => (n == null ? 'No data yet' : `${n}%`);

export default function GrowthCampaigns() {
  const list = useGrowth<Campaign[]>('/campaigns');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [rounds, setRounds] = useState('3');
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const act = async (key: string, path: string, body: unknown, done: string) => {
    if (busy) return;
    setBusy(key); setNotice(null);
    try { await growthSend(path, 'POST', body); setConfirm(null); setNotice({ text: done, tone: 'success' }); await list.reload(); }
    catch (e) { setNotice({ text: errorText(e) || 'Couldn’t do that. Nothing was changed.', tone: 'error' }); } finally { setBusy(null); }
  };

  if (list.loading || list.error || !list.data) return <PageStatus title="Campaigns" subtitle="Goals and measured progress." error={list.error} onRetry={() => void list.reload()} retryLabel="Try again" />;
  const hasFirst = list.data.some((c) => c.name === 'OYINCA FIRST 100 PAYING CUSTOMERS');

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Campaigns" subtitle="Targets are goals, not promises. Progress is counted from real records." />
      <GrowthNav />
      <Notice notice={notice} />
      {!hasFirst && (
        <div className="exec-card p-4 sm:p-5 space-y-2">
          <h2 className="text-h3 m-0">Oyinca first 100 paying customers</h2>
          <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>A 30-day campaign for Nigeria and the UK (United States as a test market) aimed at education creators, business creators, coaches, personal brands, fashion and beauty creators and small businesses. It is created as a draft. Nothing runs until you launch it.</p>
          <button type="button" disabled={busy !== null} onClick={() => void act('first', '/campaigns/first-100', undefined, 'Created as a draft. Review it, then launch.')} className="btn-primary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Create the campaign</button>
        </div>
      )}
      {list.data.length === 0 && <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>No campaigns yet. Give a goal on the command centre, or create the campaign above.</p>}
      {list.data.map((c) => (
        <section key={c.id} className="exec-card p-4 sm:p-5 space-y-3" aria-label={c.name}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-h3 m-0">{c.name}</h2>
              <p className="text-body-sm mt-1 mb-0" style={{ color: 'var(--text-secondary)' }}>{c.objective}</p>
            </div>
            <Badge variant={c.status === 'ACTIVE' ? 'success' : 'warning'}>{c.status === 'ACTIVE' ? 'Running' : c.status === 'DRAFT' ? 'Draft: not launched' : c.status === 'PAUSED' ? 'Paused' : 'Ended'}</Badge>
          </div>
          <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>
            {c.markets.join(', ') || 'No markets set'} · {c.leads} prospect{c.leads === 1 ? '' : 's'}{c.startsAt ? ` · started ${when(c.startsAt)}` : ''}{c.progress?.daysLeft != null ? ` · ${c.progress.daysLeft} day${c.progress.daysLeft === 1 ? '' : 's'} left` : ''}
          </p>
          {c.progress && (
            <div className="overflow-x-auto">
              <table className="w-full text-body-sm">
                <caption className="sr-only">Targets against measured results</caption>
                <thead><tr style={{ color: 'var(--text-muted)' }}><th scope="col" className="text-left py-2 pr-3">Goal</th><th scope="col" className="text-right pr-3">Target</th><th scope="col" className="text-right pr-3">So far</th><th scope="col" className="text-right pr-3">Of target</th><th scope="col" className="text-left">Counted from</th></tr></thead>
                <tbody>{c.progress.rows.map((r) => (
                  <tr key={r.key} className="align-top"><th scope="row" className="text-left font-normal py-1.5 pr-3">{r.label}</th><td className="text-right pr-3 tabular-nums">{target(r.target)}</td><td className="text-right pr-3 tabular-nums font-semibold">{num(r.actual)}</td><td className="text-right pr-3 tabular-nums">{r.percentOfTarget == null ? '–' : `${r.percentOfTarget}%`}</td><td style={{ color: 'var(--text-muted)' }}>{r.source}</td></tr>
                ))}</tbody>
              </table>
              <p className="text-body-sm m-0 mt-2" style={{ color: 'var(--text-secondary)' }}>Conversion so far: contacted {pc(c.progress.conversion.prospectToContacted)} of prospects · replied {pc(c.progress.conversion.contactedToReplied)} of contacted · interested {pc(c.progress.conversion.repliedToInterested)} of replies.</p>
              <p className="text-caption m-0 mt-1" style={{ color: 'var(--text-muted)' }}>{c.progress.note}</p>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {c.status === 'DRAFT' && (confirm === c.id ? (
              <>
                <button type="button" disabled={busy !== null} onClick={() => void act(c.id, `/campaigns/${c.id}/launch`, undefined, 'Launched. The 30 days start now.')} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Yes, launch for 30 days</button>
                <button type="button" onClick={() => setConfirm(null)} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Not yet</button>
              </>
            ) : <button type="button" onClick={() => setConfirm(c.id)} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Launch</button>)}
            {c.status === 'ACTIVE' && (
              <>
                <label className="text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Searches to queue
                  <select value={rounds} onChange={(e) => setRounds(e.target.value)} className="input-field h-11 px-3 ml-2">{[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select>
                </label>
                <button type="button" disabled={busy !== null} onClick={() => void act(`d${c.id}`, `/campaigns/${c.id}/discover`, { rounds: Number(rounds) }, 'Searches queued. Run steps from the command centre, or let the schedule do it.')} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Find prospects</button>
                <button type="button" disabled={busy !== null} onClick={() => void act(`p${c.id}`, `/campaigns/${c.id}/pause`, undefined, 'Paused.')} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Pause</button>
              </>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
