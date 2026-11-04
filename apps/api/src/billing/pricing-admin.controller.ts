import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PlanTier, BillingInterval } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { Throttle } from '@nestjs/throttler';
import { PricingAdminService } from './pricing-admin.service';
import type { SupportedCurrency } from './plans.config';
import { PrismaService } from '../prisma/prisma.service';
import { requireCurrentPassword } from '../admin/step-up';

/**
 * Oyinca's own internal pricing console -- not a customer-facing page, same
 * PlatformAdminGuard (platformRole OWNER/ADMIN only) as the rest of
 * /admin/*. Every POST here creates a REAL new Stripe Price or Paystack
 * Plan (see PricingAdminService.setPrice) -- there is no "undo", only
 * "set a new one and stop offering the old one to new checkouts".
 */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/pricing')
export class PricingAdminController {
  constructor(private readonly pricingAdminService: PricingAdminService, private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    return { prices: await this.pricingAdminService.getEffectivePricing() };
  }

  @Post()
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async setPrice(
    @Body('tier') tier: Exclude<PlanTier, 'FREE'>,
    @Body('currency') currency: SupportedCurrency,
    @Body('billingInterval') billingInterval: BillingInterval,
    @Body('regularAmount') regularAmount: number,
    @Body('newUserAmount') newUserAmount: number | null,
    @Body('password') password: unknown,
    @Req() req: Request,
  ) {
    const user = (req as any).user;
    await requireCurrentPassword(this.prisma, user.id, password);
    return this.pricingAdminService.setPrice({
      tier,
      currency,
      billingInterval,
      regularAmount,
      newUserAmount: newUserAmount ?? null,
      adminUserId: user.id,
      adminEmail: user.email,
    });
  }
}
