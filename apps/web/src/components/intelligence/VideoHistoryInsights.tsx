'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDownRight, ArrowUpRight, Download, Loader2, RefreshCw, Trophy } from 'lucide-react';
import { brandFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import RetryPanel from '@/components/ui/RetryPanel';
import { CountUp } from '@/components/ui/CountUp';
import { BarList, ChartCard, ColumnChart } from '@/components/charts/MiniCharts';
import { useAutoImport } from './WhatsWorkingCard';
import { BeforeSinceCard, ScopeToggle, type Comparison, type VideoScope } from './ScopeToggle';

/**
 * What worked on the account, from every video it has posted on TikTok
 * (including before Oyinca). Backed by GET /insights/history
 * (apps/api/src/metrics/video-insights.ts); "Import" runs POST /insights/refresh.
 */
type Bucket = { key: string; label: string; count: number; medianViews: number; engagementRate: number; lift: number };
type Factor = { key: string; label: string; kind?: 'packaging' | 'content'; buckets: Bucket[]; best: Bucket | null; worst: Bucket | null; bestForShares?: Bucket | null; bestForComments?: Bucket | null };
type ApproachStatus = 'testing' | 'scale' | 'steady' | 'improve' | 'retire';
type Approach = { factor: string; factorLabel: string; key: string; label: string; count: number; lift: number | null; status: ApproachStatus };
type Experiments = {
  goal: string; goalLabel: string; measure: string; proxy: string | null; videosWithContent: number;
  approaches: Approach[]; testWindow: number; goals: { key: string; label: string }[];
};
type VideoCard = { id: string; caption: string; views: number; engagementRate: number; postedAt: string | null };
type Sync = { connectedAccounts: number; historyComplete: boolean };
type History =
  | { locked: true; requiredPlan: 'PRO'; videoCount: number; sync: Sync }
  | {
      locked: false; videoCount: number; analysedCount: number; minRequired: number; hasEnoughData: boolean; timeZone: string;
      firstPostedAt: string | null; lastPostedAt: string | null; medianViews: number; engagementRate: number;
      trend: { month: string; videos: number; medianViews: number }[]; factors: Factor[]; findings: string[];
      top: VideoCard[]; bottom: VideoCard[]; sync: Sync; comparison?: Comparison;
      contentCoverage?: { withTraits: number; settled: number };
      experiments?: Experiments;
    };

const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n)));
const pct = (r: number) => `${(r * 100).toFixed(r < 0.1 ? 1 : 0)}%`;
/** A stat that counts up when it scrolls into view. Big numbers stay abbreviated (12K) and static. */
const StatNumber = ({ value }: { value: number }) => (value < 10_000 ? <CountUp value={value} group /> : <>{fmt(value)}</>);
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Same soft warm glow as the top post on Results. */
const BEST_GLOW = '0 0 0 1px color-mix(in srgb, var(--accent-warm) 30%, transparent), 0 14px 40px -16px color-mix(in srgb, var(--accent-warm) 45%, transparent)';

const STATUS: Record<ApproachStatus, { label: string; color: string; note: (a: Approach, window: number) => string }> = {
  scale: { label: 'Working', color: 'var(--accent-success)', note: (a) => `${a.lift ? `${Math.round((a.lift - 1) * 100)}% above usual` : ''} · ${a.count} posts` },
  steady: { label: 'Steady', color: 'var(--text-muted)', note: (a) => `About your usual · ${a.count} posts` },
  improve: { label: 'Below usual', color: 'var(--accent-warning)', note: (a) => `${a.lift ? `${Math.round((1 - a.lift) * 100)}% below usual` : ''} · ${a.count} posts, not enough to drop` },
  retire: { label: 'Not working', color: 'var(--accent-error)', note: (a) => `${a.lift ? `${Math.round((1 - a.lift) * 100)}% below usual` : ''} · ${a.count} posts` },
  testing: { label: 'Testing', color: 'var(--accent-primary)', note: (a, w) => `${Math.min(a.count, w)} of ${w} posts for a fair read` },
};

/**
 * The experiment engine (apps/api/src/business-brain/experiments.ts): every
 * approach the creator uses is judged against their usual result, on the goal
 * they choose. Changing the goal saves to the Business Brain.
 */
function ExperimentsCard({ experiments, onGoalSaved }: { experiments: Experiments; onGoalSaved: () => void }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const setGoal = async (goal: string) => {
    if (goal === experiments.goal) return;
    setSaving(goal);
    setErr(null);
    try {
      await brandFetch('/business-brain', { method: 'PATCH', body: JSON.stringify({ primaryGoal: goal }) });
      onGoalSaved();
    } catch (e: unknown) {
      setErr(errorText(e) || 'Couldn’t save your goal.');
    } finally {
      setSaving(null);
    }
  };
  const list = experiments.approaches.filter((a) => a.factor === 'format' || a.status !== 'steady').slice(0, 8);
  return (
    <section className="exec-card card-pad space-y-4">
      <div>
        <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Experiments</h3>
        <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Oyinca treats each kind of video as a test, judged on your goal against your usual {experiments.measure}. It keeps what works and tells you what to drop. No single video decides anything.
        </p>
      </div>
      <div className="space-y-1.5">
        <p className="text-overline">Your goal</p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Your goal">
          {experiments.goals.map((g) => (
            <button
              key={g.key}
              type="button"
              role="radio"
              aria-checked={experiments.goal === g.key}
              disabled={saving !== null}
              onClick={() => void setGoal(g.key)}
              className="min-h-[44px] px-4 rounded-full text-caption font-semibold border"
              style={{
                borderColor: experiments.goal === g.key ? 'var(--accent-primary)' : 'var(--card-border)',
                background: experiments.goal === g.key ? 'var(--accent-primary)' : 'transparent',
                color: experiments.goal === g.key ? 'var(--text-on-accent)' : 'var(--text-secondary)',
              }}
            >
              {saving === g.key ? 'Saving…' : g.label}
            </button>
          ))}
        </div>
        {experiments.proxy && <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{experiments.proxy}</p>}
        {err && <p className="text-caption" role="alert" style={{ color: 'var(--accent-error)' }}>{err}</p>}
      </div>
      {list.length === 0 ? (
        <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
          Experiments start with the videos you publish through Oyinca. After a few, each approach shows here as testing, working or not working.
        </p>
      ) : (
        <ul className="divide-y" style={{ borderColor: 'var(--card-border)' }}>
          {list.map((a) => {
            const st = STATUS[a.status];
            return (
              <li key={`${a.factor}-${a.key}`} className="py-2.5 flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <p className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{a.label}</p>
                  <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{a.factorLabel} · {st.note(a, experiments.testWindow)}</p>
                </div>
                <span className="text-caption font-semibold px-2.5 py-1 rounded-full border" style={{ color: st.color, borderColor: st.color }}>{st.label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Below this many published videos with known content, patterns aren't worth showing. */
const CONTENT_MIN = 6;

/**
 * What's in the videos: format, angle, opening, on-screen text, framing,
 * talking to the viewer, asking for a response. Recorded for videos published
 * through Oyinca, so this fills in as the creator posts.
 */
function ContentPatterns({ factors, coverage, chartFor }: { factors: Factor[]; coverage?: { withTraits: number; settled: number }; chartFor: (f: Factor | undefined) => React.ReactNode }) {
  const known = coverage?.withTraits ?? 0;
  if (known < CONTENT_MIN || !factors.length) {
    return (
      <section className="exec-card card-pad">
        <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>What’s in your videos</h3>
        <p className="mt-2 text-body-sm" style={{ color: 'var(--text-secondary)' }}>
          Oyinca notes what each video you publish through it contains: the format, how it opens, whether it teaches, entertains or tells a story, on-screen text and more. Once about {CONTENT_MIN} have had two days to settle, you’ll see which kinds of video your audience watches, shares and comments on most. {known > 0 ? `${known} so far.` : ''}
        </p>
      </section>
    );
  }
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>What’s in your videos</h3>
        <p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>From {known} videos published through Oyinca. Median views; shares and comments are in the findings above.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {factors.map((f) => <ChartCard key={f.key} title={f.label} subtitle="Median views">{chartFor(f)}</ChartCard>)}
      </div>
    </section>
  );
}

export function VideoHistoryInsights({ onLocked }: { onLocked?: () => React.ReactNode }) {
  const [data, setData] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [scope, setScope] = useState<VideoScope>('all');

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await brandFetch<History>(`/insights/history?scope=${scope}`));
    } catch (e) {
      setError(errorText(e) || 'Couldn’t load your video history.');
    }
  }, [scope]);
  useEffect(() => { void load(); }, [load]);
  const autoImporting = useAutoImport(data, load);

  const importNow = async () => {
    setImporting(true);
    setImportNote(null);
    try {
      const r = await brandFetch<{ videos: number; videosUpdated: number; historyComplete: boolean; accountErrors: number }>('/insights/refresh', { method: 'POST' });
      setImportNote(
        r.accountErrors && !r.videosUpdated
          ? 'TikTok didn’t answer for one of your accounts. Try again in a few minutes, or reconnect it.'
          : r.historyComplete
            ? `Done. ${r.videos} videos on file.`
            : `${r.videos} videos so far. Your account has more; press Import again to keep going.`,
      );
      await load();
    } catch (e) {
      setImportNote(errorText(e) || 'Import didn’t finish. Try again in a minute.');
    } finally {
      setImporting(false);
    }
  };

  if (error) return <RetryPanel message={error} onRetry={load} />;
  if (!data) return <div className="exec-card p-8 animate-pulse h-48" style={{ backgroundColor: 'var(--bg-surface-raised)' }} />;

  const importButton = (
    <button type="button" onClick={importNow} disabled={importing || autoImporting} className="btn-secondary inline-flex items-center gap-2 min-h-[44px] px-4 rounded-[var(--radius-md)] text-body-sm font-semibold">
      {importing || autoImporting ? <Loader2 className="h-4 w-4 animate-spin" /> : data.videoCount ? <RefreshCw className="h-4 w-4" /> : <Download className="h-4 w-4" />}
      {importing || autoImporting ? 'Importing…' : data.videoCount ? 'Refresh numbers' : 'Import my past videos'}
    </button>
  );

  if (data.sync.connectedAccounts === 0) {
    return (
      <div className="exec-card card-pad space-y-3">
        <h2 className="text-h3" style={{ color: 'var(--text-primary)' }}>Connect TikTok to see what works</h2>
        <p className="text-body-sm max-w-xl" style={{ color: 'var(--text-secondary)' }}>
          Oyinca reads the videos you’ve already posted, including ones from before you joined, and shows what got more views and what got fewer.
        </p>
        <Link href="/dashboard/settings?tab=connections" className="btn-primary-gradient inline-flex items-center min-h-[44px] px-4 rounded-[var(--radius-md)] text-body-sm font-semibold">Connect TikTok</Link>
      </div>
    );
  }

  if (data.locked) {
    return (
      <div className="space-y-3">
        <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
          {data.videoCount ? `${data.videoCount} of your TikTok videos are ready to analyse.` : 'Your TikTok videos can be analysed on Pro.'}
        </p>
        {onLocked?.()}
      </div>
    );
  }

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-h2" style={{ color: 'var(--text-primary)' }}>What works on your TikTok</h2>
        <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          From {data.analysedCount} {scope === 'before' ? 'videos you posted before Oyinca' : scope === 'since' ? 'videos posted since you joined Oyinca' : 'of your videos'}{data.firstPostedAt ? `, ${new Date(data.firstPostedAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })} to now` : ''}. Videos under 2 days old are left out while their views settle.
        </p>
      </div>
      {importButton}
      <div className="w-full flex flex-wrap items-center gap-3">
        <ScopeToggle value={scope} onChange={setScope} />
      </div>
      {data.comparison && scope === 'all' && <div className="w-full"><BeforeSinceCard c={data.comparison} /></div>}
    </div>
  );

  if (!data.hasEnoughData) {
    return (
      <div className="space-y-4">
        {header}
        <div className="exec-card card-pad space-y-2">
          <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>{scope !== 'all' ? 'Not enough videos in this view yet' : data.videoCount ? 'Almost there' : 'No videos imported yet'}</h3>
          <p className="text-body-sm max-w-xl" style={{ color: 'var(--text-secondary)' }}>
            {scope !== 'all' || data.videoCount
              ? `We need at least ${data.minRequired} videos older than 2 days to compare. ${data.analysedCount} so far.`
              : 'Import your past videos and Oyinca will compare them by posting time, day, length, caption and hashtags.'}
          </p>
          {importNote && <p className="text-body-sm" role="status" style={{ color: 'var(--text-secondary)' }}>{importNote}</p>}
        </div>
      </div>
    );
  }

  const factor = (key: string) => data.factors.find((f) => f.key === key);
  const chartFor = (f: Factor | undefined) =>
    f ? (
      <BarList
        format={(v) => `${fmt(v)} views`}
        data={f.buckets.map((b) => ({
          label: `${b.label} (${b.count})`,
          value: b.medianViews,
          tone: f.best?.key === b.key ? 'good' : f.worst?.key === b.key ? 'bad' : 'neutral',
          note: b.count >= 3 && b.lift > 0 ? `${b.lift >= 1 ? '+' : '−'}${Math.round(Math.abs(b.lift - 1) * 100)}%` : undefined,
        }))}
      />
    ) : null;

  return (
    <div className="space-y-5">
      {header}
      {importNote && <p className="text-body-sm" role="status" style={{ color: 'var(--text-secondary)' }}>{importNote}</p>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="exec-card card-pad"><p className="text-caption">Typical views</p><p className="text-h1 mt-2 tabular-nums" style={{ color: 'var(--text-primary)' }}><StatNumber value={data.medianViews} /></p><p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>Median per video</p></div>
        <div className="exec-card card-pad"><p className="text-caption">Engagement rate</p><p className="text-h1 mt-2 tabular-nums" style={{ color: 'var(--text-primary)' }}><CountUp value={data.engagementRate * 100} decimals={data.engagementRate < 0.1 ? 1 : 0} suffix="%" /></p><p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>Likes, comments, shares ÷ views</p></div>
        <div className="exec-card card-pad" style={{ boxShadow: BEST_GLOW }}><p className="text-caption inline-flex items-center gap-1.5"><Trophy className="h-3.5 w-3.5" style={{ color: 'var(--accent-warm-deep)' }} aria-hidden="true" />Best video</p><p className="text-h1 mt-2 tabular-nums" style={{ color: 'var(--accent-success)' }}><StatNumber value={data.top[0]?.views ?? 0} /></p><p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>views</p></div>
        <div className="exec-card card-pad"><p className="text-caption">Videos analysed</p><p className="text-h1 mt-2 tabular-nums" style={{ color: 'var(--text-primary)' }}><CountUp value={data.analysedCount} group /></p><p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>{data.sync.historyComplete ? 'Full history' : 'More still importing'}</p></div>
      </div>

      <section className="exec-card card-pad">
        <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>What we found</h3>
        {data.findings.length ? (
          <ul className="mt-3 space-y-2.5">
            {data.findings.map((t, i) => {
              const up = !t.includes('fewer');
              const Icon = up ? ArrowUpRight : ArrowDownRight;
              return (
                <li key={t} className="flex gap-2.5 text-body-sm oy-rise-in" style={{ color: 'var(--text-primary)', animationDelay: `${i * 60}ms` }}>
                  <Icon className="h-4 w-4 shrink-0 mt-0.5" style={{ color: up ? 'var(--accent-success)' : 'var(--accent-error)' }} aria-hidden="true" />
                  <span>{t}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-body-sm" style={{ color: 'var(--text-secondary)' }}>
            No clear winner yet: nothing is at least 20% above or below your typical views with 3 or more videos behind it. That usually means your content, not your timing, is what moves views.
          </p>
        )}
      </section>

      {data.trend.length > 1 && (
        <ChartCard title="Typical views by month" subtitle="Median views of videos posted that month">
          <ColumnChart label="Median views by month" format={fmt} data={data.trend.map((t) => ({ label: monthLabel(t.month), value: t.medianViews }))} />
        </ChartCard>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <ChartCard title="Posting time" subtitle={`Median views · ${data.timeZone.replace('_', ' ')}`}>{chartFor(factor('time'))}</ChartCard>
        <ChartCard title="Day of the week" subtitle="Median views">{chartFor(factor('day'))}</ChartCard>
        {factor('length') && <ChartCard title="Video length" subtitle="Median views">{chartFor(factor('length'))}</ChartCard>}
        <ChartCard title="How the caption opens" subtitle="Median views">{chartFor(factor('hook'))}</ChartCard>
        <ChartCard title="Caption length" subtitle="Median views">{chartFor(factor('caption'))}</ChartCard>
        <ChartCard title="Hashtags" subtitle="Median views">{chartFor(factor('hashtags'))}</ChartCard>
      </div>
      {data.experiments && <ExperimentsCard experiments={data.experiments} onGoalSaved={() => void load()} />}

      <ContentPatterns factors={data.factors.filter((f) => f.kind === 'content' && f.buckets.length >= 2)} coverage={data.contentCoverage} chartFor={chartFor} />

      <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
        Green beats your typical views by 20% or more, red falls 20% or more below, each with at least 3 videos. The number in brackets is how many videos are in that group.
      </p>

      <div className="grid gap-4 md:grid-cols-2">
        {([['Most views', data.top, 'var(--accent-success)'], ['Fewest views', data.bottom, 'var(--accent-error)']] as const).map(([title, videos, color]) => (
          <ChartCard key={title} title={title}>
            <ol className="space-y-2.5">
              {videos.map((v, i) => (
                <li key={v.id} className="flex items-start gap-3 oy-rise-in" style={{ animationDelay: `${i * 60}ms` }}>
                  <span className="text-body-sm font-semibold tabular-nums shrink-0 w-14 text-right" style={{ color }}>{fmt(v.views)}</span>
                  <span className="min-w-0">
                    <span className="block text-body-sm line-clamp-2" style={{ color: 'var(--text-primary)' }}>{v.caption || '(no caption)'}</span>
                    <span className="block text-caption" style={{ color: 'var(--text-muted)' }}>
                      {v.postedAt ? new Date(v.postedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''} · {pct(v.engagementRate)} engagement
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </ChartCard>
        ))}
      </div>
    </div>
  );
}
