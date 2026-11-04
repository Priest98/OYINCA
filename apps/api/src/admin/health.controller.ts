import { Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { HealthEngineService } from '../health/health-engine.service';
import { AuditLogService } from './audit-log.service';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { Throttle } from '@nestjs/throttler';
import { HealthStatus } from '@prisma/client';
import { getTikTokProductionStatus } from '../oauth/tiktok-production-status';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Admin dashboard's "SYSTEM HEALTH" section (Phase 11). Reads
 * HealthCheckResult -- the same table the proactive Health Engine writes
 * to on every scheduled run (see cron/cron.controller.ts's health-check
 * route) -- rather than computing anything fresh on request, so this page
 * always reflects what the engine actually last observed.
 */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/health')
export class HealthController {
  constructor(
    private readonly healthEngine: HealthEngineService,
    private readonly auditLog: AuditLogService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * The small set of figures the System health page shows next to the
   * engine's cards. Its own endpoint: the page used to read these from the
   * admin overview, whose response no longer has them (the page crashed).
   */
  @Get('summary')
  async summary() {
    const now = Date.now();
    const since7 = new Date(now - 7 * 86_400_000);
    const unavailable: string[] = [];
    const keys = (await this.prisma.aiProviderKeyHealth
      .findMany({ select: { totalRequests: true, totalErrors: true, disabledUntil: true } })
      .catch(() => { unavailable.push('AI keys'); return []; })) as { totalRequests: number; totalErrors: number; disabledUntil: Date | null }[];
    const connectionsExpired = await this.prisma.socialAccount.count({ where: { status: 'EXPIRED' } }).catch(() => { unavailable.push('connections'); return 0; });
    const failedLast7d = await this.prisma.post.count({ where: { status: 'FAILED', updatedAt: { gte: since7 } } });
    const failedTotal = await this.prisma.post.count({ where: { status: 'FAILED' } });
    const publishedLast7d = await this.prisma.post.count({ where: { status: 'PUBLISHED', publishedAt: { gte: since7 } } });
    return {
      generatedAt: new Date(now),
      apiHealth: {
        aiProviderRequestsAllTime: keys.reduce((n, k) => n + k.totalRequests, 0),
        aiProviderErrorsAllTime: keys.reduce((n, k) => n + k.totalErrors, 0),
        aiKeysCurrentlyDisabled: keys.filter((k) => k.disabledUntil && k.disabledUntil.getTime() > now).length,
        connectionsExpired,
        unavailable,
      },
      posts: { failedTotal, failedLast7d, publishedLast7d },
    };
  }

  @Get()
  async getSnapshot() {
    const snapshot = await this.healthEngine.getLatestSnapshot();
    const subsystems = snapshot.filter((s) => s.subsystem !== 'health_engine');
    const heartbeat = snapshot.find((s) => s.subsystem === 'health_engine');

    const anyDown = subsystems.some((s) => s.status === HealthStatus.DOWN);
    const anyDegraded = subsystems.some((s) => s.status === HealthStatus.DEGRADED);
    const overallStatus = anyDown ? 'CRITICAL' : anyDegraded ? 'DEGRADED' : 'HEALTHY';

    return {
      overallStatus,
      subsystems: subsystems.map((s) => ({
        subsystem: s.subsystem,
        status: s.status,
        message: s.message,
        error: s.error,
        responseTimeMs: s.responseTimeMs,
        checkedAt: s.checkedAt,
      })),
      engineHeartbeatAt: heartbeat?.checkedAt ?? null,
      integrations: {
        tiktok: getTikTokProductionStatus(),
      },
    };
  }

  /** Phase 18 admin control: "Run full audit now" -- synchronous, on demand. */
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Post('run-now')
  async runNow(@Req() req: any) {
    const results = await this.healthEngine.runAll();

    await this.auditLog.record({
      adminUserId: req.user.id,
      action: 'health_engine.run_now',
      resourceType: 'HealthCheckResult',
      newState: { subsystems: results.map((r) => ({ subsystem: r.subsystem, status: r.status })) },
    });

    return { success: true, results };
  }

  /**
   * Phase 18 admin control + the simplest way to verify Telegram delivery
   * end-to-end without touching CRON_SECRET: this sends the exact same
   * message /api/cron/daily-report would, gated by the admin session
   * you're already logged in with instead of the cron bearer token. Same
   * underlying HealthEngineService.sendDailyReport() either way -- this is
   * not a second reporting path, just a second door into it.
   */
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('send-daily-report')
  async sendDailyReport(@Req() req: any) {
    const result = await this.healthEngine.sendDailyReport();

    await this.auditLog.record({
      adminUserId: req.user.id,
      action: 'health_engine.send_daily_report',
      resourceType: 'HealthCheckResult',
      newState: result,
    });

    // success reflects the HTTP call itself (this endpoint didn't throw);
    // `sent` is whether Telegram actually delivered the message -- these
    // are deliberately different fields so a misconfigured bot token
    // doesn't get reported to the admin as "it worked."
    return { success: true, sent: result.sent, reason: result.reason };
  }
}
