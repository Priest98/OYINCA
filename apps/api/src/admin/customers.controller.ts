import { Controller, Get, Post, Body, Req, Param, Query, UseGuards, BadRequestException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { CustomerActionsService, AdminActor } from './customer-actions.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { CustomersService } from './customers.service';
import { PlanTier, PostStatus, SubscriptionStatus } from '@prisma/client';
import { parsePage, parseLimit } from './pagination.util';

@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/customers')
export class CustomersController {
  constructor(private readonly customersService: CustomersService, private readonly actions: CustomerActionsService) {}

  private actor(req: any): AdminActor {
    return { id: req.user.id, ip: req.ip, userAgent: req.headers?.['user-agent'] };
  }

  /** Complimentary plan change: { plan, until?, reason }. Provider-billed subscriptions are refused. */
  @Post(':id/plan')
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async changePlan(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.actions.changePlan(id, body, this.actor(req));
  }

  /** Suspends the owner: every session ends and sign-in is refused. { reason } */
  @Post(':id/suspend')
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async suspend(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.actions.suspend(id, body, this.actor(req));
  }

  @Post(':id/reactivate')
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async reactivate(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.actions.reactivate(id, body, this.actor(req));
  }

  @Get()
  async list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('plan') plan?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    if (plan && !Object.values(PlanTier).includes(plan as PlanTier)) {
      throw new BadRequestException(`Invalid plan. Expected one of: ${Object.values(PlanTier).join(', ')}`);
    }
    if (status && !Object.values(SubscriptionStatus).includes(status as SubscriptionStatus)) {
      throw new BadRequestException(`Invalid status. Expected one of: ${Object.values(SubscriptionStatus).join(', ')}`);
    }

    return this.customersService.list({
      page: parsePage(page),
      limit: parseLimit(limit),
      plan: plan as PlanTier | undefined,
      status: status as SubscriptionStatus | undefined,
      search: search ? search.slice(0, 100) : undefined,
    });
  }

  /** Every post the customer has, any age; ?days=7|30|90 narrows it, ?status filters. */
  @Get(':id/posts')
  async posts(
    @Param('id') id: string,
    @Query('days') days?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    if (status && !Object.values(PostStatus).includes(status as PostStatus)) {
      throw new BadRequestException(`Invalid status. Expected one of: ${Object.values(PostStatus).join(', ')}`);
    }
    const d = days ? parseInt(days, 10) : undefined;
    return this.customersService.listPosts(id, {
      days: d && Number.isFinite(d) && d > 0 ? Math.min(d, 3650) : undefined,
      status: status as PostStatus | undefined,
      page: parsePage(page),
      limit: parseLimit(limit, 50),
    });
  }

  @Get(':id')
  async getOne(@Param('id') id: string) {
    return this.customersService.getOne(id);
  }
}
