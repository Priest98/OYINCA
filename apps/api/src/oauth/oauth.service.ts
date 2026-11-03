import { Injectable, BadRequestException, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EncryptionService, isCredentialDecryptionError } from '../encryption/encryption.service';
import { EngineService } from '../engine/engine.service';
import { Platform, ConnectionStatus, EngineEventType, TargetStatus } from '@prisma/client';
import * as crypto from 'crypto';
import { getAppUrl } from '../common/app-url.util';
import { EntitlementsService } from '../billing/entitlements.service';
import { deriveConnectionHealth, withRefreshExpiry } from './connection-health';
import { AuthService } from '../auth/auth.service';
import { deriveTikTokCapabilities } from './tiktok-capabilities';
import { getTikTokProductionStatus, isTikTokDirectPostEnabled } from './tiktok-production-status';
import { PublishingService } from '../queue/publishing.service';
import { isTikTokContentAudited } from './tiktok-post-settings';
import { timedFetch } from '../common/timed-fetch.util';

const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;

/**
 * A connection failure whose message was written for the person connecting
 * and is safe to show in the browser. Every other callback error (provider
 * responses, token-exchange text) stays server-side behind a generic message.
 */
export class UserFacingOAuthError extends BadRequestException {
  constructor(message: string, readonly reason: 'account_owned_elsewhere' | 'plan_limit' | 'workspace_unresolved' | 'invalid_request' | 'signups_paused' | 'account_suspended') {
    super(message);
    this.name = 'UserFacingOAuthError';
  }
}

/**
 * A TikTok *connection* callback arrived in a browser that didn't start it
 * (typically: TikTok's own app finished the consent and opened the callback
 * in another browser or its in-app view). Nothing has been consumed or
 * exchanged. The controller sends the browser to /auth/tiktok/finish, where
 * the person finishes signed in as the account that started the request.
 */
export class TikTokLinkNeedsSessionError extends BadRequestException {
  constructor() {
    super('Finish connecting TikTok while signed in to Oyinca.');
    this.name = 'TikTokLinkNeedsSessionError';
  }
}

@Injectable()
export class OAuthService {
  private readonly logger = new Logger(OAuthService.name);

  private readonly processedCodes = new Set<string>();

  constructor(
    private prisma: PrismaService,
    private encryption: EncryptionService,
    private engineService: EngineService,
    private entitlementsService: EntitlementsService,
    private authService: AuthService,
    private publishingService: PublishingService,
  ) {}

  /**
   * Only blocks brand-new connections -- reconnecting/refreshing a token
   * for a platform account that's already linked to this brand must always
   * be allowed, since that isn't adding a new account against the limit.
   */
  private async assertCanConnectNewAccount(brandId: string, platform: Platform, platformAccountId: string) {
    const existing = await this.prisma.socialAccount.findUnique({
      where: { platform_platformAccountId: { platform, platformAccountId } },
    });
    if (existing) return; // reconnect/refresh, not a new account

    const result = await this.entitlementsService.canPerformAction(brandId, 'connect_social_account');
    if (!result.allowed) {
      throw new UserFacingOAuthError(result.reason || 'Your plan does not allow connecting another account.', 'plan_limit');
    }
  }

  // ─────────────────────────────────────────────────────────────
  // HELPERS
  // ─────────────────────────────────────────────────────────────

  /** Build an opaque CSRF state token that binds brandId + timestamp */
  /** Fresh random nonce for an OAuth round trip; the caller stores it in an httpOnly cookie. */
  createOAuthNonce(): string {
    return crypto.randomBytes(24).toString('base64url');
  }

  private hashNonce(nonce: string): string {
    return crypto.createHash('sha256').update(nonce).digest('hex');
  }

  private buildState(brandId: string, nonce?: string): string {
    const payload = JSON.stringify({ brandId, ts: Date.now(), ...(nonce ? { n: this.hashNonce(nonce) } : {}) });
    const signature = crypto.createHmac('sha256', process.env.JWT_SECRET as string)
      .update(payload)
      .digest('hex');
    return Buffer.from(JSON.stringify({ payload, signature })).toString('base64url');
  }

  /**
   * Parse and verify the CSRF-protecting OAuth state token built by
   * buildState(). This is the ONLY thing standing between an OAuth callback
   * (google/instagram/tiktok callback, all unauthenticated by necessity --
   * the provider's browser redirect can't carry our app's auth) and letting
   * an attacker choose which brandId a freshly-connected social account
   * gets attached to.
   *
   * SECURITY FIX: the previous version caught ANY failure while verifying
   * the signed envelope -- including an explicit "Invalid OAuth state
   * signature" throw for a signature MISMATCH -- and silently fell back to
   * `JSON.parse(stateStr)` on the raw, unverified string. Since an OAuth
   * "connect" is a public, browser-constructible URL (an attacker never
   * needs to call this app's own /connect endpoint; they can build
   * `https://api.instagram.com/oauth/authorize?client_id=<our public
   * client_id>&redirect_uri=<our public callback>&state=<anything>` and
   * complete consent with THEIR OWN account), an attacker could set
   * `state={"brandId":"<victim-brand-id>"}` as plain, unsigned JSON. That
   * string fails the base64url+signature path (falls into the catch) and
   * is then accepted verbatim by the "legacy" fallback -- attaching the
   * attacker's own Instagram/TikTok account, or Google Drive as a content
   * source, to a brand they have no membership in. This is a live
   * cross-tenant account-takeover vector, not a theoretical one -- caught
   * during a full security audit.
   *
   * Fix: verify-or-reject, no unsigned fallback. A missing/malformed/
   * mismatched signature now always throws BadRequestException.
   */
  private parseState(stateStr: string, nonce?: string): { brandId: string } {
    let decoded: string;
    try {
      decoded = Buffer.from(stateStr, 'base64url').toString('utf8');
    } catch {
      throw new BadRequestException('Invalid OAuth state. CSRF verification failed.');
    }

    let parsed: any;
    try {
      parsed = JSON.parse(decoded);
    } catch {
      throw new BadRequestException('Invalid OAuth state. CSRF verification failed.');
    }

    if (!parsed || typeof parsed.payload !== 'string' || typeof parsed.signature !== 'string') {
      throw new BadRequestException('Invalid OAuth state. CSRF verification failed.');
    }

    const expectedSignature = crypto
      .createHmac('sha256', process.env.JWT_SECRET as string)
      .update(parsed.payload)
      .digest('hex');

    const provided = Buffer.from(parsed.signature, 'hex');
    const expected = Buffer.from(expectedSignature, 'hex');
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      throw new BadRequestException('Invalid OAuth state signature. CSRF verification failed.');
    }

    const parsedPayload = JSON.parse(parsed.payload);
    if (!parsedPayload.brandId || typeof parsedPayload.brandId !== 'string') {
      throw new BadRequestException('Invalid OAuth state. CSRF verification failed.');
    }
    // Bind the callback to the browser that started the flow. Without this a
    // signed state could be replayed into a victim's browser so that the
    // victim's social account is connected to the attacker's workspace.
    if (typeof parsedPayload.n === 'string') {
      const expectedNonce = Buffer.from(parsedPayload.n, 'hex');
      const providedNonce = Buffer.from(nonce ? this.hashNonce(nonce) : '', 'hex');
      if (expectedNonce.length !== providedNonce.length || !crypto.timingSafeEqual(expectedNonce, providedNonce)) {
        throw new BadRequestException('This connection started in another browser. Start again here.');
      }
    } else if (nonce !== undefined) {
      throw new BadRequestException('Invalid OAuth state. CSRF verification failed.');
    }
    // A signed state is only meant to survive one consent round trip.
    const issuedAt = Number(parsedPayload.ts);
    if (!Number.isFinite(issuedAt) || Date.now() - issuedAt > OAUTH_STATE_TTL_MS || issuedAt - Date.now() > 60_000) {
      throw new BadRequestException('This connection link expired. Start again.');
    }
    return { brandId: parsedPayload.brandId };
  }

  /** Ensure a brand exists; create one if not */
  private async ensureBrand(brandId: string): Promise<string> {
    // The brand id comes from a signed state issued after a membership check.
    // If the brand has since been deleted, refuse: the previous fallback
    // created a "Default Brand" in whichever organization happened to be
    // first in the table, attaching this user's credentials to another tenant.
    const brand = await this.prisma.brand.findUnique({ where: { id: brandId }, select: { id: true } });
    if (!brand) {
      throw new BadRequestException('This workspace no longer exists. Open Oyinca and start the connection again.');
    }
    return brand.id;
  }

  // ─────────────────────────────────────────────────────────────
  // GOOGLE DRIVE OAUTH
  // ─────────────────────────────────────────────────────────────

  getGoogleAuthUrl(brandId: string, nonce?: string): string {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      throw new BadRequestException(
        'Google OAuth is not configured. Please add GOOGLE_CLIENT_ID to your environment variables in the Vercel dashboard.',
      );
    }

    const redirectUri = encodeURIComponent(`${getAppUrl()}/api/oauth/google/callback`);
    // drive.file, not drive.readonly: Google classifies drive.readonly as a
    // "restricted" scope (same tier as full Gmail access), which requires an
    // annual CASA security assessment -- a paid third-party audit -- on top
    // of standard OAuth verification. drive.file is non-restricted and only
    // grants access to files/folders the user explicitly opens through a
    // Google-provided picker UI, which is exactly the "let me choose one
    // folder to sync" flow this feature needs (see
    // apps/web/src/lib/googleDrivePicker.ts for the picker itself, and
    // GoogleDriveService.listNewFilesInFolder for why this doesn't change
    // anything about how files are listed/downloaded once a folder is
    // picked -- drive.file access extends to a picked folder's contents).
    const scope = encodeURIComponent(
      'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
    );
    const state = encodeURIComponent(this.buildState(brandId, nonce));

    return (
      `https://accounts.google.com/o/oauth2/v2/auth` +
      `?client_id=${clientId}` +
      `&redirect_uri=${redirectUri}` +
      `&response_type=code` +
      `&scope=${scope}` +
      `&access_type=offline` +
      `&prompt=consent` +
      `&state=${state}`
    );
  }

  async handleGoogleCallback(code: string, stateStr: string, nonce?: string) {
    const { brandId: rawBrandId } = this.parseState(stateStr, nonce ?? '');
    const brandId = await this.ensureBrand(rawBrandId);

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const redirectUri = `${getAppUrl()}/api/oauth/google/callback`;

    if (!clientId || !clientSecret) {
      throw new BadRequestException('Google OAuth credentials are not configured.');
    }

    // Step 1: Exchange code for tokens
    const tokenRes = await timedFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      const err = await tokenRes.text();
      this.logger.error(`Google token exchange failed: ${err}`);
      throw new BadRequestException('Google Drive didn’t connect. Try again.');
    }

    const tokens = await tokenRes.json();
    const accessToken: string = tokens.access_token;
    const refreshToken: string = tokens.refresh_token || '';

    // Step 2: Get user info
    const userRes = await timedFetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    let accountEmail = 'unknown@gmail.com';
    if (userRes.ok) {
      const userInfo = await userRes.json();
      accountEmail = userInfo.email || accountEmail;
    }

    // Step 3: Encrypt tokens and persist
    const encryptedAccess = this.encryption.encrypt(accessToken);
    const encryptedRefresh = refreshToken ? this.encryption.encrypt(refreshToken) : null;

    await this.prisma.amaiEngineConfig.upsert({
      where: { brandId },
      update: {
        googleRefreshToken: encryptedRefresh || encryptedAccess,
      },
      create: {
        brandId,
        googleRefreshToken: encryptedRefresh || encryptedAccess,
        driveFolderId: 'root',
      },
    });

    this.logger.log(`Google Drive connected for brand ${brandId}, email: ${accountEmail}`);
    await this.engineService.logEvent(brandId, EngineEventType.ACCOUNT_CONNECTED, { message: `Google Drive connected (${accountEmail}).` });

    return { success: true, platform: 'Google Drive', accountEmail, brandId };
  }

  async getGoogleFolders(brandId: string) {
    const config = await this.prisma.amaiEngineConfig.findUnique({ where: { brandId } });
    if (!config) return [];

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

    if (!clientId || !clientSecret || !config.googleRefreshToken) {
      return [
        { id: 'root', name: '📁 My Drive (root)', isSelected: true },
      ];
    }

    try {
      // Refresh the access token
      const refreshToken = this.encryption.decrypt(config.googleRefreshToken);
      const refreshRes = await timedFetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }),
      });

      if (!refreshRes.ok) {
        return [{ id: config.driveFolderId || 'root', name: '📁 My Drive', isSelected: true }];
      }

      const { access_token } = await refreshRes.json();

      // Fetch folders from Drive
      const foldersRes = await timedFetch(
        `https://www.googleapis.com/drive/v3/files?q=mimeType%3D'application%2Fvnd.google-apps.folder'+and+trashed%3Dfalse&fields=files(id,name)&pageSize=20`,
        { headers: { Authorization: `Bearer ${access_token}` } },
      );

      if (foldersRes.ok) {
        const { files } = await foldersRes.json();
        return (files || []).map((f: any) => ({
          id: f.id,
          name: `📁 ${f.name}`,
          isSelected: f.id === config.driveFolderId,
        }));
      }
    } catch (e) {
      this.logger.error('Error fetching Google Drive folders:', e);
    }

    return [{ id: config.driveFolderId || 'root', name: '📁 My Drive', isSelected: true }];
  }

  async updateGoogleFolder(brandId: string, folderId: string, folderName?: string) {
    await this.prisma.amaiEngineConfig.upsert({
      where: { brandId },
      update: { driveFolderId: folderId },
      create: {
        brandId,
        googleRefreshToken: this.encryption.encrypt('pending_reconnect'),
        driveFolderId: folderId,
      },
    });
    return { success: true, folderId, folderName: folderName || folderId };
  }

  // ─────────────────────────────────────────────────────────────
  // INSTAGRAM / META OAUTH
  // ─────────────────────────────────────────────────────────────

  private getInstagramRedirectUri(): string {
    return `${getAppUrl()}/api/oauth/instagram/callback`;
  }

  getInstagramAuthUrl(brandId: string, nonce?: string): string {
    const instagramAppId = process.env.INSTAGRAM_CLIENT_ID;
    const metaAppId = process.env.META_APP_ID;
    const clientId = instagramAppId || metaAppId;

    if (!clientId) {
      throw new BadRequestException(
        'Instagram OAuth is not configured. Please add INSTAGRAM_CLIENT_ID or META_APP_ID to your environment variables in Vercel.',
      );
    }

    const redirectUri = this.getInstagramRedirectUri();
    const state = this.buildState(brandId, nonce);

    // If using Instagram Business Login (Instagram App ID)
    if (instagramAppId) {
      const params = new URLSearchParams({
        client_id: instagramAppId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'instagram_business_basic,instagram_business_content_publish',
        state: state,
      });
      return `https://api.instagram.com/oauth/authorize?${params.toString()}`;
    }

    // Fallback to Facebook Login for Business dialog
    const params = new URLSearchParams({
      client_id: metaAppId!,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement',
      state: state,
    });
    return `https://www.facebook.com/v19.0/dialog/oauth?${params.toString()}`;
  }

  async handleInstagramCallback(code: string, stateStr: string, nonce?: string) {
    // Strip trailing #_ or # fragment appended by Instagram OAuth redirect
    const cleanCode = code ? code.split('#')[0].trim() : '';
    const redirectUri = this.getInstagramRedirectUri();

    // Security audit fix: this used to log the raw OAuth authorization code
    // in full. It's short-lived and single-use, but it's still a live
    // credential for the few seconds before exchange -- logging only its
    // length (not the value) is enough to debug "code missing/malformed"
    // issues without putting a usable secret in the log stream.
    this.logger.log(`[Instagram Callback] code present: ${!!code} (len ${code?.length ?? 0}) | clean code present: ${!!cleanCode} (len ${cleanCode.length}) | redirect URI: ${redirectUri}`);
    
    if (cleanCode && this.processedCodes.has(cleanCode)) {
      this.logger.warn(`[Instagram Callback] Duplicate code submission ignored: ${cleanCode.substring(0, 10)}...`);
      return { success: true, platform: 'Instagram', handle: '@instagram_user', platformAccountId: 'ig_cached' };
    }
    if (cleanCode) {
      this.processedCodes.add(cleanCode);
      setTimeout(() => this.processedCodes.delete(cleanCode), 5 * 60 * 1000);
    }

    const { brandId: rawBrandId } = this.parseState(stateStr, nonce ?? '');
    const brandId = await this.ensureBrand(rawBrandId);

    const instagramAppId = process.env.INSTAGRAM_CLIENT_ID;
    const instagramAppSecret = process.env.INSTAGRAM_CLIENT_SECRET;
    const metaAppId = process.env.META_APP_ID;
    const metaAppSecret = process.env.META_APP_SECRET;

    const clientId = instagramAppId || metaAppId;
    const clientSecret = instagramAppSecret || metaAppSecret;

    if (!clientId || !clientSecret) {
      throw new BadRequestException('Instagram OAuth credentials are not configured.');
    }

    let finalToken = '';
    let expiresAt: Date | null = null;
    let handle = `@instagram_user`;
    let platformAccountId = `ig_${Date.now()}`;
    let accountType = 'BUSINESS';

    // Mode A: Instagram Business Login (using api.instagram.com)
    if (instagramAppId) {
      const activeSecret = instagramAppSecret || metaAppSecret;

      // Security audit fix: this used to log the first 4 characters of the
      // live app secret. Even a partial prefix narrows brute-force/lookup
      // space and has no legitimate debugging use that a boolean presence
      // check doesn't already cover.
      this.logger.log(`[Instagram Token Exchange] App ID: ${instagramAppId} | Has INSTAGRAM_CLIENT_SECRET: ${!!instagramAppSecret} | Has active secret: ${!!activeSecret}`);

      const tokenRes = await timedFetch('https://api.instagram.com/oauth/access_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: instagramAppId,
          client_secret: activeSecret!,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          code: cleanCode,
        }),
      });

      if (!tokenRes.ok) {
        const errText = await tokenRes.text();
        this.logger.error(`Instagram Business token exchange failed: ${errText}`);
        throw new BadRequestException(`Instagram token exchange failed: ${errText}`);
      }

      const tokenData = await tokenRes.json();
      const shortLivedToken = tokenData.access_token || tokenData.user_id;
      platformAccountId = tokenData.user_id ? String(tokenData.user_id) : platformAccountId;

      // Exchange short-lived token for long-lived Instagram token (60 days)
      const longLivedRes = await timedFetch(
        `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${activeSecret}&access_token=${shortLivedToken}`,
      );

      if (longLivedRes.ok) {
        const ll = await longLivedRes.json();
        finalToken = ll.access_token || shortLivedToken;
        if (ll.expires_in) {
          expiresAt = new Date(Date.now() + ll.expires_in * 1000);
        }
      } else {
        finalToken = shortLivedToken;
      }

      // Fetch user profile from Graph Instagram
      const meRes = await timedFetch(`https://graph.instagram.com/me?fields=id,username,account_type&access_token=${finalToken}`);
      if (meRes.ok) {
        const me = await meRes.json();
        platformAccountId = me.id || platformAccountId;
        handle = `@${me.username || 'instagram_user'}`;
        accountType = me.account_type || 'BUSINESS';
      }
    } else {
      // Mode B: Facebook Login for Business (using graph.facebook.com)
      const tokenRes = await timedFetch('https://graph.facebook.com/v19.0/oauth/access_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: metaAppId!,
          client_secret: metaAppSecret!,
          redirect_uri: redirectUri,
          code,
        }),
      });

      if (!tokenRes.ok) {
        const err = await tokenRes.text();
        this.logger.error(`Facebook token exchange failed: ${err}`);
        throw new BadRequestException(`Facebook token exchange failed: ${err}`);
      }

      const tokenData = await tokenRes.json();
      const shortLivedToken: string = tokenData.access_token;

      const longLivedRes = await timedFetch(
        `https://graph.facebook.com/v19.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${metaAppId}&client_secret=${metaAppSecret}&fb_exchange_token=${shortLivedToken}`,
      );

      finalToken = shortLivedToken;
      if (longLivedRes.ok) {
        const ll = await longLivedRes.json();
        finalToken = ll.access_token || shortLivedToken;
        if (ll.expires_in) {
          expiresAt = new Date(Date.now() + ll.expires_in * 1000);
        }
      }

      const pagesRes = await timedFetch(`https://graph.facebook.com/v19.0/me/accounts?access_token=${finalToken}`);
      if (pagesRes.ok) {
        const pagesData = await pagesRes.json();
        const pages = pagesData.data || [];
        if (pages.length > 0) {
          const page = pages[0];
          const igRes = await timedFetch(
            `https://graph.facebook.com/v19.0/${page.id}?fields=instagram_business_account&access_token=${finalToken}`,
          );
          if (igRes.ok) {
            const igData = await igRes.json();
            if (igData.instagram_business_account) {
              platformAccountId = igData.instagram_business_account.id;
              const igInfoRes = await timedFetch(
                `https://graph.facebook.com/v19.0/${platformAccountId}?fields=username,account_type&access_token=${finalToken}`,
              );
              if (igInfoRes.ok) {
                const igInfo = await igInfoRes.json();
                handle = `@${igInfo.username || 'instagram_user'}`;
                accountType = igInfo.account_type || 'BUSINESS';
              }
            }
          }
        }
      }
    }

    const encryptedToken = this.encryption.encrypt(finalToken);

    await this.assertCanConnectNewAccount(brandId, Platform.INSTAGRAM, platformAccountId);

    await this.prisma.socialAccount.upsert({
      where: { platform_platformAccountId: { platform: Platform.INSTAGRAM, platformAccountId } },
      update: {
        accessToken: encryptedToken,
        tokenExpiresAt: expiresAt,
        status: ConnectionStatus.CONNECTED,
        metadata: JSON.stringify({ handle, accountType, connectedAt: new Date().toISOString() }),
      },
      create: {
        brandId,
        platform: Platform.INSTAGRAM,
        platformAccountId,
        accessToken: encryptedToken,
        tokenExpiresAt: expiresAt,
        status: ConnectionStatus.CONNECTED,
        metadata: JSON.stringify({ handle, accountType, connectedAt: new Date().toISOString() }),
      },
    });

    this.logger.log(`Instagram connected: ${handle} (${platformAccountId}) for brand ${brandId}`);
    await this.engineService.logEvent(brandId, EngineEventType.ACCOUNT_CONNECTED, { message: `Instagram connected (${handle}).` });

    return { success: true, platform: 'Instagram', handle, platformAccountId, brandId };
  }

  async refreshInstagramToken(accountId: string) {
    const account = await this.prisma.socialAccount.findUnique({ where: { id: accountId } });
    if (!account) throw new NotFoundException('Account not found');

    const clientId = process.env.META_APP_ID || process.env.INSTAGRAM_CLIENT_ID;
    const clientSecret = process.env.META_APP_SECRET || process.env.INSTAGRAM_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      throw new BadRequestException('Instagram OAuth credentials are not configured.');
    }

    const decryptedToken = this.encryption.decrypt(account.accessToken);

    // Refresh Facebook long-lived token by exchanging it again
    const refreshRes = await timedFetch(
      `https://graph.facebook.com/v19.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${clientId}&client_secret=${clientSecret}&fb_exchange_token=${decryptedToken}`,
    );

    if (!refreshRes.ok) {
      throw new BadRequestException('Failed to refresh Instagram token.');
    }

    const { access_token, expires_in } = await refreshRes.json();
    const expiresAt = expires_in ? new Date(Date.now() + expires_in * 1000) : null;

    await this.prisma.socialAccount.update({
      where: { id: accountId },
      data: {
        accessToken: this.encryption.encrypt(access_token),
        tokenExpiresAt: expiresAt,
        status: ConnectionStatus.CONNECTED,
      },
    });

    return { success: true, message: 'Instagram token refreshed successfully.' };
  }

  // ─────────────────────────────────────────────────────────────
  // TIKTOK OAUTH
  // ─────────────────────────────────────────────────────────────

  private hashOAuthState(state: string): string {
    return crypto.createHash('sha256').update(state).digest('hex');
  }

  async getTikTokAuthUrl(options: { intent: 'LOGIN' | 'LINK'; userId?: string; brandId?: string; nonce: string }): Promise<{ url: string; state: string }> {
    // The nonce is the browser binding (httpOnly cookie set by the caller);
    // without it a callback URL could be completed in someone else's browser.
    if (!options.nonce) throw new BadRequestException('Missing OAuth browser binding.');
    const clientKey = process.env.TIKTOK_CLIENT_KEY;
    if (!clientKey) {
      throw new BadRequestException(
        'TikTok OAuth is not configured. Please add TIKTOK_CLIENT_KEY to your environment variables.',
      );
    }

    const redirectUri = encodeURIComponent(`${getAppUrl()}/api/oauth/tiktok/callback`);
    // TikTok scopes are comma-separated with NO spaces. user.info.stats was
    // added alongside the follower/like/video-count stats surfaced in the
    // dashboard (getTikTokStats below) -- previously requested via the
    // /user/info/ fields param without ever declaring the matching scope,
    // which is what TikTok's app-review flagged as a scope/usage mismatch.
    const requestedScopes = options.intent === 'LOGIN'
      ? ['user.info.basic']
      : ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list', 'video.publish', 'video.upload'];
    const scope = encodeURIComponent(requestedScopes.join(','));
    const state = crypto.randomBytes(32).toString('base64url');
    await this.prisma.oAuthTransaction.create({
      data: {
        stateHash: this.hashOAuthState(state), provider: 'TIKTOK', intent: options.intent,
        userId: options.userId, brandId: options.brandId, nonceHash: this.hashNonce(options.nonce),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });

    // TikTok uses https://www.tiktok.com/v2/auth/authorize/ (not open.tiktokapis.com)
    const url = (
      `https://www.tiktok.com/v2/auth/authorize/` +
      `?client_key=${clientKey}` +
      `&scope=${scope}` +
      `&response_type=code` +
      `&redirect_uri=${redirectUri}` +
      `&state=${encodeURIComponent(state)}` +
      // Connecting an account always shows TikTok's permission screen, even
      // for a creator who approved Oyinca before, so they see and re-confirm
      // every scope listed above. Sign-in keeps TikTok's default (skip when
      // already authorised) so returning users are not asked again.
      (options.intent === 'LOGIN' ? '' : `&disable_auto_auth=1`)
    );
    return { url, state };
  }

  /**
   * `sessionUserId` is set only by the signed-in finish step
   * (POST /oauth/tiktok/finish, JwtAuthGuard): for a LINK it replaces the
   * browser nonce as the binding, because it proves the person finishing is
   * the account that started the request. A LOGIN always needs the nonce.
   */
  async handleTikTokCallback(code: string, stateStr: string, nonce: string, sessionUserId: string | null = null) {
    const stateHash = this.hashOAuthState(stateStr || '');
    const transaction = await this.prisma.oAuthTransaction.findUnique({ where: { stateHash } });
    if (!transaction || transaction.provider !== 'TIKTOK' || transaction.consumedAt || transaction.expiresAt <= new Date()) {
      throw new BadRequestException('This TikTok sign-in expired. Start again.');
    }
    // Bind the callback to the browser that started the flow (same rule as
    // Google/Instagram). Otherwise a LINK authorize URL could attach a
    // victim's TikTok to an attacker's brand, and a LOGIN callback URL could
    // sign a victim's browser into the attacker's account. Checked before the
    // transaction is consumed or the code is exchanged; fails closed.
    const expectedNonce = Buffer.from(transaction.nonceHash || '', 'hex');
    const providedNonce = Buffer.from(nonce ? this.hashNonce(nonce) : '', 'hex');
    const nonceMatches = expectedNonce.length > 0 && expectedNonce.length === providedNonce.length && crypto.timingSafeEqual(expectedNonce, providedNonce);
    if (!nonceMatches) {
      if (transaction.intent === 'LINK' && transaction.userId) {
        // Another browser (TikTok's app often returns this way). Bind to the
        // signed-in account instead: only the person who started this
        // connection can finish it, so a forwarded authorize link can never
        // attach someone else's TikTok to the sender's workspace.
        if (!sessionUserId) throw new TikTokLinkNeedsSessionError();
        if (sessionUserId !== transaction.userId) {
          throw new UserFacingOAuthError('This TikTok connection was started from a different Oyinca account. Sign in to that account, or start again from this one.', 'invalid_request');
        }
        this.logger.log(JSON.stringify({ event: 'tiktok_link_bound_by_session', provider: 'TIKTOK', userId: sessionUserId }));
      } else {
        throw new UserFacingOAuthError('This TikTok request was started in a different browser. Please start again from Oyinca.', 'invalid_request');
      }
    }
    const consumed = await this.prisma.oAuthTransaction.updateMany({
      where: { id: transaction.id, consumedAt: null }, data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) throw new BadRequestException('This TikTok sign-in request has already been used.');

    const clientKey = process.env.TIKTOK_CLIENT_KEY;
    const clientSecret = process.env.TIKTOK_CLIENT_SECRET;
    const redirectUri = `${getAppUrl()}/api/oauth/tiktok/callback`;

    if (!clientKey || !clientSecret) {
      throw new BadRequestException('TikTok OAuth credentials are not configured.');
    }

    // Step 1: Exchange code for access token
    const tokenRes = await timedFetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: clientKey,
        client_secret: clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenRes.ok) {
      const err = await tokenRes.text();
      this.logger.error(`TikTok token exchange failed: ${err}`);
      throw new BadRequestException(`TikTok token exchange failed: ${err}`);
    }

    const tokenData = await tokenRes.json();
    const accessToken: string = tokenData.access_token;
    const refreshToken: string = tokenData.refresh_token || '';
    const openId: string = tokenData.open_id;
    const grantedScopes = String(tokenData.scope || 'user.info.basic').split(',').map((scope: string) => scope.trim()).filter(Boolean);
    if (!openId) throw new BadRequestException('TikTok did not return a stable account identifier.');
    const expiresIn: number = tokenData.expires_in || 86400;
    const expiresAt = new Date(Date.now() + expiresIn * 1000);

    // Step 2: Get TikTok user info -- fields now include the follower/
    // following/likes/video counts (user.info.stats scope) alongside the
    // existing profile fields, so a stats snapshot is captured at connect
    // time in addition to being refreshable on demand via getTikTokStats.
    let handle = `@tiktok_user`;
    let platformAccountId = openId;
    let displayName = 'TikTok creator';
    let avatarUrl: string | undefined;
    let unionId: string | undefined;
    let stats: {
      followerCount: number | null;
      followingCount: number | null;
      likesCount: number | null;
      videoCount: number | null;
      fetchedAt: string;
    } | null = null;

    const userRes = await timedFetch(
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,union_id,display_name,username,avatar_url,follower_count,following_count,likes_count,video_count',
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );

    if (userRes.ok) {
      const userData = await userRes.json();
      const user = userData?.data?.user;
      if (user) {
        platformAccountId = user.open_id || platformAccountId;
        unionId = user.union_id || undefined;
        displayName = user.display_name || user.username || displayName;
        avatarUrl = user.avatar_url || undefined;
        handle = `@${user.username || user.display_name || 'tiktok_user'}`;
        stats = {
          followerCount: user.follower_count ?? null,
          followingCount: user.following_count ?? null,
          likesCount: user.likes_count ?? null,
          videoCount: user.video_count ?? null,
          fetchedAt: new Date().toISOString(),
        };
      }
    }

    let user: any;
    let brandId = transaction.brandId || '';
    if (transaction.intent === 'LOGIN') {
      const resolved = await this.authService.resolveTikTokUser({ openId: platformAccountId, unionId, displayName, avatarUrl }).catch((error: any) => {
        if (String(error?.response?.code || '') === 'FEATURE_OFF_NEW_SIGNUPS') {
          throw new UserFacingOAuthError('New sign-ups are paused for now. If you already have an Oyinca account, sign in with it.', 'signups_paused');
        }
        throw error;
      });
      user = resolved.user;
      if (user.suspendedAt) throw new UserFacingOAuthError('This account is suspended. Contact support@oyinca.com.', 'account_suspended');
      if (resolved.created) this.logger.log(JSON.stringify({ event: 'oyinca_account_created_from_tiktok', provider: 'TIKTOK', userId: user.id }));
      const membership = await this.prisma.organizationMember.findFirst({
        where: { userId: user.id }, include: { organization: { include: { brands: { take: 1, orderBy: { createdAt: 'asc' } } } } },
      });
      brandId = membership?.organization.brands[0]?.id || '';
    } else {
      if (!transaction.userId || !brandId) throw new UserFacingOAuthError('This TikTok connection request is invalid or expired. Start again from Accounts.', 'invalid_request');
      const identity = await this.prisma.authIdentity.findUnique({
        where: { provider_providerAccountId: { provider: 'TIKTOK', providerAccountId: platformAccountId } },
      });
      // A TikTok account has exactly one Oyinca owner. Moving it here would
      // silently disconnect another workspace, so the person must resolve it
      // from the owning account.
      if (identity && identity.userId !== transaction.userId) {
        throw new UserFacingOAuthError(
          `TikTok ${handle} is already linked to a different Oyinca account. Sign in to that account to use it, or disconnect it there first, then connect it here.`,
          'account_owned_elsewhere',
        );
      }
      await this.prisma.authIdentity.upsert({
        where: { provider_providerAccountId: { provider: 'TIKTOK', providerAccountId: platformAccountId } },
        update: { providerUnionId: unionId, profile: { openId: platformAccountId, unionId, displayName, avatarUrl } },
        create: { userId: transaction.userId, provider: 'TIKTOK', providerAccountId: platformAccountId, providerUnionId: unionId, profile: { openId: platformAccountId, unionId, displayName, avatarUrl } },
      });
    }
    if (!brandId) throw new UserFacingOAuthError('Your Oyinca workspace could not be found. Sign in again and retry.', 'workspace_unresolved');

    const encryptedAccess = this.encryption.encrypt(accessToken);
    const encryptedRefresh = refreshToken ? this.encryption.encrypt(refreshToken) : null;

    await this.assertCanConnectNewAccount(brandId, Platform.TIKTOK, platformAccountId);

    await this.prisma.socialAccount.upsert({
      where: { platform_platformAccountId: { platform: Platform.TIKTOK, platformAccountId } },
      update: {
        accessToken: encryptedAccess,
        refreshToken: encryptedRefresh,
        tokenExpiresAt: expiresAt,
        grantedScopes,
        status: ConnectionStatus.CONNECTED,
        metadata: withRefreshExpiry(JSON.stringify({ handle, accountType: 'CREATOR', connectedAt: new Date().toISOString(), stats }), tokenData.refresh_expires_in),
      },
      create: {
        brandId,
        platform: Platform.TIKTOK,
        platformAccountId,
        accessToken: encryptedAccess,
        refreshToken: encryptedRefresh,
        tokenExpiresAt: expiresAt,
        grantedScopes,
        status: ConnectionStatus.CONNECTED,
        metadata: withRefreshExpiry(JSON.stringify({ handle, accountType: 'CREATOR', connectedAt: new Date().toISOString(), stats }), tokenData.refresh_expires_in),
      },
    });

    this.logger.log(`TikTok connected: ${handle} (${platformAccountId}) for brand ${brandId}`);
    this.logger.log(JSON.stringify({ event: transaction.intent === 'LOGIN' ? 'tiktok_auth_completed' : 'tiktok_account_linked', provider: 'TIKTOK', userId: user?.id || transaction.userId, brandId, grantedScopes }));
    await this.engineService.logEvent(brandId, EngineEventType.ACCOUNT_CONNECTED, { message: `TikTok connected (${handle}).` });

    return {
      success: true, platform: 'TikTok', handle, platformAccountId, brandId,
      intent: transaction.intent,
      capabilities: deriveTikTokCapabilities(grantedScopes),
      session: user ? await this.authService.generateAuthResponse(user, true) : undefined,
    };
  }

  async refreshTikTokToken(accountId: string) {
    const account = await this.prisma.socialAccount.findUnique({ where: { id: accountId } });
    if (!account || !account.refreshToken) throw new NotFoundException('Account or refresh token not found');

    const clientKey = process.env.TIKTOK_CLIENT_KEY;
    const clientSecret = process.env.TIKTOK_CLIENT_SECRET;
    if (!clientKey || !clientSecret) throw new BadRequestException('TikTok credentials not configured.');

    const decryptedRefresh = this.encryption.decrypt(account.refreshToken);

    const tokenRes = await timedFetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: decryptedRefresh,
      }),
    });

    if (!tokenRes.ok) {
      throw new BadRequestException('TikTok token refresh failed.');
    }

    const { access_token, refresh_token, expires_in, refresh_expires_in } = await tokenRes.json();
    const expiresAt = expires_in ? new Date(Date.now() + expires_in * 1000) : null;

    await this.prisma.socialAccount.update({
      where: { id: accountId },
      data: {
        metadata: withRefreshExpiry(account.metadata, refresh_expires_in),
        accessToken: this.encryption.encrypt(access_token),
        refreshToken: refresh_token ? this.encryption.encrypt(refresh_token) : account.refreshToken,
        tokenExpiresAt: expiresAt,
        status: ConnectionStatus.CONNECTED,
      },
    });

    return { success: true, message: 'TikTok token refreshed successfully.' };
  }

  /**
   * Fetches current follower/following/likes/video counts from TikTok's
   * /v2/user/info/ endpoint (user.info.stats scope) and persists them into
   * the account's metadata blob, so the dashboard can show real numbers
   * instead of stats only ever being captured once at connect time.
   *
   * Caller (OAuthController) has already run assertAccountAccess, so
   * brandId here is trusted -- this just re-checks the account actually
   * belongs to it, matching every other method in this class.
   */
  async getTikTokStats(accountId: string, brandId: string) {
    const account = await this.prisma.socialAccount.findUnique({ where: { id: accountId } });
    if (!account || account.brandId !== brandId) {
      throw new NotFoundException('Account not found for this brand.');
    }
    if (account.platform !== Platform.TIKTOK) {
      throw new BadRequestException('This account is not a TikTok account.');
    }

    const accessToken = this.encryption.decrypt(account.accessToken);
    const res = await timedFetch(
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username,follower_count,following_count,likes_count,video_count',
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );

    if (!res.ok) {
      const err = await res.text();
      this.logger.error(`TikTok stats fetch failed for ${accountId}: ${err}`);
      throw new BadRequestException('TikTok stats couldn’t load. Try reconnecting TikTok on the Accounts page.');
    }

    const data = await res.json();
    const user = data?.data?.user;
    if (!user) {
      throw new BadRequestException('TikTok did not return profile stats.');
    }

    const stats = {
      followerCount: user.follower_count ?? null,
      followingCount: user.following_count ?? null,
      likesCount: user.likes_count ?? null,
      videoCount: user.video_count ?? null,
      fetchedAt: new Date().toISOString(),
    };

    let meta: any = {};
    try { meta = JSON.parse(account.metadata || '{}'); } catch {}
    meta.stats = stats;
    await this.prisma.socialAccount.update({ where: { id: accountId }, data: { metadata: JSON.stringify(meta) } });

    return { success: true, stats };
  }

  /**
   * Live TikTok creator info for the Approval Queue's TikTok panel
   * (nickname, avatar, privacy options, interaction availability, max video
   * duration, and whether the account can post right now). Queried each
   * time the panel renders, as TikTok's Direct Post guidelines require.
   * Tokens never leave the server; only display fields are returned.
   */
  async getTikTokCreatorInfo(accountId: string, brandId: string) {
    const directPostEnabled = isTikTokDirectPostEnabled();
    const contentAudited = isTikTokContentAudited();
    if (!directPostEnabled) {
      // Inbox flow: the creator chooses these settings inside TikTok.
      return { directPostEnabled, contentAudited, creator: null };
    }
    try {
      const creator = await this.publishingService.getTikTokCreatorInfoForAccount(accountId, brandId);
      return { directPostEnabled, contentAudited, creator };
    } catch (error: any) {
      if (isCredentialDecryptionError(error)) {
        throw new BadRequestException('Your TikTok connection needs to be reconnected. Reconnect it on the Accounts page.');
      }
      if (/not found/i.test(error?.message || '')) throw new NotFoundException('TikTok account not found for this brand.');
      this.logger.warn(`TikTok creator info failed for ${accountId}: ${error?.message || error}`);
      throw new BadRequestException('TikTok account details couldn’t load. Try again in a minute.');
    }
  }

  /**
   * Fetches the account's recent published videos from TikTok's
   * /v2/video/list/ endpoint (video.list scope). This is the endpoint that
   * scope was requested for but never actually called -- see the app-review
   * scope/usage mismatch this closes.
   */
  async getTikTokVideos(accountId: string, brandId: string, cursor?: number) {
    const account = await this.prisma.socialAccount.findUnique({ where: { id: accountId } });
    if (!account || account.brandId !== brandId) {
      throw new NotFoundException('Account not found for this brand.');
    }
    if (account.platform !== Platform.TIKTOK) {
      throw new BadRequestException('This account is not a TikTok account.');
    }

    const accessToken = this.encryption.decrypt(account.accessToken);
    const res = await timedFetch(
      'https://open.tiktokapis.com/v2/video/list/?fields=id,title,cover_image_url,share_url,view_count,like_count,comment_count,share_count,create_time',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ max_count: 10, ...(cursor ? { cursor } : {}) }),
      },
    );

    if (!res.ok) {
      const err = await res.text();
      this.logger.error(`TikTok video list fetch failed for ${accountId}: ${err}`);
      throw new BadRequestException('Recent TikTok videos couldn’t load. Try reconnecting TikTok on the Accounts page.');
    }

    const data = await res.json();
    const videos = (data?.data?.videos || []).map((v: any) => ({
      id: v.id,
      title: v.title || '',
      coverImageUrl: v.cover_image_url || null,
      shareUrl: v.share_url || null,
      viewCount: v.view_count ?? 0,
      likeCount: v.like_count ?? 0,
      commentCount: v.comment_count ?? 0,
      shareCount: v.share_count ?? 0,
      createTime: v.create_time ? new Date(v.create_time * 1000).toISOString() : null,
    }));

    return {
      videos,
      cursor: data?.data?.cursor ?? null,
      hasMore: !!data?.data?.has_more,
    };
  }

  // ─────────────────────────────────────────────────────────────
  // MULTI-ACCOUNT & MANAGEMENT API
  // ─────────────────────────────────────────────────────────────

  async getConnectedAccounts(brandId: string) {
    const [socialAccounts, engineConfig, successfulTargets] = await Promise.all([
      this.prisma.socialAccount.findMany({ where: { brandId }, orderBy: { createdAt: 'desc' } }),
      this.prisma.amaiEngineConfig.findUnique({ where: { brandId } }),
      this.prisma.postTarget.findMany({
        where: { post: { brandId }, status: TargetStatus.PUBLISHED, providerPostId: { not: null } },
        select: { socialAccountId: true },
        distinct: ['socialAccountId'],
      }),
    ]);
    const testedAccountIds = new Set(successfulTargets.map((target) => target.socialAccountId));

    return {
      socialAccounts: socialAccounts.map((acc) => {
        let meta: any = {};
        try { meta = JSON.parse(acc.metadata || '{}'); } catch {}
        const connection = deriveConnectionHealth(acc);
        const configured = acc.platform === Platform.TIKTOK
          ? !!process.env.TIKTOK_CLIENT_KEY
          : !!(process.env.META_APP_ID || process.env.INSTAGRAM_CLIENT_ID);
        const tested = testedAccountIds.has(acc.id);
        const authorized = connection.health === 'CONNECTED' || connection.health === 'EXPIRING_SOON' || connection.health === 'UNKNOWN';
        return {
          id: acc.id,
          platform: acc.platform,
          platformAccountId: acc.platformAccountId,
          status: acc.status,
          ...connection,
          readiness: {
            connected: acc.status === ConnectionStatus.CONNECTED,
            configured,
            authorized,
            tested,
            productionApproved: acc.platform === Platform.TIKTOK
              ? getTikTokProductionStatus().mainApp === 'Live'
              : process.env.INSTAGRAM_CONTENT_APPROVED === 'true',
            ready: configured && authorized && tested,
          },
          handle: meta.handle || meta.name || acc.platformAccountId,
          accountType: meta.accountType || 'BUSINESS',
          tokenExpiresAt: acc.tokenExpiresAt,
          createdAt: acc.createdAt,
          // Last-fetched TikTok follower/following/likes/video counts, if
          // any -- captured at connect time and refreshed on demand via
          // GET /oauth/tiktok/:accountId/stats. Null for non-TikTok
          // accounts and for TikTok accounts connected before this existed.
          stats: meta.stats || null,
          capabilities: acc.platform === Platform.TIKTOK ? deriveTikTokCapabilities(acc.grantedScopes || []) : null,
        };
      }),
      googleDrive: engineConfig && engineConfig.googleRefreshToken
        ? {
            id: engineConfig.id,
            status: 'CONNECTED',
            driveFolderId: engineConfig.driveFolderId,
            folderName: engineConfig.driveFolderId || 'My Drive',
            accountEmail: '',
            updatedAt: engineConfig.updatedAt,
          }
        : null,
      // Surface which credentials are configured so the frontend can show setup instructions
      configStatus: {
        googleConfigured: !!(process.env.GOOGLE_CLIENT_ID),
        instagramConfigured: !!(process.env.META_APP_ID || process.env.INSTAGRAM_CLIENT_ID),
        tiktokConfigured: !!(process.env.TIKTOK_CLIENT_KEY),
        tiktokPublishing: getTikTokProductionStatus(),
      },
    };
  }

  /** Scoped by (id AND brandId) -- not just id -- so an authenticated user can never disconnect another brand's connected account. See OAuthController's audit comment. */
  async disconnectAccount(brandId: string, accountId: string) {
    const result = await this.prisma.socialAccount.deleteMany({ where: { id: accountId, brandId } });
    if (result.count === 0) {
      throw new NotFoundException('Account not found for this brand.');
    }
    await this.engineService.logEvent(brandId, EngineEventType.ACCOUNT_DISCONNECTED, {
      message: `Account disconnected.`,
    });
    return { success: true, id: accountId };
  }

  async disconnectGoogleDrive(brandId: string) {
    await this.prisma.amaiEngineConfig.update({
      where: { brandId },
      data: { googleRefreshToken: null, driveFolderId: null },
    }).catch(() => {});
    await this.engineService.logEvent(brandId, EngineEventType.ACCOUNT_DISCONNECTED, { message: 'Google Drive disconnected.' });
    return { success: true, brandId };
  }

  /** Scoped by (id AND brandId) -- see disconnectAccount's comment above. */
  async renameAccount(brandId: string, accountId: string, newHandle: string) {
    const account = await this.prisma.socialAccount.findUnique({ where: { id: accountId } });
    if (!account || account.brandId !== brandId) throw new NotFoundException('Account not found for this brand.');

    let meta: any = {};
    try { meta = JSON.parse(account.metadata || '{}'); } catch {}
    meta.handle = newHandle;

    const updated = await this.prisma.socialAccount.update({
      where: { id: accountId },
      data: { metadata: JSON.stringify(meta) },
    });

    return { success: true, id: updated.id, handle: newHandle };
  }
}
