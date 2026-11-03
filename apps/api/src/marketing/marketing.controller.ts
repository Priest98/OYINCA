import { Controller, Post, Get, Patch, Body, Param, Query, Req, UseGuards } from '@nestjs/common';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { AuditLogService } from '../admin/audit-log.service';
import { verifyTurnstile } from '../common/turnstile';
import { Throttle } from '@nestjs/throttler';
import { MarketingService } from './marketing.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { OperatorApplicationDto } from './dto/operator-application.dto';
import { AttributionEventDto } from './dto/attribution-event.dto';

@Controller('marketing')
export class MarketingController {
  constructor(private readonly marketingService: MarketingService, private readonly auditLog: AuditLogService) {}

  /** The one public application form (/early-access). The older waitlist and founding forms are retired. */
  @Get('early-access/availability')
  async getEarlyAccessAvailability() {
    return this.marketingService.getEarlyAccessAvailability();
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('early-access/apply')
  async applyEarlyAccess(@Body() dto: OperatorApplicationDto, @Req() req: any) {
    // Bot check before anything is saved: the 15 places can't be filled by a script.
    await verifyTurnstile(dto.turnstileToken, req?.ip);
    const { turnstileToken: _token, ...application } = dto;
    return this.marketingService.applyEarlyAccess(application as OperatorApplicationDto);
  }

  @Post('attribution')
  async recordAttributionEvent(@Body() dto: AttributionEventDto) {
    return this.marketingService.recordAttributionEvent(dto);
  }

  @UseGuards(JwtAuthGuard, PlatformAdminGuard)
  @Get('admin/early-access-outcomes')
  async getEarlyAccessOutcomes() {
    return this.marketingService.getEarlyAccessOutcomes();
  }

  @UseGuards(JwtAuthGuard, PlatformAdminGuard)
  @Get('admin/early-access-summary')
  async getEarlyAccessSummary() {
    return this.marketingService.getEarlyAccessSummary();
  }

  @UseGuards(JwtAuthGuard, PlatformAdminGuard)
  @Get('admin/stats')
  async getAdminStats() {
    return this.marketingService.getAdminStats();
  }

  @UseGuards(JwtAuthGuard, PlatformAdminGuard)
  @Get('admin/early-access')
  async getAdminEarlyAccessList(@Query('search') search?: string, @Query('limit') limit = '50', @Query('page') page = '1') {
    return this.marketingService.getAdminEarlyAccessList(search, parseInt(limit, 10), parseInt(page, 10));
  }

  @UseGuards(JwtAuthGuard, PlatformAdminGuard)
  @Get('admin/creators')
  async getAdminCreatorsList(@Query('status') status?: string, @Query('limit') limit = '50', @Query('page') page = '1') {
    return this.marketingService.getAdminCreatorsList(status, parseInt(limit, 10), parseInt(page, 10));
  }

  /** Accept / decline / waitlist an early access application. Audited, with any Pro grant it caused. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard, PlatformAdminGuard)
  @UseGuards(SameOriginJsonGuard)
  @Patch('admin/creators/:id')
  async updateCreatorStatus(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { status: string; cohortRole?: string; adminNotes?: string },
  ) {
    const before = await this.marketingService.getCreatorStatusSnapshot(id);
    const updated = await this.marketingService.updateCreatorStatus(id, body?.status, body?.cohortRole, body?.adminNotes);
    await this.auditLog.record({
      adminUserId: req.user.id,
      action: 'early_access.status_change',
      resourceType: 'FoundingCreatorApplication',
      resourceId: id,
      previousState: before,
      newState: { status: updated.status, cohortRole: updated.cohortRole, adminNotes: updated.adminNotes, proGrant: updated.proGrant },
      ipAddress: req.ip,
      userAgent: req.headers?.['user-agent'],
    });
    return updated;
  }
}
