"use client";

import React, { useState, useEffect, useCallback } from 'react';
import SectionHeader from '@/components/ui/SectionHeader';
import Badge from '@/components/ui/Badge';
import EmptyState from '@/components/ui/EmptyState';
import RetryPanel from '@/components/ui/RetryPanel';
import { SkeletonListRows } from '@/components/ui/Skeleton';
import { Reveal } from '@/components/ui/Reveal';
import { brandFetch } from '@/lib/api';
import { useEngineEvents } from '@/lib/useEngineEvents';
import { Calendar, Video, Loader2, Clock } from 'lucide-react';

interface ScheduledPost {
  id: string;
  caption: string;
  hashtags: string[];
  scheduledAt: string | null;
  targets?: { platform: string; status: string; awaitingCreator?: boolean }[];
}

export default function ScheduledPostsPage() {
  const [posts, setPosts] = useState<ScheduledPost[]>([]);
  // Sent to TikTok but not live yet: inbox uploads wait for the creator to
  // finish in the TikTok app; Direct Posts are still processing.
  const [inFlight, setInFlight] = useState<ScheduledPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [data, sending] = await Promise.all([
        brandFetch<ScheduledPost[]>('/posts?status=SCHEDULED'),
        brandFetch<ScheduledPost[]>('/posts?status=PUBLISHING').catch(() => [] as ScheduledPost[]),
      ]);
      setPosts(Array.isArray(data) ? data : []);
      setInFlight(Array.isArray(sending) ? sending : []);
    } catch (e: any) {
      setError('Your scheduled posts couldn’t load.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEngineEvents((event) => {
    if (['AUTO_SCHEDULED', 'POST_APPROVED', 'PUBLISH_SUCCEEDED', 'PUBLISH_FAILED'].includes(event.type)) load();
  });

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader
        title="Scheduled posts"
        subtitle="Approved posts, in the order they go out."
        action={error ? undefined : (
          <Badge variant="purple">
            <span className="flex items-center space-x-1">
              <Clock className="h-3 w-3" />
              <span>{posts.length} scheduled</span>
            </span>
          </Badge>
        )}
      />

      {!loading && !error && inFlight.length > 0 && (
        <section aria-labelledby="in-tiktok-title" className="exec-card p-4 sm:p-5 space-y-3">
          <div>
            <h2 id="in-tiktok-title" className="text-body font-bold" style={{ color: 'var(--text-primary)' }}>Sent, not live yet</h2>
            <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
              {inFlight.some((p) => p.targets?.some((t) => t.awaitingCreator))
                ? 'These are waiting in your TikTok inbox. Open the notification in TikTok to finish posting. Oyinca marks them published once you do.'
                : 'These are still being published. This usually takes a few minutes.'}
            </p>
          </div>
          <ul className="space-y-2">
            {inFlight.map((post) => (
              <li key={post.id} className="flex items-start gap-3 text-body-sm">
                <Loader2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" style={{ color: 'var(--accent-warning)' }} />
                <span className="min-w-0">
                  <span className="line-clamp-1" style={{ color: 'var(--text-primary)' }}>{post.caption || 'Untitled post'}</span>
                  <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                    {post.targets?.some((t) => t.awaitingCreator) ? 'Waiting for you in TikTok' : post.targets?.some((t) => t.platform === 'TIKTOK') ? 'Processing in TikTok' : 'Publishing'}
                    {post.scheduledAt ? ` · planned for ${new Date(post.scheduledAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {loading ? (
        <SkeletonListRows count={5} />
      ) : error ? (
        <RetryPanel message={error} onRetry={() => { setLoading(true); void load(); }} />
      ) : posts.length === 0 ? (
        <div className="exec-card p-12">
          <EmptyState
            icon={<Calendar className="h-6 w-6" />}
            title="Nothing scheduled yet"
            description="Approve a draft and it appears here."
          />
        </div>
      ) : (
        <div className="space-y-3">
          {posts
            .slice()
            .sort((a, b) => new Date(a.scheduledAt || 0).getTime() - new Date(b.scheduledAt || 0).getTime())
            .map((post, i) => {
              // TikTok-first launch: Instagram entry points are hidden (see
              // lib/featureFlags.ts), so a post missing a target defaults
              // to TikTok rather than a platform we're not surfacing.
              const platform = post.targets?.[0]?.platform || 'TIKTOK';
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
                        {post.scheduledAt ? new Date(post.scheduledAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Time TBD'}
                      </span>
                      <span className="text-caption font-mono uppercase" style={{ color: 'var(--text-muted)' }}>{platform}</span>
                    </div>
                    <p className="text-body-sm mt-1 line-clamp-2" style={{ color: 'var(--text-secondary)' }}>{post.caption}</p>
                  </div>
                </Reveal>
              );
            })}
        </div>
      )}
    </div>
  );
}
