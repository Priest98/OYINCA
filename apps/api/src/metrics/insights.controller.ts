import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BrandAccessGuard } from '../auth/brand-access.guard';
import { EntitlementsService } from '../billing/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { MetricsService } from './metrics.service';
import { LearningService } from './learning.service';
import { analyzeVideoHistory, beforeAfter, parseScope, scopeVideos } from './video-insights';
import { withTraits } from './traits-loader';

/**
 * What has worked on a brand's connected accounts, from every video they have
 * posted (PlatformVideo), not only posts published through Oyinca.
 *  - POST refresh: pull the latest numbers and past videos for this brand now
 *    instead of waiting for the daily sync, then re-run the learning pass.
 *  - GET history: the analysis behind the Intelligence page charts (Pro).
 */
@UseGuards(JwtAuthGuard, BrandAccessGuard)
@Controller('brands/:brandId/insights')
export class InsightsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly learning: LearningService,
    private readonly entitlements: EntitlementsService,
  ) {}

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('refresh')
  async refresh(@Param('brandId') brandId: string) {
    // Stays well inside the 60 s function limit; a long history continues on
    // the next refresh or the daily sync (historyCursor keeps its place).
    const sync = await this.metrics.syncTikTokMetrics(Date.now() + 30_000, brandId);
    const insightsWritten = await this.learning.runForBrandNow(brandId).catch(() => 0);
    const videos = await this.prisma.platformVideo.count({ where: { brandId } });
    const pending = await this.prisma.socialAccount.count({ where: { brandId, platform: 'TIKTOK', status: 'CONNECTED', grantedScopes: { has: 'video.list' }, historyImportedAt: null } });
    return {
      videos,
      videosUpdated: sync.videosStored,
      accountErrors: sync.accountErrors,
      historyComplete: pending === 0,
      insightsWritten,
    };
  }

  @Get('history')
  async history(@Param('brandId') brandId: string, @Query('scope') scopeParam?: string) {
    const scope = parseScope(scopeParam);
    const entitlements = await this.entitlements.getEntitlementsForBrand(brandId);
    const brand = await this.prisma.brand.findUniqueOrThrow({ where: { id: brandId }, select: { timezone: true } });
    const videos = await this.prisma.platformVideo.findMany({
      where: { brandId },
      select: { platformVideoId: true, caption: true, postedAt: true, durationSec: true, views: true, likes: true, comments: true, shares: true, postTargetId: true, socialAccount: { select: { createdAt: true } } },
      orderBy: { postedAt: 'desc' },
      take: 2000,
    });
    const all = await withTraits(this.prisma, videos.map(({ socialAccount, ...v }) => ({ ...v, connectedAt: socialAccount.createdAt })));
    const accounts = await this.prisma.socialAccount.findMany({
      where: { brandId, platform: 'TIKTOK', status: 'CONNECTED', grantedScopes: { has: 'video.list' } },
      select: { historyImportedAt: true },
    });
    const analysis = analyzeVideoHistory(scopeVideos(all, scope), brand.timezone);
    const sync = { connectedAccounts: accounts.length, historyComplete: accounts.length > 0 && accounts.every((a) => a.historyImportedAt) };
    if (entitlements.analyticsLevel !== 'advanced') {
      // Free plans see that their history is there, not the analysis.
      return { locked: true as const, requiredPlan: 'PRO' as const, videoCount: all.length, sync };
    }
    return { locked: false as const, scope, ...analysis, comparison: beforeAfter(all), sync };
  }
}
