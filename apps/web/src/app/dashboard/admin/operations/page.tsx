"use client";

import { errorText } from '@/lib/errors';
import { LoadingStatus, SkeletonListRows } from '@/components/ui/Skeleton';
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import RetryPanel from '@/components/ui/RetryPanel';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { ago, Empty, PageHead, RefreshButton, Section, Stat, usd, when } from '../AdminParts';

/**
 * Publishing & AI operations. Read-only except one safe action: re-running
 * AI processing for an upload that has no post yet. Failed posts are never
 * re-sent from here (a TikTok publish can have an unknown outcome, so a
 * re-send could post twice); the customer retries from their own queue.
 */

type BrandRef = { name: string; organizationId: string } | null;
type Bucket = { key: string; calls: number; failures: number; costUsd: number; inputTokens: number; outputTokens: number };
interface Ops {
  generatedAt: string;
  days: number;
  ai: {
    calls: number; failures: number; estimatedCostUsd: number; costPerPublishedPostUsd: number | null; medianDurationMs: number | null;
    byProvider: Bucket[]; byModel: Bucket[]; byKey: Bucket[]; byOperation: Bucket[]; byBrand: (Bucket & { brand: BrandRef })[];
    errors: { category: string; count: number }[]; trackedSince: string | null; pricesAsOf: string;
  };
  failedPostsWindowDays: number;
  failedPostsTotal: number;
  failedPostsOlder: number;
  failedPosts: { id: string; brand: BrandRef; caption: string; scheduledAt: string | null; failedAt: string; targets: { platform: string; status: string; attempts: number; lastError: string | null }[] }[];
  failedUploads: { id: string; brand: BrandRef; filename: string; error: string | null; attempts: number; nextAutomaticAttemptAt: string | null; updatedAt: string; canRetry: boolean }[];
  stuckUploads: { id: string; brand: BrandRef; filename: string; stage: string; attempts: number; since: string; canRetry: boolean }[];
  expiredConnections: { id: string; brand: BrandRef; platform: string; handle: string | null; since: string }[];
  keys: { provider: string; keyLabel: string; totalRequests: number; totalErrors: number; consecutiveFailures: number; disabledUntil: string | null; lastUsedAt: string | null; lastErrorMessage: string | null; coolingDown: boolean }[];
  support: { conversations: number; escalated: number };
}

function CustomerLink({ brand }: { brand: BrandRef }) {
  if (!brand) return <span style={{ color: 'var(--text-muted)' }}>Unknown</span>;
  return (
    <Link href={`/dashboard/admin/customers/${brand.organizationId}`} className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
      {brand.name}
    </Link>
  );
}

function BucketTable({ title, rows, keyLabel, renderKey }: { title: string; rows: Bucket[]; keyLabel: string; renderKey?: (b: Bucket) => React.ReactNode }) {
  if (!rows.length) return null;
  return (
    <div className="exec-card card-pad overflow-x-auto">
      <p className="text-caption font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>{title}</p>
      <table className="w-full text-body-sm min-w-[300px]">
        <thead>
          <tr className="text-left text-caption" style={{ color: 'var(--text-muted)' }}>
            <th className="py-1.5 pr-2 font-medium">{keyLabel}</th>
            <th className="py-1.5 pr-2 font-medium text-right">Calls</th>
            <th className="py-1.5 pr-2 font-medium text-right">Failed</th>
            <th className="py-1.5 font-medium text-right">Est. cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.key} className="border-t" style={{ borderColor: 'var(--card-border)' }}>
              <td className="py-1.5 pr-2 break-all" style={{ color: 'var(--text-primary)' }} title={`${b.inputTokens.toLocaleString()} tokens in, ${b.outputTokens.toLocaleString()} out`}>{renderKey ? renderKey(b) : b.key}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{b.calls}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums" style={{ color: b.failures ? 'var(--accent-warning)' : undefined }}>{b.failures}</td>
              <td className="py-1.5 text-right tabular-nums font-semibold">{usd(b.costUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function OperationsPage() {
  const [days, setDays] = useState<7 | 30>(7);
  const [data, setData] = useState<Ops | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [storage, setStorage] = useState<{ storedBytes: number; storedFiles: number; storageGB: number; hobbyRatio: number; warn: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    setError(null);
    apiFetch<Ops>(`/admin/operations?days=${days}`)
      .then((d) => { if (active) setData(d); })
      .catch((e: unknown) => { if (active) setError(errorText(e) || "Couldn't load operations."); });
    apiFetch<typeof storage>(`/admin/storage/usage`).then((s) => { if (active) setStorage(s); }).catch(() => { if (active) setStorage(null); });
    return () => { active = false; };
  }, [days, reload]);

  const retry = useCallback(async (id: string) => {
    setBusy(id);
    setNotice(null);
    try {
      const r = await apiFetch<{ status: string | null }>(`/admin/operations/uploads/${id}/retry`, { method: 'POST', body: JSON.stringify({}) });
      setNotice(r.status === 'PENDING' || r.status === 'PROCESSING' ? 'Upload sent back for processing.' : `Upload is now ${String(r.status || 'unchanged').toLowerCase()}.`);
      setReload((v) => v + 1);
    } catch (e: unknown) {
      setNotice(errorText(e) || 'Retry failed.');
    } finally {
      setBusy(null);
    }
  }, []);

  if (error) return <RetryPanel message={error} onRetry={() => setReload((v) => v + 1)} label="Retry operations" />;
  if (!data) return <LoadingStatus label="Loading…" className="p-5"><SkeletonListRows count={5} /></LoadingStatus>;

  const ai = data.ai;
  const coolingKeys = data.keys.filter((k) => k.coolingDown).length;

  return (
    <div className="page-shell space-y-8">
      <PageHead
        title="Publishing & AI operations"
        sub={`Updated ${new Date(data.generatedAt).toLocaleString()}. Failures list the last ${data.failedPostsWindowDays} days.`}
        right={
          <div className="flex gap-1.5 flex-wrap items-center">
          <RefreshButton onRefresh={() => setReload((v) => v + 1)} />
          <div className="flex gap-1.5" role="radiogroup" aria-label="Period">
            {([7, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={days === d}
                onClick={() => setDays(d)}
                className="min-h-[44px] px-4 rounded-full text-caption font-semibold border"
                style={{
                  borderColor: days === d ? 'var(--accent-primary)' : 'var(--card-border)',
                  background: days === d ? 'var(--accent-primary)' : 'transparent',
                  color: days === d ? 'var(--text-on-accent)' : 'var(--text-secondary)',
                }}
              >
                {d} days
              </button>
            ))}
          </div>
          </div>
        }
      />

      {notice && (
        <p role="status" className="exec-card card-pad text-body-sm" style={{ color: 'var(--text-primary)' }}>{notice}</p>
      )}

      <Section
        title={`AI cost and reliability, ${data.days} days`}
        note={`Estimated from provider-reported tokens at list prices (${ai.pricesAsOf}); free tiers and discounts are not reflected.${ai.trackedSince ? ` Tracked since ${new Date(ai.trackedSince).toLocaleDateString()}.` : ' Tracking starts with the next AI call.'}`}
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Estimated cost" value={usd(ai.estimatedCostUsd)} />
          <Stat label="Per published post" value={usd(ai.costPerPublishedPostUsd)} sub="AI cost ÷ posts published" />
          <Stat label="AI calls" value={ai.calls} sub={ai.medianDurationMs ? `median ${(ai.medianDurationMs / 1000).toFixed(1)} s` : undefined} />
          <Stat label="Failed calls" value={ai.failures} sub={ai.errors.slice(0, 2).map((e) => `${e.category.replace(/_/g, ' ')} ${e.count}`).join(' · ') || undefined} tone={ai.failures ? 'warn' : undefined} />
        </div>
        {ai.calls === 0 ? (
          <Empty>No AI calls recorded in this period.</Empty>
        ) : (
          <div className="grid lg:grid-cols-2 gap-3">
            <BucketTable title="By provider" keyLabel="Provider" rows={ai.byProvider} />
            <BucketTable title="By key" keyLabel="Key" rows={ai.byKey} />
            <BucketTable title="By task" keyLabel="Task" rows={ai.byOperation.slice(0, 10)} />
            <BucketTable
              title="Top customers by cost"
              keyLabel="Customer"
              rows={ai.byBrand}
              renderKey={(b) => <CustomerLink brand={(b as Bucket & { brand: BrandRef }).brand} />}
            />
          </div>
        )}
      </Section>

      <Section title={`AI keys (${data.keys.length - coolingKeys} of ${data.keys.length} ready)`}>
        {data.keys.length === 0 ? (
          <Empty>No AI key has been used yet.</Empty>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {data.keys.map((k) => (
              <div key={`${k.provider}-${k.keyLabel}`} className="exec-card card-pad space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-body-sm font-semibold break-all" style={{ color: 'var(--text-primary)' }}>{k.provider} · {k.keyLabel}</p>
                  <Badge variant={k.coolingDown ? 'warning' : 'success'}>{k.coolingDown ? 'Cooling down' : 'Ready'}</Badge>
                </div>
                <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                  {k.totalRequests} requests · {k.totalErrors} errors · last used {ago(k.lastUsedAt)}
                  {k.coolingDown && k.disabledUntil ? ` · back ${when(k.disabledUntil)}` : ''}
                </p>
                {k.lastErrorMessage && <p className="text-caption break-words" style={{ color: 'var(--text-secondary)' }}>Last error: {k.lastErrorMessage}</p>}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Failed posts, last ${data.failedPostsWindowDays} days (${data.failedPostsTotal})`} note={`Posts are never re-sent from here. The customer retries from their approval queue, which checks whether TikTok already received it.${data.failedPostsTotal > data.failedPosts.length ? ` Showing the latest ${data.failedPosts.length}.` : ''}${data.failedPostsOlder ? ` ${data.failedPostsOlder} older failed post${data.failedPostsOlder === 1 ? '' : 's'} are on each customer's page.` : ''}`}>
        {data.failedPosts.length === 0 ? (
          <Empty>No failed posts in the last 14 days.</Empty>
        ) : (
          <div className="space-y-2">
            {data.failedPosts.map((p) => (
              <div key={p.id} className="exec-card card-pad space-y-1.5 min-w-0">
                <div className="flex items-center justify-between gap-2 flex-wrap text-caption">
                  <CustomerLink brand={p.brand} />
                  <span style={{ color: 'var(--text-muted)' }}>failed {when(p.failedAt)}</span>
                </div>
                <p className="text-body-sm line-clamp-2" style={{ color: 'var(--text-primary)' }}>{p.caption || '(no caption)'}</p>
                {p.targets.map((t, i) => (
                  <p key={i} className="text-caption break-words" style={{ color: 'var(--text-secondary)' }}>
                    <span className="font-semibold">{t.platform}</span> · {t.attempts} failed attempt{t.attempts === 1 ? '' : 's'}
                    {t.lastError ? ` · ${t.lastError}` : ' · no error recorded'}
                  </p>
                ))}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Uploads that need help (${data.stuckUploads.length + data.failedUploads.length})`} note="Retry re-runs AI processing for an upload that has no post yet. Nothing is published by a retry.">
        {data.stuckUploads.length + data.failedUploads.length === 0 ? (
          <Empty>No failed or stuck uploads in the last 14 days.</Empty>
        ) : (
          <div className="space-y-2">
            {data.stuckUploads.map((u) => (
              <div key={u.id} className="exec-card card-pad flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-body-sm font-semibold break-all" style={{ color: 'var(--text-primary)' }}>{u.filename}</p>
                  <p className="text-caption" style={{ color: 'var(--text-secondary)' }}>
                    <CustomerLink brand={u.brand} /> · <Badge variant="warning">Stuck</Badge> at {u.stage.toLowerCase().replace(/_/g, ' ')} since {ago(u.since)} · attempt {u.attempts}
                  </p>
                </div>
                {u.canRetry && <Button size="sm" variant="secondary" loading={busy === u.id} onClick={() => retry(u.id)}>Retry processing</Button>}
              </div>
            ))}
            {data.failedUploads.map((u) => (
              <div key={u.id} className="exec-card card-pad flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-body-sm font-semibold break-all" style={{ color: 'var(--text-primary)' }}>{u.filename}</p>
                  <p className="text-caption" style={{ color: 'var(--text-secondary)' }}>
                    <CustomerLink brand={u.brand} /> · {u.attempts} attempt{u.attempts === 1 ? '' : 's'} · {ago(u.updatedAt)}
                    {u.nextAutomaticAttemptAt ? ` · next automatic try ${when(u.nextAutomaticAttemptAt)}` : ''}
                  </p>
                  {u.error && <p className="text-caption break-words" style={{ color: 'var(--text-muted)' }}>{u.error}</p>}
                </div>
                {u.canRetry && <Button size="sm" variant="secondary" loading={busy === u.id} onClick={() => retry(u.id)}>Retry processing</Button>}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Expired TikTok connections (${data.expiredConnections.length})`} note="The customer reconnects from Accounts; their posts wait until then.">
        {data.expiredConnections.length === 0 ? (
          <Empty>Every connection is working.</Empty>
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {data.expiredConnections.map((c) => (
              <div key={c.id} className="exec-card card-pad text-body-sm min-w-0">
                <CustomerLink brand={c.brand} />
                <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{c.platform}{c.handle ? ` · ${c.handle}` : ''} · expired {ago(c.since)}</p>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Support, ${data.days} days`} note="Kayo, the in-app help assistant. Escalated means the customer asked for a person.">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Conversations" value={data.support.conversations} />
          <Stat label="Escalated" value={data.support.escalated} tone={data.support.escalated ? 'warn' : undefined} />
        </div>
      </Section>

      <Section
        title="Storage"
        note={
          <>
            From Oyinca&rsquo;s own records. Vercel Blob&rsquo;s own transfer and operation counters live only in the <Link href="https://vercel.com/storage/blob" target="_blank" rel="noreferrer" className="underline">Vercel dashboard</Link>. Phase 0: an abandoned upload is deleted after 30 days.
          </>
        }
      >
        {storage ? (
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Stored" value={`${storage.storageGB.toFixed(2)} GB`} tone={storage.warn ? 'warn' : undefined} sub={`${storage.storedFiles.toLocaleString('en-US')} files`} />
            <Stat label="of Hobby cap (1 GB)" value={`${(storage.hobbyRatio * 100).toFixed(0)}%`} tone={storage.warn ? 'warn' : undefined} sub={storage.warn ? 'Approaching Blob lockout. Upgrade to Pro or run age-out.' : 'Within limit.'} />
          </div>
        ) : (
          <Empty>Storage usage is not available.</Empty>
        )}
      </Section>
    </div>
  );
}
