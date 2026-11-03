import { Controller, Post, Get, Patch, Body, Param, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { MarketingService } from './marketing.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { OperatorApplicationDto } from './dto/operator-application.dto';
import { AttributionEventDto } from './dto/attribution-event.dto';

@Controller('marketing')
export class MarketingController {
  constructor(private readonly marketingService: MarketingService) {}

  /** The one public application form (/early-access). The older waitlist and founding forms are retired. */
  @Get('early-access/availability')
  async getEarlyAccessAvailability() {
    return this.marketingService.getEarlyAccessAvailability();
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('early-access/apply')
  async applyEarlyAccess(@Body() dto: OperatorApplicationDto) {
    return this.marketingService.applyEarlyAccess(dto);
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

  @UseGuards(JwtAuthGuard, PlatformAdminGuard)
  @Patch('admin/creators/:id')
  async updateCreatorStatus(
    @Param('id') id: string,
    @Body() body: { status: string; cohortRole?: string; adminNotes?: string },
  ) {
    return this.marketingService.updateCreatorStatus(id, body.status, body.cohortRole, body.adminNotes);
  }
}
