'use client';
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import { errorText } from '@/lib/errors';

/**
 * Knowledge bank (shared by the brand page and the admin page): research the owner has reviewed for Oyinca to use. Pasted
 * research is turned into short points that start as "Waiting for you": Oyinca
 * uses nothing until a point is switched on. Points can be switched off or
 * removed at any time. Every change waits for the server before the list moves.
 */
type Status = 'PENDING' | 'ACTIVE' | 'OFF';
interface Entry { id: string; title: string; body: string; topics: string[]; source: string | null; status: Status }

const LABEL: Record<Status, string> = { PENDING: 'Waiting for you', ACTIVE: 'In use', OFF: 'Off' };

export interface KnowledgeManagerProps {
  /** Sends a request to this bank's routes, for example '/knowledge' or '/admin/knowledge'. */
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
  /** The route prefix handed to `request`. */
  base: string;
  title: string;
  subtitle: string;
  addSubtitle: string;
  backHref: string;
  backLabel: string;
  /** Shown above the form when the bank affects more than one brand. */
  scopeNote?: string;
}

export default function KnowledgeManager({ request, base, title: pageTitle, subtitle, addSubtitle, backHref, backLabel, scopeNote }: KnowledgeManagerProps) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('');
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    setLoading(true);
    try {
      const rows = await request<Entry[]>(base);
      setEntries(Array.isArray(rows) ? rows : []);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [request, base]);
  useEffect(() => { void load(); }, [load]);

  const setStatus = async (id: string, status: Status) => {
    if (busy) return;
    setNotice(null);
    setBusy(id);
    try {
      const row = await request<Entry>(`${base}/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setEntries((list) => list.map((e) => (e.id === id ? { ...e, status: row.status } : e)));
    } catch (e) {
      setNotice({ text: errorText(e) || 'Couldn’t change that. Try again.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: string) => {
    if (busy) return;
    setNotice(null);
    setBusy(id);
    try {
      await request(`${base}/${id}`, { method: 'DELETE' });
      setEntries((list) => list.filter((e) => e.id !== id));
    } catch (e) {
      setNotice({ text: errorText(e) || 'Couldn’t remove that. Try again.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adding || text.trim().length < 40) return;
    setNotice(null);
    setAdding(true);
    try {
      const out = await request<{ created: Entry[]; summarized: boolean }>(`${base}/ingest`, {
        method: 'POST',
        body: JSON.stringify({ text, title: title.trim() || undefined, source: source.trim() || undefined }),
      });
      setEntries((list) => [...out.created, ...list]);
      setText('');
      setTitle('');
      setSource('');
      setNotice({
        text: `${out.created.length} ${out.created.length === 1 ? 'point' : 'points'} added. Read them, then switch on the ones you trust.${out.summarized ? '' : ' They were split from your text without a summary.'}`,
        tone: 'success',
      });
    } catch (err) {
      setNotice({ text: errorText(err) || 'Couldn’t add that. Nothing was saved.', tone: 'error' });
    } finally {
      setAdding(false);
    }
  };

  if (loading || loadError) {
    return (
      <PageStatus
        title={pageTitle}
        subtitle={subtitle}
        error={loadError ? 'Couldn’t load. Nothing was changed.' : null}
        onRetry={() => void load()}
        retryLabel="Try again"
      />
    );
  }

  const waiting = entries.filter((e) => e.status === 'PENDING').length;

  return (
    <div className="space-y-6 max-w-3xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title={pageTitle} subtitle={addSubtitle} />
      <Link href={backHref} className="link-neutral inline-flex min-h-[44px] items-center text-body-sm font-semibold hover:underline">{backLabel}</Link>
      {scopeNote && <p className="text-body-sm m-0" style={{ color: 'var(--text-secondary)' }}>{scopeNote}</p>}

      {notice && (
        <p role={notice.tone === 'error' ? 'alert' : 'status'} className="text-body-sm font-semibold" style={{ color: notice.tone === 'error' ? 'var(--accent-error)' : 'var(--accent-success)' }}>
          {notice.text}
        </p>
      )}

      <form onSubmit={add} className="exec-card p-4 sm:p-5 space-y-3">
        <h2 className="text-h3 m-0" style={{ color: 'var(--text-primary)' }}>Add research</h2>
        <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>
          Title (optional)
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className="input-field w-full h-11 px-3.5 mt-2" />
        </label>
        <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>
          Where it came from (optional)
          <input value={source} onChange={(e) => setSource(e.target.value)} maxLength={200} placeholder="A link or a name" className="input-field w-full h-11 px-3.5 mt-2" />
        </label>
        <label className="block text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>
          Paste the research
          <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={20000} rows={8} className="input-field w-full text-body px-3.5 py-3 mt-2" />
        </label>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={adding || text.trim().length < 40} aria-busy={adding} className="btn-secondary px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">
            {adding ? 'Reading it…' : 'Turn into points'}
          </button>
          <span className="text-caption" style={{ color: 'var(--text-muted)' }}>{text.length.toLocaleString('en-US')} / 20,000</span>
        </div>
      </form>

      <section aria-label="Your points" className="space-y-3">
        <h2 className="text-h3 m-0" style={{ color: 'var(--text-primary)' }}>
          Your points{waiting ? ` · ${waiting} waiting for you` : ''}
        </h2>
        {entries.length === 0 ? (
          <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>Nothing here yet. Paste some research above and Oyinca will turn it into short points for you to review.</p>
        ) : (
          <ul className="space-y-2">
            {entries.map((entry) => (
              <li key={entry.id} className="surface-tile p-3.5 space-y-2" style={{ opacity: busy === entry.id ? 0.6 : 1 }}>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-body-sm font-semibold break-words m-0" style={{ color: 'var(--text-primary)' }}>{entry.title}</p>
                    <p className="text-body-sm break-words mt-1 mb-0" style={{ color: 'var(--text-primary)' }}>{entry.body}</p>
                    <p className="text-caption mt-1 mb-0" style={{ color: 'var(--text-muted)' }}>
                      {LABEL[entry.status]}{entry.source ? ` · ${entry.source}` : ''}{entry.topics.length ? ` · ${entry.topics.join(', ')}` : ''}
                    </p>
                  </div>
                  <button type="button" disabled={busy !== null} onClick={() => void remove(entry.id)} className="btn-icon-glass h-11 w-11 shrink-0 flex items-center justify-center" aria-label={`Remove: ${entry.title.slice(0, 60)}`}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex gap-2">
                  {entry.status !== 'ACTIVE' && (
                    <button type="button" disabled={busy !== null} onClick={() => void setStatus(entry.id, 'ACTIVE')} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Switch on</button>
                  )}
                  {entry.status === 'ACTIVE' && (
                    <button type="button" disabled={busy !== null} onClick={() => void setStatus(entry.id, 'OFF')} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">Switch off</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
