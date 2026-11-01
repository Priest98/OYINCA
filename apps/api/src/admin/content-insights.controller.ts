import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { PrismaService } from '../prisma/prisma.service';
import { accountHandle, buildAdminContentInsights } from './content-insights';

/** Every user's TikTok video stats in one place (admin only). See content-insights.ts. */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/content-insights')
export class ContentInsightsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async get() {
    const videos = await this.prisma.platformVideo.findMany({
      orderBy: { postedAt: 'desc' },
      take: 10_000,
      select: {
        platformVideoId: true, caption: true, postedAt: true, durationSec: true, views: true, likes: true, comments: true, shares: true,
        socialAccountId: true, postTargetId: true,
        brand: { select: { name: true } },
        socialAccount: { select: { metadata: true } },
      },
    });
    const rows = videos.map((v) => ({
      platformVideoId: v.platformVideoId, caption: v.caption, postedAt: v.postedAt, durationSec: v.durationSec,
      views: v.views, likes: v.likes, comments: v.comments, shares: v.shares,
      socialAccountId: v.socialAccountId, postTargetId: v.postTargetId,
      brandName: v.brand.name, accountName: accountHandle(v.socialAccount.metadata),
    }));
    const connected = await this.prisma.socialAccount.count({ where: { platform: 'TIKTOK', status: 'CONNECTED' } });
    const lastSync = await this.prisma.platformVideo.aggregate({ _max: { lastSyncedAt: true } });
    return { connectedAccounts: connected, lastSyncedAt: lastSync._max.lastSyncedAt, ...buildAdminContentInsights(rows) };
  }
}
