"use client";
import React, { useState, useEffect, useCallback } from 'react';
import PageStatus from '@/components/ui/PageStatus';
import { brandFetch } from '@/lib/api';
import SectionHeader from '@/components/ui/SectionHeader';
import { useEngineEvents, EngineEvent } from '@/lib/useEngineEvents';
import EmptyState from '@/components/ui/EmptyState';
import { Reveal } from '@/components/ui/Reveal';
import { Activity } from 'lucide-react';

const EVENT_LABEL: Record<string, string> = {
  MEDIA_UPLOADED: 'Uploaded',
  ANALYSIS_STARTED: 'Looking at it',
  CAPTION_GENERATED: 'Caption written',
  HASHTAGS_GENERATED: 'Hashtags added',
  BEST_TIME_DETERMINED: 'Time picked',
  APPROVAL_QUEUED: 'Sent for review',
  AUTO_SCHEDULED: 'Scheduled',
  POST_APPROVED: 'Approved',
  POST_REJECTED: 'Rejected',
  POST_EDITED: 'Edited',
  PUBLISH_SUCCEEDED: 'Published',
  PUBLISH_FAILED: 'Didn’t publish',
  ACCOUNT_CONNECTED: 'TikTok connected',
  ACCOUNT_DISCONNECTED: 'TikTok disconnected',
  ENGINE_STATE_CHANGED: 'Oyinca turned on or off',
  APPROVAL_MODE_CHANGED: 'Posting choice changed',
};

export default function AnalyticsPage() {
  const [logs, setLogs] = useState<EngineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    setLoading(true);
    try {
      setLogs(await brandFetch<EngineEvent[]>('/engine/activity'));
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEngineEvents((event) => {
    setLogs((prev) => [event, ...prev.filter((entry) => entry.id !== event.id)].slice(0, 50));
  });

  if (loading || loadError) {
    return (
      <PageStatus
        title="Activity"
        subtitle="Everything Oyinca has done for you."
        error={loadError ? 'Couldn’t load.' : null}
        onRetry={() => { setLoading(true); void load(); }}
        retryLabel="Retry analytics"
      />
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Activity" subtitle="Everything Oyinca has done for you." />

      <Reveal delay={0.1} className="exec-card overflow-hidden">
        {logs.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-6 w-6" />}
            title="No activity yet"
            description="Upload a video and its progress shows here."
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
                  <th scope="col" className="px-6 py-3 font-medium">When</th>
                  <th scope="col" className="px-6 py-3 font-medium">What</th>
                  <th scope="col" className="px-6 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id} className="border-t" style={{ borderColor: 'var(--card-border)' }}>
                    <td className="px-6 py-3 text-caption font-mono whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{new Date(log.createdAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</td>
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
