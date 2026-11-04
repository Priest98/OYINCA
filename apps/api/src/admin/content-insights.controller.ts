import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { PrismaService } from '../prisma/prisma.service';
import { accountHandle, buildAdminContentInsights } from './content-insights';
import { parseScope } from '../metrics/video-insights';

/** Newest videos analysed per request; the page says when there are more. */
export const CONTENT_VIDEO_CAP = 10_000;

/** Every user's TikTok video stats in one place (admin only). See content-insights.ts. */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/content-insights')
export class ContentInsightsController {
  constructor(private readonly prisma: PrismaService) {}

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
