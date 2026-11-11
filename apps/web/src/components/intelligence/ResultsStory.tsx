'use client';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { brandFetch } from '@/lib/api';
import { ColumnChart } from '@/components/charts/MiniCharts';
import { CountUp } from '@/components/ui/CountUp';
import { Skeleton } from '@/components/ui/Skeleton';
import { compareMonths, MIN_VIDEOS_PER_MONTH, type TrendMonth } from '@/lib/results-story';

/**
 * The top of Results: three plain answers, each from GET /insights/history
 * (the account's real TikTok videos). Nothing is estimated:
 *  1. Are my posts doing better?  The typical (median) views of a video in
 *     the last two finished months. The month in progress is left out, since
 *     its videos have had less time to be watched.
 *  2. Which posts did best?       The account's top videos by views.
 *  3. What should I do next?      The strongest finding the analysis produced.
 * When there is too little to compare, it says Oyinca is still learning.
 * Free plans and unconnected accounts get nothing here (the What works tab
 * explains the plan); a failed load shows nothing rather than an empty claim.
 */

type VideoCard = { id: string; caption: string; views: number };
type History =
  | { locked: true; sync: { connectedAccounts: number } }
  | { locked: false; videoCount: number; trend: TrendMonth[]; findings: string[]; top: VideoCard[]; sync: { connectedAccounts: number } };

const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n)));
const monthName = (ym: string, long = true) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString(undefined, { month: long ? 'long' : 'short' });
};

export default function ResultsStory() {
  const [data, setData] = useState<History | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    let active = true;
    brandFetch<History>('/insights/history')
      .then((h) => { if (active) { setData(h); setState('ready'); } })
      .catch(() => { if (active) setState('failed'); });
    return () => { active = false; };
  }, []);

  if (state === 'loading') return <Skeleton className="h-40 w-full" />;
  if (state === 'failed' || !data || data.locked || data.sync.connectedAccounts === 0) return null;

  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const verdict = compareMonths(data.trend, thisMonth);
  // Finished months only, the same ones the verdict uses; too few and there is no trend to draw.
  const months = data.trend.filter((t) => t.month < thisMonth && t.videos > 0).slice(-6);
  const best = data.top.slice(0, 3);
  const next = data.findings[0];

  const title = !verdict ? 'Oyinca is still learning'
    : verdict.direction === 'up' ? 'Your posts are doing better'
    : verdict.direction === 'down' ? 'Your posts are getting fewer views'
    : 'Your posts are holding steady';
  const tone = verdict?.direction === 'up' ? 'var(--accent-success)' : verdict?.direction === 'down' ? 'var(--accent-error)' : 'var(--text-primary)';

  return (
    <section aria-labelledby="results-story-title" className="exec-card card-pad space-y-6">
      {/* 1. Are my posts doing better? */}
      <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-end">
        <div>
          <h2 id="results-story-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>{title}</h2>
          {verdict ? (
            <>
              {verdict.direction !== 'steady' && (
                <p className="mt-2 text-4xl font-bold tracking-tight text-numeric" style={{ color: tone }}>
                  <CountUp value={Math.round(Math.abs(verdict.change) * 100)} prefix={verdict.direction === 'up' ? '+' : '−'} suffix="%" />
                </p>
              )}
              <p className="mt-2 text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                A typical video got {fmt(verdict.latest.medianViews)} views in {monthName(verdict.latest.month)}, and {fmt(verdict.previous.medianViews)} in {monthName(verdict.previous.month)}.
              </p>
            </>
          ) : (
            <p className="mt-2 text-body-sm" style={{ color: 'var(--text-secondary)' }}>
              {data.videoCount === 0
                ? 'No videos to learn from yet. Publish a post and its results show up here.'
                : `It needs two finished months with at least ${MIN_VIDEOS_PER_MONTH} videos each before it can say whether you are improving. ${data.videoCount} ${data.videoCount === 1 ? 'video' : 'videos'} so far.`}
            </p>
          )}
        </div>
        {months.length >= 3 && (
          <ColumnChart
            label="Typical views per video, by month"
            height={96}
            format={fmt}
            showTotal={false}
            data={months.map((t) => ({ label: monthName(t.month, false), value: t.medianViews, tone: verdict && t.month === verdict.latest.month ? (verdict.direction === 'down' ? 'bad' : 'good') : 'neutral' }))}
          />
        )}
      </div>

      {/* 2. Which posts did best? */}
      {best.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>Your best {best.length === 1 ? 'post' : 'posts'}</h3>
          <ol className="grid gap-2.5 sm:grid-cols-3">
            {best.map((v, i) => (
              <li key={v.id} className="surface-tile p-3.5 flex items-start gap-3">
                <span className="text-body-sm font-bold text-numeric" style={{ color: 'var(--text-muted)' }} aria-hidden="true">{i + 1}</span>
                <span className="min-w-0">
                  <span className="block text-body-sm font-medium line-clamp-2" style={{ color: 'var(--text-primary)' }}>{v.caption || 'No caption'}</span>
                  <span className="block text-caption mt-1" style={{ color: 'var(--text-secondary)' }}>{fmt(v.views)} views</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* 3. What should I do next? */}
      {next && (
        <div className="surface-tile p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-body-sm" style={{ color: 'var(--text-primary)' }}>
            <span className="font-semibold">What to try next. </span>{next}
          </p>
          <Link href="/dashboard/intelligence" className="link-neutral text-body-sm font-semibold hover:underline shrink-0">See why</Link>
        </div>
      )}
    </section>
  );
}
