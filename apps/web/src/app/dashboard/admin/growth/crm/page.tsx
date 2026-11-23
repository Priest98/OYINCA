'use client';
import React, { useState } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import Badge from '@/components/ui/Badge';
import { GrowthNav, Notice, growthSend, useGrowth, when, num } from '@/components/growth/GrowthParts';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';

/**
 * Prospects (the CRM). Phase 1 has no search or scraping tool, so prospects come from
 * public profile links an admin pastes here. Contact details and follower counts are
 * kept only when you supplied them or they appear in the text you pasted.
 */
type Lead = { id: string; name: string; handle: string | null; platform: string; profileUrl: string; country: string | null; niche: string | null; publicContact: string | null; audienceSize: number | null; score: number; scoreReason: string | null; outreachStatus: string; responseStatus: string | null; followUpAt: string | null; suppressed: boolean; campaign: { name: string } | null };
type Campaign = { id: string; name: string };
type Suppressed = { id: string; value: string; reason: string };

const STATUS: Record<string, string> = { NEW: 'New', DRAFTED: 'Draft ready', SENT: 'Sent', REPLIED: 'Replied', OPTED_OUT: 'Opted out', NEEDS_REVIEW: 'Needs a look' };

export default function GrowthCrm() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [minScore, setMinScore] = useState('');
  const query = `/leads?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(minScore ? { minScore } : {}) }).toString()}`;
  const leads = useGrowth<{ items: Lead[]; total: number }>(query);
  const campaigns = useGrowth<Campaign[]>('/campaigns');
  const suppression = useGrowth<Suppressed[]>('/suppression');
  const [text, setText] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [replyFor, setReplyFor] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [interested, setInterested] = useState(false);
  const [block, setBlock] = useState('');
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const importNow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || text.trim().length < 10) return;
    setBusy('import'); setNotice(null);
    try {
      const r = await growthSend<{ prospects: number; tasksQueued: number; rejected: { line: number; reason: string }[] }>('/prospects/import', 'POST', { text, campaignId: campaignId || undefined });
      setText('');
      setNotice({ text: `${r.prospects} prospect${r.prospects === 1 ? '' : 's'} queued in ${r.tasksQueued} step${r.tasksQueued === 1 ? '' : 's'}. Run them from the command centre.${r.rejected.length ? ` Skipped ${r.rejected.length}: ${r.rejected.slice(0, 3).map((x) => `line ${x.line} (${x.reason})`).join(', ')}.` : ''}`, tone: 'success' });
      void leads.reload();
    } catch (err) { setNotice({ text: errorText(err) || 'Couldn’t import that.', tone: 'error' }); } finally { setBusy(null); }
  };

  const sendReply = async (id: string) => {
    if (busy) return;
    setBusy(id); setNotice(null);
    try {
      const r = await growthSend<{ message: string }>(`/leads/${id}/reply`, 'POST', { text: reply, interested });
      setNotice({ text: r.message, tone: 'success' }); setReplyFor(null); setReply(''); setInterested(false);
      void leads.reload(); void suppression.reload();
    } catch (err) { setNotice({ text: errorText(err) || 'Couldn’t record that.', tone: 'error' }); } finally { setBusy(null); }
  };

  const download = async () => {
    if (busy) return;
    setBusy('export'); setNotice(null);
    try {
      const r = await apiFetch<{ csv: string; count: number }>('/admin/growth-os/leads/export');
      const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = `oyinca-prospects-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
      URL.revokeObjectURL(url);
      setNotice({ text: `${r.count} prospect${r.count === 1 ? '' : 's'} exported.`, tone: 'success' });
    } catch (err) { setNotice({ text: errorText(err) || 'Couldn’t export.', tone: 'error' }); } finally { setBusy(null); }
  };

  const addBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || block.trim().length < 3) return;
    setBusy('block'); setNotice(null);
    try { await growthSend('/suppression', 'POST', { value: block, reason: 'Added by an admin' }); setBlock(''); await suppression.reload(); setNotice({ text: 'Added. Oyinca will never draft a message to them.', tone: 'success' }); }
    catch (err) { setNotice({ text: errorText(err) || 'Couldn’t add that.', tone: 'error' }); } finally { setBusy(null); }
  };

  if (leads.loading || leads.error || !leads.data) return <PageStatus title="Prospects" subtitle="Creators and businesses that could use Oyinca." error={leads.error} onRetry={() => void leads.reload()} retryLabel="Try again" />;

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Prospects" subtitle="Creators and businesses that could use Oyinca. Public information only." />
      <GrowthNav />
      <Notice notice={notice} />

      <form onSubmit={importNow} className="exec-card p-4 sm:p-5 space-y-3">
        <h2 className="text-h3 m-0" style={{ color: 'var(--text-primary)' }}>Add prospects</h2>
        <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>One per line: <code>profile link | name | country | niche | public contact | notes</code>. Only the link is required. Paste what their public profile says in the notes (for example “12k followers, posts daily, hello@them.com”). Up to 200 lines.</p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} maxLength={120000} className="input-field w-full text-body px-3.5 py-3" aria-label="Prospects" placeholder="https://www.tiktok.com/@example | Sam | Nigeria | education | | Posts study tips daily, 12k followers" />
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Campaign
            <select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className="input-field h-11 px-3 mt-1 block">
              <option value="">None</option>
              {(campaigns.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <button type="submit" disabled={busy !== null || text.trim().length < 10} aria-busy={busy === 'import'} className="btn-primary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Queue for qualifying</button>
        </div>
      </form>

      <section aria-label="Prospect list" className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Search
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, niche, country" className="input-field h-11 px-3.5 mt-1 block" />
          </label>
          <label className="text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Status
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="input-field h-11 px-3 mt-1 block">
              <option value="">All</option>
              {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Minimum score
            <input value={minScore} onChange={(e) => setMinScore(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" className="input-field h-11 px-3.5 mt-1 block w-28" />
          </label>
          <button type="button" disabled={busy !== null} onClick={() => void download()} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Export CSV</button>
        </div>
        <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>{num(leads.data.total)} prospect{leads.data.total === 1 ? '' : 's'}{leads.data.items.length < leads.data.total ? `, showing the top ${leads.data.items.length}` : ''}.</p>
        {leads.data.items.length === 0 ? <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>No prospects yet. Paste some public profile links above.</p> : (
          <ul className="space-y-2">
            {leads.data.items.map((l) => (
              <li key={l.id} className="surface-tile p-3.5 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span title={l.scoreReason ?? ''} className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>{l.score}</span>
                  <a href={l.profileUrl} target="_blank" rel="noopener noreferrer" className="link-neutral text-body-sm font-semibold hover:underline break-all">{l.name}{l.handle ? ` (@${l.handle})` : ''}</a>
                  <Badge variant={l.outreachStatus === 'OPTED_OUT' ? 'warning' : l.responseStatus === 'INTERESTED' ? 'success' : 'neutral'}>{l.responseStatus === 'INTERESTED' ? 'Interested' : STATUS[l.outreachStatus] ?? l.outreachStatus}</Badge>
                </div>
                <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>
                  {[l.platform, l.country, l.niche, l.audienceSize ? `${num(l.audienceSize)} followers` : null, l.publicContact, l.campaign?.name, l.followUpAt ? `follow up ${when(l.followUpAt)}` : null].filter(Boolean).join(' · ')}
                </p>
                {l.scoreReason && <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>{l.scoreReason}</p>}
                {l.outreachStatus === 'SENT' || l.outreachStatus === 'REPLIED' ? (
                  replyFor === l.id ? (
                    <div className="space-y-2">
                      <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} maxLength={1000} className="input-field w-full text-body px-3.5 py-3" aria-label="Their reply" placeholder="Paste their reply" />
                      <label className="flex items-center gap-2 text-body-sm"><input type="checkbox" checked={interested} onChange={(e) => setInterested(e.target.checked)} /> They’re interested</label>
                      <div className="flex gap-2">
                        <button type="button" disabled={busy !== null || reply.trim().length < 2} onClick={() => void sendReply(l.id)} className="btn-primary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Record reply</button>
                        <button type="button" onClick={() => setReplyFor(null)} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Cancel</button>
                      </div>
                    </div>
                  ) : <button type="button" onClick={() => { setReplyFor(l.id); setReply(''); setInterested(false); }} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Log a reply</button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Do not contact" className="exec-card p-4 sm:p-5 space-y-3">
        <h2 className="text-h3 m-0" style={{ color: 'var(--text-primary)' }}>Do not contact</h2>
        <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>Anyone who says stop is added here automatically. Add an email, handle or profile link yourself to block it too.</p>
        <form onSubmit={addBlock} className="flex flex-wrap gap-2">
          <input value={block} onChange={(e) => setBlock(e.target.value)} maxLength={200} aria-label="Email, handle or link" className="input-field h-11 px-3.5 flex-1 min-w-[200px]" />
          <button type="submit" disabled={busy !== null || block.trim().length < 3} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Add</button>
        </form>
        <p className="text-caption m-0" style={{ color: 'var(--text-muted)' }}>{(suppression.data ?? []).length} blocked: {(suppression.data ?? []).slice(0, 8).map((s) => s.value).join(', ') || 'none yet'}</p>
      </section>
    </div>
  );
}
