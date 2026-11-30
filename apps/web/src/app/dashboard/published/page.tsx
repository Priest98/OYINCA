"use client";

import { platformLabel } from '@/lib/platform';
import ResultsStory from '@/components/intelligence/ResultsStory';
import React, { useState, useEffect, useCallback } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import FailedPosts from '@/components/dashboard/FailedPosts';
import Badge from '@/components/ui/Badge';
import EmptyState from '@/components/ui/EmptyState';
import RetryPanel from '@/components/ui/RetryPanel';
import { SkeletonListRows } from '@/components/ui/Skeleton';
import { Reveal } from '@/components/ui/Reveal';
import { CountUp } from '@/components/ui/CountUp';
import { Sparkline } from '@/components/charts/Sparkline';
import { MilestoneBadge } from '@/components/results/MilestoneBadge';
import TopPostSpotlight from '@/components/results/TopPostSpotlight';
import { brandFetch } from '@/lib/api';
import { useEngineEvents } from '@/lib/useEngineEvents';
import { CheckCircle2, Video, Eye, Heart, MessageCircle, Share2, RefreshCw } from 'lucide-react';

interface PerformanceSnapshot {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  capturedAt: string;
}

interface PublishedPost {
  id: string;
  caption: string;
  hashtags: string[];
  publishedAt: string | null;
  targets?: { platform: string; status: string; performanceSnapshots?: PerformanceSnapshot[] }[];
}

type TrendMap = Record<string, { at: string; views: number }[]>;

/** Views with a count-up that continues from the old number after a refresh. */
function ViewsChip({ value }: { value: number }) {
  return (
    <span className="flex items-center gap-1 text-caption font-semibold" style={{ color: 'var(--text-muted)' }}>
      <Eye className="h-3 w-3" aria-hidden="true" />
      <CountUp value={value} group fromPrevious duration={0.9} />
    </span>
  );
}

/**
 * Compact inline stat -- used for the views/likes/comments/shares row below
 * a published post's caption. Only rendered once a PostPerformance snapshot
 * exists (see MetricsService's daily sync-post-metrics cron): a post can sit
 * published for up to a day before its first snapshot lands, so this row is
 * genuinely absent until then rather than showing fake zeros.
 */
function StatChip({ icon, value }: { icon: React.ReactNode; value: number }) {
  return (
    <span className="flex items-center gap-1 text-caption font-semibold" style={{ color: 'var(--text-muted)' }}>
      {icon}
      {value.toLocaleString()}
    </span>
  );
}

export default function PublishedPostsPage() {
  const [posts, setPosts] = useState<PublishedPost[]>([]);
  const [trend, setTrend] = useState<TrendMap>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      // The trend lines are a nicety: if they fail to load the posts and numbers still show.
      const [data, history] = await Promise.all([
        brandFetch<PublishedPost[]>('/posts?status=PUBLISHED'),
        brandFetch<TrendMap>('/posts/performance-trend').catch(() => ({} as TrendMap)),
      ]);
      setPosts(Array.isArray(data) ? data : []);
      setTrend(history && typeof history === 'object' ? history : {});
    } catch {
      setError('Your published posts couldn’t load.');
    } finally {
      setLoading(false);
    }
  }, []);

  // Pull the newest numbers from TikTok now instead of waiting for the daily check.
  const refreshFromTikTok = useCallback(async () => {
    setRefreshing(true);
    setRefreshNote('');
    try {
      const r = await brandFetch<{ accountErrors?: number }>('/insights/refresh', { method: 'POST' });
      await load();
      setRefreshNote(r?.accountErrors ? 'TikTok did not answer for every account. Try again in a minute.' : 'Updated from TikTok just now.');
    } catch {
      setRefreshNote('Couldn’t reach TikTok. Your posts are safe. Try again in a minute.');
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  useEffect(() => { load(); }, [load]);

  // Best posts by the latest saved TikTok views, for the spotlight.
  const ranked = posts
    .map((p) => ({ id: p.id, caption: p.caption, views: p.targets?.[0]?.performanceSnapshots?.[0]?.views ?? 0, series: (trend[p.id] ?? []).map((t) => t.views) }))
    .filter((p) => p.views > 0)
    .sort((a, b) => b.views - a.views);
  useEngineEvents((event) => {
    if (event.type === 'PUBLISH_SUCCEEDED') load();
  });

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader
        title="Results"
        subtitle="Your published posts and how they did."
        action={error ? undefined : (
          <span className="flex items-center gap-2">
            <button type="button" className="tt-chip" onClick={() => void refreshFromTikTok()} disabled={refreshing} aria-busy={refreshing}>
              <RefreshCw className={`h-4 w-4${refreshing ? ' animate-spin' : ''}`} aria-hidden />
              {refreshing ? 'Checking TikTok…' : 'Refresh numbers'}
            </button>
            <Badge variant="success">
              <span className="flex items-center space-x-1">
                <CheckCircle2 className="h-3 w-3" />
                <span>{posts.length} published</span>
              </span>
            </Badge>
          </span>
        )}
      />
      {refreshNote && <p className="text-caption" role="status" style={{ color: 'var(--text-secondary)' }}>{refreshNote}</p>}

      <FailedPosts />

      <ResultsStory />

      {!loading && !error && ranked.length > 0 && <TopPostSpotlight top={ranked[0]} others={ranked.slice(1, 5)} />}

      {loading ? (
        <SkeletonListRows count={5} />
      ) : error ? (
        <RetryPanel message={error} onRetry={() => { setLoading(true); void load(); }} />
      ) : posts.length === 0 ? (
        <div className="exec-card p-12">
          <EmptyState
            icon={<CheckCircle2 className="h-6 w-6" />}
            title="Nothing published yet"
            description="Posts appear here once they’re live."
          />
        </div>
      ) : (
        <div className="space-y-3">
          {posts
            .slice()
            .sort((a, b) => new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime())
            .map((post, i) => {
              // TikTok-first launch: Instagram entry points are hidden (see
              // lib/featureFlags.ts), so any post missing a target here
              // defaults to TikTok rather than a platform we're not
              // currently surfacing anywhere else in the product.
              const platform = post.targets?.[0]?.platform || 'TIKTOK';
              const snapshot = post.targets?.[0]?.performanceSnapshots?.[0];
              return (
                <Reveal
                  key={post.id}
                  y={16}
                  delay={Math.min(i, 5) * 0.04}
                  className="exec-card exec-card-interactive p-4 flex items-start gap-4"
                >
                  <div className="h-9 w-9 rounded-[var(--radius-lg)] flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--accent-success-subtle)', color: 'var(--accent-success)' }}>
                    <Video className="h-4 w-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                        {post.publishedAt ? new Date(post.publishedAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Just now'}
                      </span>
                      <span className="text-caption" style={{ color: 'var(--text-muted)' }}>{platformLabel(platform)}</span>
                    </div>
                    <p className="text-body-sm mt-1 line-clamp-2" style={{ color: 'var(--text-secondary)' }}>{post.caption}</p>
                    {!snapshot && (
                      <p className="text-caption mt-2" style={{ color: 'var(--text-muted)' }}>
                        Numbers appear after Oyinca’s daily check with TikTok, or press Refresh numbers.
                      </p>
                    )}
                    {snapshot && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2">
                        <ViewsChip value={snapshot.views} />
                        <StatChip icon={<Heart className="h-3 w-3" />} value={snapshot.likes} />
                        <StatChip icon={<MessageCircle className="h-3 w-3" />} value={snapshot.comments} />
                        <StatChip icon={<Share2 className="h-3 w-3" />} value={snapshot.shares} />
                        <MilestoneBadge postId={post.id} views={snapshot.views} />
                        <Sparkline values={(trend[post.id] ?? []).map((t) => t.views)} width={72} height={24} className="ml-auto" />
                      </div>
                    )}
                  </div>
                </Reveal>
              );
            })}
        </div>
      )}
    </div>
  );
}
