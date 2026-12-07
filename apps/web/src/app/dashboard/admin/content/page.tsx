'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { RefreshButton } from '../AdminParts';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import RetryPanel from '@/components/ui/RetryPanel';
import Badge from '@/components/ui/Badge';
import { CountUp } from '@/components/ui/CountUp';
import { BarList, ChartCard, ColumnChart } from '@/components/charts/MiniCharts';
import { ScopeToggle, type Comparison, type VideoScope } from '@/components/intelligence/ScopeToggle';

/**
 * Every user's TikTok video stats in one place (GET /admin/content-insights):
 * totals, each account, the best and worst videos, and what works across all
 * accounts. Patterns use an index (100 = that account's typical video) so a
 * big account doesn't decide every finding.
 */
type Video = {
  id: string; account: string; caption: string; postedAt: string | null; durationSec: number | null;
  views: number; likes: number; comments: number; shares: number; engagementRate: number; viaOyinca: boolean; vsTypical: number | null;
};
type Bucket = { key: string; label: string; count: number; medianViews: number; lift: number };
type Factor = { key: string; label: string; buckets: Bucket[]; best: Bucket | null; worst: Bucket | null };
type Data = {
  scope: VideoScope; oyincaEffect: { accountsCompared: number; medianChange: number | null };
  connectedAccounts: number; lastSyncedAt: string | null; capped?: boolean; cap?: number;
  totals: { accounts: number; videos: number; views: number; likes: number; comments: number; shares: number; engagementRate: number; viaOyinca: number };
  oyincaVsOther: { viaOyinca: { videos: number; index: number | null }; other: { videos: number; index: number | null } };
  patterns: { hasEnoughData: boolean; analysedCount: number; minRequired: number; timeZone: string; factors: Factor[]; findings: string[]; trend: { month: string; videos: number; medianViews: number }[] };
  accounts: { socialAccountId: string; account: string; brand: string; videos: number; viaOyinca: number; totalViews: number; medianViews: number; engagementRate: number; lastPostedAt: string | null; connectedAt: string | null; beforeAfter: Comparison; best: Video | null }[];
  topVideos: Video[]; bottomVideos: Video[]; recentVideos: Video[];
};

const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n)));
const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
/** Rows settle in a few ms apart (capped so a long table is not slow). */
const rowDelay = (i: number) => ({ animationDelay: `${Math.min(i, 12) * 35}ms` });
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }) : '–');

function Stat({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) {
  return (
    <div className="exec-card card-pad">
      <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{label}</p>
      <p className="text-h1 mt-2 tabular-nums" style={{ color: 'var(--text-primary)' }}>{value}</p>
      {note && <p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>{note}</p>}
    </div>
  );
}

function VideoTable({ videos }: { videos: Video[] }) {
  if (!videos.length) return <p className="text-body-sm" style={{ color: 'var(--text-muted)' }}>No videos yet.</p>;
  return (
    <div className="overflow-x-auto -mx-1">
      <table className="w-full text-body-sm min-w-[720px]">
        <thead>
          <tr className="text-left text-caption" style={{ color: 'var(--text-muted)' }}>
            <th className="py-2 px-1 font-medium">Account</th>
            <th className="py-2 px-1 font-medium">Video</th>
            <th className="py-2 px-1 font-medium">Posted</th>
            <th className="py-2 px-1 font-medium text-right">Views</th>
            <th className="py-2 px-1 font-medium text-right">vs usual</th>
            <th className="py-2 px-1 font-medium text-right">Likes</th>
            <th className="py-2 px-1 font-medium text-right">Comments</th>
            <th className="py-2 px-1 font-medium text-right">Shares</th>
            <th className="py-2 px-1 font-medium text-right">Eng.</th>
          </tr>
        </thead>
        <tbody>
          {videos.map((v, i) => (
            <tr key={`${v.account}-${v.id}`} className="border-t oy-rise-in" style={{ borderColor: 'var(--card-border)', ...rowDelay(i) }}>
              <td className="py-2 px-1 whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>{v.account}</td>
              <td className="py-2 px-1 max-w-[320px]">
                <span className="line-clamp-1" style={{ color: 'var(--text-primary)' }} title={v.caption}>{v.caption || '(no caption)'}</span>
                <span className="text-caption" style={{ color: 'var(--text-muted)' }}>{v.durationSec ? `${v.durationSec}s` : ''}{v.viaOyinca ? ' · via Oyinca' : ''}</span>
              </td>
              <td className="py-2 px-1 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>{day(v.postedAt)}</td>
              <td className="py-2 px-1 text-right tabular-nums font-semibold" style={{ color: 'var(--text-primary)' }}>{fmt(v.views)}</td>
              <td className="py-2 px-1 text-right tabular-nums" style={{ color: v.vsTypical == null ? 'var(--text-muted)' : v.vsTypical >= 1.2 ? 'var(--accent-success)' : v.vsTypical <= 0.8 ? 'var(--accent-error)' : 'var(--text-secondary)' }}>
                {v.vsTypical == null ? '–' : `${v.vsTypical.toFixed(1)}×`}
              </td>
              <td className="py-2 px-1 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>{fmt(v.likes)}</td>
              <td className="py-2 px-1 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>{fmt(v.comments)}</td>
              <td className="py-2 px-1 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>{fmt(v.shares)}</td>
              <td className="py-2 px-1 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>{pct(v.engagementRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AdminContentPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'top' | 'bottom' | 'recent'>('top');
  const [scope, setScope] = useState<VideoScope>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'videos' | 'history' | 'summary' | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setData(await apiFetch<Data>(`/admin/content-insights?scope=${scope}`)); } catch (e) { setError(errorText(e) || 'Couldn’t load content stats.'); }
  }, [scope]);
  useEffect(() => { void load(); }, [load]);

  const refreshFromTikTok = async () => {
    setRefreshing(true);
    setRefreshNote(null);
    try {
      const r = await apiFetch<{ accountsChecked: number; videosUpdated: number; accountErrors: number; deferred: number }>('/admin/content-insights/refresh', { method: 'POST' });
      setRefreshNote(`Pulled fresh numbers from TikTok: ${r.accountsChecked} account${r.accountsChecked === 1 ? '' : 's'}, ${r.videosUpdated} video${r.videosUpdated === 1 ? '' : 's'} updated${r.accountErrors ? `, ${r.accountErrors} account${r.accountErrors === 1 ? '' : 's'} didn’t answer` : ''}${r.deferred ? `, ${r.deferred} left for the next run` : ''}.`);
      await load();
    } catch (e) {
      setRefreshNote(errorText(e) || 'Couldn’t refresh from TikTok. Try again in a minute.');
    } finally {
      setRefreshing(false);
    }
  };

  const exportCsv = async (kind: 'videos' | 'history' | 'summary') => {
    if (exporting) return;
    setExporting(kind);
    setRefreshNote(null);
    try {
      const r = await apiFetch<{ filename: string; csv: string; count: number; capped: boolean }>(`/admin/content-insights/export?kind=${kind}`);
      const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
      URL.revokeObjectURL(url);
      setRefreshNote(`${r.count.toLocaleString()} ${kind === 'videos' ? 'video' : kind === 'summary' ? 'brand' : 'view-history'} row${r.count === 1 ? '' : 's'} exported${r.capped ? ' (the newest ones; the export is capped)' : ''}.`);
    } catch (e) {
      setRefreshNote(errorText(e) || 'Couldn’t export. Try again in a minute.');
    } finally {
      setExporting(null);
    }
  };

  if (error) return <RetryPanel message={error} onRetry={load} />;
  if (!data) return <div className="exec-card card-pad flex items-center gap-2 text-body-sm" style={{ color: 'var(--text-muted)' }}><RefreshCw className="w-4 h-4 animate-spin" /> Loading content stats…</div>;

  const t = data.totals;
  const factor = (key: string) => data.patterns.factors.find((f) => f.key === key);
  const chart = (f?: Factor) => f ? (
    <BarList
      format={(v) => `index ${Math.round(v)}`}
      data={f.buckets.map((b) => ({ label: `${b.label} (${b.count})`, value: b.medianViews, tone: f.best?.key === b.key ? 'good' : f.worst?.key === b.key ? 'bad' : 'neutral' }))}
    />
  ) : <p className="text-body-sm" style={{ color: 'var(--text-muted)' }}>Not enough videos yet.</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-h2" style={{ color: 'var(--text-primary)' }}>Content stats across all users</h2>
          <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            Every TikTok video published through Oyinca. Numbers update with the daily sync (17:00 Lagos) or when you press Refresh{data.lastSyncedAt ? `; last update ${new Date(data.lastSyncedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}.{data.capped ? ` Based on the newest ${(data.cap ?? 0).toLocaleString('en-US')} videos; older ones aren’t included.` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void exportCsv('videos')} disabled={exporting !== null} className="btn-secondary inline-flex items-center gap-2 min-h-[44px] px-4 rounded-[var(--radius-md)] text-body-sm font-semibold">
            <Download className="h-4 w-4" aria-hidden="true" />{exporting === 'videos' ? 'Exporting…' : 'Export videos'}
          </button>
          <button type="button" onClick={() => void exportCsv('history')} disabled={exporting !== null} className="btn-secondary inline-flex items-center gap-2 min-h-[44px] px-4 rounded-[var(--radius-md)] text-body-sm font-semibold">
            <Download className="h-4 w-4" aria-hidden="true" />{exporting === 'history' ? 'Exporting…' : 'Export view history'}
          </button>
          <button type="button" onClick={() => void exportCsv('summary')} disabled={exporting !== null} className="btn-secondary inline-flex items-center gap-2 min-h-[44px] px-4 rounded-[var(--radius-md)] text-body-sm font-semibold">
            <Download className="h-4 w-4" aria-hidden="true" />{exporting === 'summary' ? 'Exporting…' : 'Export platform summary'}
          </button>
          <RefreshButton onRefresh={() => void refreshFromTikTok()} busy={refreshing} />
        </div>
        {refreshNote && <p className="w-full text-caption" role="status" style={{ color: 'var(--text-secondary)' }}>{refreshNote}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <ScopeToggle value={scope} onChange={setScope} />
        <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
          {scope === 'before' ? 'Videos posted before each account joined Oyinca.' : scope === 'since' ? 'Videos posted after joining, plus everything published through Oyinca.' : 'All videos, before and since Oyinca.'}
        </span>
      </div>

      <section className="exec-card card-pad">
        <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>What Oyinca has done</h3>
        <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          {data.oyincaEffect.medianChange === null
            ? 'Not enough data yet: an account needs 3+ videos before and 3+ since joining to compare.'
            : `Across ${data.oyincaEffect.accountsCompared} account${data.oyincaEffect.accountsCompared === 1 ? '' : 's'} with enough videos, typical views are ${data.oyincaEffect.medianChange >= 0 ? 'up' : 'down'} ${Math.round(Math.abs(data.oyincaEffect.medianChange) * 100)}% since joining Oyinca (median of each account’s change).`}
        </p>
      </section>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Accounts with videos" value={<CountUp value={t.accounts} group />} note={`${data.connectedAccounts} TikTok accounts connected`} />
        <Stat label="Videos" value={<CountUp value={t.videos} formatValue={fmt} />} note={`${t.viaOyinca} posted through Oyinca`} />
        <Stat label="Total views" value={<CountUp value={t.views} formatValue={fmt} />} note={`${fmt(t.likes)} likes · ${fmt(t.comments)} comments · ${fmt(t.shares)} shares`} />
        <Stat label="Engagement rate" value={<CountUp value={t.engagementRate * 100} decimals={1} suffix="%" />} note="Likes, comments, shares ÷ views" />
      </div>

      {t.videos === 0 ? (
        <div className="exec-card card-pad text-body-sm" style={{ color: 'var(--text-secondary)' }}>
          No videos yet. They appear after users connect TikTok and open their dashboard (which imports their history) or after the daily sync.
        </div>
      ) : (
        <>
          <section className="exec-card card-pad">
            <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>What works across all accounts</h3>
            <p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>Index: 100 = that account’s typical video, so small and big accounts count equally. {data.patterns.analysedCount} videos older than 2 days.</p>
            {data.patterns.findings.length ? (
              <ul className="mt-3 space-y-2">
                {data.patterns.findings.map((f, i) => (
                  <li key={f} className="text-body-sm flex gap-2 oy-rise-in" style={{ color: 'var(--text-primary)', ...rowDelay(i) }}>
                    <span aria-hidden="true" style={{ color: !f.includes('fewer') ? 'var(--accent-success)' : 'var(--accent-error)' }}>{!f.includes('fewer') ? '▲' : '▼'}</span>{f}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                {data.patterns.hasEnoughData ? 'No pattern is 20% above or below typical yet.' : `Needs at least ${data.patterns.minRequired} videos older than 2 days.`}
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <Badge variant="neutral">Via Oyinca: {data.oyincaVsOther.viaOyinca.videos} videos{data.oyincaVsOther.viaOyinca.index != null ? `, index ${Math.round(data.oyincaVsOther.viaOyinca.index)}` : ''}</Badge>
              <Badge variant="neutral">Other posts: {data.oyincaVsOther.other.videos} videos{data.oyincaVsOther.other.index != null ? `, index ${Math.round(data.oyincaVsOther.other.index)}` : ''}</Badge>
            </div>
          </section>

          {data.patterns.hasEnoughData && (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              <ChartCard title="Posting time" subtitle={`Index · ${data.patterns.timeZone.replace('_', ' ')}`}>{chart(factor('time'))}</ChartCard>
              <ChartCard title="Day of the week" subtitle="Index">{chart(factor('day'))}</ChartCard>
              <ChartCard title="Video length" subtitle="Index">{chart(factor('length'))}</ChartCard>
              <ChartCard title="How the caption opens" subtitle="Index">{chart(factor('hook'))}</ChartCard>
              <ChartCard title="Caption length" subtitle="Index">{chart(factor('caption'))}</ChartCard>
              <ChartCard title="Hashtags" subtitle="Index">{chart(factor('hashtags'))}</ChartCard>
            </div>
          )}

          {data.patterns.trend.length > 1 && (
            <ChartCard title="Videos posted per month" subtitle="All accounts">
              <ColumnChart label="Videos per month" data={data.patterns.trend.map((m) => ({ label: m.month, value: m.videos }))} />
            </ChartCard>
          )}

          <section className="exec-card card-pad">
            <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Accounts</h3>
            <div className="overflow-x-auto -mx-1 mt-3">
              <table className="w-full text-body-sm min-w-[880px]">
                <thead>
                  <tr className="text-left text-caption" style={{ color: 'var(--text-muted)' }}>
                    <th className="py-2 px-1 font-medium">Account</th>
                    <th className="py-2 px-1 font-medium text-right">Videos</th>
                    <th className="py-2 px-1 font-medium text-right">Via Oyinca</th>
                    <th className="py-2 px-1 font-medium text-right">Total views</th>
                    <th className="py-2 px-1 font-medium text-right">Typical views</th>
                    <th className="py-2 px-1 font-medium text-right">Before → since</th>
                    <th className="py-2 px-1 font-medium text-right">Eng.</th>
                    <th className="py-2 px-1 font-medium">Best video</th>
                    <th className="py-2 px-1 font-medium">Last post</th>
                  </tr>
                </thead>
                <tbody>
                  {data.accounts.map((a, i) => (
                    <tr key={a.socialAccountId} className="border-t oy-rise-in" style={{ borderColor: 'var(--card-border)', ...rowDelay(i) }}>
                      <td className="py-2 px-1" style={{ color: 'var(--text-primary)' }}>
                        <span className="font-semibold">{a.account}</span>
                        {a.account !== a.brand && <span className="block text-caption" style={{ color: 'var(--text-muted)' }}>{a.brand}</span>}
                      </td>
                      <td className="py-2 px-1 text-right tabular-nums">{a.videos}</td>
                      <td className="py-2 px-1 text-right tabular-nums">{a.viaOyinca}</td>
                      <td className="py-2 px-1 text-right tabular-nums font-semibold" style={{ color: 'var(--text-primary)' }}>{fmt(a.totalViews)}</td>
                      <td className="py-2 px-1 text-right tabular-nums">{fmt(a.medianViews)}</td>
                      <td className="py-2 px-1 text-right tabular-nums whitespace-nowrap">
                        {a.beforeAfter.before.videos ? fmt(a.beforeAfter.before.medianViews) : '–'} → {a.beforeAfter.since.videos ? fmt(a.beforeAfter.since.medianViews) : '–'}
                        {a.beforeAfter.change !== null && (
                          <span className="ml-1.5 font-semibold" style={{ color: a.beforeAfter.change >= 0 ? 'var(--accent-success)' : 'var(--accent-error)' }}>
                            {a.beforeAfter.change >= 0 ? '+' : '−'}{Math.round(Math.abs(a.beforeAfter.change) * 100)}%
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-1 text-right tabular-nums">{pct(a.engagementRate)}</td>
                      <td className="py-2 px-1 max-w-[260px]">
                        {a.best ? <span className="line-clamp-1" title={a.best.caption}>{fmt(a.best.views)} · {a.best.caption || '(no caption)'}</span> : '–'}
                      </td>
                      <td className="py-2 px-1 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>{day(a.lastPostedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="exec-card card-pad">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Videos</h3>
              <div className="flex gap-1.5" role="group" aria-label="Which videos">
                {([['top', 'Most views'], ['bottom', 'Fewest views'], ['recent', 'Latest']] as const).map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className="min-h-[36px] px-3 rounded-full text-caption border"
                    style={{ borderColor: tab === k ? 'var(--accent-primary)' : 'var(--card-border)', background: tab === k ? 'var(--accent-primary)' : 'transparent', color: tab === k ? 'var(--text-on-accent)' : 'var(--text-secondary)' }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-caption mt-1 mb-3" style={{ color: 'var(--text-muted)' }}>“vs usual” is the video’s views divided by its account’s typical views.</p>
            <VideoTable videos={tab === 'top' ? data.topVideos : tab === 'bottom' ? data.bottomVideos : data.recentVideos} />
          </section>
        </>
      )}
    </div>
  );
}
