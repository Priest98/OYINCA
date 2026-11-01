'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDownRight, ArrowRight, ArrowUpRight, Gem, Loader2 } from 'lucide-react';
import { brandFetch, getBrandId } from '@/lib/api';
import LockedFeature from '@/components/billing/LockedFeature';

/**
 * Dashboard summary of Oyinca Intelligence (Pro): typical views, and what is
 * and isn't working on the account, from its whole TikTok history
 * (GET /insights/history). The first visit imports past videos automatically.
 */
type History = {
  locked: boolean;
  requiredPlan?: 'PRO';
  videoCount: number;
  analysedCount?: number;
  minRequired?: number;
  hasEnoughData?: boolean;
  medianViews?: number;
  engagementRate?: number;
  findings?: string[];
  top?: { views: number }[];
  sync: { connectedAccounts: number; historyComplete: boolean };
};

const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n)));

/** Imports a brand's past videos once per browser session when none are on file yet. */
export function useAutoImport(data: { locked: boolean; videoCount: number; sync: { connectedAccounts: number } } | null, reload: () => Promise<void>) {
  const [importing, setImporting] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (!data || data.locked || data.videoCount > 0 || data.sync.connectedAccounts === 0 || started.current) return;
    const key = `oyinca_history_import_${getBrandId()}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* storage blocked: still import once per mount */ }
    started.current = true;
    setImporting(true);
    brandFetch('/insights/refresh', { method: 'POST' })
      .then(() => reload())
      .catch(() => {})
      .finally(() => setImporting(false));
  }, [data, reload]);
  return importing;
}

export function WhatsWorkingCard() {
  const [data, setData] = useState<History | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try { setData(await brandFetch<History>('/insights/history')); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const importing = useAutoImport(data, load);

  if (failed || !data || data.sync.connectedAccounts === 0) return null;
  if (data.locked) {
    return (
      <LockedFeature
        title="What’s working on your TikTok"
        description="Your posting times, video lengths and captions compared by views, with what to keep doing and what to stop."
        requiredPlan="PRO"
      />
    );
  }

  const findings = data.findings ?? [];
  const working = findings.filter((t) => t.includes('more views')).slice(0, 3);
  const notWorking = findings.filter((t) => t.includes('fewer views')).slice(0, 3);

  return (
    <section className="exec-card p-5 sm:p-6 space-y-4" aria-labelledby="whats-working-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gem className="h-4 w-4" style={{ color: 'var(--accent-secondary)' }} aria-hidden="true" />
          <h2 id="whats-working-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>What’s working on your TikTok</h2>
        </div>
        <Link href="/dashboard/intelligence" className="link-neutral text-body-sm font-semibold inline-flex items-center gap-1 hover:underline">
          Full breakdown <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {importing ? (
        <p className="text-body-sm inline-flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
          <Loader2 className="h-4 w-4 animate-spin" /> Importing your past videos from TikTok…
        </p>
      ) : !data.hasEnoughData ? (
        <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
          {data.videoCount
            ? `We need ${data.minRequired ?? 8} videos older than 2 days to compare; ${data.analysedCount ?? 0} so far. Keep posting and this fills in.`
            : 'No videos found on your TikTok yet. Once you post, Oyinca shows what gets more views.'}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            {[
              ['Typical views', fmt(data.medianViews ?? 0)],
              ['Engagement', `${((data.engagementRate ?? 0) * 100).toFixed(1)}%`],
              ['Best video', fmt(data.top?.[0]?.views ?? 0)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-[var(--radius-md)] p-3" style={{ backgroundColor: 'var(--bg-surface-raised)' }}>
                <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{label}</p>
                <p className="text-h2 mt-1 tabular-nums" style={{ color: 'var(--text-primary)' }}>{value}</p>
              </div>
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {([['Working', working, ArrowUpRight, 'var(--accent-success)'], ['Not working', notWorking, ArrowDownRight, 'var(--accent-error)']] as const).map(([title, items, Icon, color]) => (
              <div key={title}>
                <p className="text-overline" style={{ color }}>{title}</p>
                {items.length ? (
                  <ul className="mt-2 space-y-2">
                    {items.map((t) => (
                      <li key={t} className="flex gap-2 text-body-sm" style={{ color: 'var(--text-primary)' }}>
                        <Icon className="h-4 w-4 shrink-0 mt-0.5" style={{ color }} aria-hidden="true" />
                        <span>{t}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-body-sm" style={{ color: 'var(--text-muted)' }}>
                    {title === 'Working' ? 'Nothing stands out above your typical views yet.' : 'Nothing is clearly dragging your views down.'}
                  </p>
                )}
              </div>
            ))}
          </div>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>From {data.analysedCount} of your videos. Updates every day.</p>
        </>
      )}
    </section>
  );
}
