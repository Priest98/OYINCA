import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MediaService } from '../media/media.service';
import { AuditLogService } from '../admin/audit-log.service';
import { callCostUsd, modelPrices, PRICES_AS_OF } from '../admin/ai-pricing';
import { FAILED_POST_WINDOW_DAYS, STUCK_PROCESSING_MS } from '../admin/admin.service';
import { classifySubscription, summarizeRevenue, SubscriptionRow, classifyPaymentEvent, mergePriceCatalogue, PriceOverride } from '../admin/revenue';
import { PLAN_CONFIG } from '../billing/plans.config';

const DAY = 86_400_000;
const LIST_DAYS = FAILED_POST_WINDOW_DAYS;
const LIST_LIMIT = 50;

type AiRow = { provider: string; model: string | null; keyLabel: string | null; operation: string; ok: boolean; errorCategory: string | null; inputTokens: number | null; outputTokens: number | null; durationMs: number; brandId: string | null };
type Bucket = { key: string; calls: number; failures: number; costUsd: number; inputTokens: number; outputTokens: number };

/** Strips anything that looks like a credential from text shown in the dashboard. */
export function redact(text: string | null | undefined, max = 300): string | null {
  if (!text) return null;
  return text
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[key]')
    .replace(/gsk_[0-9A-Za-z]{20,}/g, '[key]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{12,}/gi, '$1[token]')
    .replace(/([?&](key|access_token|token)=)[^&\s]+/gi, '$1[redacted]')
    .slice(0, max);
}

function bucketize(rows: AiRow[], keyOf: (r: AiRow) => string): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const r of rows) {
    const key = keyOf(r);
    const b = map.get(key) || { key, calls: 0, failures: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 };
    b.calls += 1;
    if (!r.ok) b.failures += 1;
    b.inputTokens += r.inputTokens || 0;
    b.outputTokens += r.outputTokens || 0;
    if (r.ok && r.model) b.costUsd += callCostUsd(r.model, r.inputTokens, r.outputTokens) || 0;
    map.set(key, b);
  }
  return [...map.values()].map((b) => ({ ...b, costUsd: Math.round(b.costUsd * 10000) / 10000 })).sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls);
}

/** Pure aggregation of AiCallLog rows, kept separate so it can be tested. */
export function summarizeAi(rows: AiRow[], publishedPosts: number) {
  const byProvider = bucketize(rows, (r) => r.provider);
  const total = byProvider.reduce((n, b) => n + b.costUsd, 0);
  const failures = rows.filter((r) => !r.ok);
  const errorCounts = new Map<string, number>();
  for (const r of failures) errorCounts.set(r.errorCategory || 'unknown', (errorCounts.get(r.errorCategory || 'unknown') || 0) + 1);
  const durations = rows.filter((r) => r.ok).map((r) => r.durationMs).sort((a, b) => a - b);
  return {
    calls: rows.length,
    failures: failures.length,
    estimatedCostUsd: Math.round(total * 10000) / 10000,
    costPerPublishedPostUsd: publishedPosts ? Math.round((total / publishedPosts) * 10000) / 10000 : null,
    medianDurationMs: durations.length ? durations[Math.floor(durations.length / 2)] : null,
    byProvider,
    byModel: bucketize(rows, (r) => `${r.provider} · ${r.model || 'unknown'}`),
    byKey: bucketize(rows, (r) => `${r.provider} · ${r.keyLabel || 'default'}`),
    byOperation: bucketize(rows, (r) => r.operation),
    byBrand: bucketize(rows.filter((r) => r.brandId), (r) => r.brandId as string),
    errors: [...errorCounts.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
  };
}

/**
 * Publishing & AI operations for the admin dashboard: what failed, what is
 * stuck, what the AI costs, plus the one safe retry (an upload that has no
 * post yet). A post is never re-sent from here: whether a TikTok publish
 * went through can be unknown, and re-sending could post it twice. The
 * customer retries a failed post from their own queue, where the existing
 * publish claim and "may already be live" checks apply.
 */
@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly auditLog: AuditLogService,
  ) {}

  private async brandNames(ids: string[]): Promise<Map<string, { name: string; organizationId: string }>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const rows = (await this.prisma.brand.findMany({ where: { id: { in: unique } }, select: { id: true, name: true, organizationId: true } })) as { id: string; name: string; organizationId: string }[];
    return new Map(rows.map((r) => [r.id, { name: r.name, organizationId: r.organizationId }]));
  }

  async getOperations(days: number) {
    const now = Date.now();
    const since = new Date(now - days * DAY);
    const listSince = new Date(now - LIST_DAYS * DAY);

    // ── AI ──
    const aiRows = (await this.prisma.aiCallLog.findMany({
      where: { createdAt: { gte: since } },
      select: { provider: true, model: true, keyLabel: true, operation: true, ok: true, errorCategory: true, inputTokens: true, outputTokens: true, durationMs: true, brandId: true },
    })) as AiRow[];
    const publishedInWindow = await this.prisma.post.count({ where: { status: 'PUBLISHED', publishedAt: { gte: since } } });
    const ai = summarizeAi(aiRows, publishedInWindow);
    const firstLog = (await this.prisma.aiCallLog.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } })) as { createdAt: Date } | null;

    // ── Failed posts (read only) ──
    const failedPosts = (await this.prisma.post.findMany({
      where: { status: 'FAILED', updatedAt: { gte: listSince } },
      orderBy: { updatedAt: 'desc' },
      take: LIST_LIMIT,
      select: { id: true, brandId: true, caption: true, scheduledAt: true, updatedAt: true, targets: { select: { id: true, platform: true, status: true } } },
    })) as unknown as { id: string; brandId: string; caption: string | null; scheduledAt: Date | null; updatedAt: Date; targets: { id: string; platform: string; status: string }[] }[];
    const failedPostsTotal = await this.prisma.post.count({ where: { status: 'FAILED', updatedAt: { gte: listSince } } });
    const failedPostsOlder = await this.prisma.post.count({ where: { status: 'FAILED', updatedAt: { lt: listSince } } });
    const targetIds = failedPosts.flatMap((p) => p.targets.map((t) => t.id));
    const logs = targetIds.length
      ? ((await this.prisma.publishingLog.findMany({
          where: { postTargetId: { in: targetIds }, status: 'FAILED' },
          orderBy: { createdAt: 'desc' },
          select: { postTargetId: true, errorMessage: true, createdAt: true },
        })) as { postTargetId: string; errorMessage: string | null; createdAt: Date }[])
      : [];
    const lastErrorByTarget = new Map<string, { errorMessage: string | null; createdAt: Date }>();
    const attemptsByTarget = new Map<string, number>();
    for (const l of logs) {
      if (!lastErrorByTarget.has(l.postTargetId)) lastErrorByTarget.set(l.postTargetId, l);
      attemptsByTarget.set(l.postTargetId, (attemptsByTarget.get(l.postTargetId) || 0) + 1);
    }

    // ── Uploads ──
    const failedUploads = (await this.prisma.mediaAsset.findMany({
      // linkedPostId null: assets of rejected posts are FAILED too, but they aren't upload failures.
      where: { status: 'FAILED', linkedPostId: null, updatedAt: { gte: listSince } },
      orderBy: { updatedAt: 'desc' },
      take: LIST_LIMIT,
      select: { id: true, brandId: true, filename: true, lastErrorMessage: true, processingAttempts: true, processingNextAttemptAt: true, linkedPostId: true, processingIntent: true, updatedAt: true },
    })) as { id: string; brandId: string | null; filename: string; lastErrorMessage: string | null; processingAttempts: number; processingNextAttemptAt: Date | null; linkedPostId: string | null; processingIntent: string; updatedAt: Date }[];
    const stuckUploads = (await this.prisma.mediaAsset.findMany({
      where: { status: 'PROCESSING', updatedAt: { lt: new Date(now - STUCK_PROCESSING_MS) } },
      orderBy: { updatedAt: 'asc' },
      take: LIST_LIMIT,
      select: { id: true, brandId: true, filename: true, processingStage: true, processingAttempts: true, linkedPostId: true, processingIntent: true, updatedAt: true },
    })) as { id: string; brandId: string | null; filename: string; processingStage: string; processingAttempts: number; linkedPostId: string | null; processingIntent: string; updatedAt: Date }[];

    // ── Connections (never select tokens) ──
    const expired = (await this.prisma.socialAccount.findMany({
      where: { status: 'EXPIRED' },
      orderBy: { updatedAt: 'desc' },
      take: LIST_LIMIT,
      select: { id: true, brandId: true, platform: true, metadata: true, updatedAt: true },
    })) as { id: string; brandId: string; platform: string; metadata: string | null; updatedAt: Date }[];

    // ── Keys ──
    const keys = (await this.prisma.aiProviderKeyHealth.findMany({
      orderBy: [{ provider: 'asc' }, { keyLabel: 'asc' }],
      select: { provider: true, keyLabel: true, totalRequests: true, totalErrors: true, consecutiveFailures: true, disabledUntil: true, lastUsedAt: true, lastErrorMessage: true },
    })) as { provider: string; keyLabel: string; totalRequests: number; totalErrors: number; consecutiveFailures: number; disabledUntil: Date | null; lastUsedAt: Date | null; lastErrorMessage: string | null }[];

    // ── Support (Kayo) ──
    const conversations = await this.prisma.kayoConversation.count({ where: { createdAt: { gte: since } } });
    const escalated = await this.prisma.kayoConversation.count({ where: { escalatedAt: { gte: since } } });

    const brands = await this.brandNames([
      ...failedPosts.map((p) => p.brandId),
      ...failedUploads.map((u) => u.brandId || ''),
      ...stuckUploads.map((u) => u.brandId || ''),
      ...expired.map((e) => e.brandId),
      ...ai.byBrand.slice(0, 10).map((b) => b.key),
    ]);
    const brandOf = (id: string | null) => (id && brands.get(id)) || null;
    const handleOf = (metadata: string | null) => {
      try {
        const h = metadata ? JSON.parse(metadata)?.handle : null;
        return typeof h === 'string' ? h : null;
      } catch {
        return null;
      }
    };
    const retryable = (u: { linkedPostId: string | null; processingIntent: string }) => !u.linkedPostId && u.processingIntent === 'SINGLE';

    return {
      generatedAt: new Date(now),
      days,
      ai: {
        ...ai,
        byBrand: ai.byBrand.slice(0, 10).map((b) => ({ ...b, brand: brandOf(b.key) })),
        trackedSince: firstLog?.createdAt ?? null,
        pricesAsOf: PRICES_AS_OF,
        prices: modelPrices(),
      },
      failedPostsWindowDays: LIST_DAYS,
      failedPostsTotal,
      failedPostsOlder,
      failedPosts: failedPosts.map((p) => ({
        id: p.id,
        brand: brandOf(p.brandId),
        caption: (p.caption || '').slice(0, 120),
        scheduledAt: p.scheduledAt,
        failedAt: p.updatedAt,
        targets: p.targets.map((t) => ({
          platform: t.platform,
          status: t.status,
          attempts: attemptsByTarget.get(t.id) || 0,
          lastError: redact(lastErrorByTarget.get(t.id)?.errorMessage),
        })),
      })),
      failedUploads: failedUploads.map((u) => ({
        id: u.id,
        brand: brandOf(u.brandId),
        filename: u.filename,
        error: redact(u.lastErrorMessage),
        attempts: u.processingAttempts,
        nextAutomaticAttemptAt: u.processingNextAttemptAt,
        updatedAt: u.updatedAt,
        canRetry: retryable(u),
      })),
      stuckUploads: stuckUploads.map((u) => ({
        id: u.id,
        brand: brandOf(u.brandId),
        filename: u.filename,
        stage: u.processingStage,
        attempts: u.processingAttempts,
        since: u.updatedAt,
        canRetry: retryable(u),
      })),
      expiredConnections: expired.map((e) => ({ id: e.id, brand: brandOf(e.brandId), platform: e.platform, handle: handleOf(e.metadata), since: e.updatedAt })),
      keys: keys.map((k) => ({ ...k, lastErrorMessage: redact(k.lastErrorMessage, 160), coolingDown: !!(k.disabledUntil && k.disabledUntil.getTime() > now) })),
      support: { conversations, escalated },
    };
  }

  /**
   * Re-runs AI processing for one upload that has no post yet. Safe to
   * repeat: nothing has been published, and EngineService's atomic claim
   * means two runs can't both create a post. Stuck uploads are released
   * first (PROCESSING past the stuck threshold -> FAILED) so they can be
   * claimed again.
   */
  async retryUpload(assetId: string, actor: { id: string; ip?: string; userAgent?: string }) {
    const asset = (await this.prisma.mediaAsset.findUnique({
      where: { id: assetId },
      select: { id: true, brandId: true, status: true, linkedPostId: true, processingIntent: true, processingAttempts: true, updatedAt: true },
    })) as { id: string; brandId: string | null; status: string; linkedPostId: string | null; processingIntent: string; processingAttempts: number; updatedAt: Date } | null;
    if (!asset || !asset.brandId) throw new NotFoundException('Upload not found.');
    if (asset.linkedPostId) throw new BadRequestException('This upload already has a post. Posts are retried by the customer from their queue, never from here.');
    if (asset.processingIntent !== 'SINGLE') throw new BadRequestException('This upload is part of a carousel the customer is assembling; it is not processed on its own.');

    const stuckCutoff = new Date(Date.now() - STUCK_PROCESSING_MS);
    if (asset.status === 'PROCESSING') {
      const released = await this.prisma.mediaAsset.updateMany({
        where: { id: asset.id, status: 'PROCESSING', linkedPostId: null, updatedAt: { lt: stuckCutoff } },
        data: { status: 'FAILED', lastErrorMessage: 'Released by an admin after being stuck in processing.' },
      });
      if (!released.count) throw new BadRequestException('This upload is still processing normally. Retry only once it has been stuck for 15 minutes.');
    } else if (asset.status !== 'FAILED' && asset.status !== 'PENDING') {
      throw new BadRequestException('Only failed, stuck or waiting uploads can be retried.');
    }

    const result = (await this.media.triggerProcessing(asset.brandId, asset.id)) as { status?: string } | null;
    await this.auditLog.record({
      adminUserId: actor.id,
      action: 'operations.upload_retry',
      resourceType: 'MediaAsset',
      resourceId: asset.id,
      previousState: { status: asset.status, processingAttempts: asset.processingAttempts },
      newState: { status: result?.status ?? null },
      ipAddress: actor.ip,
      userAgent: actor.userAgent,
    });
    return { id: asset.id, status: result?.status ?? null };
  }

  /** Subscriptions as they really are: who pays, who was given a plan, and what payments the providers reported. */
  async getSubscriptions() {
    const now = Date.now();
    const subs = (await this.prisma.subscription.findMany({
      select: { organizationId: true, plan: true, status: true, provider: true, currency: true, billingInterval: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, createdAt: true, updatedAt: true },
    })) as unknown as (SubscriptionRow & { organizationId: string; cancelAtPeriodEnd: boolean; createdAt: Date; updatedAt: Date })[];
    const overrides = await this.priceOverrides();
    const orgCount = await this.prisma.organization.count();
    const summary = summarizeRevenue(subs, now, mergePriceCatalogue(overrides), Math.max(0, orgCount - subs.length));
    const nonFree = subs.filter((s) => classifySubscription(s, now) !== 'free' || s.plan !== 'FREE');
    const orgIds = nonFree.map((s) => s.organizationId);
    const orgs = orgIds.length
      ? ((await this.prisma.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true, ownerId: true } })) as { id: string; name: string; ownerId: string }[])
      : [];
    const owners = orgs.length
      ? ((await this.prisma.user.findMany({ where: { id: { in: orgs.map((o) => o.ownerId) } }, select: { id: true, email: true } })) as { id: string; email: string }[])
      : [];
    const ownerEmail = new Map(owners.map((u) => [u.id, u.email]));
    const orgById = new Map(orgs.map((o) => [o.id, o]));

    const events = (await this.prisma.billingWebhookEvent.findMany({
      orderBy: { processedAt: 'desc' },
      take: 200,
      select: { provider: true, type: true, processedAt: true },
    })) as { provider: string; type: string; processedAt: Date }[];
    const payments = events
      .map((e) => ({ ...e, outcome: classifyPaymentEvent(e.type) }))
      .filter((e) => e.outcome !== null)
      .slice(0, 50);
    const totalEvents = await this.prisma.billingWebhookEvent.count();

    return {
      generatedAt: new Date(now),
      summary,
      subscriptions: nonFree
        .map((s) => {
          const org = orgById.get(s.organizationId);
          return {
            organizationId: s.organizationId,
            customer: org?.name ?? null,
            ownerEmail: org ? ownerEmail.get(org.ownerId) ?? null : null,
            plan: s.plan,
            status: s.status,
            provider: s.provider,
            interval: s.billingInterval,
            currency: s.currency,
            class: classifySubscription(s, now),
            endsAt: s.currentPeriodEnd,
            cancelAtPeriodEnd: s.cancelAtPeriodEnd,
            updatedAt: s.updatedAt,
          };
        })
        .sort((a, b) => a.class.localeCompare(b.class) || String(a.customer).localeCompare(String(b.customer))),
      payments,
      billingEventsEverReceived: totalEvents,
      workspacesWithoutRecord: Math.max(0, orgCount - subs.length),
    };
  }

  private async priceOverrides(): Promise<PriceOverride[]> {
    return (await this.prisma.planPrice.findMany({
      where: { active: true },
      select: { tier: true, currency: true, billingInterval: true, regularAmount: true, newUserAmount: true },
    })) as unknown as PriceOverride[];
  }

  /** Read-only plan limits (what entitlements enforce) and current prices, including admin price changes. */
  async getPlans() {
    const catalogue = mergePriceCatalogue(await this.priceOverrides());
    return (Object.keys(PLAN_CONFIG) as (keyof typeof PLAN_CONFIG)[]).map((tier) => ({
      ...PLAN_CONFIG[tier],
      prices: catalogue[tier],
    }));
  }
}
