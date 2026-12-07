import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { PrismaService } from '../prisma/prisma.service';
import { accountHandle, buildAdminContentInsights } from './content-insights';
import { parseScope } from '../metrics/video-insights';
import { withTraits } from '../metrics/traits-loader';
import { historyCsv, summaryCsv, videosCsv, type SummaryRow } from './content-export';

/** Most view-history rows one export returns. */
export const EXPORT_HISTORY_CAP = 50_000;
const EXPORT_SUMMARY_CAP = 5_000;

/** Newest videos analysed per request; the page says when there are more. */
export const CONTENT_VIDEO_CAP = 10_000;

/** Every user's TikTok video stats in one place (admin only). See content-insights.ts. */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/content-insights')
export class ContentInsightsController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Everything saved from TikTok as CSV (admin only). kind=videos: one row per
   * video with its latest numbers and, for Oyinca posts, content traits.
   * kind=history: the view-count snapshots Oyinca recorded over time (only
   * videos posted through Oyinca have them).
   */
  @Get('export')
  async export(@Query('kind') kind?: string) {
    if (kind === 'summary') return this.exportSummary();
    const videos = await this.prisma.platformVideo.findMany({
      where: { platform: 'TIKTOK' },
      orderBy: { postedAt: 'desc' },
      take: CONTENT_VIDEO_CAP + 1,
      select: {
        platformVideoId: true, caption: true, postedAt: true, durationSec: true, views: true, likes: true, comments: true, shares: true,
        postTargetId: true, firstSeenAt: true, lastSyncedAt: true,
        brand: { select: { name: true } },
        socialAccount: { select: { metadata: true } },
      },
    });
    const capped = videos.length > CONTENT_VIDEO_CAP;
    const kept = videos.slice(0, CONTENT_VIDEO_CAP);
    const date = new Date().toISOString().slice(0, 10);
    if (kind === 'history') {
      const byTarget = new Map(kept.filter((v) => v.postTargetId).map((v) => [v.postTargetId as string, v]));
      const snaps = byTarget.size
        ? await this.prisma.postPerformance.findMany({
            where: { postTargetId: { in: [...byTarget.keys()] } },
            orderBy: [{ postTargetId: 'asc' }, { capturedAt: 'asc' }],
            take: EXPORT_HISTORY_CAP,
            select: { postTargetId: true, capturedAt: true, views: true, likes: true, comments: true, shares: true },
          })
        : [];
      const rows = snaps.flatMap((s) => {
        const v = byTarget.get(s.postTargetId);
        return v ? [{ accountName: accountHandle(v.socialAccount.metadata), platformVideoId: v.platformVideoId, capturedAt: s.capturedAt, views: s.views, likes: s.likes, comments: s.comments, shares: s.shares }] : [];
      });
      return { filename: `oyinca-tiktok-view-history-${date}.csv`, csv: historyCsv(rows), count: rows.length, capped: capped || snaps.length >= EXPORT_HISTORY_CAP };
    }
    const withT = await withTraits(this.prisma, kept);
    const rows = withT.map((v) => ({
      accountName: accountHandle(v.socialAccount.metadata), brandName: v.brand.name, platformVideoId: v.platformVideoId, postedAt: v.postedAt, durationSec: v.durationSec,
      views: v.views, likes: v.likes, comments: v.comments, shares: v.shares, postTargetId: v.postTargetId, firstSeenAt: v.firstSeenAt, lastSyncedAt: v.lastSyncedAt, caption: v.caption, traits: v.traits,
    }));
    return { filename: `oyinca-tiktok-videos-${date}.csv`, csv: videosCsv(rows), count: rows.length, capped };
  }

  /** All-time platform summary, one row per brand plus a totals row (admin only). No emails or tokens. */
  private async exportSummary() {
    const brands = await this.prisma.brand.findMany({
      orderBy: { createdAt: 'asc' },
      take: EXPORT_SUMMARY_CAP,
      select: { id: true, name: true, organizationId: true, organization: { select: { name: true, createdAt: true, ownerId: true } } },
    });
    const brandIds = brands.map((b) => b.id);
    const orgIds = [...new Set(brands.map((b) => b.organizationId))];
    const ownerIds = [...new Set(brands.map((b) => b.organization.ownerId))];
    const [byStatus, approved, rejected, videos, accounts, members, owners] = await Promise.all([
      this.prisma.post.groupBy({ by: ['brandId', 'status'], where: { brandId: { in: brandIds } }, _count: { _all: true } }),
      this.prisma.post.groupBy({ by: ['brandId'], where: { brandId: { in: brandIds }, approvedAt: { not: null } }, _count: { _all: true } }),
      this.prisma.post.groupBy({ by: ['brandId'], where: { brandId: { in: brandIds }, rejectedAt: { not: null } }, _count: { _all: true } }),
      this.prisma.platformVideo.groupBy({ by: ['brandId'], where: { brandId: { in: brandIds }, platform: 'TIKTOK' }, _count: { _all: true }, _sum: { views: true } }),
      this.prisma.socialAccount.findMany({ where: { brandId: { in: brandIds } }, select: { brandId: true, platform: true, status: true, metadata: true } }),
      this.prisma.organizationMember.groupBy({ by: ['organizationId'], where: { organizationId: { in: orgIds } }, _count: { _all: true } }),
      this.prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, lastLogin: true } }),
    ]);
    const count = (rows: { brandId: string; _count: { _all: number } }[]) => new Map(rows.map((r) => [r.brandId, r._count._all]));
    const approvedBy = count(approved);
    const rejectedBy = count(rejected);
    const statusCount = (brandId: string, status: string) => byStatus.find((r) => r.brandId === brandId && r.status === status)?._count._all ?? 0;
    const videosBy = new Map(videos.map((v) => [v.brandId, { n: v._count._all, views: v._sum.views ?? 0 }]));
    const membersBy = new Map(members.map((m) => [m.organizationId, m._count._all]));
    const lastLogin = new Map(owners.map((u) => [u.id, u.lastLogin]));
    const rows: SummaryRow[] = brands.map((b) => {
      const mine = accounts.filter((a) => a.brandId === b.id);
      const tiktok = mine.filter((a) => a.platform === 'TIKTOK');
      return {
        organization: b.organization.name, brand: b.name, orgCreatedAt: b.organization.createdAt, ownerLastLogin: lastLogin.get(b.organization.ownerId) ?? null,
        members: membersBy.get(b.organizationId) ?? 0,
        tiktokAccounts: tiktok.map((a) => accountHandle(a.metadata) ?? 'unknown'),
        connectedAccounts: mine.filter((a) => a.status === 'CONNECTED').length,
        postsCreated: byStatus.filter((r) => r.brandId === b.id).reduce((t, r) => t + r._count._all, 0),
        postsApproved: approvedBy.get(b.id) ?? 0, postsRejected: rejectedBy.get(b.id) ?? 0,
        postsPublished: statusCount(b.id, 'PUBLISHED'), postsFailed: statusCount(b.id, 'FAILED'),
        videosTracked: videosBy.get(b.id)?.n ?? 0, views: videosBy.get(b.id)?.views ?? 0,
      };
    });
    return { filename: `oyinca-platform-summary-${new Date().toISOString().slice(0, 10)}.csv`, csv: summaryCsv(rows), count: rows.length, capped: brands.length >= EXPORT_SUMMARY_CAP };
  }

  @Get()
  async get(@Query('scope') scope?: string) {
    const videos = await this.prisma.platformVideo.findMany({
      orderBy: { postedAt: 'desc' },
      take: CONTENT_VIDEO_CAP + 1,
      select: {
        platformVideoId: true, caption: true, postedAt: true, durationSec: true, views: true, likes: true, comments: true, shares: true,
        socialAccountId: true, postTargetId: true,
        brand: { select: { name: true } },
        socialAccount: { select: { metadata: true, createdAt: true } },
      },
    });
    const capped = videos.length > CONTENT_VIDEO_CAP;
    const rows = videos.slice(0, CONTENT_VIDEO_CAP).map((v) => ({
      platformVideoId: v.platformVideoId, caption: v.caption, postedAt: v.postedAt, durationSec: v.durationSec,
      views: v.views, likes: v.likes, comments: v.comments, shares: v.shares,
      socialAccountId: v.socialAccountId, postTargetId: v.postTargetId, connectedAt: v.socialAccount.createdAt,
      brandName: v.brand.name, accountName: accountHandle(v.socialAccount.metadata),
    }));
    const connected = await this.prisma.socialAccount.count({ where: { platform: 'TIKTOK', status: 'CONNECTED' } });
    const lastSync = await this.prisma.platformVideo.aggregate({ _max: { lastSyncedAt: true } });
    return { connectedAccounts: connected, lastSyncedAt: lastSync._max.lastSyncedAt, capped, cap: CONTENT_VIDEO_CAP, ...buildAdminContentInsights(rows, 'Africa/Lagos', Date.now(), parseScope(scope)) };
  }
}
