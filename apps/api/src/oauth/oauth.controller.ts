import { Controller, Get, Post, Delete, Patch, Query, Body, Param, Req, Res, HttpStatus, UseGuards, ForbiddenException, NotFoundException, Logger, ServiceUnavailableException, BadRequestException } from '@nestjs/common';
import { isGoogleDriveEnabled, GOOGLE_DRIVE_PAUSED_MESSAGE } from '../engine/google-drive-flag';
import { OAuthService, TikTokLinkNeedsSessionError, UserFacingOAuthError } from './oauth.service';
import { roleCan, type BrandPermission } from '../auth/permissions';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { getAppUrl } from '../common/app-url.util';
import { UpdateGoogleFolderDto, RefreshAccountDto, RenameAccountDto, FinishTikTokLinkDto } from './dto';
import { AUTH_COOKIE_NAME, OAUTH_NONCE_COOKIE_NAME, parseCookieHeader } from '../common/cookies.util';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { Throttle } from '@nestjs/throttler';
import { AppHandoffService, APP_CHALLENGE_COOKIE_NAME, appCallbackUrl, isValidAppChallenge } from './app-handoff.service';

@Controller('oauth')
export class OAuthController {
  private readonly logger = new Logger(OAuthController.name);

  constructor(
    private readonly oauthService: OAuthService,
    private readonly prisma: PrismaService,
    private readonly appHandoff: AppHandoffService,
  ) {}

  private get appUrl(): string {
    return getAppUrl();
  }

  /**
   * Security-audit fix: every endpoint below this point used to accept a
   * client-supplied `brandId` (query param or request body) with either no
   * guard at all, or a guard that only proved *someone* was logged in --
   * never that they belonged to the brand they were naming. That let any
   * caller (unauthenticated, for google/connect, google/folders,
   * google/select-folder, google/disconnect, instagram/connect,
   * tiktok/connect) read or rewrite another organization's Google Drive
   * source, or -- most severely -- kick off a real Instagram/TikTok OAuth
   * consent flow that would attach *their own* social account to *another
   * brand's* AutoPilot pipeline. Every handler below now runs behind
   * JwtAuthGuard and re-verifies brand membership here, the same DB check
   * BrandAccessGuard uses elsewhere in the app (never trust the claim,
   * always re-check against real organization membership).
   */
  /**
   * The three /connect handlers below (google, instagram, tiktok) all
   * catch every error the same way -- deliberately, per the security-audit
   * comment on getGoogleConnect: a raw err.message could be a stack
   * fragment, a Prisma error, or other internal detail that shouldn't
   * reach the browser. But that blanket rule was also swallowing
   * assertBrandAccess's own ForbiddenException, which is itself already a
   * safe, deliberately-written, user-facing string ("You do not have
   * access to this brand") -- flattening it to a generic "Failed to
   * start ... connection" made a real, actionable, non-sensitive error
   * (typically: a stale selected-client id left over from a previous
   * account on the same browser -- see setSession/logout in lib/api.ts)
   * indistinguishable from an actual TikTok/Instagram/Google outage. Only
   * ForbiddenException gets its message passed through; anything else
   * still falls back to the generic per-platform message.
   */
  private connectErrorMessage(err: any, fallback: string): string {
    return err instanceof ForbiddenException ? (err.message || fallback) : fallback;
  }

  private async assertBrandAccess(userId: string, brandId: string, permission: BrandPermission = 'view'): Promise<void> {
    const brand = await this.prisma.brand.findFirst({
      where: { id: brandId, organization: { members: { some: { userId } } } },
      select: { id: true, organization: { select: { members: { where: { userId }, select: { role: true }, take: 1 } } } },
    });
    if (!brand) {
      throw new ForbiddenException('You do not have access to this brand.');
    }
    if (!roleCan(brand.organization?.members?.[0]?.role, permission)) {
      throw new ForbiddenException('Your role does not allow this action.');
    }
  }

  /** Same check, but starting from a SocialAccount id (for the refresh endpoints). */
  private async assertAccountAccess(userId: string, accountId: string, permission: BrandPermission = 'view'): Promise<string> {
    const account = await this.prisma.socialAccount.findUnique({
      where: { id: accountId },
      select: { brandId: true },
    });
    if (!account) {
      throw new NotFoundException('Account not found.');
    }
    await this.assertBrandAccess(userId, account.brandId, permission);
    return account.brandId;
  }

  // ─────────────────────────────────────────────────────────────
  // GOOGLE DRIVE ENDPOINTS
  // ─────────────────────────────────────────────────────────────

  // A full browser navigation (window.location.href=...), not a fetch(),
  // so it can't carry an Authorization header -- authenticates via the
  // same `?token=` query-param fallback JwtStrategy already supports for
  // the SSE stream (EventSource has the identical constraint).
  /** Issues the browser-bound nonce for an Instagram/Google/TikTok round trip. */
  private issueOAuthNonce(res: any): string {
    const nonce = this.oauthService.createOAuthNonce();
    res.cookie(OAUTH_NONCE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      // Lax is sent on the provider's top-level GET redirect back to us.
      sameSite: 'lax',
      path: '/api/oauth',
      maxAge: 15 * 60 * 1000,
    });
    return nonce;
  }

  /** Marks a system-browser OAuth round trip as started by the native app (see AppHandoffService). */
  private setAppChallenge(res: any, challenge: string | null): void {
    if (challenge && isValidAppChallenge(challenge)) {
      res.cookie(APP_CHALLENGE_COOKIE_NAME, challenge, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/oauth', maxAge: 15 * 60 * 1000 });
    } else {
      res.clearCookie(APP_CHALLENGE_COOKIE_NAME, { path: '/api/oauth' });
    }
  }

  /** Reads and clears the app challenge; null for an ordinary web round trip. */
  private consumeAppChallenge(req: any, res: any): string | null {
    const value = parseCookieHeader(req?.headers?.cookie)[APP_CHALLENGE_COOKIE_NAME] || '';
    if (value) res.clearCookie(APP_CHALLENGE_COOKIE_NAME, { path: '/api/oauth' });
    return isValidAppChallenge(value) ? value : null;
  }

  /** Reads and clears the nonce; an absent cookie yields '' so verification fails closed. */
  private consumeOAuthNonce(req: any, res: any): string {
    const nonce = parseCookieHeader(req?.headers?.cookie)[OAUTH_NONCE_COOKIE_NAME] || '';
    res.clearCookie(OAUTH_NONCE_COOKIE_NAME, { path: '/api/oauth' });
    return nonce;
  }

  @UseGuards(JwtAuthGuard)
  @Get('google/connect')
  async getGoogleConnect(@Req() req: any, @Query('brandId') brandId: string, @Res() res: any) {
    if (!isGoogleDriveEnabled()) return res.redirect(`${this.appUrl}/dashboard/media`);
    try {
      const targetBrand = brandId || req.user.brandId;
      await this.assertBrandAccess(req.user.id, targetBrand, 'manage');
      const authUrl = this.oauthService.getGoogleAuthUrl(targetBrand, this.issueOAuthNonce(res));
      return res.redirect(authUrl);
    } catch (err: any) {
      // Security audit fix (4.5): err.message used to be reflected straight
      // into the redirect URL -- could leak internal detail (stack context,
      // Prisma error text, etc.) to the browser. Log it server-side, show a
      // generic message to the user.
      this.logger.error(`Google Drive connect failed: ${err?.message || err}`);
      return res.redirect(
        `${this.appUrl}/dashboard/media?error=${encodeURIComponent(this.connectErrorMessage(err, 'Failed to start Google Drive connection. Please try again.'))}`,
      );
    }
  }

  @Get('google/callback')
  async handleGoogleCallback(
    @Req() req: any,
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Res() res: any,
  ) {
    if (!isGoogleDriveEnabled()) return res.redirect(`${this.appUrl}/dashboard/media`);
    if (error) {
      return res.redirect(
        `${this.appUrl}/dashboard/media?error=${encodeURIComponent(`Google OAuth denied: ${error}`)}`,
      );
    }

    if (!code) {
      return res.redirect(
        `${this.appUrl}/dashboard/media?error=${encodeURIComponent('No authorization code received from Google.')}`,
      );
    }

    try {
      const result = await this.oauthService.handleGoogleCallback(code, state, this.consumeOAuthNonce(req, res));
      return res.redirect(
        `${this.appUrl}/dashboard/media?success=true&platform=Google%20Drive&account=${encodeURIComponent(result.accountEmail)}`,
      );
    } catch (err: any) {
      this.logger.error(`Google Drive callback failed: ${err?.message || err}`);
      return res.redirect(
        `${this.appUrl}/dashboard/media?error=${encodeURIComponent('We could not connect your Google Drive account. Please try again.')}`,
      );
    }
  }

  @UseGuards(JwtAuthGuard)
  @Get('google/folders')
  async getGoogleFolders(@Req() req: any, @Query('brandId') brandId: string) {
    if (!isGoogleDriveEnabled()) throw new ServiceUnavailableException(GOOGLE_DRIVE_PAUSED_MESSAGE);
    const targetBrand = brandId || req.user.brandId;
    await this.assertBrandAccess(req.user.id, targetBrand);
    return this.oauthService.getGoogleFolders(targetBrand);
  }

  @UseGuards(JwtAuthGuard)
  @Post('google/select-folder')
  async updateGoogleFolder(@Req() req: any, @Body() body: UpdateGoogleFolderDto) {
    if (!isGoogleDriveEnabled()) throw new ServiceUnavailableException(GOOGLE_DRIVE_PAUSED_MESSAGE);
    const targetBrand = body.brandId || req.user.brandId;
    await this.assertBrandAccess(req.user.id, targetBrand, 'manage');
    return this.oauthService.updateGoogleFolder(targetBrand, body.folderId, body.folderName);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('google/disconnect')
  async disconnectGoogleDrive(@Req() req: any, @Query('brandId') brandId: string) {
    const targetBrand = brandId || req.user.brandId;
    await this.assertBrandAccess(req.user.id, targetBrand, 'manage');
    return this.oauthService.disconnectGoogleDrive(targetBrand);
  }

  // ─────────────────────────────────────────────────────────────
  // INSTAGRAM / META ENDPOINTS
  // ─────────────────────────────────────────────────────────────

  // See getGoogleConnect's doc comment: full navigation, authenticated via
  // the `?token=` fallback, brand membership re-verified server-side.
  @UseGuards(JwtAuthGuard)
  @Get('instagram/connect')
  async getInstagramConnect(@Req() req: any, @Query('brandId') brandId: string, @Res() res: any) {
    try {
      const targetBrand = brandId || req.user.brandId;
      await this.assertBrandAccess(req.user.id, targetBrand, 'manage');
      const authUrl = this.oauthService.getInstagramAuthUrl(targetBrand, this.issueOAuthNonce(res));
      return res.redirect(authUrl);
    } catch (err: any) {
      this.logger.error(`Instagram connect failed: ${err?.message || err}`);
      return res.redirect(
        `${this.appUrl}/dashboard/integrations?error=${encodeURIComponent(this.connectErrorMessage(err, 'Failed to start Instagram connection. Please try again.'))}`,
      );
    }
  }

  @Get('instagram/callback')
  async handleInstagramCallback(
    @Req() req: any,
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Query('error_description') errorDescription: string,
    @Res() res: any,
  ) {
    if (error) {
      return res.redirect(
        `${this.appUrl}/dashboard/integrations?error=${encodeURIComponent(errorDescription || error)}`,
      );
    }

    if (!code) {
      return res.redirect(
        `${this.appUrl}/dashboard/integrations?error=${encodeURIComponent('No authorization code received from Instagram.')}`,
      );
    }

    try {
      const result = await this.oauthService.handleInstagramCallback(code, state, this.consumeOAuthNonce(req, res));
      return res.redirect(
        `${this.appUrl}/dashboard/integrations?success=true&platform=Instagram&account=${encodeURIComponent(result.handle)}`,
      );
    } catch (err: any) {
      this.logger.error(`Instagram callback failed: ${err?.message || err}`);
      return res.redirect(
        `${this.appUrl}/dashboard/integrations?error=${encodeURIComponent('We could not connect your Instagram account. Please try again.')}`,
      );
    }
  }

  @UseGuards(JwtAuthGuard)
  @Post('instagram/refresh')
  async refreshInstagram(@Req() req: any, @Body() body: RefreshAccountDto) {
    await this.assertAccountAccess(req.user.id, body.accountId, 'manage');
    return this.oauthService.refreshInstagramToken(body.accountId);
  }

  // ─────────────────────────────────────────────────────────────
  // TIKTOK ENDPOINTS
  // ─────────────────────────────────────────────────────────────

  @Get('tiktok/login')
  async getTikTokLogin(@Query('app') app: string, @Res() res: any) {
    try {
      // `app` is the native app's PKCE challenge; this page is then open in the phone's browser.
      this.setAppChallenge(res, isValidAppChallenge(app) ? app : null);
      const { url } = await this.oauthService.getTikTokAuthUrl({ intent: 'LOGIN', nonce: this.issueOAuthNonce(res) });
      this.logger.log(JSON.stringify({ event: 'tiktok_auth_started', provider: 'TIKTOK' }));
      return res.redirect(url);
    } catch (err: any) {
      this.logger.error(`TikTok sign-in failed: ${err?.message || err}`);
      return res.redirect(`${this.appUrl}/login?error=${encodeURIComponent('TikTok sign-in is unavailable right now. Please try again.')}`);
    }
  }

  // See getGoogleConnect's doc comment: full navigation, authenticated via
  // the `?token=` fallback, brand membership re-verified server-side.
  @UseGuards(JwtAuthGuard)
  @Get('tiktok/connect')
  async getTikTokConnect(@Req() req: any, @Query('brandId') brandId: string, @Res() res: any) {
    try {
      const targetBrand = brandId || req.user.brandId;
      await this.assertBrandAccess(req.user.id, targetBrand, 'manage');
      const { url } = await this.oauthService.getTikTokAuthUrl({ intent: 'LINK', userId: req.user.id, brandId: targetBrand, nonce: this.issueOAuthNonce(res) });
      return res.redirect(url);
    } catch (err: any) {
      this.logger.error(`TikTok connect failed: ${err?.message || err}`);
      return res.redirect(
        `${this.appUrl}/dashboard/integrations?error=${encodeURIComponent(this.connectErrorMessage(err, 'Failed to start TikTok connection. Please try again.'))}`,
      );
    }
  }

  /**
   * Native app: the signed-in WebView asks for a single-use ticket, then opens
   * `url` in the phone's browser, where the normal nonce-bound connect flow runs.
   */
  @UseGuards(JwtAuthGuard, SameOriginJsonGuard)
  @Post('app/connect-ticket')
  async createAppConnectTicket(@Req() req: any, @Body() body: { provider?: string; brandId?: string; challenge?: string }) {
    if (body?.provider !== 'tiktok' || !isValidAppChallenge(body?.challenge)) throw new ForbiddenException('This request must be sent from the Oyinca app.');
    const targetBrand = body.brandId || req.user.brandId;
    await this.assertBrandAccess(req.user.id, targetBrand, 'manage');
    const ticket = await this.appHandoff.createConnectTicket(req.user.id, targetBrand, body.challenge as string);
    return { url: `${this.appUrl}/api/oauth/tiktok/connect-app?ticket=${encodeURIComponent(ticket)}` };
  }

  /** Native app: the WebView redeems the handoff code with its verifier for the normal session cookie. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(SameOriginJsonGuard)
  @Post('app/exchange')
  async exchangeAppHandoff(@Body() body: { code?: string; verifier?: string }, @Res({ passthrough: true }) res: any) {
    const { accessToken, user, expiresAt, maxAgeMs } = await this.appHandoff.exchangeLoginHandoff(String(body?.code || ''), String(body?.verifier || ''));
    res.cookie(AUTH_COOKIE_NAME, accessToken, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: maxAgeMs });
    return { user, expiresAt };
  }

  @Get('tiktok/connect-app')
  async getTikTokConnectFromApp(@Query('ticket') ticket: string, @Res() res: any) {
    try {
      const claim = await this.appHandoff.consumeConnectTicket(ticket);
      if (!claim) return res.redirect(appCallbackUrl({ error: 'This connect link has expired. Please try again from the app.' }));
      await this.assertBrandAccess(claim.userId, claim.brandId, 'manage');
      this.setAppChallenge(res, claim.challenge);
      const { url } = await this.oauthService.getTikTokAuthUrl({ intent: 'LINK', userId: claim.userId, brandId: claim.brandId, nonce: this.issueOAuthNonce(res) });
      return res.redirect(url);
    } catch (err: any) {
      this.logger.error(`TikTok app connect failed: ${err?.message || err}`);
      return res.redirect(appCallbackUrl({ error: this.connectErrorMessage(err, 'Failed to start TikTok connection. Please try again.') }));
    }
  }

  @Get('tiktok/callback')
  async handleTikTokCallback(
    @Req() req: any,
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Query('error_description') errorDescription: string,
    @Res() res: any,
  ) {
    const nonce = this.consumeOAuthNonce(req, res);
    // Present only when the native app started this round trip in the phone's browser.
    const appChallenge = this.consumeAppChallenge(req, res);
    if (error) {
      const message = errorDescription || 'TikTok authorization was cancelled.';
      if (appChallenge) return res.redirect(appCallbackUrl({ error: message }));
      return res.redirect(
        `${this.appUrl}/login?error=${encodeURIComponent(message)}`,
      );
    }

    if (!code) {
      if (appChallenge) return res.redirect(appCallbackUrl({ error: 'No authorization code received from TikTok.' }));
      return res.redirect(
        `${this.appUrl}/dashboard/integrations?error=${encodeURIComponent('No authorization code received from TikTok.')}`,
      );
    }

    try {
      const result = await this.oauthService.handleTikTokCallback(code, state, nonce);
      if (appChallenge) {
        // The session belongs in the app's WebView, not this browser: hand it over by code + verifier.
        if (result.session?.user?.id) {
          const handoff = await this.appHandoff.createLoginHandoff(result.session.user.id, appChallenge);
          return res.redirect(appCallbackUrl({ code: handoff }));
        }
        return res.redirect(appCallbackUrl({ linked: 'TikTok', account: String(result.handle || '') }));
      }
      if (result.session) {
        res.cookie(AUTH_COOKIE_NAME, result.session.accessToken, {
          httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: result.session.maxAgeMs,
        });
        return res.redirect(`${this.appUrl}/auth/tiktok/complete?expiresAt=${encodeURIComponent(result.session.expiresAt.toISOString())}`);
      }
      return res.redirect(
        `${this.appUrl}/dashboard/integrations?success=true&platform=TikTok&account=${encodeURIComponent(result.handle)}`,
      );
    } catch (err: any) {
      if (err instanceof TikTokLinkNeedsSessionError && !appChallenge) {
        // Nothing was used yet: hand the code to the signed-in finish page.
        // Referrer-Policy keeps the query on this origin; the code is single
        // use and worthless without the client secret.
        return res.redirect(`${this.appUrl}/auth/tiktok/finish?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state || '')}`);
      }
      this.logger.error(`TikTok callback failed: ${err?.message || err}`);
      const userFacing = err instanceof UserFacingOAuthError;
      this.logger.warn(JSON.stringify({ event: 'tiktok_auth_failed', provider: 'TIKTOK', errorCode: err?.status || 'callback_failed', reason: userFacing ? err.reason : 'internal' }));
      // Only messages written for the person are shown; provider or token
      // errors stay in the logs behind the generic message.
      const message = userFacing ? err.message : 'We could not connect your TikTok account. Please try again.';
      if (appChallenge) return res.redirect(appCallbackUrl({ error: message }));
      return res.redirect(`${this.appUrl}/dashboard/integrations?error=${encodeURIComponent(message)}`);
    }
  }

  /** Finishes a TikTok connection whose callback landed in another browser (see TikTokLinkNeedsSessionError). */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard, SameOriginJsonGuard)
  @Post('tiktok/finish')
  async finishTikTokLink(@Req() req: any, @Body() body: FinishTikTokLinkDto) {
    try {
      const result = await this.oauthService.handleTikTokCallback(body.code, body.state, '', req.user.id);
      return { success: true, platform: 'TikTok', account: String(result.handle || '') };
    } catch (err: any) {
      this.logger.warn(JSON.stringify({ event: 'tiktok_auth_failed', provider: 'TIKTOK', errorCode: err?.status || 'finish_failed', reason: err instanceof UserFacingOAuthError ? err.reason : 'internal', step: 'finish' }));
      if (err instanceof UserFacingOAuthError || err instanceof TikTokLinkNeedsSessionError) throw err;
      if (err?.status === 400 && /expired|already been used/.test(String(err?.message))) throw err;
      throw new BadRequestException('We could not connect your TikTok account. Please try again.');
    }
  }

  @UseGuards(JwtAuthGuard)
  @Post('tiktok/refresh')
  async refreshTikTok(@Req() req: any, @Body() body: RefreshAccountDto) {
    await this.assertAccountAccess(req.user.id, body.accountId, 'manage');
    return this.oauthService.refreshTikTokToken(body.accountId);
  }

  // Backs the "Followers / Following / Likes / Videos" stats shown in the
  // integrations detail view (user.info.stats scope). Same
  // assertAccountAccess pattern as refreshTikTok above: the accountId alone
  // is never trusted, membership is re-verified server-side.
  @UseGuards(JwtAuthGuard)
  @Get('tiktok/:accountId/stats')
  async getTikTokStats(@Req() req: any, @Param('accountId') accountId: string) {
    const brandId = await this.assertAccountAccess(req.user.id, accountId);
    return this.oauthService.getTikTokStats(accountId, brandId);
  }

  // Backs the TikTok post settings panel in the Approval Queue. Same
  // assertAccountAccess pattern: membership is re-verified server-side.
  @UseGuards(JwtAuthGuard)
  @Get('tiktok/:accountId/creator-info')
  async getTikTokCreatorInfo(@Req() req: any, @Param('accountId') accountId: string) {
    const brandId = await this.assertAccountAccess(req.user.id, accountId);
    return this.oauthService.getTikTokCreatorInfo(accountId, brandId);
  }

  // Backs the "Recent Videos" panel in the integrations detail view
  // (video.list scope).
  @UseGuards(JwtAuthGuard)
  @Get('tiktok/:accountId/videos')
  async getTikTokVideos(
    @Req() req: any,
    @Param('accountId') accountId: string,
    @Query('cursor') cursor?: string,
  ) {
    const brandId = await this.assertAccountAccess(req.user.id, accountId);
    return this.oauthService.getTikTokVideos(accountId, brandId, cursor ? Number(cursor) : undefined);
  }

  // ─────────────────────────────────────────────────────────────
  // MULTI-ACCOUNT MANAGEMENT ENDPOINTS
  // ─────────────────────────────────────────────────────────────

  // Fixed during the V2 full-system audit: this used to be
  // `@Get('accounts')` with NO guard at all and a client-supplied
  // `?brandId=` query param (defaulting to 'primary_brand') -- anyone,
  // unauthenticated, could enumerate any brand's connected-account handles
  // and Google Drive connection status. disconnect/rename below had
  // JwtAuthGuard but zero ownership check, so any logged-in user could
  // disconnect or rename ANY OTHER organization's live Instagram/TikTok
  // connection by accountId alone -- worse than read-only leakage, this
  // could break another brand's live AutoPilot publishing. First fixed by
  // trusting only req.user.brandId (from the verified JWT), never a
  // client-supplied value.
  //
  // That first fix was over-corrected for Agency though: req.user.brandId
  // is fixed to organization.brands[0] at login (a JWT can't be reissued
  // just because the ClientSwitcher picked a different client), so an
  // Agency user could never see or manage a non-primary client's connected
  // accounts here at all -- Integrations silently only ever showed brand
  // #1. Now accepts an explicit brandId the same way the rest of the app
  // does, but -- unlike the original bug -- actually verifies it via
  // assertBrandAccess before trusting it, rather than taking it on faith.
  @UseGuards(JwtAuthGuard)
  @Get('accounts')
  async getConnectedAccounts(@Req() req: any, @Query('brandId') brandId?: string) {
    const targetBrand = brandId || req.user.brandId;
    await this.assertBrandAccess(req.user.id, targetBrand);
    return this.oauthService.getConnectedAccounts(targetBrand);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('accounts/:accountId')
  async disconnectAccount(@Req() req: any, @Param('accountId') accountId: string, @Query('brandId') brandId?: string) {
    const targetBrand = brandId || req.user.brandId;
    await this.assertBrandAccess(req.user.id, targetBrand, 'manage');
    return this.oauthService.disconnectAccount(targetBrand, accountId);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('accounts/:accountId')
  async renameAccount(
    @Req() req: any,
    @Param('accountId') accountId: string,
    @Body() body: RenameAccountDto,
  ) {
    const targetBrand = body.brandId || req.user.brandId;
    await this.assertBrandAccess(req.user.id, targetBrand, 'manage');
    return this.oauthService.renameAccount(targetBrand, accountId, body.handle);
  }
}
