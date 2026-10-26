import { BadRequestException, Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';

/**
 * Native-app OAuth handoff (Android/iOS shell around the web app).
 *
 * Provider sign-in pages must run in the phone's system browser, not inside
 * the app's WebView (providers restrict embedded web views, and our OAuth
 * round trip is bound to the browser that started it by `oy_oauth_nonce`).
 * The session therefore has to travel from the system browser back into the
 * WebView. That leg uses the app's custom URL scheme, which another app could
 * in principle also register, so it is protected like RFC 8252 / PKCE:
 *
 * 1. The app creates a random `verifier`, keeps it, and sends only
 *    `challenge = base64url(sha256(verifier))` when it starts the flow.
 * 2. After a successful sign-in the server issues a single-use, 2-minute
 *    handoff `code` bound to that challenge and redirects to
 *    `oyinca://auth/callback?code=…`.
 * 3. The WebView exchanges `code` + `verifier` (same-origin JSON POST) for the
 *    normal httpOnly session cookie. A code intercepted without the verifier
 *    is useless.
 *
 * Connecting an account starts inside the signed-in WebView: a single-use,
 * 2-minute connect ticket carries the user and brand into the system browser,
 * where the ordinary nonce-bound TikTok connect flow runs.
 *
 * Rows live in `OAuthTransaction` (hashed, expiring, single-use) with their own
 * provider names, so no schema change is needed.
 */
export const APP_CHALLENGE_COOKIE_NAME = 'oy_app_challenge';
export const APP_CALLBACK_URL = 'oyinca://auth/callback';
const HANDOFF_TTL_MS = 2 * 60 * 1000;
const PROVIDER_TICKET = 'APP_TICKET';
const PROVIDER_HANDOFF = 'APP_HANDOFF';

/** A PKCE S256 challenge: base64url of a 32-byte digest, no padding. */
export function isValidAppChallenge(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

/** An app verifier: 43–128 chars of the PKCE unreserved set. */
export function isValidAppVerifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._~-]{43,128}$/.test(value);
}

export function challengeForVerifier(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

/** Builds the deep link back into the app; only plain values, always URL-encoded. */
export function appCallbackUrl(params: Record<string, string>): string {
  const q = new URLSearchParams(params).toString();
  return q ? `${APP_CALLBACK_URL}?${q}` : APP_CALLBACK_URL;
}

const sha256Hex = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const challengeHex = (challenge: string) => Buffer.from(challenge, 'base64url').toString('hex');

@Injectable()
export class AppHandoffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  private newSecret(): string {
    return crypto.randomBytes(32).toString('base64url');
  }

  /** Atomically consumes an unexpired row of the given kind; null when missing, expired or already used. */
  private async consume(secret: string, provider: string) {
    if (typeof secret !== 'string' || secret.length < 20 || secret.length > 200) return null;
    const row = await this.prisma.oAuthTransaction.findUnique({ where: { stateHash: sha256Hex(secret) } });
    if (!row || row.provider !== provider || row.consumedAt || row.expiresAt <= new Date()) return null;
    const claimed = await this.prisma.oAuthTransaction.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
    return claimed.count === 1 ? row : null;
  }

  /** Signed-in WebView → single-use ticket that starts a TikTok connect in the system browser. Brand access is checked by the caller. */
  async createConnectTicket(userId: string, brandId: string, challenge: string): Promise<string> {
    if (!isValidAppChallenge(challenge)) throw new BadRequestException('Invalid app request.');
    const ticket = this.newSecret();
    await this.prisma.oAuthTransaction.create({
      data: { stateHash: sha256Hex(ticket), provider: PROVIDER_TICKET, intent: 'LINK', userId, brandId, nonceHash: challengeHex(challenge), expiresAt: new Date(Date.now() + HANDOFF_TTL_MS) },
    });
    return ticket;
  }

  /** Consumes a connect ticket; returns who is connecting, to which brand, and the app challenge to carry through. */
  async consumeConnectTicket(ticket: string): Promise<{ userId: string; brandId: string; challenge: string } | null> {
    const row = await this.consume(ticket, PROVIDER_TICKET);
    if (!row?.userId || !row.brandId || !row.nonceHash) return null;
    return { userId: row.userId, brandId: row.brandId, challenge: Buffer.from(row.nonceHash, 'hex').toString('base64url') };
  }

  /** After a successful sign-in in the system browser: a single-use code the app can redeem only with its verifier. */
  async createLoginHandoff(userId: string, challenge: string): Promise<string> {
    if (!isValidAppChallenge(challenge)) throw new BadRequestException('Invalid app request.');
    const code = this.newSecret();
    await this.prisma.oAuthTransaction.create({
      data: { stateHash: sha256Hex(code), provider: PROVIDER_HANDOFF, intent: 'LOGIN', userId, nonceHash: challengeHex(challenge), expiresAt: new Date(Date.now() + HANDOFF_TTL_MS) },
    });
    return code;
  }

  /**
   * WebView redeems code + verifier for a session. The verifier is checked
   * before the code is consumed, so a wrong guess cannot burn a real code;
   * every failure returns the same message.
   */
  async exchangeLoginHandoff(code: string, verifier: string) {
    const fail = () => new BadRequestException('This sign-in link has expired. Please sign in again.');
    if (typeof code !== 'string' || code.length < 20 || code.length > 200 || !isValidAppVerifier(verifier)) throw fail();
    const row = await this.prisma.oAuthTransaction.findUnique({ where: { stateHash: sha256Hex(code) } });
    if (!row || row.provider !== PROVIDER_HANDOFF || row.consumedAt || row.expiresAt <= new Date() || !row.userId || !row.nonceHash) throw fail();
    const expected = Buffer.from(row.nonceHash, 'hex');
    const provided = Buffer.from(challengeHex(challengeForVerifier(verifier)), 'hex');
    if (expected.length === 0 || expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) throw fail();
    const consumed = await this.consume(code, PROVIDER_HANDOFF);
    if (!consumed) throw fail();
    const user = await this.prisma.user.findUnique({ where: { id: row.userId } });
    if (!user) throw fail();
    return this.authService.generateAuthResponse(user, true);
  }
}
