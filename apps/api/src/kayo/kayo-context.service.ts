import { Injectable, Logger } from '@nestjs/common';
import { ConnectionStatus, Platform, PostStatus, TargetStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { deriveConnectionHealth } from '../oauth/connection-health';
import { deriveTikTokCapabilities } from '../oauth/tiktok-capabilities';
import { EntitlementsService } from '../billing/entitlements.service';
import { analyzeVideoHistory } from '../metrics/video-insights';
import type { KayoSnapshot } from './kayo-prompt';
import { isTikTokDirectPostEnabled } from '../oauth/tiktok-production-status';
import { extractEmail, groupErrors, isStaffRole, shapeAiErrors, shapeCustomer, type PlatformData } from './kayo-platform';
import { AuditLogService } from '../admin/audit-log.service';
import { selectAccountSections, shapeBrain, shapeQueueItem, shapeResults, type KayoAccountData } from './kayo-account';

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

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly entitlements: EntitlementsService,
    private readonly audit?: AuditLogService,
  ) {}

  /**
   * The parts of this brand's data the question needs (see kayo-account.ts).
   * Every query is filtered by the brandId the route guard verified. A part
   * that fails to load is omitted, never guessed.
   */
  async accountData(brandId: string, question: string, page: string | null): Promise<KayoAccountData | null> {
    const wanted = selectAccountSections(question, page);
    if (wanted.length === 0) return null;
    const data: KayoAccountData = {};
    await Promise.all(wanted.map(async (section) => {
      try {
        if (section === 'results') data.results = await this.results(brandId);
        else if (section === 'queue') { const q = await this.queue(brandId); data.queue = q.queue; data.refs = { ...(data.refs || {}), ...q.refs }; }
        else if (section === 'brain') data.brain = await this.brain(brandId);
        else if (section === 'learned') data.learned = await this.learned(brandId);
      } catch (e: any) {
        this.logger.warn(`Kayo ${section} context unavailable: ${e?.message || e}`);
      }
    }));
    return Object.keys(data).length ? data : null;
  }

  /**
   * Oyinca staff only. The role is read from the database here (not from the
   * request or token), so a customer can never reach these cross-customer
   * counts even if a caller passes the wrong flag. No captions, emails or
   * other customer content: counts and grouped error text only.
   */
  async platformData(userId: string, days = 7, question = ''): Promise<PlatformData | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true } });
    if (!user || !isStaffRole(user.platformRole)) return null;
    const since = new Date(Date.now() - days * 86_400_000);
    const stuckBefore = new Date(Date.now() - 30 * 60_000);
    const [newUsers, postsPublished, failedPosts, failedUploads, stuckUploads, expiredConnections, aiRows, errorLogs, subs, conversations, escalated] = await Promise.all([
      this.prisma.user.count({ where: { createdAt: { gte: since } } }),
      this.prisma.post.count({ where: { status: PostStatus.PUBLISHED, publishedAt: { gte: since } } }),
      this.prisma.post.count({ where: { status: PostStatus.FAILED, updatedAt: { gte: since } } }),
      this.prisma.mediaAsset.count({ where: { status: 'FAILED', linkedPostId: null, updatedAt: { gte: since } } }),
      this.prisma.mediaAsset.count({ where: { status: 'PROCESSING', updatedAt: { lt: stuckBefore } } }),
      this.prisma.socialAccount.count({ where: { status: 'EXPIRED' } }),
      this.prisma.aiCallLog.findMany({ where: { createdAt: { gte: since } }, select: { ok: true, errorCategory: true }, take: 20000 }),
      this.prisma.publishingLog.findMany({ where: { status: 'FAILED', createdAt: { gte: since } }, select: { errorMessage: true }, take: 500 }),
      this.prisma.subscription.groupBy({ by: ['plan'], where: { status: 'ACTIVE' }, _count: { _all: true } }),
      this.prisma.kayoConversation.count({ where: { createdAt: { gte: since } } }),
      this.prisma.kayoConversation.count({ where: { escalatedAt: { gte: since } } }),
    ]);
    // Uploads staff can ask Kayo to retry: a short list, addressed by ref only.
    const uploadRows = await this.prisma.mediaAsset.findMany({
      where: { linkedPostId: null, processingIntent: 'SINGLE', OR: [{ status: 'FAILED', updatedAt: { gte: since } }, { status: 'PROCESSING', updatedAt: { lt: stuckBefore } }] },
      orderBy: { updatedAt: 'desc' }, take: 5,
      select: { id: true, filename: true, status: true, lastErrorMessage: true, processingAttempts: true },
    });
    const refs: NonNullable<PlatformData['refs']> = {};
    const uploads = uploadRows.map((a, i) => {
      const ref = `U${i + 1}`;
      refs[ref] = { id: a.id, file: a.filename, status: String(a.status) };
      return { ref, file: a.filename.slice(0, 40), status: String(a.status), reason: (a.lastErrorMessage || '').slice(0, 80), attempts: a.processingAttempts };
    });
    const customer = await this.customerLookup(userId, question).catch(() => undefined);
    return {
      uploads, refs, ...(customer ? { customer } : {}),
      windowDays: days, newUsers, postsPublished, failedPosts, failedUploads, stuckUploads, expiredConnections,
      ai: shapeAiErrors(aiRows),
      topPublishErrors: groupErrors(errorLogs.map((l) => l.errorMessage)),
      subscriptionsByPlan: subs.map((g) => ({ plan: String(g.plan), count: g._count._all })),
      support: { conversations, escalated },
    };
  }

  /** Staff asked about one customer by email. Exact match only, counts only, and every lookup is written to the audit log. */
  private async customerLookup(staffId: string, question: string): Promise<PlatformData['customer'] | undefined> {
    const email = extractEmail(question);
    if (!email) return undefined;
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, createdAt: true, lastLogin: true, emailVerified: true, memberships: { select: { organization: { select: { subscription: { select: { plan: true, status: true } }, brands: { select: { id: true, name: true }, take: 5 } } } }, take: 3 } },
    });
    await this.audit?.record({ adminUserId: staffId, action: 'kayo.customer_lookup', resourceType: 'User', resourceId: user?.id, newState: { found: !!user } });
    if (!user) return { email, found: false };
    const brandIds = user.memberships.flatMap((m) => m.organization.brands.map((b) => b.id));
    const [posts, accounts, failed] = await Promise.all([
      this.prisma.post.groupBy({ by: ['brandId', 'status'], where: { brandId: { in: brandIds } }, _count: { _all: true } }),
      this.prisma.socialAccount.findMany({ where: { brandId: { in: brandIds } }, select: { brandId: true, platform: true, status: true }, take: 40 }),
      this.prisma.publishingLog.findMany({ where: { status: 'FAILED', postTarget: { post: { brandId: { in: brandIds } } } }, orderBy: { createdAt: 'desc' }, take: 10, select: { errorMessage: true } }),
    ]);
    const postCounts: Record<string, Record<string, number>> = {};
    for (const g of posts) (postCounts[g.brandId] ||= {})[String(g.status)] = g._count._all;
    const connections: Record<string, { platform: string; status: string }[]> = {};
    for (const a of accounts) (connections[a.brandId] ||= []).push({ platform: String(a.platform), status: String(a.status) });
    return shapeCustomer(email, user as any, postCounts, connections, failed.map((f) => f.errorMessage || ''));
  }

  private async results(brandId: string) {
    const [videos, brand] = await Promise.all([
      this.prisma.platformVideo.findMany({
        where: { brandId, platform: Platform.TIKTOK },
        orderBy: { postedAt: 'desc' },
        take: 120,
        select: { platformVideoId: true, caption: true, postedAt: true, durationSec: true, views: true, likes: true, comments: true, shares: true, postTargetId: true },
      }),
      this.prisma.brand.findUnique({ where: { id: brandId }, select: { timezone: true } }),
    ]);
    let findings: string[] = [];
    try {
      const insights = analyzeVideoHistory(videos, brand?.timezone || 'UTC');
      if (insights.hasEnoughData) findings = insights.findings;
    } catch { /* findings are optional */ }
    return shapeResults(videos, findings);
  }

  private async queue(brandId: string) {
    const sel = { id: true, status: true, caption: true, scheduledAt: true, targets: { select: { platform: true } } } as const;
    const [drafts, scheduled, failed, draftTotal, scheduledTotal] = await Promise.all([
      this.prisma.post.findMany({ where: { brandId, status: PostStatus.NEEDS_APPROVAL }, orderBy: { scheduledAt: 'asc' }, take: 8, select: sel }),
      this.prisma.post.findMany({ where: { brandId, status: PostStatus.SCHEDULED }, orderBy: { scheduledAt: 'asc' }, take: 8, select: sel }),
      this.prisma.post.findMany({ where: { brandId, status: PostStatus.FAILED }, orderBy: { updatedAt: 'desc' }, take: 4, select: sel }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.NEEDS_APPROVAL } }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.SCHEDULED } }),
    ]);
    // Refs are numbered here, in this request, from rows already scoped to the
    // brand; the model only ever sees the ref, never the id.
    const refs: NonNullable<KayoAccountData['refs']> = {};
    const label = (prefix: string, rows: typeof drafts) => rows.map((p, i) => {
      const ref = `${prefix}${i + 1}`;
      refs[ref] = { id: p.id, status: p.status, caption: p.caption || '', scheduledAt: p.scheduledAt ? p.scheduledAt.toISOString() : null, tiktokInbox: isTikTokDirectPostEnabled() && p.targets.some((t) => t.platform === Platform.TIKTOK) };
      return shapeQueueItem(ref, p);
    });
    return {
      queue: {
        awaitingApproval: label('D', drafts),
        scheduled: label('S', scheduled),
        failed: label('F', failed),
        awaitingApprovalTotal: draftTotal,
        scheduledTotal,
      },
      refs,
    };
  }

  private async brain(brandId: string) {
    const [brain, ent] = await Promise.all([
      this.prisma.businessBrain.findUnique({ where: { brandId } }),
      this.entitlements.getEntitlementsForBrand(brandId),
    ]);
    return shapeBrain(brain as any, ent.businessBrainLevel === 'advanced');
  }

  private async learned(brandId: string) {
    const rows = await this.prisma.learnedInsight.findMany({
      where: { brandId, status: 'ACTIVE' },
      orderBy: { confidence: 'desc' },
      take: 6,
      select: { insight: true, confidence: true, evidenceCount: true },
    });
    if (!rows.length) return { note: 'Oyinca has not learned anything specific about this brand yet.' };
    return rows.map((r) => ({ insight: r.insight.replace(/\s+/g, ' ').slice(0, 160), confidence: Math.round(r.confidence * 100) / 100, seenTimes: r.evidenceCount }));
  }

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
