"use client";
import Link from 'next/link';
import React, { useState, useEffect, useCallback } from 'react';
import PageStatus from '@/components/ui/PageStatus';
import { brandFetch } from '@/lib/api';
import SectionHeader from '@/components/ui/SectionHeader';
import { useEngineEvents, EngineEvent } from '@/lib/useEngineEvents';
import StatCard from '@/components/ui/StatCard';
import EmptyState from '@/components/ui/EmptyState';
import { SkeletonListRows } from '@/components/ui/Skeleton';
import { Reveal } from '@/components/ui/Reveal';
import { CheckCircle2, XCircle, CalendarClock, Clock, Loader2, Activity } from 'lucide-react';

const EVENT_LABEL: Record<string, string> = {
  MEDIA_UPLOADED: 'Media uploaded',
  ANALYSIS_STARTED: 'Analysing content',
  CAPTION_GENERATED: 'Caption generated',
  HASHTAGS_GENERATED: 'Hashtags generated',
  BEST_TIME_DETERMINED: 'Best time determined',
  APPROVAL_QUEUED: 'Sent to Approval Queue',
  AUTO_SCHEDULED: 'Auto-scheduled',
  POST_APPROVED: 'Post approved',
  POST_REJECTED: 'Post rejected',
  POST_EDITED: 'Post edited',
  PUBLISH_SUCCEEDED: 'Published',
  PUBLISH_FAILED: 'Publish failed',
  ACCOUNT_CONNECTED: 'Account connected',
  ACCOUNT_DISCONNECTED: 'Account disconnected',
  ENGINE_STATE_CHANGED: 'Engine state changed',
  APPROVAL_MODE_CHANGED: 'Approval mode changed',
};

export default function AnalyticsPage() {
  const [counts, setCounts] = useState({ pending: 0, scheduled: 0, published: 0, failed: 0 });
  const [logs, setLogs] = useState<EngineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [activityLoading, setActivityLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    setLoading(true);

    // Activity is useful context, but it should never delay the headline
    // publishing metrics or the next-action recommendation.
    setActivityLoading(true);
    void brandFetch<EngineEvent[]>('/engine/activity')
      .then(setLogs)
      .catch(() => {})
      .finally(() => setActivityLoading(false));

    try {
      const stats = await brandFetch<{needsApprovalCount:number; scheduledCount:number; publishedCount:number; failedCount:number}>('/posts/stats');
      setCounts({ pending: stats.needsApprovalCount, scheduled: stats.scheduledCount, published: stats.publishedCount, failed: stats.failedCount });
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEngineEvents((event) => {
    setLogs((prev) => [event, ...prev.filter((entry) => entry.id !== event.id)].slice(0, 50));
    if (['POST_APPROVED', 'POST_REJECTED', 'APPROVAL_QUEUED', 'AUTO_SCHEDULED', 'PUBLISH_SUCCEEDED', 'PUBLISH_FAILED'].includes(event.type)) void load();
  });

  if (loading || loadError) {
    return (
      <PageStatus
        title="Analytics"
        subtitle="What's been published, what's waiting and what needs attention."
        error={loadError ? 'Analytics could not be loaded.' : null}
        onRetry={() => { setLoading(true); void load(); }}
        retryLabel="Retry analytics"
      />
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Analytics" subtitle="What's been published, what's waiting and what needs attention." />

      <section className="border-y py-5 space-y-3" style={{ borderColor: 'var(--card-border)' }}>
        <h2 className="text-h3">{counts.failed > 1 ? 'Some posts need attention' : counts.failed === 1 ? 'A post needs attention' : counts.pending > 0 ? 'Your next step is review' : counts.scheduled > 0 ? 'Your publishing plan is moving' : 'Build your publishing history'}</h2>
        <p className="text-body-sm">{counts.failed > 0 ? `${counts.failed} ${counts.failed === 1 ? 'post' : 'posts'} failed. Review ${counts.failed === 1 ? 'its' : 'their'} status before retrying.` : counts.pending > 0 ? `${counts.pending} ${counts.pending === 1 ? 'post is' : 'posts are'} waiting for approval.` : counts.scheduled > 0 ? `${counts.scheduled} ${counts.scheduled === 1 ? 'post is' : 'posts are'} scheduled.` : 'Upload content to prepare your next posts.'}</p>
        <Link className="touch-target inline-flex underline font-semibold" href={counts.failed > 0 ? '/dashboard/calendar' : counts.pending > 0 ? '/dashboard/approval-queue' : counts.scheduled > 0 ? '/dashboard/calendar' : '/dashboard/media'}>{counts.failed > 0 ? 'Review calendar' : counts.pending > 0 ? 'Review posts' : counts.scheduled > 0 ? 'View calendar' : 'Upload content'}</Link>
      </section>

      <section aria-labelledby="publishing-summary-title" className="space-y-3">
        <h2 id="publishing-summary-title" className="text-h3">Publishing summary</h2>
        <Reveal className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <StatCard icon={<Clock className="h-4 w-4" style={{ color: 'var(--accent-warning)' }} />} label="Awaiting approval" value={String(counts.pending)} />
          <StatCard icon={<CalendarClock className="h-4 w-4" style={{ color: 'var(--accent-secondary)' }} />} label="Scheduled" value={String(counts.scheduled)} />
          <StatCard icon={<CheckCircle2 className="h-4 w-4" style={{ color: 'var(--accent-success)' }} />} label="Published" value={String(counts.published)} />
          <StatCard icon={<XCircle className="h-4 w-4" style={{ color: 'var(--accent-error)' }} />} label="Failed" value={String(counts.failed)} helperText={counts.failed > 0 ? 'Needs attention' : undefined} />
        </Reveal>
      </section>

      <Reveal delay={0.1} className="exec-card overflow-hidden">
        <div className="p-5 border-b flex items-center space-x-2" style={{ borderColor: 'var(--card-border)' }}>
          <Activity className="h-4 w-4" style={{ color: 'var(--accent-success)' }} />
          <h2 className="text-h3" style={{ color: 'var(--text-primary)' }}>Activity log</h2>
        </div>

        {activityLoading ? (
          <div className="p-5"><SkeletonListRows count={4} /></div>
        ) : logs.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-6 w-6" />}
            title="No activity yet"
            description="Activity appears here once you upload media."
          />
        ) : (
          <>
            <div className="sm:hidden divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {logs.map((log) => (
                <article key={log.id} className="p-4 space-y-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{EVENT_LABEL[log.type] || log.type}</h3>
                    <time className="text-caption shrink-0" dateTime={log.createdAt}>{new Date(log.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
                  </div>
                  <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>{log.message}</p>
                </article>
              ))}
            </div>
            <div className="hidden sm:block overflow-x-auto max-h-[32rem]">
              <table className="w-full text-sm text-left">
              <thead className="text-overline sticky top-0" style={{ backgroundColor: 'var(--bg-surface-sunken)', color: 'var(--text-muted)' }}>
                <tr>
                  <th scope="col" className="px-6 py-3 font-medium">Time</th>
                  <th scope="col" className="px-6 py-3 font-medium">Event</th>
                  <th scope="col" className="px-6 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id} className="border-t" style={{ borderColor: 'var(--card-border)' }}>
                    <td className="px-6 py-3 text-caption font-mono whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{new Date(log.createdAt).toLocaleString()}</td>
                    <td className="px-6 py-3 text-body-sm font-semibold whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>{EVENT_LABEL[log.type] || log.type}</td>
                    <td className="px-6 py-3 text-body-sm" style={{ color: 'var(--text-secondary)' }}>{log.message}</td>
                  </tr>
                ))}
              </tbody>
              </table>
            </div>
          </>
        )}
      </Reveal>
    </div>
  );
}
