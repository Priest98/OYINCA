"use client";
import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import StatCard from "@/components/ui/StatCard";
import { CountUp } from "@/components/ui/CountUp";
import Badge from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import { Skeleton, SkeletonListRows } from "@/components/ui/Skeleton";
import EngineWorkflowVisualization from "@/components/engine/EngineWorkflowVisualization";
import CollapsibleSection from "@/components/ui/CollapsibleSection";
import FailedPosts from '@/components/dashboard/FailedPosts';
import { platformLabel } from '@/lib/platform';
import { pageContainer, pageItem } from '@/lib/motion';
import { brandFetch, getCurrentUser } from '@/lib/api';
import { useEngineEvents } from '@/lib/useEngineEvents';
import { ConnectionAttention, FirstRunChecklist } from '@/components/kayo/FirstRun';
import { useDashboardData, type DashboardPostPreview } from '@/lib/DashboardDataContext';
import UsageBar from '@/components/billing/UsageBar';
import LockedFeature from '@/components/billing/LockedFeature';
import { WhatsWorkingCard } from '@/components/intelligence/WhatsWorkingCard';
import { TikTokLogo } from '@/components/icons/platform-logos';
import { GOOGLE_DRIVE_ENABLED } from '@/lib/featureFlags';
import {
  CheckCircle2,
  Clock,
  ArrowUpRight,
  ChevronRight,
  Radio,
  Folder,
  CalendarClock,
  Crown,
  AlertTriangle,
  Gem,
  Eye,
  Heart,
  MessageCircle,
  Share2,
  TrendingUp,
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
  const router = useRouter();
  const { bootstrap, bootstrapLoading, bootstrapError, billing, refreshBootstrap, refreshStats } = useDashboardData();
  const [performanceError, setPerformanceError] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [insights, setInsights] = useState<CalendarInsightsData | null>(null);
  const [performance, setPerformance] = useState<PerformanceSummary | LockedPerformanceSummary | null>(null);

  const pendingPosts = bootstrap?.stats.pendingPreview ?? [];
  const pendingCount = bootstrap?.stats.needsApprovalCount ?? 0;
  const scheduledCount = bootstrap?.stats.scheduledCount ?? 0;
  const publishedCount = bootstrap?.stats.publishedCount ?? 0;
  const mediaCount = bootstrap?.stats.mediaCount ?? 0;
  const connectedAccounts = bootstrap?.accounts.socialAccounts ?? [];
  const googleDriveConnected = GOOGLE_DRIVE_ENABLED && bootstrap?.accounts.googleDrive?.status === 'CONNECTED';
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
    brandFetch<PerformanceSummary | LockedPerformanceSummary>('/posts/performance-summary').then(setPerformance).catch(() => setPerformanceError(true));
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
  const otherAccounts = connectedAccounts.filter((a) => a.platform !== 'TIKTOK');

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
      className="oy-product-dashboard space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12"
      aria-busy={bootstrapLoading}
    >
      {bootstrapError && (
        <div className="exec-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="alert">
          <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
            Couldn’t refresh your dashboard. Your posts and settings are unchanged.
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
            {bootstrapLoading ? 'Loading your latest publishing status…' : pendingCount > 0 ? `${pendingCount} ${pendingCount === 1 ? 'post needs' : 'posts need'} your review.` : scheduledCount > 0 ? `${scheduledCount} ${scheduledCount === 1 ? 'post is' : 'posts are'} scheduled.` : mediaCount === 0 ? 'Upload a video or photo to start.' : 'Choose content from your library to prepare a post.'}
          </p>
        </div>
        <Link className="btn-primary-gradient touch-target px-5 py-3 shrink-0 self-start sm:self-auto" href={pendingCount > 0 ? '/dashboard/approval-queue' : scheduledCount > 0 ? '/dashboard/calendar' : '/dashboard/media'}>
          {pendingCount > 0 ? 'Review posts' : scheduledCount > 0 ? 'View calendar' : mediaCount === 0 ? 'Upload content' : 'Create content'}
        </Link>
      </header>

      <ConnectionAttention accounts={connectedAccounts} />
      {bootstrapReady && (
        <FirstRunChecklist facts={{
          tiktokConnected: tiktokAccounts.some((a) => a.status === 'CONNECTED'),
          hasMedia: mediaCount > 0,
          hasApproved: scheduledCount + publishedCount + (bootstrap?.stats.failedCount ?? 0) > 0,
          pendingCount,
          describedBusiness,
        }} />
      )}

      <FailedPosts onChange={() => void refreshStats()} />

      {/* Today's briefing: the four real counts on one surface, each opening its page. */}
      <section aria-labelledby="briefing-title" className="exec-card oy-briefing">
        <h2 id="briefing-title" className="sr-only">Today&rsquo;s briefing</h2>
        {[
          { label: 'Awaiting approval', value: pendingCount, href: '/dashboard/approval-queue', icon: <Clock className="h-4 w-4" aria-hidden /> },
          { label: 'Scheduled', value: scheduledCount, href: '/dashboard/scheduled', icon: <CalendarClock className="h-4 w-4" aria-hidden /> },
          { label: 'Published', value: publishedCount, href: '/dashboard/published', icon: <CheckCircle2 className="h-4 w-4" aria-hidden /> },
          { label: 'Media library', value: mediaCount, href: '/dashboard/media', icon: <Folder className="h-4 w-4" aria-hidden /> },
        ].map((stat) => (
          <Link key={stat.label} href={stat.href} className="oy-briefing-cell">
            <span className="oy-briefing-label">{stat.icon}{stat.label}</span>
            <span className="oy-briefing-value text-numeric">{bootstrapLoading ? '—' : <CountUp value={stat.value} />}</span>
          </Link>
        ))}
      </section>

      {/* ── 3-Column Middle Dashboard Layout ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          <motion.div variants={itemVariants} className="exec-card p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-h3" style={{ color: 'var(--text-primary)' }}>
                Waiting for your review{firstLoad ? '' : ` (${pendingCount})`}
              </h2>
              {pendingCount > 3 && (
                <Link href="/dashboard/approval-queue" className="link-neutral text-body-sm font-semibold hover:underline">See all</Link>
              )}
            </div>

            {firstLoad ? (
              <SkeletonListRows count={3} />
            ) : pendingCount === 0 ? (
              <EmptyState
                icon={<CheckCircle2 className="h-6 w-6" />}
                title={mediaCount === 0 ? 'Nothing to review yet' : 'All caught up'}
                description={mediaCount === 0
                  ? 'Upload a video or photo and Oyinca will prepare a draft for you to review here.'
                  : 'Upload a video or photo and Oyinca will prepare a draft here.'}
                actionLabel="Upload media"
                onAction={() => router.push('/dashboard/media')}
              />
            ) : (
              <div className="space-y-2.5">
                {pendingPosts.slice(0, 3).map((post) => (
                  <PostPreviewRow key={post.id} post={post} href="/dashboard/approval-queue" />
                ))}
              </div>
            )}
          </motion.div>
          {/* Oyinca Intelligence summary (Pro): what is and isn't working, from the account's whole TikTok history. */}
          <motion.div variants={itemVariants}>
            <WhatsWorkingCard />
          </motion.div>
          {/* "Performance This Week" -- real week-over-week engagement growth
              computed from PostPerformance snapshots (see
              PostsService.getPerformanceSummary), not per-post static totals
              (Published Posts already shows those). Absent rather than zeroed
              until there's at least one real snapshot to compare against.
              Pro/Agency only (analyticsLevel: 'advanced') -- Free sees a
              LockedFeature preview instead of the real numbers, per spec #18. */}
          {performance && 'locked' in performance ? (
            <motion.div variants={itemVariants}>
              <LockedFeature
                title="Performance this week"
                description="Views, likes, comments and shares compared with last week, and your best post."
                requiredPlan={performance.requiredPlan}
              />
            </motion.div>
          ) : (
            <motion.div variants={itemVariants} className="exec-card p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4" style={{ color: 'var(--accent-success)' }} />
                <h2 className="text-h3" style={{ color: 'var(--text-primary)' }}>Performance this week</h2>
              </div>

              {!performance && !performanceError ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" aria-hidden="true">
                  {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20 w-full" />)}
                </div>
              ) : !performance || !performance.hasData ? (
                <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                  {performanceError ? 'Results couldn’t load. Refresh the page to try again.' : 'Results appear here after your published posts sync.'}
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <StatCard icon={<Eye className="h-4 w-4 text-sky-400" />} label="Views" value={formatCount(performance.views)} helperText={`Last ${performance.sinceDays} days`} />
                    <StatCard icon={<Heart className="h-4 w-4 text-[var(--accent-error)]" />} label="Likes" value={formatCount(performance.likes)} helperText={`Last ${performance.sinceDays} days`} />
                    <StatCard icon={<MessageCircle className="h-4 w-4 text-[var(--accent-warning)]" />} label="Comments" value={formatCount(performance.comments)} helperText={`Last ${performance.sinceDays} days`} />
                    <StatCard icon={<Share2 className="h-4 w-4 text-[var(--accent-success)]" />} label="Shares" value={formatCount(performance.shares)} helperText={`Last ${performance.sinceDays} days`} />
                  </div>
                  {performance.topPost && (
                    <div className="surface-tile p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1.5 max-w-xl">
                        <Badge variant="purple">{platformLabel(performance.topPost.platform)}</Badge>
                        <p className="text-body-sm line-clamp-2 font-medium" style={{ color: 'var(--text-primary)' }}>
                          Top performer: {performance.topPost.caption}
                        </p>
                      </div>
                      <Link href="/dashboard/published" className="link-neutral text-body-sm font-semibold flex items-center gap-1 hover:underline shrink-0">
                        <span>{formatCount(performance.topPost.viewsDelta)} views</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          )}
          {/* "Oyinca recommends" -- built entirely on top of the real,
              already-existing GET /engine/calendar-insights data (content
              pillar coverage + back-to-back category repeats over what's
              actually scheduled). No score, ranking or suggestion is invented:
              when there isn't enough scheduled content to say anything
              meaningful, Oyinca says so instead of guessing. */}
          <motion.div variants={itemVariants} className="exec-card p-5 sm:p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Gem className="h-4 w-4" style={{ color: 'var(--accent-warning)' }} />
              <h2 className="text-h3" style={{ color: 'var(--text-primary)' }}>Oyinca recommends</h2>
            </div>

            {!insights || insights.totalScheduled === 0 ? (
              <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                Schedule a few posts and Oyinca will flag gaps and repeats in your calendar here.
              </p>
            ) : insights.uncoveredPillars.length === 0 && insights.backToBackRepeats.length === 0 ? (
              <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                Your next 30 days look balanced. Nothing to flag.
              </p>
            ) : (
              <div className="space-y-2.5">
                {insights.uncoveredPillars.length > 0 && (
                  <div className="surface-tile p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-body-sm" style={{ color: 'var(--text-primary)' }}>
                      No posts scheduled about: {insights.uncoveredPillars.join(', ')}.
                    </p>
                    <Link href="/dashboard/calendar" className="link-neutral text-body-sm font-semibold flex items-center gap-1 hover:underline shrink-0">
                      <span>Review calendar</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}
                {insights.backToBackRepeats.length > 0 && (
                  <div className="surface-tile p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-body-sm" style={{ color: 'var(--text-primary)' }}>
                      {insights.backToBackRepeats.length} pair{insights.backToBackRepeats.length === 1 ? '' : 's'} of consecutive posts share the same category
                      ({Array.from(new Set(insights.backToBackRepeats.map((r) => CATEGORY_LABEL[r.category] || r.category))).join(', ')}).
                    </p>
                    <Link href="/dashboard/calendar" className="link-neutral text-body-sm font-semibold flex items-center gap-1 hover:underline shrink-0">
                      <span>Review calendar</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </div>

        <motion.aside variants={itemVariants} className="lg:col-span-4 space-y-4">
          {bootstrap?.stats.nextScheduled && (
            <div className="exec-card p-5 sm:p-6 space-y-3">
              <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Up next</h3>
              <PostPreviewRow post={bootstrap.stats.nextScheduled} href="/dashboard/calendar" />
            </div>
          )}
          <div className="exec-card p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-h3 min-w-0" style={{ color: 'var(--text-primary)' }}>TikTok</h3>
              {tiktokAccounts.length > 0 && <Link
                href="/dashboard/integrations"
                className="inline-flex items-center gap-1 shrink-0 min-h-[44px] px-3 rounded-[var(--radius-md)] text-body-sm font-semibold border"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                Manage
                <ChevronRight className="h-4 w-4" aria-hidden />
              </Link>}
            </div>

            {(() => {
              if (firstLoad) return <SkeletonListRows count={1} />;
              if (tiktokAccounts.length === 0) {
                return (
                  <div className="surface-tile p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <TikTokLogo style={{ color: 'var(--text-secondary)' }} className="h-4 w-4" />
                      <span className="text-body-sm font-medium" style={{ color: 'var(--text-primary)' }}>Not connected</span>
                    </div>
                    <Link href="/dashboard/integrations" className="btn-emerald-cta inline-flex px-4 py-2 rounded-[var(--radius-md)] text-xs font-bold touch-target">
                      Connect TikTok
                    </Link>
                  </div>
                );
              }

              return (
                <ul className="space-y-2">
                  {tiktokAccounts.map((acc) => {
                    // The server's health check, not status alone: a CONNECTED row can still need reconnecting.
                    const healthy = acc.status === 'CONNECTED' && acc.health !== 'REAUTH_REQUIRED';
                    return (
                      <li key={`${acc.platform}-${acc.handle}`} className="surface-tile p-3 flex items-center justify-between gap-3">
                        <span className="text-body-sm flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                          {healthy ? (
                            <Radio className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-success)' }} />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-warning)' }} />
                          )}
                          <span>{acc.handle}</span>
                        </span>
                        {!healthy && (
                          <Link href="/dashboard/integrations" className="link-neutral text-xs font-semibold hover:underline shrink-0">
                            Reconnect
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              );
            })()}

            {(otherAccounts.length > 0 || googleDriveConnected) && (
              <div className="pt-3 border-t space-y-1.5" style={{ borderColor: 'var(--card-border)' }}>
                {otherAccounts.map((acc) => (
                  <p key={`${acc.platform}-${acc.handle}`} className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {platformLabel(acc.platform)}: {acc.handle}
                  </p>
                ))}
                {googleDriveConnected && (
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Google Drive connected</p>
                )}
              </div>
            )}

          </div>

          {/* Plan-aware widget: Free gets usage bars + an upgrade nudge,
              Pro/Agency just gets a quiet plan badge -- no upgrade nagging
              for users who already pay (spec #21: "Do not show irrelevant
              Free upgrade prompts to active Pro users"). */}
          {billing && (
            <div className="exec-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Crown className="h-3.5 w-3.5" style={{ color: 'var(--accent-warning)' }} />
                  <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>{billing.entitlements.displayName} Plan</h3>
                </div>
                <Link href="/dashboard/settings?tab=billing" className="link-neutral text-body-sm font-semibold hover:underline">
                  {billing.plan === 'FREE' ? 'Upgrade' : 'Manage'}
                </Link>
              </div>

              {billing.plan === 'FREE' ? (
                <div className="space-y-3">
                  <UsageBar label="AI generations" used={billing.usage.aiGenerations.used} limit={billing.usage.aiGenerations.limit} planName="Free" monthly />
                  <UsageBar label="Posts" used={billing.usage.posts.used} limit={billing.usage.posts.limit} planName="Free" monthly />
                </div>
              ) : (
                <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                  {billing.usage.aiGenerations.used} AI generations · {billing.usage.posts.used} posts this month.
                </p>
              )}
            </div>
          )}
        </motion.aside>
      </div>

      <CollapsibleSection title="Publishing workflow">
        <EngineWorkflowVisualization />
      </CollapsibleSection>
    </motion.div>
  );
}
