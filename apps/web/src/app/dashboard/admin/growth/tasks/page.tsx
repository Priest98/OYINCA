'use client';
import React, { useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import { GrowthNav, Notice, TaskBadge, TASK_LABEL, AGENT_NAME, growthSend, useGrowth, when, GROWTH_BASE } from '@/components/growth/GrowthParts';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';

/** Every Growth OS task with its history, so you can see who did what and why a step is waiting. */
type Task = { id: string; agentKey: string; assignedBy: string; objective: string; status: string; attempts: number; maxAttempts: number; error: string | null; updatedAt: string; dependsOnId: string | null; campaign: { name: string } | null };
type Influence = { refs: { id: string; title: string; author: string; heading: string | null; crossAgent: boolean }[]; applied: { ref: string; principle: string; title: string }[] | null; createdAt: string };
type Detail = Task & { input: unknown; output: unknown; expectedOutput: string | null; events: { id: string; type: string; message: string; at: string }[]; influences?: Influence[] };

const json = (v: unknown) => { const s = JSON.stringify(v, null, 2) ?? ''; return s.length > 3000 ? `${s.slice(0, 3000)}\n…` : s; };

export default function GrowthTasks() {
  const [status, setStatus] = useState('');
  const [agent, setAgent] = useState('');
  const query = `/tasks?${new URLSearchParams({ ...(status ? { status } : {}), ...(agent ? { agent } : {}) }).toString()}`;
  const tasks = useGrowth<Task[]>(query);
  const [open, setOpen] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const show = async (id: string) => {
    try { setOpen(await apiFetch<Detail>(`${GROWTH_BASE}/tasks/${id}`)); } catch (e) { setNotice({ text: errorText(e) || 'Couldn’t open that task.', tone: 'error' }); }
  };
  const act = async (id: string, what: 'approve' | 'cancel' | 'retry') => {
    if (busy) return;
    setBusy(true); setNotice(null);
    try { await growthSend(`/tasks/${id}/${what}`, 'POST'); await tasks.reload(); await show(id); }
    catch (e) { setNotice({ text: errorText(e) || 'Couldn’t do that.', tone: 'error' }); } finally { setBusy(false); }
  };

  if (tasks.loading || tasks.error || !tasks.data) return <PageStatus title="Tasks" subtitle="What each agent has been asked to do." error={tasks.error} onRetry={() => void tasks.reload()} retryLabel="Try again" />;

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Tasks" subtitle="What each agent has been asked to do, and what happened." />
      <GrowthNav />
      <Notice notice={notice} />
      <div className="flex flex-wrap gap-3">
        <label className="text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Status
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="input-field h-11 px-3 mt-1 block">
            <option value="">All</option>
            {Object.entries(TASK_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Agent
          <select value={agent} onChange={(e) => setAgent(e.target.value)} className="input-field h-11 px-3 mt-1 block">
            <option value="">All</option>
            {Object.entries(AGENT_NAME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      {tasks.data.length === 0 ? <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>No tasks yet. Give a goal on the command centre.</p> : (
        <ul className="space-y-2">
          {tasks.data.map((t) => (
            <li key={t.id} className="surface-tile p-3.5 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <TaskBadge status={t.status} />
                <span className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{AGENT_NAME[t.agentKey] ?? t.agentKey}</span>
                <span className="text-caption" style={{ color: 'var(--text-muted)' }}>{t.campaign?.name ?? 'No campaign'} · attempt {t.attempts}/{t.maxAttempts} · {when(t.updatedAt)}</span>
              </div>
              <p className="text-body-sm m-0 break-words" style={{ color: 'var(--text-primary)' }}>{t.objective}</p>
              {t.error && <p className="text-caption m-0" style={{ color: 'var(--accent-warning)' }}>{t.error}</p>}
              <button type="button" onClick={() => void show(t.id)} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Details</button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <section aria-label="Task details" className="exec-card p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><TaskBadge status={open.status} /><p className="text-body font-semibold mt-2 mb-0 break-words" style={{ color: 'var(--text-primary)' }}>{open.objective}</p>
              <p className="text-caption mt-1 mb-0" style={{ color: 'var(--text-muted)' }}>Assigned by {open.assignedBy}{open.dependsOnId ? ' · waits for an earlier step' : ''}</p></div>
            <button type="button" onClick={() => setOpen(null)} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Close</button>
          </div>
          <div className="flex flex-wrap gap-2">
            {open.status === 'WAITING_FOR_APPROVAL' && <button type="button" disabled={busy} onClick={() => void act(open.id, 'approve')} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Approve</button>}
            {open.status === 'FAILED' && <button type="button" disabled={busy} onClick={() => void act(open.id, 'retry')} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Try again</button>}
            {!['COMPLETED', 'FAILED', 'CANCELLED'].includes(open.status) && <button type="button" disabled={busy} onClick={() => void act(open.id, 'cancel')} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Cancel</button>}
          </div>
          {(open.influences ?? []).length > 0 && (
            <div className="space-y-1">
              <h3 className="text-body font-semibold m-0">Knowledge that influenced this</h3>
              {(open.influences ?? []).map((inf, i) => (
                <div key={i} className="text-body-sm" style={{ color: 'var(--text-primary)' }}>
                  <p className="m-0" style={{ color: 'var(--text-muted)' }}>Read: {inf.refs.map((r) => `${r.title} (${r.author})${r.crossAgent ? ', from another agent’s library' : ''}`).join('; ') || 'nothing relevant found'}</p>
                  {(inf.applied ?? []).map((a) => <p key={a.ref} className="m-0">Applied from {a.title}: {a.principle}</p>)}
                  {!(inf.applied ?? []).length && <p className="m-0" style={{ color: 'var(--text-muted)' }}>The agent reported no principle as applied: the result is its own recommendation.</p>}
                </div>
              ))}
            </div>
          )}
          <h3 className="text-body font-semibold m-0">History</h3>
          <ul className="space-y-1">{open.events.map((e) => <li key={e.id} className="text-body-sm" style={{ color: 'var(--text-primary)' }}><span style={{ color: 'var(--text-muted)' }}>{when(e.at)} · </span>{e.message}</li>)}</ul>
          {open.output != null && <details><summary className="text-body-sm font-semibold cursor-pointer">Result</summary><pre className="text-caption overflow-x-auto p-3 surface-tile whitespace-pre-wrap break-words">{json(open.output)}</pre></details>}
          {open.input != null && <details><summary className="text-body-sm font-semibold cursor-pointer">What it was given</summary><pre className="text-caption overflow-x-auto p-3 surface-tile whitespace-pre-wrap break-words">{json(open.input)}</pre></details>}
        </section>
      )}
    </div>
  );
}
