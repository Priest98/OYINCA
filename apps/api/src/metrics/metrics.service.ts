import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EncryptionService } from '../encryption/encryption.service';
import { ConnectionStatus, Platform, TargetStatus } from '@prisma/client';
import { PublishingService } from '../queue/publishing.service';
import { timedFetch } from '../common/timed-fetch.util';
import { integerIdDistance, readJsonPreservingLongIntegers } from '../common/json-bigint.util';

// How far back a post is still considered worth checking. TikTok engagement
// mostly plateaus well before this, and bounding the window keeps each sync
// run's API cost proportional to recent activity, not the account's entire
// lifetime history.
const TRACKING_WINDOW_DAYS = 30;

// Pages of /v2/video/list/ (20 videos/page, matching the max_count already
// used elsewhere for this endpoint -- see OAuthService.getTikTokVideos) read
// from the newest video each run. At least MIN_RECENT_PAGES so the latest
// videos' counts refresh daily even with nothing tracked; at most
// MAX_PAGES_PER_ACCOUNT while tracked posts are still unmatched.
const MIN_RECENT_PAGES = 2;
const MAX_PAGES_PER_ACCOUNT = 5;

// Importing an account's older videos (including ones posted before Oyinca)
// resumes from SocialAccount.historyCursor for this many pages per run, so a
// large back catalogue is spread over a few daily runs instead of one long one.
const HISTORY_PAGES_PER_RUN = 10;

// Before the publish-status fix, 19-digit TikTok video ids were stored after
// float64 rounding (they end in 000). The rounding error is at most 512 at
// this magnitude, and two of one account's videos are never that close, so a
// listed video within this distance is the same video.
const ROUNDED_ID_TOLERANCE = BigInt(4096);

const CAPTION_MAX_CHARS = 2200;
const STORE_BATCH = 20;

/**
 * Turns "Oyinca published this" into "here's how it actually performed" --
 * the missing link the personalization work (Business Brain, content
 * pillars, feedback loop, future winning-hook/posting-time intelligence)
 * all depend on. It also imports every video already on a connected account,
 * so the Brain learns from the account's history, not only from posts made
 * through Oyinca.
 *
 * Deliberately does NOT depend on OAuthModule/OAuthService: OAuthModule
 * already imports EngineModule, and EngineModule is where this needs to be
 * wired in (via CronController) -- importing OAuthModule back into that
 * chain would be a circular module dependency. So this does its own
 * minimal, read-only TikTok fetch instead of reusing
 * OAuthService.getTikTokVideos, which is functionally identical but a
 * separate copy for that reason.
 */
type TrackedTarget = { targetId: string; createdAt: Date; sentAt: Date | null; caption: string; publishId?: string };
type TikTokListedVideo = {
  id: string; title?: string; video_description?: string; create_time?: number; duration?: number;
  view_count?: number; like_count?: number; comment_count?: number; share_count?: number;
};
type Stats = { views: number; likes: number; comments: number; shares: number; raw: any };

export type MetricsSyncResult = {
  accountsChecked: number;
  snapshotsCreated: number;
  accountErrors: number;
  videosStored: number;
  idsRepaired: number;
  historyImportsCompleted: number;
  deferred?: number;
};

// A listed video is the same post when its caption starts the same way and
// it was created between just before Oyinca sent it and two days after
// (TikTok processing, or a creator finishing it later).
const MATCH_PREFIX_CHARS = 40;
const MATCH_WINDOW_BEFORE_MS = 10 * 60 * 1000;
const MATCH_WINDOW_AFTER_MS = 48 * 60 * 60 * 1000;

function normalizeCaption(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function matchListedVideo(target: { sentAt: Date | null; caption: string }, videos: TikTokListedVideo[]): TikTokListedVideo | null {
  const caption = normalizeCaption(target.caption || '');
  if (!target.sentAt || caption.length < 12) return null;
  const sent = target.sentAt.getTime();
  const prefix = caption.slice(0, MATCH_PREFIX_CHARS);
  let best: TikTokListedVideo | null = null;
  let bestGap = Infinity;
  for (const v of videos) {
    if (!v.create_time) continue;
    const created = v.create_time * 1000;
    if (created < sent - MATCH_WINDOW_BEFORE_MS || created > sent + MATCH_WINDOW_AFTER_MS) continue;
    const title = normalizeCaption(v.title || v.video_description || '');
    if (title.length < 12) continue;
    if (!(title.startsWith(prefix) || caption.startsWith(title.slice(0, MATCH_PREFIX_CHARS)))) continue;
    const gap = Math.abs(created - sent);
    if (gap < bestGap) { best = v; bestGap = gap; }
  }
  return best;
}

/** The listed video a float-rounded stored id came from, if any (see ROUNDED_ID_TOLERANCE). */
export function matchRoundedVideoId(storedId: string, videos: TikTokListedVideo[]): TikTokListedVideo | null {
  let best: TikTokListedVideo | null = null;
  let bestDistance: bigint | null = null;
  for (const v of videos) {
    const d = integerIdDistance(String(v.id), storedId);
    if (d === null || d > ROUNDED_ID_TOLERANCE) continue;
    if (bestDistance === null || d < bestDistance) { best = v; bestDistance = d; }
  }
  return best;
}

function statsOf(v: TikTokListedVideo): Stats {
  return { views: v.view_count ?? 0, likes: v.like_count ?? 0, comments: v.comment_count ?? 0, shares: v.share_count ?? 0, raw: v };
}

@Injectable()
export class MetricsService {
  private readonly logger = new Logger(MetricsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly publishing: PublishingService,
  ) {}

  /**
   * Daily sweep across every connected TikTok account, or one brand's
   * accounts when brandId is given (the Intelligence page's Refresh).
   */
  async syncTikTokMetrics(deadline = Date.now() + 40_000, brandId?: string): Promise<MetricsSyncResult> {
    const cutoff = new Date(Date.now() - TRACKING_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const trackableTargets = await this.prisma.postTarget.findMany({
      where: {
        platform: Platform.TIKTOK,
        status: { in: [TargetStatus.PUBLISHING, TargetStatus.PUBLISHED] },
        providerPostId: { not: null },
        post: {
          ...(brandId ? { brandId } : {}),
          OR: [
            { publishedAt: { gte: cutoff } },
            // A newly submitted TikTok job deliberately has no publishedAt
            // until status reconciliation confirms a public post id.
            { status: 'PUBLISHING', createdAt: { gte: cutoff } },
          ],
        },
      },
      select: { id: true, providerPostId: true, socialAccountId: true, lastAttemptAt: true, submittedAt: true, post: { select: { caption: true } } },
    });

    // Group by account so each account's video.list is paginated at most
    // once per run, regardless of how many tracked posts it has.
    const targetsByAccount = new Map<string, Map<string, TrackedTarget>>();
    for (const t of trackableTargets) {
      if (!t.providerPostId) continue;
      if (!targetsByAccount.has(t.socialAccountId)) targetsByAccount.set(t.socialAccountId, new Map());
      targetsByAccount.get(t.socialAccountId)!.set(t.providerPostId, {
        targetId: t.id,
        createdAt: t.lastAttemptAt || new Date(),
        sentAt: t.submittedAt ?? t.lastAttemptAt ?? null,
        caption: t.post?.caption ?? '',
      });
    }

    // Every connected account that granted video.list also gets its video
    // history imported and refreshed, even if it has never posted through
    // Oyinca. Accounts with tracked posts go first.
    const connected = await this.prisma.socialAccount.findMany({
      where: { platform: Platform.TIKTOK, status: ConnectionStatus.CONNECTED, grantedScopes: { has: 'video.list' }, ...(brandId ? { brandId } : {}) },
      select: { id: true },
    });
    const accountIds = [...targetsByAccount.keys()];
    for (const a of connected) if (!targetsByAccount.has(a.id)) accountIds.push(a.id);

    const result: MetricsSyncResult = { accountsChecked: 0, snapshotsCreated: 0, accountErrors: 0, videosStored: 0, idsRepaired: 0, historyImportsCompleted: 0 };
    let deferred = 0;

    for (const socialAccountId of accountIds) {
      if (Date.now() > deadline) { deferred++; continue; }
      result.accountsChecked++;
      try {
        const one = await this.syncOneAccount(socialAccountId, targetsByAccount.get(socialAccountId) ?? new Map(), deadline);
        result.snapshotsCreated += one.snapshots;
        result.videosStored += one.stored;
        result.idsRepaired += one.repaired;
        if (one.historyCompleted) result.historyImportsCompleted++;
      } catch (e: any) {
        result.accountErrors++;
        this.logger.error(`TikTok metrics sync failed for account ${socialAccountId}: ${e?.message || e}`);
      }
    }

    return deferred ? { ...result, deferred } : result;
  }

  private async syncOneAccount(
    socialAccountId: string,
    providerIdToTarget: Map<string, TrackedTarget>,
    deadline: number,
  ): Promise<{ snapshots: number; stored: number; repaired: number; historyCompleted: boolean }> {
    const none = { snapshots: 0, stored: 0, repaired: 0, historyCompleted: false };
    const account = await this.prisma.socialAccount.findUnique({
      where: { id: socialAccountId },
      include: { brand: { select: { organizationId: true } } },
    });
    if (!account || account.platform !== Platform.TIKTOK) return none;

    // Refresh expired credentials using the same path as publishing.
    const accessToken = await this.publishing.ensureFreshAccessToken(account);
    // Content Posting returns a publish job ID, not the public video ID
    // used by Display API. Resolve it before matching engagement records.
    // A post published privately (SELF_ONLY), or made public later in the
    // TikTok app, completes without a public id; those are matched to the
    // account's video list by caption and time below.
    const needsMatch: TrackedTarget[] = [];
    for (const [providerId, target] of [...providerIdToTarget]) {
      if (/^\d+$/.test(providerId)) continue;
      const { outcome, videoId } = await this.publishing.applyTikTokPublishStatus(
        accessToken,
        providerId,
        target.targetId,
        target.createdAt,
      );
      if (outcome === 'processing') continue;
      providerIdToTarget.delete(providerId);
      // A resolved public video id joins this run's engagement lookup.
      if (outcome === 'published' && videoId) providerIdToTarget.set(videoId, target);
      else if (outcome === 'published') needsMatch.push({ ...target, publishId: providerId });
    }
    const remainingIds = new Set(providerIdToTarget.keys());
    const statsByVideoId = new Map<string, Stats>();
    const listed: TikTokListedVideo[] = [];

    // Newest videos first: refreshes recent counts and finds tracked posts.
    let cursor: number | undefined;
    let recentHasMore = false;
    for (let page = 0; page < MAX_PAGES_PER_ACCOUNT; page++) {
      const { videos, cursor: nextCursor, hasMore } = await this.fetchTikTokVideoPage(accessToken, cursor);
      listed.push(...videos);
      for (const v of videos) {
        if (remainingIds.has(v.id)) {
          statsByVideoId.set(v.id, statsOf(v));
          remainingIds.delete(v.id);
        }
      }
      recentHasMore = hasMore;
      cursor = nextCursor ?? undefined;
      if (!hasMore) break;
      const stillLooking = remainingIds.size > 0 || needsMatch.length > 0;
      if (page + 1 >= MIN_RECENT_PAGES && !stillLooking) break;
      if (Date.now() > deadline) break;
    }

    // Ids stored before the publish-status fix were float-rounded and match
    // no listed video exactly. Find each one's real video and store the
    // exact id (guarded on the old value, so a concurrent change wins).
    let repaired = 0;
    const taken = new Set(providerIdToTarget.keys());
    for (const storedId of [...remainingIds]) {
      if (!/^\d+$/.test(storedId)) continue;
      const video = matchRoundedVideoId(storedId, listed.filter((v) => !taken.has(v.id)));
      if (!video) continue;
      const target = providerIdToTarget.get(storedId)!;
      const update = await this.prisma.postTarget.updateMany({ where: { id: target.targetId, providerPostId: storedId }, data: { providerPostId: video.id } });
      if (!update.count) continue;
      providerIdToTarget.delete(storedId);
      providerIdToTarget.set(video.id, target);
      taken.add(video.id);
      statsByVideoId.set(video.id, statsOf(video));
      repaired++;
    }

    // Match publish-id-only targets to listed videos, then store the public
    // video id so later runs match directly (no more status calls).
    for (const target of needsMatch) {
      const video = matchListedVideo(target, listed.filter((v) => !taken.has(v.id)));
      if (!video) continue;
      taken.add(video.id);
      await this.prisma.postTarget.updateMany({
        where: { id: target.targetId, providerPostId: target.publishId },
        data: { providerPostId: video.id },
      });
      providerIdToTarget.set(video.id, target);
      statsByVideoId.set(video.id, statsOf(video));
    }

    // Older videos, including ones posted before Oyinca: resume where the
    // last run stopped, a bounded number of pages per run.
    let historyCompleted = false;
    if (!account.historyImportedAt) {
      let historyCursor = account.historyCursor ? Number(account.historyCursor) : recentHasMore ? cursor : undefined;
      let complete = !account.historyCursor && !recentHasMore;
      for (let page = 0; !complete && historyCursor !== undefined && page < HISTORY_PAGES_PER_RUN && Date.now() < deadline; page++) {
        const { videos, cursor: nextCursor, hasMore } = await this.fetchTikTokVideoPage(accessToken, historyCursor);
        listed.push(...videos);
        if (!hasMore || nextCursor == null) complete = true;
        historyCursor = nextCursor ?? undefined;
      }
      await this.prisma.socialAccount.update({
        where: { id: account.id },
        data: complete ? { historyCursor: null, historyImportedAt: new Date() } : { historyCursor: historyCursor !== undefined ? String(historyCursor) : null },
      });
      if (complete) {
        historyCompleted = true;
        // Let the weekly learner read the newly imported history at its next pass.
        await this.prisma.businessBrain.updateMany({ where: { brandId: account.brandId }, data: { lastLearnedAt: null } });
      }
    }

    let snapshots = 0;
    if (statsByVideoId.size > 0) {
      const rows = Array.from(statsByVideoId.entries()).map(([videoId, stats]) => ({
        postTargetId: providerIdToTarget.get(videoId)!.targetId,
        views: stats.views,
        likes: stats.likes,
        comments: stats.comments,
        shares: stats.shares,
        raw: stats.raw,
      }));
      await this.prisma.postPerformance.createMany({ data: rows });
      snapshots = rows.length;
    }

    const stored = await this.storeVideos(account, listed, providerIdToTarget);
    return { snapshots, stored, repaired, historyCompleted };
  }

  /** Upserts every listed video with its latest counts (one row per account + video). */
  private async storeVideos(
    account: { id: string; brandId: string; platform: Platform; brand?: { organizationId: string } | null },
    listed: TikTokListedVideo[],
    providerIdToTarget: Map<string, TrackedTarget>,
  ): Promise<number> {
    const organizationId = account.brand?.organizationId;
    if (!organizationId) return 0;
    const unique = new Map<string, TikTokListedVideo>();
    for (const v of listed) if (v?.id) unique.set(String(v.id), v);
    const now = new Date();
    const videos = [...unique.values()];
    for (let i = 0; i < videos.length; i += STORE_BATCH) {
      await Promise.all(videos.slice(i, i + STORE_BATCH).map((v) => {
        const id = String(v.id);
        const counts = { views: v.view_count ?? 0, likes: v.like_count ?? 0, comments: v.comment_count ?? 0, shares: v.share_count ?? 0 };
        const caption = (v.video_description || v.title || '').slice(0, CAPTION_MAX_CHARS) || null;
        const postedAt = v.create_time ? new Date(v.create_time * 1000) : null;
        const durationSec = typeof v.duration === 'number' && v.duration > 0 ? Math.round(v.duration) : null;
        const postTargetId = providerIdToTarget.get(id)?.targetId;
        return this.prisma.platformVideo.upsert({
          where: { socialAccountId_platformVideoId: { socialAccountId: account.id, platformVideoId: id } },
          create: { organizationId, brandId: account.brandId, socialAccountId: account.id, platform: account.platform, platformVideoId: id, caption, postedAt, durationSec, ...counts, ...(postTargetId ? { postTargetId } : {}), lastSyncedAt: now },
          update: { caption, postedAt, durationSec, ...counts, ...(postTargetId ? { postTargetId } : {}), lastSyncedAt: now },
        });
      }));
    }
    return videos.length;
  }

  private async fetchTikTokVideoPage(
    accessToken: string,
    cursor?: number,
  ): Promise<{ videos: TikTokListedVideo[]; cursor: number | null; hasMore: boolean }> {
    const res = await timedFetch(
      'https://open.tiktokapis.com/v2/video/list/?fields=id,title,create_time,view_count,like_count,comment_count,share_count,video_description,duration',
      {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ max_count: 20, ...(cursor ? { cursor } : {}) }),
      },
    );

    if (!res.ok) {
      throw new Error(`TikTok video list fetch failed: ${res.status} ${await res.text()}`);
    }

    // Video ids are documented as strings, but are read losslessly in case a
    // response carries them as numbers (see parseJsonPreservingLongIntegers).
    const data = await readJsonPreservingLongIntegers(res);
    if (data.error?.code !== 'ok') throw new Error(`TikTok metrics unavailable: ${data.error?.code || 'invalid response'}`);
    const videos: TikTokListedVideo[] = (data?.data?.videos || []).map((v: TikTokListedVideo) => ({ ...v, id: String(v.id) }));
    const nextCursor = data?.data?.cursor;
    return {
      videos,
      cursor: nextCursor == null ? null : Number(nextCursor),
      hasMore: !!data?.data?.has_more,
    };
  }
}
