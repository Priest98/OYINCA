import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { AuditLogService } from '../admin/audit-log.service';
import { cleanReason } from '../admin/customer-actions.service';
import { FeatureFlagsService, FLAG_KEYS, FlagKey } from '../feature-flags/feature-flags.service';
import { OperationsService } from './operations.service';

const actorOf = (req: any) => ({ id: req.user.id, ip: req.ip, userAgent: req.headers?.['user-agent'] });

/** Publishing & AI operations, subscriptions and plan limits. Same platform-admin gate as every /admin route. */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin')
export class AdminOpsController {
  constructor(private readonly operations: OperationsService) {}

  @Get('operations')
  async get(@Query('days') days?: string) {
    const d = days === '30' ? 30 : 7;
    return this.operations.getOperations(d);
  }

  /** Re-runs AI processing for an upload with no post yet. Never re-sends a post. */
  @Post('operations/uploads/:id/retry')
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async retryUpload(@Param('id') id: string, @Req() req: any) {
    return this.operations.retryUpload(id, actorOf(req));
  }

  @Get('subscriptions')
  async subscriptions() {
    return this.operations.getSubscriptions();
  }

  @Get('plans')
  async plans() {
    return { plans: await this.operations.getPlans() };
  }
}

/** Server-enforced switches (FeatureFlagsService). Every change needs a note and is audited. */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/controls')
export class AdminControlsController {
  constructor(private readonly flags: FeatureFlagsService, private readonly auditLog: AuditLogService) {}

  @Get()
  async list() {
    return { switches: await this.flags.list() };
  }

  @Post(':key')
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async set(@Param('key') key: string, @Body() body: { enabled?: unknown; note?: unknown }, @Req() req: any) {
    if (!(FLAG_KEYS as string[]).includes(key)) throw new BadRequestException('Unknown switch.');
    if (typeof body?.enabled !== 'boolean') throw new BadRequestException('Say whether the switch should be on or off.');
    const note = cleanReason(body?.note);
    const result = await this.flags.set(key as FlagKey, body.enabled, note, req.user.id);
    await this.auditLog.record({
      adminUserId: req.user.id,
      action: 'controls.switch',
      resourceType: 'FeatureFlag',
      resourceId: key,
      previousState: { enabled: result.previous },
      newState: { enabled: result.enabled, reason: note },
      ipAddress: req.ip,
      userAgent: req.headers?.['user-agent'],
    });
    return { switches: await this.flags.list() };
  }
}
