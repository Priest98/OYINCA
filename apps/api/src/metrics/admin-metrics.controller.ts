import { Controller, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { MetricsService } from './metrics.service';

/**
 * Admin "Refresh" on the content stats page: pull fresh TikTok counts for every
 * account that has published through Oyinca, now instead of at the daily run.
 * Lives in MetricsModule (not AdminModule) to avoid a circular module import.
 */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/content-insights')
export class AdminMetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('refresh')
  async refresh() {
    const r = await this.metrics.syncTikTokMetrics(Date.now() + 40_000);
    return { accountsChecked: r.accountsChecked, videosUpdated: r.videosStored, accountErrors: r.accountErrors, deferred: r.deferred ?? 0 };
  }
}
