'use client';
/* eslint-disable @typescript-eslint/no-explicit-any -- artifact data is free-form JSON written by the agents and validated server-side; each view reads only the fields it shows */
import React, { useMemo, useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import Badge from '@/components/ui/Badge';
import { GrowthNav, Notice, growthSend, useGrowth, when } from '@/components/growth/GrowthParts';
import { errorText } from '@/lib/errors';

/**
 * Everything the content, partnership, customer-success, product, analytics and research agents produce.
 * Items wait here for review. Posting, sending and publishing are done by a person; the buttons only record it.
 */
type Artifact = { id: string; kind: string; agentKey: string; title: string; data: any; status: string; scheduledFor: string | null; createdAt: string };
const TABS: { kind: string; label: string }[] = [
  { kind: 'CONTENT_IDEA', label: 'Content ideas' }, { kind: 'CALENDAR', label: 'Calendar' }, { kind: 'PARTNER_PROPOSAL', label: 'Partner proposals' },
  { kind: 'CS_FOLLOWUP', label: 'Help messages' }, { kind: 'SUPPORT_TRIAGE', label: 'Support triage' }, { kind: 'ISSUE_REPORT', label: 'Issues' }, { kind: 'REPORTS', label: 'Reports' },
];
const REVIEWABLE = ['CONTENT_IDEA', 'PARTNER_PROPOSAL', 'CS_FOLLOWUP', 'ISSUE_REPORT'];
const DONE_LABEL: Record<string, string> = { CONTENT_IDEA: 'I posted it', PARTNER_PROPOSAL: 'I sent it', CS_FOLLOWUP: 'I sent it', ISSUE_REPORT: 'Handled' };
const STATUS: Record<string, string> = { DRAFT: 'Needs review', APPROVED: 'Approved', REJECTED: 'Rejected', POSTED: 'Posted', SENT: 'Sent', READY: 'Ready' };

export default function GrowthStudio() {
  const list = useGrowth<Artifact[]>('/artifacts');
  const [tab, setTab] = useState('CONTENT_IDEA');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const act = async (id: string, action: 'approve' | 'reject' | 'done') => {
    if (busy) return;
    setBusy(id); setNotice(null);
    try { await growthSend(`/artifacts/${id}/${action}`, 'POST'); await list.reload(); }
    catch (e) { setNotice({ text: errorText(e) || 'Couldn’t update that item.', tone: 'error' }); } finally { setBusy(null); }
  };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setNotice({ text: 'Copied.', tone: 'success' }); } catch { setNotice({ text: 'Couldn’t copy. Select the text instead.', tone: 'error' }); } };

  const items = useMemo(() => {
    const all = list.data ?? [];
    if (tab === 'CALENDAR') return all.filter((a) => a.kind === 'CONTENT_IDEA' && a.scheduledFor).sort((a, b) => +new Date(a.scheduledFor!) - +new Date(b.scheduledFor!));
    if (tab === 'REPORTS') return all.filter((a) => a.kind === 'METRICS_REPORT' || a.kind === 'MARKET_REPORT');
    return all.filter((a) => a.kind === tab);
  }, [list.data, tab]);

  if (list.loading || list.error || !list.data) return <PageStatus title="Studio" subtitle="Ideas, proposals, reports." error={list.error} onRetry={() => void list.reload()} retryLabel="Try again" />;
  const count = (kind: string) => (list.data ?? []).filter((a) => (kind === 'CALENDAR' ? a.kind === 'CONTENT_IDEA' && a.scheduledFor : kind === 'REPORTS' ? a.kind.endsWith('_REPORT') && a.kind !== 'ISSUE_REPORT' : a.kind === kind) && (a.status === 'DRAFT')).length;

  return (
    <div className="space-y-6 max-w-4xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Studio" subtitle="Review what the agents wrote. You post and send; Oyinca records it." />
      <GrowthNav />
      <div role="tablist" aria-label="Studio sections" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.kind} type="button" role="tab" aria-selected={tab === t.kind} onClick={() => setTab(t.kind)}
            className={`${tab === t.kind ? 'btn-primary' : 'btn-secondary'} px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target`}>
            {t.label}{count(t.kind) ? ` (${count(t.kind)})` : ''}
          </button>
        ))}
      </div>
      <Notice notice={notice} />
      {items.length === 0 && <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>Nothing here yet. Give an agent work on the Agents page.</p>}
      <div className="space-y-3">
        {items.map((a) => (
          <article key={a.id} className="surface-tile p-3.5 space-y-2" style={{ opacity: busy === a.id ? 0.6 : 1 }}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 className="text-body font-semibold m-0 min-w-0" style={{ color: 'var(--text-primary)' }}>{a.title}</h2>
              <Badge variant={a.status === 'DRAFT' ? 'warning' : a.status === 'REJECTED' ? 'neutral' : 'success'}>{STATUS[a.status] ?? a.status}</Badge>
            </div>
            <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>{when(a.createdAt)}{a.scheduledFor ? ` · planned for ${when(a.scheduledFor)}` : ''}</p>
            <Body a={a} onCopy={copy} />
            {REVIEWABLE.includes(a.kind) && (
              <div className="flex flex-wrap gap-2 pt-1">
                {a.status === 'DRAFT' && <button type="button" disabled={busy !== null} onClick={() => void act(a.id, 'approve')} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Approve</button>}
                {(a.status === 'DRAFT' || a.status === 'APPROVED') && <button type="button" disabled={busy !== null} onClick={() => void act(a.id, 'reject')} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Reject</button>}
                {a.status === 'APPROVED' && <button type="button" disabled={busy !== null} onClick={() => void act(a.id, 'done')} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">{DONE_LABEL[a.kind]}</button>}
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

function Line({ k, v }: { k: string; v?: React.ReactNode }) {
  if (v == null || v === '') return null;
  return <p className="text-body-sm m-0" style={{ color: 'var(--text-primary)' }}><span style={{ color: 'var(--text-muted)' }}>{k}: </span>{v}</p>;
}

function Body({ a, onCopy }: { a: Artifact; onCopy: (t: string) => void }) {
  const d = a.data ?? {};
  switch (a.kind) {
    case 'CONTENT_IDEA': return (<>
      <Line k="Pillar" v={String(d.pillar ?? '').replace(/_/g, ' ')} /><Line k="Audience" v={d.audience} /><Line k="Objective" v={d.objective} /><Line k="Hook" v={d.hook} />
      <Line k="Script" v={d.script} /><Line k="Visual direction" v={d.visualDirection} /><Line k="Caption" v={d.caption} /><Line k="Call to action" v={d.cta} /><Line k="What we expect" v={d.hypothesis} />
      <button type="button" onClick={() => onCopy(`${d.hook}\n\n${d.script}\n\n${d.caption}`)} className="btn-secondary px-3 py-2 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Copy</button></>);
    case 'PARTNER_PROPOSAL': return (<>
      <Line k="To" v={<a href={d.profileUrl} target="_blank" rel="noopener noreferrer" className="link-neutral hover:underline">{d.name}</a>} /><Line k="Subject" v={d.subject} /><Line k="Kind of incentive" v={String(d.incentive ?? '').replace(/_/g, ' ')} />
      <p className="text-body-sm m-0 whitespace-pre-wrap break-words">{d.body}</p><Line k="Why this creator" v={d.reason} /><Line k="Financial terms" v={d.financialTerms} />
      <button type="button" onClick={() => onCopy(`${d.subject}\n\n${d.body}`)} className="btn-secondary px-3 py-2 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Copy</button></>);
    case 'CS_FOLLOWUP': return (<>
      <Line k="Stage" v={String(d.stage ?? '').toLowerCase()} /><Line k="Accounts" v={d.accounts} /><Line k="Subject" v={d.subject} /><p className="text-body-sm m-0 whitespace-pre-wrap break-words">{d.body}</p><Line k="Note" v={d.note} />
      <button type="button" onClick={() => onCopy(`${d.subject}\n\n${d.body}`)} className="btn-secondary px-3 py-2 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Copy</button></>);
    case 'SUPPORT_TRIAGE': return (<>
      <Line k="Escalated to a person" v={`${d.escalated} of ${d.items?.length ?? 0}`} />
      <ul className="m-0 pl-5 list-disc text-body-sm">{(d.items ?? []).map((i: any, n: number) => <li key={n}>{i.text}{i.escalate ? ` — for a person: ${String(i.escalate).replace('_', ' ')}` : ''}{i.injected ? ' — contains instructions, ignored' : ''}</li>)}</ul><Line k="Note" v={d.note} /></>);
    case 'ISSUE_REPORT': return (<>
      <Line k="Area" v={String(d.area ?? '').replace('_', ' ')} /><Line k="Severity" v={d.severity} />
      <ul className="m-0 pl-5 list-disc text-body-sm">{(d.evidence ?? []).map((e: string, n: number) => <li key={n}>“{e}”</li>)}</ul><Line k="Suggestion" v={d.suggestion} /><Line k="Note" v={d.note} /></>);
    case 'MARKET_REPORT': return (<>
      <ul className="m-0 pl-5 list-disc text-body-sm">{(d.findings ?? []).map((f: any, n: number) => (
        <li key={n}>{f.claim} <span style={{ color: 'var(--text-muted)' }}>({f.confidence}{f.verified ? ', sourced' : ', unverified'}{f.url ? '' : ''})</span>{f.url && <> <a href={f.url} target="_blank" rel="noopener noreferrer" className="link-neutral hover:underline">{f.sourceId}</a></>}</li>))}</ul>
      <Line k="Recommended niches" v={(d.niches ?? []).join(', ')} /><Line k="Caveats" v={d.caveats} /><Line k="Note" v={d.note} /></>);
    case 'METRICS_REPORT': return (<>
      <Line k="Headline" v={d.headline} />{(d.bottlenecks ?? []).map((b: any, n: number) => <Line key={n} k={b.stage} v={b.evidence} />)}
      <ul className="m-0 pl-5 list-disc text-body-sm">{(d.experiments ?? []).map((e: any, n: number) => <li key={n}>{e.idea} <span style={{ color: 'var(--text-muted)' }}>(watch {e.metricToWatch})</span></li>)}</ul><Line k="Warning" v={d.note} /></>);
    default: return null;
  }
}
