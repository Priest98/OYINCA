import { KayoService } from '../kayo/kayo.service';
import { dispatchPublishContinuation } from '../engine/media-dispatch';
import { Controller, Get, Post, Param, Headers, UnauthorizedException, Logger } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { PublishingService } from '../queue/publishing.service';
import { EngineJobsService } from '../engine/engine-jobs.service';
import { HealthEngineService } from '../health/health-engine.service';
import { MetricsService } from '../metrics/metrics.service';
import { LearningService } from '../metrics/learning.service';
import { OyincaBrainService } from '../business-brain/oyinca-brain.service';
import { MediaAgeOutService } from '../admin/media-ageout.service';
import { MediaCleanupService } from '../admin/media-cleanup.service';
import { StorageUsageService } from '../admin/storage-usage.service';

/**
 * Endpoints that trigger publishing/Drive-sync on a schedule. These replace
 * the BullMQ worker and @nestjs/schedule @Cron timers that used to drive
 * this — neither can run reliably on Vercel's serverless functions, which
 * don't stay alive between requests. Every call must carry an
 * `Authorization: Bearer <CRON_SECRET>` header; anything else is rejected.
 *
 * Both GET and POST are accepted on each route. Vercel Cron only ever
 * sends GET. Upstash QStash (added as a free way to trigger publish-due
 * far more often than Vercel Hobby's once-a-day cron allows, without
 * paying for Vercel Pro) defaults its scheduled requests to POST and
 * doesn't expose a method override in its dashboard schedule-creation UI.
 * Since neither handler reads a request body or otherwise behaves
 * differently based on verb, accepting both is a no-op safety-wise — it's
 * purely so the same endpoint can be triggered by either scheduler.
 *
 * IMPORTANT: this requires two separate handler *methods* per route, each
 * with exactly one HTTP-method decorator, delegating to a shared private
 * implementation. Nest's route decorators (@Get/@Post/etc.) write path and
 * method onto the same reflected-metadata slot on the target function;
 * stacking two of them on one method doesn't register two routes, it just
 * lets whichever decorator TypeScript applies last (decorators run
 * bottom-to-top, so the topmost one in source) silently overwrite the
 * other's metadata. Confirmed the hard way in production on the `main`
 * branch: an earlier version of this file (and this file's own state
 * before this fix was ported over from `main`) had @Get and @Post stacked
 * on a single method, and Nest's own boot log (RouterExplorer) only ever
 * showed the route mapped as GET -- every POST call (from QStash) got a
 * genuine 404, silently, with no error at boot. Had nothing to do with
 * deployment or build caching, despite that being chased first.
 */
// Authenticated by CRON_SECRET; QStash delivers from shared IPs, so the
// per-IP limiter would only drop legitimate scheduled deliveries.
@SkipThrottle()
@Controller('cron')
export class CronController {
  private readonly logger = new Logger(CronController.name);

  constructor(
    private readonly publishingService: PublishingService,
    private readonly engineJobsService: EngineJobsService,
    private readonly healthEngineService: HealthEngineService,
    private readonly metricsService: MetricsService,
    private readonly learningService: LearningService,
    private readonly oyincaBrain: OyincaBrainService,
    private readonly kayo: KayoService,
    private readonly mediaAgeOut: MediaAgeOutService,
    private readonly mediaCleanup: MediaCleanupService,
    private readonly storageUsage: StorageUsageService,
  ) {}

  private assertAuthorized(authHeader?: string) {
    const secret = process.env.CRON_SECRET;
    const expected = Buffer.from(`Bearer ${secret || ''}`);
    const provided = Buffer.from(authHeader || '');
    if (!secret || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      throw new UnauthorizedException('Invalid or missing cron secret.');
    }
  }

  private async trackedRun<T>(name: string, work: () => Promise<T>): Promise<T> {
    const startedAt = Date.now();
    try {
      const result = await work();
      await this.healthEngineService.recordSchedulerRun(name, startedAt, result).catch(() => {});
      return result;
    } catch (error) {
      await this.healthEngineService.recordSchedulerRun(name, startedAt, undefined, error).catch(() => {});
      throw error;
    }
  }

  private async runPublishDue(authHeader?: string) {
    this.assertAuthorized(authHeader);
    const result = await this.trackedRun('publish_due', () => this.publishingService.publishDuePosts());
    let continued = false;
    if ((result as { moreWork?: boolean })?.moreWork) {
      // Backlog: start the next pass now rather than in 5 minutes (F11).
      continued = await dispatchPublishContinuation().then(() => true).catch((error: any) => {
        this.logger.warn(`publish-due continuation not started; the 5-minute schedule will pick it up: ${error?.message || error}`);
        return false;
      });
    }
    this.logger.log(`publish-due: ${JSON.stringify({ ...result, continued })}`);
    return { success: true, ...result, continued };
  }

  @Get('publish-due')
  async publishDueGet(@Headers('authorization') authHeader?: string) {
    return this.runPublishDue(authHeader);
  }

  @Post('publish-due')
  async publishDuePost(@Headers('authorization') authHeader?: string) {
    return this.runPublishDue(authHeader);
  }

  private async runSyncDrive(authHeader?: string) {
    this.assertAuthorized(authHeader);
    const result = await this.trackedRun('sync_drive', () => this.engineJobsService.syncAllGoogleDrive());
    this.logger.log(`sync-drive: ${JSON.stringify(result)}`);
    return { success: true, ...result };
  }

  @Get('sync-drive')
  async syncDriveGet(@Headers('authorization') authHeader?: string) {
    return this.runSyncDrive(authHeader);
  }

  @Post('sync-drive')
  async syncDrivePost(@Headers('authorization') authHeader?: string) {
    return this.runSyncDrive(authHeader);
  }

  private async runProcessMedia(authHeader?: string) {
    this.assertAuthorized(authHeader);
    const result = await this.trackedRun('process_media', () => this.engineJobsService.processPendingMedia());
    this.logger.log(`process-media: ${JSON.stringify(result)}`);
    return { success: true, ...result };
  }

  @Get('process-media')
  async processMediaGet(@Headers('authorization') authHeader?: string) {
    return this.runProcessMedia(authHeader);
  }

  @Post('process-media')
  async processMediaPost(@Headers('authorization') authHeader?: string) {
    return this.runProcessMedia(authHeader);
  }

  @Post('process-media/:assetId')
  async processOneMedia(@Param('assetId') assetId: string, @Headers('authorization') authHeader?: string) {
    this.assertAuthorized(authHeader);
    return this.engineJobsService.processOneMedia(assetId);
  }

  @Post('optimize-media/:assetId')
  async optimizeOneMedia(@Param('assetId') assetId: string, @Headers('authorization') authHeader?: string) {
    this.assertAuthorized(authHeader);
    return this.engineJobsService.optimizeOneMedia(assetId);
  }

  /** Separate long-running job (own function, 300 s): see MediaOptimizationService.fixTikTokVideo. */
  @Post('fix-tiktok-video/:assetId')
  async fixTikTokVideo(@Param('assetId') assetId: string, @Headers('authorization') authHeader?: string) {
    this.assertAuthorized(authHeader);
    return this.engineJobsService.fixTikTokVideo(assetId);
  }

  /** Separate long-running job (own function, 300 s): see MediaOptimizationService.makeAiPreview. */
  @Post('make-video-preview/:assetId')
  async makeVideoPreview(@Param('assetId') assetId: string, @Headers('authorization') authHeader?: string) {
    this.assertAuthorized(authHeader);
    return this.engineJobsService.makeVideoPreview(assetId);
  }

  // Phase 15/17 note: heartbeat staleness is checked FIRST, against the
  // *previous* run's heartbeat, before this run writes its own fresh one --
  // otherwise a heartbeat would always look fresh (this same call is about
  // to write one) and the watchdog could never fire. See
  // HealthEngineService.checkEngineHeartbeat's doc comment for the honest
  // limitation this implies: if whatever triggers this endpoint (Vercel
  // Cron / QStash) stops calling it entirely, nothing here can notice --
  // an external uptime pinger hitting this same route is the only way to
  // detect that case, exactly as documented in this file's top comment for
  // publish-due/sync-drive.
  private async runHealthCheck(authHeader?: string) {
    this.assertAuthorized(authHeader);
    await this.healthEngineService.checkEngineHeartbeat();
    // Renew short-lived TikTok tokens before evaluating connection health so
    // the check reflects real reconnect needs, not routine 24h expiry.
    const tokenRefresh = await this.publishingService.refreshTikTokConnections().catch((error: any) => {
      this.logger.warn(`TikTok token refresh failed: ${error?.message || error}`);
      return null;
    });
    if (tokenRefresh) this.logger.log(`tiktok-token-refresh: ${JSON.stringify(tokenRefresh)}`);
    const results = await this.healthEngineService.runAll();
    this.logger.log(`health-check: ${JSON.stringify(results.map((r) => ({ subsystem: r.subsystem, status: r.status })))}`);
    return { success: true, results };
  }

  @Get('health-check')
  async healthCheckGet(@Headers('authorization') authHeader?: string) {
    return this.runHealthCheck(authHeader);
  }

  @Post('health-check')
  async healthCheckPost(@Headers('authorization') authHeader?: string) {
    return this.runHealthCheck(authHeader);
  }

  private async runDailyReport(authHeader?: string) {
    this.assertAuthorized(authHeader);
    const result = await this.healthEngineService.sendDailyReport();
    this.logger.log(result.sent ? 'daily-report: sent' : `daily-report: not sent (${result.reason})`);
    // Kayo screenshots past their 30-day retention.
    const cleanup = await this.kayo.deleteExpiredAttachments().catch((error: any) => { this.logger.warn(`kayo attachment cleanup failed: ${error?.message || error}`); return null; });
    if (cleanup) this.logger.log(`kayo-attachments-expired: deleted ${cleanup.deleted}`);
    const storage = await this.storageUsage.checkAndAlert().catch((error: any) => { this.logger.warn(`storage usage check failed: ${error?.message || error}`); return null; });
    if (storage) this.logger.log(`storage-usage: ${JSON.stringify(storage)}`);
    return { success: true };
  }

  /**
   * Daily storage cleanup, on its own schedule so a slow report never skips it:
   *  - media of failed uploads and failed/rejected posts that were not retried (2 days),
   *  - unused uploads and abandoned drafts (30 days),
   *  - files a published post left behind.
   * Scheduled, publishing and awaiting-approval posts are never touched.
   */
  private async runMediaCleanup(authHeader?: string) {
    this.assertAuthorized(authHeader);
    const ageOut = await this.mediaAgeOut.run(false).catch((error: any) => { this.logger.warn(`media age-out failed: ${error?.message || error}`); return null; });
    if (ageOut) this.logger.log(`media-ageout: ${JSON.stringify(ageOut)}`);
    const published = await this.mediaCleanup.cleanupPublishedLeftovers(false).catch((error: any) => { this.logger.warn(`published media cleanup failed: ${error?.message || error}`); return null; });
    if (published) this.logger.log(`media-cleanup-published: ${JSON.stringify(published)}`);
    return { success: true, ageOut, published };
  }

  @Get('media-cleanup')
  async mediaCleanupGet(@Headers('authorization') authHeader?: string) {
    return this.runMediaCleanup(authHeader);
  }

  @Post('media-cleanup')
  async mediaCleanupPost(@Headers('authorization') authHeader?: string) {
    return this.runMediaCleanup(authHeader);
  }

  @Get('daily-report')
  async dailyReportGet(@Headers('authorization') authHeader?: string) {
    return this.runDailyReport(authHeader);
  }

  @Post('daily-report')
  async dailyReportPost(@Headers('authorization') authHeader?: string) {
    return this.runDailyReport(authHeader);
  }

  // Pulls fresh view/like/comment/share counts for recently-published
  // TikTok posts and stores them as PostPerformance snapshots -- see
  // MetricsService for why this exists and why it can't just reuse
  // OAuthService.getTikTokVideos directly (circular module dependency).
  // Metrics sync, then learning: the learning pass reads PostPerformance
  // rows this same run's sync just wrote, so it always analyzes same-day
  // data rather than trailing a full day behind on a separate schedule.
  private async runSyncPostMetrics(authHeader?: string) {
    this.assertAuthorized(authHeader);
    // One serverless invocation is capped at 60s. Metrics sync runs first;
    // the learning passes share the remaining budget and defer unfinished
    // brands to the next run instead of being killed mid-write.
    const deadline = Date.now() + 48_000;
    const { metrics, learning, brain } = await this.trackedRun('sync_post_metrics', async () => {
      // Metrics (including history import pages) stop early enough to leave
      // the learning passes about a third of the budget.
      const metrics = await this.metricsService.syncTikTokMetrics(deadline - 16_000);
      const learning = await this.learningService.runForAllBrands(Date.now() + Math.max(0, (deadline - Date.now()) / 2));
      const brain = await this.oyincaBrain.learnAllBrands('qstash_metrics_sync', deadline);
      return { metrics, learning, brain };
    });
    this.logger.log(`sync-post-metrics: ${JSON.stringify(metrics)}; learning: ${JSON.stringify(learning)}; brain: ${JSON.stringify(brain)}`);
    return { success: true, metrics, learning, brain };
  }

  @Get('sync-post-metrics')
  async syncPostMetricsGet(@Headers('authorization') authHeader?: string) {
    return this.runSyncPostMetrics(authHeader);
  }

  @Post('sync-post-metrics')
  async syncPostMetricsPost(@Headers('authorization') authHeader?: string) {
    return this.runSyncPostMetrics(authHeader);
  }
}
