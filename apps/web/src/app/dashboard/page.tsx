"use client";
import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import StatCard from "@/components/ui/StatCard";
import { CountUp } from "@/components/ui/CountUp";
import { SkeletonListRows } from "@/components/ui/Skeleton";
import FailedPosts from '@/components/dashboard/FailedPosts';
import { platformLabel } from '@/lib/platform';
import { pageContainer, pageItem } from '@/lib/motion';
import { brandFetch, getCurrentUser } from '@/lib/api';
import { useEngineEvents } from '@/lib/useEngineEvents';
import { ConnectionAttention, FirstRunChecklist } from '@/components/kayo/FirstRun';
import { firstRunChecklist } from '@/lib/setup-flow';
import { useDashboardData, type DashboardPostPreview } from '@/lib/DashboardDataContext';
import UsageBar from '@/components/billing/UsageBar';
import MomentumCard from '@/components/dashboard/MomentumCard';
import {
  CheckCircle2,
  Clock,
  ChevronRight,
  CalendarClock,
  Eye,
  Heart,
  MessageCircle,
  Share2,
} from 'lucide-react';

const containerVariants = pageContainer;
const itemVariants = pageItem;

interface CalendarInsightsData {
  totalScheduled: number;
  uncoveredPillars: string[];
  backToBackRepeats: { firstPostId: string; secondPostId: string; category: string; scheduledAt: string | null }[];
}

interface PerformanceSummary {
  hasData: boolean;
  sinceDays: number;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  topPost: { id: string; caption: string; platform: string; viewsDelta: number } | null;
}

/** Sent instead of the shape above when analyticsLevel isn't 'advanced' -- see PostsController.getPerformanceSummary. */
interface LockedPerformanceSummary {
  locked: true;
  requiredPlan: 'PRO' | 'AGENCY';
}

/** Compact "1.2K" style formatting for engagement counts -- matches the
 * scale these numbers actually reach (TikTok view counts), unlike raw
 * comma-formatted integers which get unreadable fast. */
function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1)}K`;
  return String(n);
}

const CATEGORY_LABEL: Record<string, string> = {
  promotional: 'Promotional',
  educational: 'Educational',
  behind_the_scenes: 'Behind the scenes',
  product: 'Product',
  general: 'General',
};

function formatWhen(iso?: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  return d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

function PostPreviewRow({ post, href }: { post: DashboardPostPreview; href: string }) {
  const asset = post.media?.[0]?.asset;
  const when = formatWhen(post.scheduledAt);
  return (
    <Link href={href} className="surface-tile p-3 flex items-center gap-3 min-h-[64px] transition-colors hover:border-[var(--border-interactive)]">
      <span className="h-12 w-12 shrink-0 overflow-hidden rounded-[var(--radius-sm)]" style={{ background: 'var(--surface-recessed)' }}>
        {asset?.blobUrl && asset.mimeType.startsWith('image/') && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={asset.blobUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-body-sm font-medium line-clamp-1" style={{ color: 'var(--text-primary)' }}>{post.caption}</span>
        <span className="block text-caption mt-0.5" style={{ color: 'var(--text-secondary)' }}>
          {platformLabel(post.targets?.[0]?.platform || 'TIKTOK')}{when ? ` · ${when}` : ''}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden />
    </Link>
  );
}

export default function DashboardPage() {
  const { bootstrap, bootstrapLoading, bootstrapError, billing, refreshBootstrap, refreshStats } = useDashboardData();
  const [firstName, setFirstName] = useState('');
  const [insights, setInsights] = useState<CalendarInsightsData | null>(null);
  const [performance, setPerformance] = useState<PerformanceSummary | LockedPerformanceSummary | null>(null);

  const pendingPosts = bootstrap?.stats.pendingPreview ?? [];
  const pendingCount = bootstrap?.stats.needsApprovalCount ?? 0;
  const scheduledCount = bootstrap?.stats.scheduledCount ?? 0;
  const publishedCount = bootstrap?.stats.publishedCount ?? 0;
  const mediaCount = bootstrap?.stats.mediaCount ?? 0;
  const connectedAccounts = bootstrap?.accounts.socialAccounts ?? [];
  const bootstrapReady = Boolean(bootstrap);
  // First load only: placeholders instead of empty states that would claim
  // "nothing to review" or "not connected" before the data has arrived.
  const firstLoad = bootstrapLoading && !bootstrap;

  useEffect(() => {
    setFirstName(getCurrentUser()?.name.split(/\s+/)[0] || '');
  }, []);

  useEffect(() => {
    if (!bootstrapReady) return;
    // Same real, already-built endpoint the calendar page uses
    // (GET /engine/calendar-insights) -- every figure here comes from an
    // actual query against scheduled posts, nothing is invented for the
    // briefing.
    brandFetch<CalendarInsightsData>('/engine/calendar-insights?days=30').then(setInsights).catch(() => {});
    // Real week-over-week engagement growth from PostPerformance snapshots
    // (see PostsService.getPerformanceSummary) -- absent entirely (not
    // zeroed) until TikTok is connected and the metrics-sync cron has had a
    // chance to capture at least one snapshot.
    brandFetch<PerformanceSummary | LockedPerformanceSummary>('/posts/performance-summary').then(setPerformance).catch(() => { /* the week card simply stays hidden */ });
  }, [bootstrapReady]);

  // Whether the business is described, for the first-run checklist. Read only
  // while the checklist's other steps are unfinished (one light GET), never
  // after setup is done.
  const [describedBusiness, setDescribedBusiness] = useState<boolean | undefined>(undefined);
  const setupUnfinished = bootstrapReady && !(connectedAccounts.some((a) => a.platform === 'TIKTOK' && a.status === 'CONNECTED') && mediaCount > 0 && scheduledCount + publishedCount + (bootstrap?.stats.failedCount ?? 0) > 0);
  useEffect(() => {
    if (!setupUnfinished || describedBusiness !== undefined) return;
    let active = true;
    brandFetch<{ businessDescription?: string | null }>('/business-brain')
      .then((brain) => { if (active) setDescribedBusiness(Boolean(brain.businessDescription?.trim())); })
      .catch(() => { /* unknown: the step stays hidden rather than nagging */ });
    return () => { active = false; };
  }, [setupUnfinished, describedBusiness]);

  // The dashboard data is loaded once per visit and kept while moving between
  // pages, and this page only hears live events while it is on screen. So when
  // Home is opened again (after approving in the queue or the calendar) or the
  // tab comes back into view (after acting on another device), re-read the
  // counts and queue preview instead of showing the copy from earlier.
  const hadDataOnMount = useRef(Boolean(bootstrap));
  useEffect(() => {
    if (hadDataOnMount.current) void refreshStats();
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshStats(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshStats]);

  // Post and media events only invalidate the compact stats slice. Engine,
  // account, and billing data remain stable, so a publishing event no longer
  // replays the entire dashboard startup path.
  useEngineEvents((event) => {
    if (event.postId || event.mediaAssetId) void refreshStats();
  });

  const tiktokAccounts = connectedAccounts.filter((a) => a.platform === 'TIKTOK');
  const firstRunFacts = {
    tiktokConnected: tiktokAccounts.some((a) => a.status === 'CONNECTED'),
    hasMedia: mediaCount > 0,
    hasApproved: scheduledCount + publishedCount + (bootstrap?.stats.failedCount ?? 0) > 0,
    pendingCount,
    describedBusiness,
  };
  // The next unfinished setup step (describe, connect or upload), once the real state is known.
  const setupStep = bootstrapReady ? firstRunChecklist(firstRunFacts).find((item) => !item.done && item.key !== 'review') : undefined;
  // A brand-new account has nothing to count: three zeros say nothing.
  const nothingYet = bootstrapReady && pendingCount + scheduledCount + publishedCount === 0;

  // Time-of-day greeting for the "AI manager briefing" framing (Oyinca
  // spec: "Good morning. I've been working on your TikTok."). Computed
  // client-side from the visitor's own clock -- no server round trip and
  // no assumption about time zone.
  const greeting = (() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  })();

  return (
    <motion.div
      variants={containerVariants}
      initial={false}
      animate="show"
      className="oy-product-dashboard space-y-6 max-w-3xl mx-auto pb-24 sm:pb-12"
      aria-busy={bootstrapLoading}
    >
      {bootstrapError && (
        <div className="exec-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="alert">
          <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
            Couldn’t load. Your posts are safe.
          </p>
          <button className="btn-primary-gradient touch-target px-5" onClick={() => void refreshBootstrap()}>Try again</button>
        </div>
      )}
      {/* One header: who and what's next, with the single next action beside it. */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-2">
        <div className="min-w-0">
          <h1
            className="text-3xl sm:text-4xl font-bold tracking-tight"
            style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-heading)', letterSpacing: '-0.02em' }}
          >
            {greeting}{firstName ? `, ${firstName}` : ''}.
          </h1>
          <p className="text-body-sm mt-2" style={{ color: 'var(--text-secondary)' }}>
            {bootstrapLoading ? 'Loading…' : pendingCount > 0 ? `${pendingCount} ${pendingCount === 1 ? 'post needs' : 'posts need'} your OK.` : scheduledCount > 0 ? `${scheduledCount} ${scheduledCount === 1 ? 'post is' : 'posts are'} scheduled.` : setupStep ? 'Let’s get your first post out.' : 'Upload a video to start.'}
          </p>
        </div>
        {/* The one next action. During setup it is the checklist's next step, so the two never disagree. */}
        <Link className="btn-primary-gradient touch-target px-5 py-3 shrink-0 self-start sm:self-auto" href={pendingCount > 0 ? '/dashboard/approval-queue' : scheduledCount > 0 ? '/dashboard/calendar' : setupStep ? setupStep.href : '/dashboard/media'}>
          {pendingCount > 0 ? 'Review posts' : scheduledCount > 0 ? 'View calendar' : setupStep?.key === 'describe' ? 'Tell Oyinca about your business' : setupStep?.key === 'connect' ? 'Connect TikTok' : 'Upload a video'}
        </Link>
      </header>

      <ConnectionAttention accounts={connectedAccounts} />
      {bootstrapReady && (
        <FirstRunChecklist facts={firstRunFacts} />
      )}

      <FailedPosts onChange={() => void refreshStats()} />

      {/* What needs you: the drafts to review. Hidden when there are none; the header already says what to do next. */}
      {(firstLoad || pendingCount > 0) && (
        <motion.section variants={itemVariants} aria-labelledby="review-title" className="exec-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 id="review-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>To review</h2>
            {pendingCount > 3 && (
              <Link href="/dashboard/approval-queue" className="link-neutral text-body-sm font-semibold hover:underline">See all {pendingCount}</Link>
            )}
          </div>
          {firstLoad ? (
            <SkeletonListRows count={3} />
          ) : (
            <div className="space-y-2.5">
              {pendingPosts.slice(0, 3).map((post) => (
                <PostPreviewRow key={post.id} post={post} href="/dashboard/approval-queue" />
              ))}
            </div>
          )}
        </motion.section>
      )}

      {bootstrap?.stats.nextScheduled && (
        <motion.section variants={itemVariants} aria-labelledby="next-title" className="exec-card p-5 sm:p-6 space-y-3">
          <h2 id="next-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>Posting next</h2>
          <PostPreviewRow post={bootstrap.stats.nextScheduled} href="/dashboard/calendar" />
        </motion.section>
      )}

      {/* Three counts, each opening its page. Hidden until there is something to count. */}
      {!nothingYet && <section aria-labelledby="briefing-title" className="exec-card oy-briefing oy-briefing-3">
        <h2 id="briefing-title" className="sr-only">Your posts</h2>
        {[
          { label: 'To review', value: pendingCount, href: '/dashboard/approval-queue', icon: <Clock className="h-4 w-4" aria-hidden /> },
          { label: 'Scheduled', value: scheduledCount, href: '/dashboard/calendar', icon: <CalendarClock className="h-4 w-4" aria-hidden /> },
          { label: 'Published', value: publishedCount, href: '/dashboard/published', icon: <CheckCircle2 className="h-4 w-4" aria-hidden /> },
        ].map((stat) => (
          <Link key={stat.label} href={stat.href} className="oy-briefing-cell">
            <span className="oy-briefing-label">{stat.icon}{stat.label}</span>
            <span className="oy-briefing-value text-numeric">{bootstrapLoading ? '—' : <CountUp value={stat.value} />}</span>
          </Link>
        ))}
      </section>}

      {bootstrapReady && <MomentumCard pendingCount={pendingCount} />}

      {/* This week's results, only once there are real numbers. The detail lives under Results. */}
      {performance && !('locked' in performance) && performance.hasData && (
        <motion.section variants={itemVariants} aria-labelledby="week-title" className="exec-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 id="week-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>This week</h2>
            <Link href="/dashboard/published" className="link-neutral text-body-sm font-semibold hover:underline">See results</Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard icon={<Eye className="h-4 w-4 text-sky-400" />} label="Views" value={formatCount(performance.views)} />
            <StatCard icon={<Heart className="h-4 w-4 text-[var(--accent-error)]" />} label="Likes" value={formatCount(performance.likes)} />
            <StatCard icon={<MessageCircle className="h-4 w-4 text-[var(--accent-warning)]" />} label="Comments" value={formatCount(performance.comments)} />
            <StatCard icon={<Share2 className="h-4 w-4 text-[var(--accent-success)]" />} label="Shares" value={formatCount(performance.shares)} />
          </div>
          {performance.topPost && (
            <Link href="/dashboard/published" className="surface-tile p-4 flex items-center justify-between gap-3">
              <span className="text-body-sm line-clamp-1 font-medium min-w-0" style={{ color: 'var(--text-primary)' }}>
                Best post: {performance.topPost.caption}
              </span>
              <span className="text-body-sm font-semibold shrink-0" style={{ color: 'var(--text-secondary)' }}>{formatCount(performance.topPost.viewsDelta)} views</span>
            </Link>
          )}
        </motion.section>
      )}

      {/* Calendar tips, only when there is something to fix (real data from /engine/calendar-insights). */}
      {insights && insights.totalScheduled > 0 && (insights.uncoveredPillars.length > 0 || insights.backToBackRepeats.length > 0) && (
        <motion.section variants={itemVariants} aria-labelledby="tips-title" className="exec-card p-5 sm:p-6 space-y-3">
          <h2 id="tips-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>Tips for your calendar</h2>
          <div className="space-y-2.5">
            {insights.uncoveredPillars.length > 0 && (
              <Link href="/dashboard/calendar" className="surface-tile p-4 flex items-center justify-between gap-3">
                <span className="text-body-sm" style={{ color: 'var(--text-primary)' }}>
                  Nothing planned about: {insights.uncoveredPillars.join(', ')}.
                </span>
                <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden />
              </Link>
            )}
            {insights.backToBackRepeats.length > 0 && (
              <Link href="/dashboard/calendar" className="surface-tile p-4 flex items-center justify-between gap-3">
                <span className="text-body-sm" style={{ color: 'var(--text-primary)' }}>
                  {insights.backToBackRepeats.length === 1 ? 'Two posts in a row are' : 'Some posts in a row are'} the same kind
                  ({Array.from(new Set(insights.backToBackRepeats.map((r) => CATEGORY_LABEL[r.category] || r.category))).join(', ')}). Mix them up.
                </span>
                <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden />
              </Link>
            )}
          </div>
        </motion.section>
      )}

      {/* Free plan only: what is left this month. Paid plans see nothing here; billing lives in Settings. */}
      {billing && billing.plan === 'FREE' && (
        <motion.section variants={itemVariants} aria-labelledby="plan-title" className="exec-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 id="plan-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>Free plan</h2>
            <Link href="/dashboard/settings?tab=billing" className="link-neutral text-body-sm font-semibold hover:underline">Upgrade</Link>
          </div>
          <div className="space-y-3">
            <UsageBar label="Captions written" used={billing.usage.aiGenerations.used} limit={billing.usage.aiGenerations.limit} planName="Free" monthly />
            <UsageBar label="Posts" used={billing.usage.posts.used} limit={billing.usage.posts.limit} planName="Free" monthly />
          </div>
        </motion.section>
      )}
    </motion.div>
  );
}
