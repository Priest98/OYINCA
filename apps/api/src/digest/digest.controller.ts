import { Body, Controller, Get, Headers, Post, Query, Res, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { timingSafeEqual } from 'node:crypto';
import { WeeklyDigestService, digestSecret } from './weekly-digest.service';
import { verifyUnsubscribe } from './weekly-digest';

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="font-family:Arial,sans-serif;background:#f4f1ea;color:#102a3b;display:grid;place-items:center;min-height:100vh;margin:0"><main style="max-width:420px;padding:32px;background:#fffdf8;border:1px solid #ddd7cc;border-radius:20px;margin:16px"><h1 style="font-family:Georgia,serif;font-weight:400;font-size:26px;margin:0 0 12px">${title}</h1>${body}</main></body></html>`;
const attr = (v: string) => v.replace(/[&<>"']/g, '');

@Controller()
export class DigestController {
  constructor(private readonly digest: WeeklyDigestService) {}

  private authorize(authHeader?: string) {
    const secret = process.env.CRON_SECRET;
    const expected = Buffer.from(`Bearer ${secret || ''}`);
    const provided = Buffer.from(authHeader || '');
    if (!secret || provided.length !== expected.length || !timingSafeEqual(provided, expected)) throw new UnauthorizedException('Invalid or missing cron secret.');
  }

  @SkipThrottle()
  @Get('cron/weekly-digest')
  cronGet(@Headers('authorization') h?: string) { this.authorize(h); return this.digest.run(); }

  @SkipThrottle()
  @Post('cron/weekly-digest')
  cronPost(@Headers('authorization') h?: string) { this.authorize(h); return this.digest.run(); }

  /** A link click only shows a button: mail scanners that open links must not unsubscribe anyone. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('digest/unsubscribe')
  confirmPage(@Query('u') u: string, @Query('t') t: string, @Res() res: any) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (!verifyUnsubscribe(String(u || ''), String(t || ''), digestSecret())) return res.status(400).send(page('This link is not valid', '<p>It may be incomplete. You can turn the summary email off from any later email.</p>'));
    return res.send(page('Stop the weekly summary?', `<p>You will no longer get the weekly Oyinca summary email.</p><form method="post" action="/api/digest/unsubscribe"><input type="hidden" name="u" value="${attr(String(u))}"><input type="hidden" name="t" value="${attr(String(t))}"><button style="background:#102a3b;color:#fff;border:0;border-radius:999px;padding:14px 24px;font-size:15px;font-weight:700;cursor:pointer">Unsubscribe</button></form>`));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('digest/unsubscribe')
  async unsubscribe(@Body() body: { u?: string; t?: string }, @Query() query: { u?: string; t?: string }, @Res() res: any) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // Mail clients' one-click POST carries the signed link in the query string.
    const u = String(body?.u || query?.u || ''), t = String(body?.t || query?.t || '');
    if (!verifyUnsubscribe(u, t, digestSecret())) return res.status(400).send(page('This link is not valid', '<p>Nothing was changed.</p>'));
    await this.digest.unsubscribe(u);
    return res.send(page('You are unsubscribed', '<p>You will not get the weekly summary email again.</p>'));
  }
}
