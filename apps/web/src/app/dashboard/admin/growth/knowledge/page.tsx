'use client';
import React, { useEffect, useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import Badge from '@/components/ui/Badge';
import { GrowthNav, Notice, growthSend, useGrowth, when, AGENT_NAME, GROWTH_BASE } from '@/components/growth/GrowthParts';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { extractFile, splitParts } from '@/components/growth/extractText';

/**
 * Knowledge Library: the books and notes each agent reads, their constitutions, what they have
 * learned (only with your approval), whether the knowledge improves their work, and which sources
 * influenced each recommendation.
 */
type Doc = { id: string; builtinKey: string | null; title: string; author: string; publication: string | null; kind: string; source: string; sourceNote: string | null; format: string; agents: string[]; primaryFor: string[]; topics: string[]; status: string; enabled: boolean; quality: number; qualityNote: string | null; rightsBasis: string | null; chunkCount: number; createdAt: string };
type Chunk = { id: string; idx: number; heading: string | null; text: string };
type Constitution = { agent: string; name: string; version: number; updatedBy: string | null; updatedAt: string | null; editable: Record<string, string | string[]>; core: { nonNegotiables: string[]; toolPermissions: string[]; humanOnly: string[] }; knowledgeSources: { id: string; title: string; author: string; role: string; enabled: boolean; status: string }[]; versions: { version: number; changedBy: string | null; reason: string | null; createdAt: string }[] };
type Proposal = { id: string; agentKey: string; title: string; change: string; rationale: string; evidence: string[]; status: string; createdAt: string; reviewedBy: string | null };
type Learning = { agents: { agent: string; name: string; outcomes: number; enoughEvidence: boolean; completionRate: number | null; kinds: { kind: string; total: number; successRate: number | null; prevSuccessRate: number | null; change: number | null }[]; learnedProcedures: number; version: number }[]; pendingProposals: number; minEvidence: number };
type EvalRow = { key: string; agent: string; title: string; tests: string; pending: boolean; difference: number | null; withDoctrine: Res | null; withoutDoctrine: Res | null };
type Res = { score: number | null; passed: boolean | null; status: string; at: string; details: { checks?: { name: string; pass: boolean; detail?: string }[]; error?: string | null } | null };
type Retrieval = { id: string; taskId: string | null; agentKey: string; query: string; refs: { id: string; title: string; author: string; heading: string | null; crossAgent: boolean; tier?: string; matched: string[] }[]; applied: { ref: string; principle: string; title: string }[] | null; createdAt: string };

const SECTIONS = ['Library', 'Upload', 'Knowledge pack', 'Constitutions', 'Learning', 'Evaluations', 'Influence'] as const;
const AGENT_ID: Record<string, string> = { growth_manager: 'agent_01_cgo', market_intel: 'agent_02_market_intel', content_strategy: 'agent_03_content_strategy', content_ops: 'agent_04_content_ops', lead_gen: 'agent_05_lead_gen', outreach: 'agent_06_outreach', partnership: 'agent_07_partnerships', customer_success: 'agent_08_customer_success', analytics: 'agent_09_growth_analytics', product_intel: 'agent_10_product_intel' };
const TIER: Record<string, string> = { primary_bible: 'primary', supporting: 'supporting', cross_agent: 'another agent’s book' };
const AGENTS = Object.keys(AGENT_NAME);
const RIGHTS = [['OWN_WORK', 'My own work'], ['LICENSED_COPY', 'A copy I am licensed to use this way'], ['PUBLIC_DOMAIN', 'Public domain'], ['OPEN_LICENCE', 'Open licence (e.g. Creative Commons)'], ['INDEPENDENT_SUMMARY', 'A summary I wrote myself']];
const FIELDS: [string, string, boolean][] = [['mission', 'Mission', false], ['philosophy', 'Operating philosophy', false], ['responsibilities', 'Responsibilities', true], ['decisionPrinciples', 'Decision principles', true], ['successMetrics', 'Success metrics', true], ['failureConditions', 'Failure conditions', true], ['escalation', 'Escalation', true], ['learnedProcedures', 'Learned procedures (from approved proposals)', true]];
const btn = 'px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60';
const muted = { color: 'var(--text-muted)' } as const;
const sec = { color: 'var(--text-secondary)' } as const;

export default function GrowthKnowledge() {
  const [tab, setTab] = useState<(typeof SECTIONS)[number]>('Library');
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Knowledge" subtitle="What each agent reads, the rules it follows, and what it has learned. Nothing changes an agent without you." />
      <GrowthNav />
      <div role="tablist" aria-label="Knowledge sections" className="flex flex-wrap gap-2">
        {SECTIONS.map((s) => <button key={s} role="tab" aria-selected={tab === s} type="button" onClick={() => { setTab(s); setNotice(null); }} className={`${tab === s ? 'btn-primary' : 'btn-secondary'} ${btn}`}>{s}</button>)}
      </div>
      <Notice notice={notice} />
      {tab === 'Library' && <Library onNotice={setNotice} />}
      {tab === 'Upload' && <Upload onNotice={setNotice} onDone={() => setTab('Library')} />}
      {tab === 'Knowledge pack' && <PackImport onNotice={setNotice} onDone={() => setTab('Library')} />}
      {tab === 'Constitutions' && <Constitutions onNotice={setNotice} />}
      {tab === 'Learning' && <LearningView onNotice={setNotice} />}
      {tab === 'Evaluations' && <Evaluations onNotice={setNotice} />}
      {tab === 'Influence' && <Influence />}
    </div>
  );
}

type NoticeFn = (n: { text: string; tone: 'success' | 'error' } | null) => void;

function Library({ onNotice }: { onNotice: NoticeFn }) {
  const docs = useGrowth<Doc[]>('/knowledge/docs');
  const [open, setOpen] = useState<{ doc: Doc; chunks: Chunk[] } | null>(null);
  const [assign, setAssign] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>, done: string) => {
    if (busy) return; setBusy(true); onNotice(null);
    try { await fn(); onNotice({ text: done, tone: 'success' }); await docs.reload(); } catch (e) { onNotice({ text: errorText(e) || 'Couldn’t do that.', tone: 'error' }); } finally { setBusy(false); }
  };
  if (docs.loading || docs.error || !docs.data) return <PageStatus title="Library" subtitle="Loading the library." error={docs.error} onRetry={() => void docs.reload()} retryLabel="Try again" />;
  if (!docs.data.length) return (
    <div className="surface-tile p-4 space-y-2">
      <p className="text-body-sm m-0">The library is empty. Load the built-in framework notes (Oyinca’s own notes on each agent’s books; no book text).</p>
      <button type="button" disabled={busy} onClick={() => void act(() => growthSend('/knowledge/seed', 'POST'), 'Library loaded.')} className={`btn-primary ${btn}`}>Load the built-in notes</button>
    </div>
  );
  return (
    <div className="space-y-3">
      <p className="text-caption m-0" style={muted}>Built-in notes are written by Oyinca in its own words and credit the book; they contain no text from it. Uploads are only searchable once checked.</p>
      <ul className="space-y-2">
        {docs.data.map((d) => {
          const chosen = assign[d.id] ?? d.agents;
          return (
            <li key={d.id} className="surface-tile p-3.5 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-body-sm font-semibold m-0">{d.title} <span style={sec}>· {d.author}</span></p>
                <Badge variant={d.status === 'READY' && d.enabled ? 'success' : d.status === 'NEEDS_REVIEW' || d.status === 'FAILED' ? 'warning' : 'neutral'}>{d.status === 'RETIRED' ? 'Retired' : !d.enabled ? 'Disabled' : d.status === 'READY' ? 'In use' : d.status === 'NEEDS_REVIEW' ? 'Held for review' : d.status === 'FAILED' ? 'Failed' : 'Processing'}</Badge>
                {d.agents.map((a) => <Badge key={a} variant="neutral">{AGENT_ID[a]} · {d.primaryFor.includes(a) ? 'primary bible' : 'supporting'}</Badge>)}
              </div>
              <p className="text-caption m-0" style={muted}>{d.kind.replace('_', ' ').toLowerCase()} · {d.publication ?? 'no publication details'} · {d.source === 'UPLOAD' ? `uploaded (${d.format}, ${d.rightsBasis?.replace('_', ' ').toLowerCase()})` : d.source === 'FOUNDER_PACK' ? 'your approved doctrine pack' : 'built-in notes'} · {d.chunkCount} passages · extraction quality {d.quality}/100 · added {when(d.createdAt)}</p>
              {d.qualityNote && d.source === 'UPLOAD' && <p className="text-caption m-0" style={sec}>{d.qualityNote}</p>}
              {d.topics.length > 0 && <p className="text-caption m-0" style={muted}>Frameworks and topics: {d.topics.join(', ')}</p>}
              <details>
                <summary className="text-body-sm font-semibold cursor-pointer min-h-[44px] flex items-center" style={sec}>Assigned to {d.agents.length} agent(s)</summary>
                <div className="flex flex-wrap gap-3 mt-2">
                  {AGENTS.map((a) => (
                    <label key={a} className="text-body-sm flex items-center gap-2 min-h-[44px]">
                      <input type="checkbox" checked={chosen.includes(a)} onChange={(e) => setAssign((x) => ({ ...x, [d.id]: e.target.checked ? [...chosen, a] : chosen.filter((y) => y !== a) }))} />{AGENT_NAME[a]}
                    </label>
                  ))}
                </div>
                <button type="button" disabled={busy || !assign[d.id]} onClick={() => void act(() => growthSend(`/knowledge/docs/${d.id}`, 'PATCH', { agents: chosen }), 'Assignments saved.')} className={`btn-secondary ${btn} mt-2`}>Save assignments</button>
              </details>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={async () => { try { setOpen(open?.doc.id === d.id ? null : await apiFetch(`${GROWTH_BASE}/knowledge/docs/${d.id}`)); } catch (e) { onNotice({ text: errorText(e) || 'Couldn’t open it.', tone: 'error' }); } }} className={`btn-secondary ${btn}`}>{open?.doc.id === d.id ? 'Hide passages' : 'Review extracted passages'}</button>
                <button type="button" disabled={busy} onClick={() => void act(() => growthSend(`/knowledge/docs/${d.id}`, 'PATCH', { enabled: !d.enabled }), d.enabled ? 'Disabled. Agents will not read it.' : 'Enabled.')} className={`btn-secondary ${btn}`}>{d.enabled ? 'Disable' : 'Enable'}</button>
                {d.status === 'NEEDS_REVIEW' && <button type="button" disabled={busy} onClick={() => void act(() => growthSend(`/knowledge/docs/${d.id}`, 'PATCH', { approveReview: true }), 'Released. Agents will treat it as reference data only.')} className={`btn-primary ${btn}`}>I have read it: release</button>}
              </div>
              {open?.doc.id === d.id && (
                <ol className="space-y-2 max-h-[480px] overflow-auto pl-0 list-none">
                  {open.chunks.map((c) => <li key={c.id} className="text-caption p-2 rounded-[var(--radius-sm)]" style={{ background: 'var(--surface-2, transparent)', whiteSpace: 'pre-wrap' }}>{c.heading && <strong>{c.heading}{'\n'}</strong>}{c.text}</li>)}
                </ol>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Upload({ onNotice, onDone }: { onNotice: NoticeFn; onDone: () => void }) {
  const [f, setF] = useState({ title: '', author: '', publication: '', kind: 'BOOK', topics: '', rightsBasis: '', text: '' });
  const [agents, setAgents] = useState<string[]>([]);
  const [rights, setRights] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (progress) return;
    onNotice(null);
    try {
      setProgress('Reading the file…');
      const ex = file ? await extractFile(file) : { text: f.text, format: 'txt', note: '' };
      if (ex.text.trim().length < 200) throw new Error('There is too little text to use. A scanned PDF has no text layer; paste the text instead.');
      const parts = splitParts(ex.text);
      setProgress('Saving…');
      const doc = await growthSend<{ id: string }>('/knowledge/docs', 'POST', { title: f.title, author: f.author, publication: f.publication, kind: f.kind, topics: f.topics, agents, rightsConfirmed: rights, rightsBasis: f.rightsBasis, format: ex.format });
      for (let i = 0; i < parts.length; i++) { setProgress(`Uploading part ${i + 1} of ${parts.length}…`); await growthSend(`/knowledge/docs/${doc.id}/parts`, 'POST', { part: i, text: parts[i] }); }
      setProgress('Checking…');
      const done = await growthSend<{ status: string; quality: number; qualityNote: string }>(`/knowledge/docs/${doc.id}/finish`, 'POST', { extractionNote: ex.note });
      onNotice({ text: done.status === 'READY' ? `Added. Extraction quality ${done.quality}/100.` : done.status === 'NEEDS_REVIEW' ? 'Saved but held: some passages address an AI. Review and release it in the Library.' : `Not usable: ${done.qualityNote}`, tone: done.status === 'FAILED' ? 'error' : 'success' });
      if (done.status !== 'FAILED') onDone();
    } catch (err) { onNotice({ text: errorText(err) || (err as Error)?.message || 'Couldn’t add that document.', tone: 'error' }); } finally { setProgress(null); }
  };
  const input = (k: keyof typeof f, label: string, ph = '') => (
    <label className="block text-body-sm font-semibold" style={sec}>{label}<input value={f[k]} onChange={(e) => set(k, e.target.value)} placeholder={ph} className="input-field w-full h-11 px-3.5 mt-2" /></label>
  );
  return (
    <form onSubmit={submit} className="surface-tile p-4 space-y-3 max-w-3xl">
      <p className="text-body-sm m-0">Add a book, paper, report or your own notes. Supported: PDF (with a text layer), EPUB without DRM, plain text and Markdown. Text is read in your browser and sent in parts.</p>
      <div className="grid gap-3 sm:grid-cols-2">{input('title', 'Title')}{input('author', 'Author')}{input('publication', 'Publication details', 'Publisher, year')}
        <label className="block text-body-sm font-semibold" style={sec}>Type<select value={f.kind} onChange={(e) => set('kind', e.target.value)} className="input-field w-full h-11 px-3.5 mt-2">{['BOOK', 'PAPER', 'REPORT', 'FRAMEWORK', 'SUMMARY', 'CASE_STUDY', 'LESSONS'].map((k) => <option key={k} value={k}>{k.replace('_', ' ').toLowerCase()}</option>)}</select></label>
      </div>
      {input('topics', 'Topics (comma separated)', 'onboarding, activation')}
      <fieldset><legend className="text-body-sm font-semibold" style={sec}>Assign to agents</legend>
        <div className="flex flex-wrap gap-3 mt-1">{AGENTS.map((a) => <label key={a} className="text-body-sm flex items-center gap-2 min-h-[44px]"><input type="checkbox" checked={agents.includes(a)} onChange={(e) => setAgents((x) => (e.target.checked ? [...x, a] : x.filter((y) => y !== a)))} />{AGENT_NAME[a]}</label>)}</div>
      </fieldset>
      <label className="block text-body-sm font-semibold" style={sec}>File<input type="file" accept=".pdf,.epub,.txt,.md,.markdown,text/plain,application/pdf,application/epub+zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block mt-2 min-h-[44px]" /></label>
      {!file && <label className="block text-body-sm font-semibold" style={sec}>…or paste text<textarea value={f.text} onChange={(e) => set('text', e.target.value)} rows={6} className="input-field w-full text-body px-3.5 py-3 mt-2" /></label>}
      <label className="block text-body-sm font-semibold" style={sec}>Your right to use it<select value={f.rightsBasis} onChange={(e) => set('rightsBasis', e.target.value)} className="input-field w-full h-11 px-3.5 mt-2"><option value="">Choose…</option>{RIGHTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="text-body-sm flex items-start gap-2 min-h-[44px]"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1" />I confirm I have the right to use this document this way. I am not bypassing any copy protection.</label>
      <button type="submit" disabled={!!progress || !rights || !f.rightsBasis || !f.title || !f.author || !agents.length || (!file && f.text.trim().length < 200)} aria-busy={!!progress} className={`btn-primary ${btn}`}>{progress ?? 'Add to the library'}</button>
    </form>
  );
}

function Constitutions({ onNotice }: { onNotice: NoticeFn }) {
  const [agent, setAgent] = useState('growth_manager');
  const c = useGrowth<Constitution>(`/constitutions/${agent}`);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!c.data) return;
    setDraft(Object.fromEntries(FIELDS.map(([k, , list]) => [k, list ? ((c.data!.editable[k] as string[]) ?? []).join('\n') : String(c.data!.editable[k] ?? '')])));
  }, [c.data]);
  const save = async () => {
    if (busy) return; setBusy(true); onNotice(null);
    try {
      const body: Record<string, unknown> = { reason: reason || 'Edited by an admin' };
      for (const [k, , list] of FIELDS) body[k] = list ? (draft[k] ?? '').split('\n').map((x) => x.trim()).filter(Boolean) : draft[k];
      const r = await growthSend<{ version: number; refused: string[] }>(`/constitutions/${agent}`, 'PATCH', body);
      onNotice({ text: r.refused.length ? `Saved as version ${r.version}. ${r.refused.length} line(s) were refused because they tried to change what the agent is allowed to do.` : `Saved as version ${r.version}.`, tone: r.refused.length ? 'error' : 'success' });
      setReason(''); await c.reload();
    } catch (e) { onNotice({ text: errorText(e) || 'Couldn’t save.', tone: 'error' }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <label className="block text-body-sm font-semibold max-w-sm" style={sec}>Agent<select value={agent} onChange={(e) => setAgent(e.target.value)} className="input-field w-full h-11 px-3.5 mt-2">{AGENTS.map((a) => <option key={a} value={a}>{AGENT_NAME[a]}</option>)}</select></label>
      {c.loading || c.error || !c.data ? <PageStatus title="Constitution" subtitle="Loading." error={c.error} onRetry={() => void c.reload()} retryLabel="Try again" /> : (
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <div className="surface-tile p-4 space-y-3">
            <p className="text-caption m-0" style={muted}>Version {c.data.version || 'default'}{c.data.updatedAt ? ` · updated ${when(c.data.updatedAt)}` : ''}. One item per line for lists.</p>
            {FIELDS.map(([k, label, list]) => (
              <label key={k} className="block text-body-sm font-semibold" style={sec}>{label}
                <textarea value={draft[k] ?? ''} onChange={(e) => setDraft((x) => ({ ...x, [k]: e.target.value }))} rows={list ? 4 : 2} className="input-field w-full text-body px-3.5 py-3 mt-2" />
              </label>
            ))}
            <label className="block text-body-sm font-semibold" style={sec}>Why are you changing it?<input value={reason} onChange={(e) => setReason(e.target.value)} className="input-field w-full h-11 px-3.5 mt-2" /></label>
            <button type="button" disabled={busy} onClick={() => void save()} className={`btn-primary ${btn}`}>Save new version</button>
          </div>
          <div className="space-y-3">
            <div className="surface-tile p-4 space-y-2">
              <p className="text-body-sm font-semibold m-0">Fixed rules (cannot be edited)</p>
              <ul className="text-caption pl-5 list-disc m-0">{c.data.core.nonNegotiables.map((x) => <li key={x}>{x}</li>)}</ul>
              <p className="text-body-sm font-semibold m-0 pt-2">Tool permissions</p>
              <ul className="text-caption pl-5 list-disc m-0">{c.data.core.toolPermissions.map((x) => <li key={x}>{x}</li>)}</ul>
              <p className="text-body-sm font-semibold m-0 pt-2">Always for a person</p>
              <ul className="text-caption pl-5 list-disc m-0">{c.data.core.humanOnly.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
            <div className="surface-tile p-4 space-y-1">
              <p className="text-body-sm font-semibold m-0">Knowledge sources</p>
              {c.data.knowledgeSources.map((s) => <p key={s.id} className="text-caption m-0" style={s.enabled ? undefined : muted}>{s.role === 'primary' ? '★ ' : ''}{s.title} · {s.author}{s.enabled ? '' : ' (disabled)'}</p>)}
            </div>
            {c.data.versions.length > 0 && <div className="surface-tile p-4 space-y-1"><p className="text-body-sm font-semibold m-0">History</p>{c.data.versions.map((v) => <p key={v.version} className="text-caption m-0" style={muted}>v{v.version} · {when(v.createdAt)} · {v.reason}</p>)}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function LearningView({ onNotice }: { onNotice: NoticeFn }) {
  const overview = useGrowth<Learning>('/learning');
  const proposals = useGrowth<Proposal[]>('/proposals');
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const decide = async (p: Proposal, d: 'approve' | 'reject') => {
    if (busy) return; setBusy(true); onNotice(null);
    try { await growthSend(`/proposals/${p.id}/${d}`, 'POST', d === 'approve' && edit[p.id] !== undefined ? { change: edit[p.id] } : {}); onNotice({ text: d === 'approve' ? `Approved. ${AGENT_NAME[p.agentKey]} now follows it (new constitution version).` : 'Rejected. Nothing changed.', tone: 'success' }); await proposals.reload(); await overview.reload(); }
    catch (e) { onNotice({ text: errorText(e) || 'Couldn’t do that.', tone: 'error' }); } finally { setBusy(false); }
  };
  if (overview.loading || overview.error || !overview.data) return <PageStatus title="Learning" subtitle="Loading." error={overview.error} onRetry={() => void overview.reload()} retryLabel="Try again" />;
  const pending = (proposals.data ?? []).filter((p) => p.status === 'PENDING');
  const decided = (proposals.data ?? []).filter((p) => p.status !== 'PENDING').slice(0, 10);
  return (
    <div className="space-y-5">
      <p className="text-body-sm m-0" style={sec}>Outcomes come from your own actions: approving or rejecting drafts and ideas, recording replies, opt-outs and recruited partners. Each week every agent compares the last 30 days with the 30 before. With at least {overview.data.minEvidence} outcomes it may propose a change to how it works. Nothing changes until you approve it, and no proposal can change approvals, sending, budgets or permissions.</p>
      <section className="space-y-2" aria-label="Proposals waiting">
        <h2 className="text-h3 m-0">Proposals waiting · {pending.length}</h2>
        {pending.length === 0 ? <p className="text-body-sm m-0" style={sec}>None waiting.</p> : pending.map((p) => (
          <div key={p.id} className="surface-tile p-3.5 space-y-2">
            <p className="text-body-sm font-semibold m-0">{AGENT_NAME[p.agentKey]} · {p.title}</p>
            <textarea value={edit[p.id] ?? p.change} onChange={(e) => setEdit((x) => ({ ...x, [p.id]: e.target.value }))} rows={2} maxLength={300} aria-label="Proposed procedure" className="input-field w-full text-body px-3.5 py-3" />
            <p className="text-caption m-0" style={sec}>Why: {p.rationale}</p>
            <ul className="text-caption pl-5 list-disc m-0" style={muted}>{p.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
            <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => void decide(p, 'approve')} className={`btn-primary ${btn}`}>Approve</button><button type="button" disabled={busy} onClick={() => void decide(p, 'reject')} className={`btn-secondary ${btn}`}>Reject</button></div>
          </div>
        ))}
      </section>
      <section className="space-y-2" aria-label="Agent results">
        <h2 className="text-h3 m-0">Results by agent (last 30 days)</h2>
        <div className="grid gap-2 md:grid-cols-2">
          {overview.data.agents.map((a) => (
            <div key={a.agent} className="surface-tile p-3.5 space-y-1">
              <p className="text-body-sm font-semibold m-0">{a.name} <span style={muted}>· v{a.version || 'default'} · {a.learnedProcedures} learned procedure(s)</span></p>
              <p className="text-caption m-0" style={muted}>{a.outcomes} outcome(s){a.enoughEvidence ? '' : ` (needs ${overview.data!.minEvidence} to propose changes)`} · task completion {a.completionRate == null ? '–' : `${a.completionRate}%`}</p>
              {a.kinds.slice(0, 5).map((k) => <p key={k.kind} className="text-caption m-0">{k.kind.replace(/_/g, ' ')}: {k.successRate == null ? `${k.total} recorded` : `${k.successRate}% success of ${k.total}`}{k.change != null ? ` (${k.change > 0 ? '+' : ''}${k.change} vs previous 30 days)` : ''}</p>)}
            </div>
          ))}
        </div>
      </section>
      {decided.length > 0 && <section className="space-y-1" aria-label="Decided"><h2 className="text-h3 m-0">Recently decided</h2>{decided.map((p) => <p key={p.id} className="text-caption m-0">{p.status === 'APPROVED' ? 'Approved' : 'Rejected'} · {AGENT_NAME[p.agentKey]} · {p.change}</p>)}</section>}
    </div>
  );
}

function Evaluations({ onNotice }: { onNotice: NoticeFn }) {
  const ev = useGrowth<EvalRow[]>('/evals');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return; setBusy(true); onNotice(null);
    try { const r = await growthSend<{ queued: number }>('/evals/run', 'POST', {}); onNotice({ text: `${r.queued} evaluation runs queued (each scenario with and without the doctrine). They run with the other tasks, inside your budget.`, tone: 'success' }); await ev.reload(); }
    catch (e) { onNotice({ text: errorText(e) || 'Couldn’t queue evaluations.', tone: 'error' }); } finally { setBusy(false); }
  };
  if (ev.loading || ev.error || !ev.data) return <PageStatus title="Evaluations" subtitle="Loading." error={ev.error} onRetry={() => void ev.reload()} retryLabel="Try again" />;
  const score = (r: Res | null) => (r == null ? 'Not run' : r.status === 'ERROR' ? 'Error' : `${r.score}/100 ${r.passed ? '✓' : '✗'}`);
  return (
    <div className="space-y-3">
      <p className="text-body-sm m-0" style={sec}>Fixed Oyinca problems with known right answers, graded by rules (no AI grades the AI). Each runs with the agent’s doctrine and without it, so you can see whether the knowledge improves the work.</p>
      <button type="button" disabled={busy} onClick={() => void run()} className={`btn-primary ${btn}`}>Run all evaluations (14 model calls)</button>
      <ul className="space-y-2">
        {ev.data.map((r) => (
          <li key={r.key} className="surface-tile p-3.5 space-y-1">
            <p className="text-body-sm font-semibold m-0">{AGENT_NAME[r.agent]} · {r.title}{r.pending ? ' · running' : ''}</p>
            <p className="text-caption m-0" style={muted}>{r.tests}</p>
            <p className="text-body-sm m-0">With doctrine: <strong>{score(r.withDoctrine)}</strong> · Without: {score(r.withoutDoctrine)}{r.difference != null ? ` · difference ${r.difference > 0 ? '+' : ''}${r.difference}` : ''}</p>
            {r.withDoctrine?.details?.checks && (
              <details><summary className="text-caption cursor-pointer min-h-[44px] flex items-center" style={sec}>Checks</summary>
                <ul className="text-caption pl-5 list-disc m-0">{r.withDoctrine.details.checks.map((c) => <li key={c.name}>{c.pass ? '✓' : '✗'} {c.name}{c.detail ? ` (${c.detail})` : ''}</li>)}</ul>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Influence() {
  const [agent, setAgent] = useState('');
  const r = useGrowth<Retrieval[]>(`/knowledge/retrievals${agent ? `?agent=${agent}` : ''}`);
  return (
    <div className="space-y-3">
      <p className="text-body-sm m-0" style={sec}>For every model call: the passages the agent was given, and the ideas it said it applied. Anything not listed as applied is the agent’s own recommendation.</p>
      <label className="block text-body-sm font-semibold max-w-sm" style={sec}>Agent<select value={agent} onChange={(e) => setAgent(e.target.value)} className="input-field w-full h-11 px-3.5 mt-2"><option value="">All</option>{AGENTS.map((a) => <option key={a} value={a}>{AGENT_NAME[a]}</option>)}</select></label>
      {r.loading || r.error || !r.data ? <PageStatus title="Influence" subtitle="Loading." error={r.error} onRetry={() => void r.reload()} retryLabel="Try again" /> : r.data.length === 0 ? <p className="text-body-sm" style={sec}>No retrievals yet.</p> : (
        <ul className="space-y-2">{r.data.map((x) => (
          <li key={x.id} className="surface-tile p-3.5 space-y-1">
            <p className="text-body-sm font-semibold m-0">{AGENT_NAME[x.agentKey]} · {when(x.createdAt)}</p>
            <p className="text-caption m-0" style={muted}>{x.query}</p>
            {x.refs.map((ref) => <p key={ref.id} className="text-caption m-0">{ref.id}: {ref.title} · {ref.author}{ref.heading ? ` (${ref.heading.split(': ').pop()})` : ''} · {TIER[ref.tier ?? (ref.crossAgent ? 'cross_agent' : 'supporting')]}</p>)}
            {(x.applied ?? []).length > 0 ? (x.applied ?? []).map((a) => <p key={a.ref} className="text-caption m-0" style={{ color: 'var(--accent-success)' }}>Applied {a.ref}: {a.principle}</p>) : <p className="text-caption m-0" style={muted}>No principle reported as applied.</p>}
          </li>
        ))}</ul>
      )}
    </div>
  );
}

function PackImport({ onNotice, onDone }: { onNotice: NoticeFn; onDone: () => void }) {
  const [text, setText] = useState('');
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return; setBusy(true); onNotice(null);
    try {
      const r = await growthSend<{ agentId: string; constitutionVersion: number | null; books: { title: string; tier: string; status: string; action: string }[] }>('/knowledge/packs', 'POST', { text, rightsConfirmed: rights, rightsBasis: 'INDEPENDENT_SUMMARY' });
      const held = r.books.filter((b) => b.status !== 'READY');
      onNotice({ text: `${r.agentId}: ${r.books.map((b) => `${b.title} (${TIER[b.tier] ?? b.tier}, ${b.action})`).join('; ')}.${r.constitutionVersion ? ` Doctrine line saved as constitution version ${r.constitutionVersion}.` : ''}${held.length ? ` ${held.length} book(s) held or refused: check the Library.` : ''}`, tone: held.length ? 'error' : 'success' });
      setText(''); onDone();
    } catch (err) { onNotice({ text: errorText(err) || 'Couldn’t import that pack.', tone: 'error' }); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="surface-tile p-4 space-y-3 max-w-3xl">
      <p className="text-body-sm m-0">Paste one agent’s knowledge pack: front matter with <code>agent_id</code> and <code>doctrine</code>, then one <code>## 1. [PRIMARY BIBLE] Title — Author</code> section per book. Each book section is stored whole as one passage, tagged with the agent, its tier and its framework names. The doctrine line becomes the agent’s operating philosophy (a new constitution version).</p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={14} aria-label="Knowledge pack" placeholder={'---\nagent_id: agent_05_lead_gen\ndoctrine: "A qualified lead is more valuable than a thousand random contacts."\n---\n\n## 1. [PRIMARY BIBLE] Predictable Revenue — Aaron Ross & Marylou Tyler\n* **Core Principles:** …'} className="input-field w-full text-body px-3.5 py-3 font-mono" />
      <label className="text-body-sm flex items-start gap-2 min-h-[44px]"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1" />This pack is a summary written by me or for me, not text copied from the books.</label>
      <button type="submit" disabled={busy || !rights || text.trim().length < 50} aria-busy={busy} className={`btn-primary ${btn}`}>Import pack</button>
    </form>
  );
}
