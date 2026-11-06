import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { AdminService } from './admin.service';
import { MediaCleanupService } from './media-cleanup.service';
import { MediaAgeOutService } from './media-ageout.service';
import { StorageUsageService } from './storage-usage.service';
import { AuditLogService } from './audit-log.service';
import { Throttle } from '@nestjs/throttler';

/**
 * Oyinca's own internal operating view -- cross-organization data (users by
 * plan, MRR estimate, platform-wide failures, AI provider health). Gated
 * by PlatformAdminGuard's platformRole check (OWNER/ADMIN only), not by
 * anything a customer (including an Agency owner) can ever satisfy.
 */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly mediaCleanup: MediaCleanupService,
    private readonly mediaAgeOut: MediaAgeOutService,
    private readonly storageUsage: StorageUsageService,
    private readonly auditLog: AuditLogService,
  ) {}

  @Get('overview')
  async getOverview() {
    return this.adminService.getOverview();
  }

  /** Cheap access check for the admin shell (the guards above are the real gate). */
  @Get('access')
  access(@Req() req: any) {
    return { ok: true, role: req.user?.platformRole ?? null };
  }

  /**
   * Frees files left behind by published media (MediaCleanupService).
   * Dry run unless `?confirm=delete` is passed; processes a bounded batch,
   * so call again until it reports nothing left.
   */
  @Post('media/cleanup-published')
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async cleanupPublishedMedia(@Req() req: any, @Query('confirm') confirm?: string) {
    const dryRun = confirm !== 'delete';
    const report = await this.mediaCleanup.cleanupPublishedLeftovers(dryRun);
    if (!dryRun) {
      await this.auditLog.record({
        adminUserId: req.user.id,
        action: 'media.cleanup_published',
        resourceType: 'MediaAsset',
        newState: report,
      });
    }
    return report;
  }

  /**
   * How much of Vercel Blob's Hobby storage limit Oyinca is using, from our
   * own records. See StorageUsageService: Vercel's own transfer and
   * operation counters live only in the Vercel dashboard.
   */
  @Get('storage/usage')
  async storageSnapshot() {
    return this.storageUsage.snapshot();
  }

  /**
   * Age-out of uploads sitting unused for 30 days (failed, cancelled,
   * draft, orphaned). Dry run unless `?confirm=delete`. The daily cron
   * runs this automatically; this endpoint is for cleaning up ahead of
   * schedule or inspecting what would go.
   */
  @Post('media/age-out')
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async ageOutMedia(@Req() req: any, @Query('confirm') confirm?: string) {
    const dryRun = confirm !== 'delete';
    const report = await this.mediaAgeOut.run(dryRun);
    if (!dryRun) {
      await this.auditLog.record({
        adminUserId: req.user.id,
        action: 'media.age_out',
        resourceType: 'MediaAsset',
        newState: report,
      });
    }
    return report;
  }
}
