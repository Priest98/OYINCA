import { Body, Controller, Delete, Get, Headers, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { PartnerService, type SubmitDto } from './partner.service';
import { PartnerTokenGuard, RequireScope } from './partner-token.guard';

/** Partner-facing API. There is deliberately no publish route: partners can only submit into the approval queue. */
@Controller('partner/v1')
@UseGuards(PartnerTokenGuard)
export class PartnerController {
  constructor(private readonly partner: PartnerService) {}

  @Get('accounts')
  @RequireScope('accounts:read')
  accounts(@Req() req: any) {
    return this.partner.listAccounts(req.partner.userId);
  }

  @Post('approval-queue/submissions')
  @RequireScope('submissions:create')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  submit(@Req() req: any, @Headers('idempotency-key') key: string, @Body() body: SubmitDto) {
    return this.partner.submit(req.partner, key, body);
  }

  /** Where a submitted post stands (awaiting approval, scheduled, published...). Read-only; this app's submissions only. */
  @Get('submissions/:postId')
  @RequireScope('submissions:create')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  submission(@Req() req: any, @Param('postId') postId: string) {
    return this.partner.getSubmission(req.partner, postId);
  }
}

/** Signed-in users manage their own partner tokens. */
@Controller('integrations/partner-tokens')
@UseGuards(JwtAuthGuard)
export class PartnerTokenController {
  constructor(private readonly partner: PartnerService) {}

  @Post()
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  issue(@Req() req: any, @Body() body: { label?: string; scopes?: string[]; ttlDays?: number }) {
    // Keys a person makes for themselves (n8n, scripts, MCP) are always "personal": they cannot pose as a registered app.
    return this.partner.issueToken(req.user.id, { label: String(body?.label ?? '').trim() || 'API key', scopes: body?.scopes, ttlDays: body?.ttlDays, partner: 'personal' });
  }

  @Get()
  list(@Req() req: any) {
    return this.partner.listTokens(req.user.id);
  }

  @Delete(':id')
  revoke(@Req() req: any, @Param('id') id: string) {
    return this.partner.revokeToken(req.user.id, id);
  }
}

/** "Connect" consent flow: the signed-in user previews and approves a registered partner app. */
@Controller('integrations/partner-connect')
@UseGuards(JwtAuthGuard)
export class PartnerConnectController {
  constructor(private readonly partner: PartnerService) {}

  @Get('preview')
  preview(@Query('partner') partner: string, @Query('redirectUri') redirectUri: string) {
    return this.partner.connectPreview(String(partner ?? ''), String(redirectUri ?? ''));
  }

  @Post('approve')
  @UseGuards(SameOriginJsonGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  approve(@Req() req: any, @Body() body: { partner: string; redirectUri: string; state: string; codeChallenge: string }) {
    return this.partner.connectApprove(req.user.id, {
      partner: String(body?.partner ?? ''), redirectUri: String(body?.redirectUri ?? ''),
      state: String(body?.state ?? ''), codeChallenge: String(body?.codeChallenge ?? ''),
    });
  }
}

/** Public, server-to-server: swaps a one-time code (plus PKCE verifier) for a partner token. */
@Controller('partner/v1/token')
export class PartnerTokenExchangeController {
  constructor(private readonly partner: PartnerService) {}

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  exchange(@Body() body: { code?: string; codeVerifier?: string; redirectUri?: string }) {
    return this.partner.exchangeCode({ code: body?.code, codeVerifier: body?.codeVerifier, redirectUri: body?.redirectUri });
  }
}
