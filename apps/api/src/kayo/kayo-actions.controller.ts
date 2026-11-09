import { Controller, Param, Post, Req, UseGuards, Body } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BrandAccessGuard } from '../auth/brand-access.guard';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { KayoActionsService } from './kayo-actions.service';

/**
 * Runs a change Kayo proposed, only after the user presses Confirm. Same
 * guards as every other mutation plus a same-origin check, so a page on
 * another site cannot press the button for the user.
 */
@UseGuards(JwtAuthGuard, BrandAccessGuard, SameOriginJsonGuard)
@Controller('brands/:brandId/kayo/proposals')
export class KayoActionsController {
  constructor(private readonly actions: KayoActionsService) {}

  @Post(':id/confirm')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  confirm(@Param('brandId') brandId: string, @Param('id') id: string, @Req() req: any, @Body() body: { confirmNotPublished?: boolean }) {
    return this.actions.confirm(req.user.id, brandId, req.memberRole ?? null, id, body?.confirmNotPublished === true);
  }

  @Post(':id/dismiss')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  dismiss(@Param('brandId') brandId: string, @Param('id') id: string, @Req() req: any) {
    return this.actions.dismiss(req.user.id, brandId, id);
  }
}
