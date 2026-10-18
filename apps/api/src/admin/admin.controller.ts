import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { AdminService } from './admin.service';
import { MediaCleanupService } from './media-cleanup.service';
import { AuditLogService } from './audit-log.service';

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
    private readonly auditLog: AuditLogService,
  ) {}

  @Get('overview')
  async getOverview() {
    return this.adminService.getOverview();
  }

  /**
   * Frees files left behind by published media (MediaCleanupService).
   * Dry run unless `?confirm=delete` is passed; processes a bounded batch,
   * so call again until it reports nothing left.
   */
  @Post('media/cleanup-published')
  @UseGuards(SameOriginJsonGuard)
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
}
