import { BadRequestException, UnauthorizedException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { MediaStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MediaService } from '../media/media.service';
import { fetchSubmittedVideo, VideoFetchError } from './partner-fetch';
import {
  generateAuthCode, generateToken, handleFromMetadata, hashToken, isValidChallenge, matchRedirect,
  normaliseScopes, parseAllowedHosts, parsePartnerClients, PARTNER_SCOPES, submissionState, verifyPkce,
} from './partner.util';

export interface SubmitDto {
  brandId: string;
  accountId: string;
  videoUrl: string;
  filename: string;
  mimeType: string;
  sizeBytes?: number;
  title?: string;
  caption?: string;
  thumbnailUrl?: string;
  suggestedPublishAt?: string;
}

@Injectable()
export class PartnerService {
  private readonly logger = new Logger(PartnerService.name);
  constructor(private readonly prisma: PrismaService, private readonly media: MediaService) {}

  // ---- token management (called by the signed-in user) ----
  async issueToken(userId: string, input: { label?: string; partner?: string; scopes?: unknown; ttlDays?: number }) {
    const scopes = normaliseScopes(input.scopes);
    if (!scopes.length) throw new BadRequestException('Choose at least one scope.');
    const ttlDays = Math.min(Math.max(Number(input.ttlDays) || 90, 1), 365);
    const { token, tokenHash } = generateToken();
    const row = await this.prisma.partnerConnection.create({
      data: {
        userId, tokenHash, scopes, partner: String(input.partner ?? 'video-studio').slice(0, 40),
        label: String(input.label ?? 'Video Studio').slice(0, 80), expiresAt: new Date(Date.now() + ttlDays * 86_400_000),
      },
    });
    return { id: row.id, token, scopes, expiresAt: row.expiresAt }; // the token is returned once and never stored
  }

  listTokens(userId: string) {
    return this.prisma.partnerConnection.findMany({
      where: { userId }, orderBy: { createdAt: 'desc' },
      select: { id: true, partner: true, label: true, scopes: true, expiresAt: true, revokedAt: true, lastUsedAt: true, createdAt: true },
    });
  }

  async revokeToken(userId: string, id: string) {
    const res = await this.prisma.partnerConnection.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    return { revoked: res.count === 1 };
  }

  // ---- partner API ----
  async listAccounts(userId: string) {
    const accounts = await this.prisma.socialAccount.findMany({
      where: { brand: { organization: { members: { some: { userId } } } } },
      select: { id: true, brandId: true, platform: true, metadata: true, status: true },
    });
    return accounts.map((a) => ({
      brandId: a.brandId, accountId: a.id, platform: String(a.platform), handle: handleFromMetadata(a.metadata),
      canSubmit: a.status === 'CONNECTED',
    }));
  }

  async submit(ctx: { connectionId: string; userId: string }, idempotencyKey: string, dto: SubmitDto) {
    if (!idempotencyKey || idempotencyKey.length > 200) throw new BadRequestException('Idempotency-Key header is required.');

    const existing = await this.prisma.partnerSubmission.findUnique({
      where: { connectionId_idempotencyKey: { connectionId: ctx.connectionId, idempotencyKey } },
    });
    if (existing) return { assetId: existing.mediaAssetId ?? existing.postId, state: 'awaiting_approval' as const };

    // Same rejection for "no such brand" and "not yours", so ids cannot be probed.
    const account = await this.prisma.socialAccount.findFirst({
      where: { id: dto.accountId, brandId: dto.brandId, status: 'CONNECTED', brand: { organization: { members: { some: { userId: ctx.userId } } } } },
      select: { id: true, platform: true },
    });
    if (!account) throw new ForbiddenException('You do not have access to this account.');
    if (dto.mimeType !== 'video/mp4') throw new BadRequestException('Only video/mp4 is accepted.');

    // Allowlisted hosts always; any public host only when PARTNER_PUBLIC_VIDEO_URLS=true. Every hop, including
    // redirects, is re-checked and the connection is refused unless the host resolves to public addresses only.
    const maxBytes = Number(process.env.PARTNER_MAX_VIDEO_BYTES ?? 100 * 1024 * 1024);
    let buffer: Buffer;
    try {
      buffer = await fetchSubmittedVideo(dto.videoUrl, {
        allowedHosts: parseAllowedHosts(process.env.PARTNER_ALLOWED_VIDEO_HOSTS),
        anyPublicHost: process.env.PARTNER_PUBLIC_VIDEO_URLS === 'true',
        maxBytes,
      });
    } catch (e) {
      throw new BadRequestException(e instanceof VideoFetchError ? e.message : 'video fetch failed');
    }

    // MediaService enforces the MIME whitelist, magic-byte check, plan storage limit and writes the asset record.
    const asset = await this.media.uploadAsset(
      dto.brandId,
      { buffer, originalname: dto.filename, mimetype: 'video/mp4', size: buffer.length } as Express.Multer.File,
      undefined, ctx.userId,
    );

    try {
      const post = await this.prisma.$transaction(async (tx) => {
        // NEEDS_APPROVAL with no schedule: Oyinca's own approval and scheduling decide everything after this.
        const created = await tx.post.create({
          data: {
            brandId: dto.brandId, caption: String(dto.caption?.trim() || dto.title?.trim() || '').slice(0, 2200), status: 'NEEDS_APPROVAL',
            postType: 'SINGLE', contentCategory: 'partner:video-studio',
            media: { create: [{ assetId: asset.id, order: 0 }] },
            targets: { create: [{ socialAccountId: account.id, platform: account.platform }] },
          },
        });
        await tx.mediaAsset.update({ where: { id: asset.id }, data: { linkedPostId: created.id, status: MediaStatus.READY } });
        await tx.partnerSubmission.create({
          data: { connectionId: ctx.connectionId, idempotencyKey, brandId: dto.brandId, postId: created.id, mediaAssetId: asset.id },
        });
        return created;
      });
      return { assetId: asset.id, postId: post.id, state: 'awaiting_approval' as const };
    } catch (e) {
      // A concurrent request with the same key won the race: return its result instead of failing.
      const winner = await this.prisma.partnerSubmission.findUnique({
        where: { connectionId_idempotencyKey: { connectionId: ctx.connectionId, idempotencyKey } },
      });
      if (winner) {
        this.logger.warn(`Duplicate partner submission resolved by idempotency key; orphan asset ${asset.id} may need cleanup`);
        return { assetId: winner.mediaAssetId ?? winner.postId, state: 'awaiting_approval' as const };
      }
      throw e;
    }
  }

  /**
   * Status of one post this connection submitted. Scoped to the connection that created it (not just the user), so one
   * app cannot see another app's submissions. Unknown, deleted and not-yours all give the same 404.
   */
  async getSubmission(ctx: { connectionId: string; userId: string }, postId: string) {
    const notFound = () => new NotFoundException('Submission not found.');
    if (!postId || postId.length > 100) throw notFound();
    const sub = await this.prisma.partnerSubmission.findFirst({
      where: { connectionId: ctx.connectionId, postId },
      select: { postId: true, mediaAssetId: true, createdAt: true },
    });
    if (!sub?.postId) throw notFound();
    // Re-check membership: a user who left the organization keeps no visibility through an old token.
    const post = await this.prisma.post.findFirst({
      where: { id: sub.postId, brand: { organization: { members: { some: { userId: ctx.userId } } } } },
      select: { status: true, scheduledAt: true, publishedAt: true },
    });
    const state = submissionState(post?.status);
    if (!post || !state) throw notFound();
    return {
      postId: sub.postId,
      assetId: sub.mediaAssetId,
      state,
      submittedAt: sub.createdAt,
      scheduledAt: state === 'scheduled' ? post.scheduledAt : null,
      publishedAt: state === 'published' ? post.publishedAt : null,
    };
  }

  // ---- connect flow: the user approves a registered partner app, which then swaps a one-time code for a token ----
  private client(partner: string) {
    return parsePartnerClients(process.env.PARTNER_CLIENTS).find((c) => c.id === partner);
  }

  /** What the consent screen shows. Rejects unknown apps and unregistered redirect addresses. */
  connectPreview(partner: string, redirectUri: string) {
    const client = this.client(partner);
    if (!client || !matchRedirect(client, redirectUri)) throw new BadRequestException('This app is not set up to connect to Oyinca.');
    return { partner: client.id, name: client.name, canDo: ['See which TikTok accounts you can send clips to', 'Send finished clips into your approval queue'], cannotDo: ['Publish or schedule anything', 'See your captions, analytics or billing'] };
  }

  /** Called only after the signed-in user presses Allow. Returns the address to send the browser back to. */
  async connectApprove(userId: string, input: { partner: string; redirectUri: string; state: string; codeChallenge: string }) {
    this.connectPreview(input.partner, input.redirectUri);
    if (!input.state || input.state.length > 200) throw new BadRequestException('Missing state.');
    if (!isValidChallenge(input.codeChallenge)) throw new BadRequestException('Invalid code challenge.');
    const { code, codeHash } = generateAuthCode();
    await this.prisma.partnerAuthCode.create({
      data: {
        codeHash, userId, partner: input.partner, redirectUri: input.redirectUri, scopes: [...PARTNER_SCOPES],
        codeChallenge: input.codeChallenge, expiresAt: new Date(Date.now() + 5 * 60_000),
      },
    });
    const to = new URL(input.redirectUri);
    to.searchParams.set('code', code);
    to.searchParams.set('state', input.state);
    return { redirectTo: to.toString() };
  }

  /** Server-to-server. The code works once, for five minutes, only with the matching PKCE verifier and redirect address. */
  async exchangeCode(input: { code?: string; codeVerifier?: string; redirectUri?: string }) {
    const fail = () => new UnauthorizedException('Invalid or expired code.');
    if (!input.code || !input.codeVerifier || !input.redirectUri) throw fail();
    const codeHash = hashToken(input.code);
    // Claim first: two parallel exchanges cannot both succeed.
    const claimed = await this.prisma.partnerAuthCode.updateMany({
      where: { codeHash, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw fail();
    const row = await this.prisma.partnerAuthCode.findUnique({ where: { codeHash } });
    if (!row || row.redirectUri !== input.redirectUri || !verifyPkce(input.codeVerifier, row.codeChallenge)) throw fail();
    const client = this.client(row.partner);
    return this.issueToken(row.userId, { partner: row.partner, label: client?.name ?? row.partner, scopes: row.scopes });
  }
}
