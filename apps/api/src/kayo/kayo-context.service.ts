import { Injectable, Logger } from '@nestjs/common';
import { ConnectionStatus, Platform, PostStatus, TargetStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { deriveConnectionHealth } from '../oauth/connection-health';
import { deriveTikTokCapabilities } from '../oauth/tiktok-capabilities';
import type { KayoSnapshot } from './kayo-prompt';

const clip = (text: string | null | undefined, n: number) => {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * Reads the signed-in user's real state for one brand, for Kayo to explain.
 * Deterministic and read-only: every fact here comes from a record, and the
 * snapshot deliberately carries no ids, tokens, emails or other users' data.
 * A part that fails to load is left empty rather than guessed.
 */
@Injectable()
export class KayoContextService {
  private readonly logger = new Logger(KayoContextService.name);

  constructor(private readonly prisma: PrismaService, private readonly billing: BillingService) {}

  async snapshot(userId: string, brandId: string, page: string | null, postId?: string | null): Promise<KayoSnapshot> {
    const [user, brain, engine, accounts, counts, failed, failedMedia, focus, plan] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { onboardingCompleted: true } }).catch(() => null),
      this.prisma.businessBrain.findUnique({ where: { brandId }, select: { businessDescription: true } }).catch(() => null),
      this.prisma.amaiEngineConfig.findUnique({ where: { brandId }, select: { state: true, approvalMode: true } }).catch(() => null),
      this.prisma.socialAccount.findMany({
        where: { brandId, platform: Platform.TIKTOK },
        // Only what health and capabilities need. refreshToken is read for its
        // presence (deriveConnectionHealth); access tokens are never loaded.
        select: { status: true, tokenExpiresAt: true, refreshToken: true, metadata: true, grantedScopes: true },
      }).catch(() => []),
      this.counts(brandId),
      this.failedPosts(brandId),
      this.prisma.mediaAsset.findMany({
        where: { brandId, status: 'FAILED' },
        orderBy: { updatedAt: 'desc' },
        take: 3,
        select: { filename: true, lastErrorMessage: true, processingNextAttemptAt: true },
      }).catch(() => []),
      postId ? this.focusPost(brandId, postId) : Promise.resolve(null),
      this.billing.getBillingSummary(brandId).catch((e) => { this.logger.warn(`plan unavailable: ${e?.message || e}`); return null; }),
    ]);

    return {
      page: page ? page.slice(0, 80) : null,
      plan: plan ? {
        name: String(plan.plan),
        posts: plan.usage?.posts ? { used: plan.usage.posts.used, limit: plan.usage.posts.limit } : null,
        aiCaptions: plan.usage?.aiGenerations ? { used: plan.usage.aiGenerations.used, limit: plan.usage.aiGenerations.limit } : null,
      } : null,
      setup: { completed: !!user?.onboardingCompleted, describedBusiness: !!brain?.businessDescription?.trim() },
      approvalMode: engine?.approvalMode === 'AUTO' ? 'AUTO' : engine?.approvalMode === 'MANUAL' ? 'MANUAL' : 'UNKNOWN',
      engineState: engine?.state ?? 'UNKNOWN',
      tiktok: {
        connected: accounts.some((a) => a.status === ConnectionStatus.CONNECTED),
        accounts: accounts.map((a) => {
          const health = deriveConnectionHealth(a);
          const caps = deriveTikTokCapabilities(a.grantedScopes || []);
          let handle = '';
          try { const meta = JSON.parse(a.metadata || '{}'); handle = meta.handle || meta.name || ''; } catch { /* no handle */ }
          return {
            handle: clip(handle, 40) || 'your TikTok account',
            health: a.status === ConnectionStatus.CONNECTED ? health.health : String(a.status),
            needsReconnect: a.status !== ConnectionStatus.CONNECTED || health.health === 'REAUTH_REQUIRED' || health.health === 'EXPIRING_SOON',
            daysUntilExpiry: health.daysUntilExpiry ?? null,
            postingMethod: (caps.canPublicPost ? 'direct_public' : caps.canDirectPost ? 'direct_private' : caps.canUploadDraft ? 'inbox' : 'none') as KayoSnapshot['tiktok']['accounts'][number]['postingMethod'],
          };
        }),
      },
      counts,
      failedPosts: failed,
      failedMedia: failedMedia.map((m) => ({
        file: clip(m.filename, 40),
        reason: clip(m.lastErrorMessage, 200) || 'Processing failed.',
        retryingAutomatically: !!m.processingNextAttemptAt,
      })),
      focusPost: focus,
    };
  }

  private async counts(brandId: string) {
    const [awaitingApproval, scheduled, failed, mediaProcessing] = await Promise.all([
      this.prisma.post.count({ where: { brandId, status: PostStatus.NEEDS_APPROVAL } }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.SCHEDULED } }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.FAILED } }),
      this.prisma.mediaAsset.count({ where: { brandId, status: { in: ['PENDING', 'PROCESSING'] } } }),
    ]).catch(() => [0, 0, 0, 0]);
    return { awaitingApproval, scheduled, failed, mediaProcessing };
  }

  private async failedPosts(brandId: string) {
    const posts = await this.prisma.post.findMany({
      where: { brandId, status: PostStatus.FAILED },
      orderBy: { updatedAt: 'desc' },
      take: 5,
      select: {
        caption: true,
        updatedAt: true,
        targets: {
          select: {
            status: true,
            unresolvedAt: true,
            publishingLogs: { orderBy: { createdAt: 'desc' }, take: 1, select: { errorMessage: true } },
          },
        },
      },
    }).catch(() => []);
    return posts.map((p) => {
      const failedTarget = p.targets.find((t) => t.status === TargetStatus.FAILED) ?? p.targets[0];
      return {
        caption: clip(p.caption, 60) || 'Untitled post',
        when: p.updatedAt ? p.updatedAt.toISOString() : null,
        reason: clip(failedTarget?.publishingLogs?.[0]?.errorMessage, 240) || 'No reason was recorded.',
        possiblyLive: p.targets.some((t) => t.status === TargetStatus.FAILED && !!t.unresolvedAt),
      };
    });
  }

  /** One post the user opened help from. Brand-scoped: another brand's post id returns nothing. */
  private async focusPost(brandId: string, postId: string) {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, brandId },
      select: {
        status: true, caption: true, scheduledAt: true,
        targets: { select: { platform: true, status: true, publishingLogs: { orderBy: { createdAt: 'desc' }, take: 1, select: { errorMessage: true } } } },
      },
    }).catch(() => null);
    if (!post) return null;
    return {
      status: post.status,
      caption: clip(post.caption, 80),
      scheduledAt: post.scheduledAt ? post.scheduledAt.toISOString() : null,
      targets: post.targets.map((t) => ({ platform: t.platform, status: t.status, reason: clip(t.publishingLogs?.[0]?.errorMessage, 200) || null })),
    };
  }
}
