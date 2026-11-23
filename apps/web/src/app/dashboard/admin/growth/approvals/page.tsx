'use client';
import React, { useState } from 'react';
import Link from 'next/link';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import { GrowthNav, Notice, growthSend, useGrowth, AGENT_NAME, num } from '@/components/growth/GrowthParts';
import { errorText } from '@/lib/errors';

/**
 * Approval centre. Two gates: a step that would start contacting people waits for you,
 * then each message draft waits for you. Oyinca never sends anything: an approved
 * draft is for you to send yourself, and you record it as sent afterwards.
 */
type Task = { id: string; agentKey: string; objective: string; campaign: { name: string } | null };
type Draft = { id: string; channel: string; subject: string | null; body: string; reason: string | null; status: string; lead: { name: string; handle: string | null; profileUrl: string; score: number; publicContact: string | null; suppressed: boolean } };
type Approvals = { tasks: Task[]; drafts: Draft[]; needsInput: Task[] };
type Count = { kind: string; status: string; _count: { _all: number } };
const STUDIO_LABEL: Record<string, string> = { CONTENT_IDEA: 'content ideas', PARTNER_PROPOSAL: 'partnership proposals', CS_FOLLOWUP: 'help messages', ISSUE_REPORT: 'product issues' };

export default function GrowthApprovals() {
  const a = useGrowth<Approvals>('/approvals');
  const ready = useGrowth<Draft[]>('/drafts?status=APPROVED');
  const counts = useGrowth<Count[]>('/artifacts/counts');
  const studioWaiting = (counts.data ?? []).filter((c) => c.status === 'DRAFT' && STUDIO_LABEL[c.kind]);
  const [busy, setBusy] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const reloadAll = async () => { await a.reload(); await ready.reload(); };
  const act = async (key: string, path: string, body?: unknown, done?: string) => {
    if (busy) return;
    setBusy(key); setNotice(null);
    try { await growthSend(path, 'POST', body); if (done) setNotice({ text: done, tone: 'success' }); await reloadAll(); }
    catch (e) { setNotice({ text: errorText(e) || 'Couldn’t do that. Nothing was changed.', tone: 'error' }); } finally { setBusy(null); }
  };
  const saveEdit = async (d: Draft) => {
    if (busy) return;
    setBusy(d.id); setNotice(null);
    try { await growthSend(`/drafts/${d.id}`, 'PATCH', { body: edits[d.id] }); setEdits((x) => { const n = { ...x }; delete n[d.id]; return n; }); setNotice({ text: 'Edit saved.', tone: 'success' }); await reloadAll(); }
    catch (e) { setNotice({ text: errorText(e) || 'Couldn’t save that edit.', tone: 'error' }); } finally { setBusy(null); }
  };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setNotice({ text: 'Copied.', tone: 'success' }); } catch { setNotice({ text: 'Couldn’t copy. Select the text instead.', tone: 'error' }); } };

  if (a.loading || a.error || !a.data) return <PageStatus title="Approvals" subtitle="Everything that waits for you." error={a.error} onRetry={() => void reloadAll()} retryLabel="Try again" />;

  return (
    <div className="space-y-6 max-w-4xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Approvals" subtitle="Nothing is contacted until you approve it, and Oyinca never sends for you." />
      <GrowthNav />
      <Notice notice={notice} />

      <section aria-label="Steps waiting" className="space-y-3">
        <h2 className="text-h3 m-0">Steps waiting for you · {num(a.data.tasks.length)}</h2>
        {a.data.tasks.length === 0 ? <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>No steps are waiting.</p> : a.data.tasks.map((t) => (
          <div key={t.id} className="surface-tile p-3.5 space-y-2">
            <p className="text-body-sm font-semibold m-0">{AGENT_NAME[t.agentKey] ?? t.agentKey}{t.campaign ? ` · ${t.campaign.name}` : ''}</p>
            <p className="text-body-sm m-0" style={{ color: 'var(--text-primary)' }}>{t.objective}</p>
            <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>{t.agentKey === 'partnership' ? 'Approving lets this agent draft partnership proposals. It sends nothing and promises no money; you review every proposal in the Studio.' : 'Approving lets this agent write message drafts for qualified prospects. It sends nothing; you still review every draft.'}</p>
            <div className="flex gap-2">
              <button type="button" disabled={busy !== null} onClick={() => void act(t.id, `/tasks/${t.id}/approve`, undefined, 'Approved. Run the next step to start it.')} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Approve</button>
              <button type="button" disabled={busy !== null} onClick={() => void act(t.id, `/tasks/${t.id}/cancel`, undefined, 'Cancelled.')} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Cancel</button>
            </div>
          </div>
        ))}
      </section>

      {studioWaiting.length > 0 && (
        <section aria-label="Studio items waiting" className="space-y-2">
          <h2 className="text-h3 m-0">Also waiting in the Studio</h2>
          <p className="text-body-sm m-0" style={{ color: 'var(--text-primary)' }}>{studioWaiting.map((c) => `${num(c._count._all)} ${STUDIO_LABEL[c.kind]}`).join(' · ')}</p>
          <Link href="/dashboard/admin/growth/studio" className="link-neutral inline-flex min-h-[44px] items-center text-body-sm font-semibold hover:underline">Review them in the Studio</Link>
        </section>
      )}

      {a.data.needsInput.length > 0 && (
        <section aria-label="Needs prospects" className="space-y-2">
          <h2 className="text-h3 m-0">Waiting for prospects · {a.data.needsInput.length}</h2>
          {a.data.needsInput.map((t) => <p key={t.id} className="text-body-sm m-0" style={{ color: 'var(--text-primary)' }}>{t.objective}</p>)}
          <Link href="/dashboard/admin/growth/crm" className="link-neutral inline-flex min-h-[44px] items-center text-body-sm font-semibold hover:underline">Paste prospects on the Prospects page</Link>
        </section>
      )}

      <section aria-label="Drafts to review" className="space-y-3">
        <h2 className="text-h3 m-0">Drafts to review · {num(a.data.drafts.length)}</h2>
        {a.data.drafts.length === 0 ? <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>No drafts are waiting.</p> : a.data.drafts.map((d) => (
          <div key={d.id} className="surface-tile p-3.5 space-y-2">
            <p className="text-body-sm font-semibold m-0">
              To <a href={d.lead.profileUrl} target="_blank" rel="noopener noreferrer" className="link-neutral hover:underline">{d.lead.name}{d.lead.handle ? ` (@${d.lead.handle})` : ''}</a> · {d.channel.replace('_', ' ').toLowerCase()} · score {d.lead.score}
            </p>
            {d.subject && <p className="text-body-sm m-0" style={{ color: 'var(--text-primary)' }}>Subject: {d.subject}</p>}
            <textarea value={edits[d.id] ?? d.body} onChange={(e) => setEdits((x) => ({ ...x, [d.id]: e.target.value }))} rows={7} maxLength={1200} className="input-field w-full text-body px-3.5 py-3" aria-label="Message draft" />
            {d.reason && <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>Why this person: {d.reason}</p>}
            <div className="flex flex-wrap gap-2">
              {edits[d.id] !== undefined && <button type="button" disabled={busy !== null} onClick={() => void saveEdit(d)} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Save edit</button>}
              <button type="button" disabled={busy !== null || edits[d.id] !== undefined || d.lead.suppressed} onClick={() => void act(d.id, `/drafts/${d.id}/approve`, undefined, 'Approved. Send it yourself, then mark it as sent below.')} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Approve</button>
              <button type="button" disabled={busy !== null} onClick={() => void act(d.id, `/drafts/${d.id}/reject`, undefined, 'Rejected.')} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Reject</button>
            </div>
            {edits[d.id] !== undefined && <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>Save your edit before approving.</p>}
          </div>
        ))}
      </section>

      <section aria-label="Approved, ready for you to send" className="space-y-3">
        <h2 className="text-h3 m-0">Approved, for you to send · {num((ready.data ?? []).length)}</h2>
        <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>Copy the message, send it from your own account, then record it. That starts the follow-up date.</p>
        {(ready.data ?? []).map((d) => (
          <div key={d.id} className="surface-tile p-3.5 space-y-2">
            <p className="text-body-sm font-semibold m-0">{d.lead.name} · {d.lead.publicContact ?? d.lead.profileUrl}</p>
            {d.subject && <p className="text-body-sm m-0">Subject: {d.subject}</p>}
            <p className="text-body-sm m-0 whitespace-pre-wrap break-words" style={{ color: 'var(--text-primary)' }}>{d.body}</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => void copy(`${d.subject ? `${d.subject}\n\n` : ''}${d.body}`)} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Copy</button>
              <button type="button" disabled={busy !== null} onClick={() => void act(d.id, `/drafts/${d.id}/sent`, undefined, 'Recorded as sent. Follow-up date set.')} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">I sent it</button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
