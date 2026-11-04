import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { classifyPaymentEvent, mergePriceCatalogue, PriceOverride, SubscriptionRow, summarizeRevenue } from './revenue';
import { callCostUsd, PRICES_AS_OF } from './ai-pricing';

const DAY = 24 * 60 * 60 * 1000;
/** An upload in PROCESSING longer than this is stuck (the pipeline's own deadline is far shorter). */
export const STUCK_PROCESSING_MS = 15 * 60 * 1000;
/** Failed posts are listed (Operations) and counted (Overview) over the same window. */
export const FAILED_POST_WINDOW_DAYS = 14;

type Window = { from: Date; to: Date };
type CountPair = { thisWeek: number; lastWeek: number };
type AiCallRow = { ok: boolean; model: string | null; inputTokens: number | null; outputTokens: number | null };

/**
 * Cross-organization operating view for Oyinca's own team -- explicitly not
 * customer-facing (see PlatformAdminGuard). Every figure is a real query
 * with a stated definition; nothing is estimated except where labelled
 * (AI cost from list prices, MRR from list prices of provider-managed
 * subscriptions). Queries run one after another with explicit row types:
 * the deployed type check overflows on large Promise.all Prisma tuples.
 */
@Injectable()
export class AdminService {
  constructor(
    private prisma: PrismaService,
    @Optional() private featureFlags?: FeatureFlagsService,
  ) {}

  /** This week = the last 7 days; last week = the 7 days before that. */
  private weeks(now: number): { thisWeek: Window; lastWeek: Window } {
    return {
      thisWeek: { from: new Date(now - 7 * DAY), to: new Date(now) },
      lastWeek: { from: new Date(now - 14 * DAY), to: new Date(now - 7 * DAY) },
    };
  }

  /** Users who signed in or uploaded media in the window. */
  private async activeUsers(since: Date): Promise<number> {
    const signedIn = (await this.prisma.user.findMany({ where: { lastLogin: { gte: since } }, select: { id: true } })) as { id: string }[];
    const uploaded = (await this.prisma.mediaAsset.findMany({
      where: { createdAt: { gte: since }, userId: { not: null } },
      select: { userId: true },
      distinct: ['userId'],
    })) as { userId: string | null }[];
    const ids = new Set<string>(signedIn.map((u) => u.id));
    for (const u of uploaded) if (u.userId) ids.add(u.userId);
    return ids.size;
  }

  private async pair(count: (w: Window) => Promise<number>, now: number): Promise<CountPair> {
    const { thisWeek, lastWeek } = this.weeks(now);
    const a = await count(thisWeek);
    const b = await count(lastWeek);
    return { thisWeek: a, lastWeek: b };
  }

  async getOverview() {
    const nowMs = Date.now();
    const now = new Date(nowMs);
    const { thisWeek } = this.weeks(nowMs);

    // ── Users ──
    const totalUsers = await this.prisma.user.count();
    const active7 = await this.activeUsers(new Date(nowMs - 7 * DAY));
    const active30 = await this.activeUsers(new Date(nowMs - 30 * DAY));
    const newUsers = await this.pair((w) => this.prisma.user.count({ where: { createdAt: { gte: w.from, lt: w.to } } }), nowMs);
    const suspended = await this.prisma.user.count({ where: { suspendedAt: { not: null } } });
    const totalOrganizations = await this.prisma.organization.count();

    // ── Subscriptions & revenue ──
    const subs = (await this.prisma.subscription.findMany({
      select: { plan: true, status: true, provider: true, currency: true, billingInterval: true, currentPeriodEnd: true },
    })) as unknown as SubscriptionRow[];
    const overrides = (await this.prisma.planPrice.findMany({
      where: { active: true },
      select: { tier: true, currency: true, billingInterval: true, regularAmount: true, newUserAmount: true },
    })) as unknown as PriceOverride[];
    const revenue = summarizeRevenue(subs, nowMs, mergePriceCatalogue(overrides), Math.max(0, totalOrganizations - subs.length));
    const events = (await this.prisma.billingWebhookEvent.findMany({
      where: { processedAt: { gte: new Date(nowMs - 30 * DAY) } },
      select: { type: true },
    })) as { type: string }[];
    const totalBillingEvents = await this.prisma.billingWebhookEvent.count();
    let paymentsSucceeded30d = 0;
    let paymentsFailed30d = 0;
    for (const e of events) {
      const c = classifyPaymentEvent(e.type);
      if (c === 'succeeded') paymentsSucceeded30d += 1;
      if (c === 'failed') paymentsFailed30d += 1;
    }

    // ── Posts ──
    const postsCreated = await this.pair((w) => this.prisma.post.count({ where: { createdAt: { gte: w.from, lt: w.to } } }), nowMs);
    const postsPublished = await this.pair((w) => this.prisma.post.count({ where: { status: 'PUBLISHED', publishedAt: { gte: w.from, lt: w.to } } }), nowMs);
    const publishFailures = await this.pair((w) => this.prisma.publishingLog.count({ where: { status: 'FAILED', createdAt: { gte: w.from, lt: w.to } } }), nowMs);
    const failedSince = new Date(nowMs - FAILED_POST_WINDOW_DAYS * DAY);
    const postsFailedNow = await this.prisma.post.count({ where: { status: 'FAILED', updatedAt: { gte: failedSince } } });
    const postsFailedOlder = await this.prisma.post.count({ where: { status: 'FAILED', updatedAt: { lt: failedSince } } });
    const uploads = await this.pair((w) => this.prisma.mediaAsset.count({ where: { createdAt: { gte: w.from, lt: w.to } } }), nowMs);
    // Upload failures only: an asset whose post was rejected is also marked FAILED but has nothing to fix.
    const uploadsFailed7d = await this.prisma.mediaAsset.count({ where: { status: 'FAILED', linkedPostId: null, updatedAt: { gte: thisWeek.from } } });
    const uploadsStuck = await this.prisma.mediaAsset.count({ where: { status: 'PROCESSING', updatedAt: { lt: new Date(nowMs - STUCK_PROCESSING_MS) } } });

    // ── AI ──
    const aiRows = (await this.prisma.aiCallLog.findMany({
      where: { createdAt: { gte: thisWeek.from } },
      select: { ok: true, model: true, inputTokens: true, outputTokens: true },
    })) as AiCallRow[];
    let aiCost = 0;
    let unpriced = 0;
    for (const r of aiRows) {
      if (!r.ok) continue;
      const c = r.model ? callCostUsd(r.model, r.inputTokens, r.outputTokens) : null;
      if (c === null) unpriced += 1;
      else aiCost += c;
    }
    const aiFailures = aiRows.filter((r) => !r.ok).length;
    const firstAiLog = (await this.prisma.aiCallLog.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } })) as { createdAt: Date } | null;
    const keys = (await this.prisma.aiProviderKeyHealth.findMany({ select: { disabledUntil: true } })) as { disabledUntil: Date | null }[];
    const keysCoolingDown = keys.filter((k) => k.disabledUntil && k.disabledUntil > now).length;

    // ── Connections & switches ──
    const connectionsExpired = await this.prisma.socialAccount.count({ where: { status: 'EXPIRED' } });
    const flags = this.featureFlags ? await this.featureFlags.list() : [];
    const switchesOff = flags.filter((f) => !f.enabled).map((f) => ({ key: f.key, label: f.label }));

    // ── Health: each reason is a fact an admin can act on ──
    const reasons: string[] = [];
    if (switchesOff.length) reasons.push(`${switchesOff.length} switch${switchesOff.length === 1 ? '' : 'es'} off: ${switchesOff.map((s) => s.label).join(', ')}`);
    if (uploadsStuck) reasons.push(`${uploadsStuck} upload${uploadsStuck === 1 ? '' : 's'} stuck in processing`);
    if (keys.length && keysCoolingDown === keys.length) reasons.push('Every AI key is cooling down');
    if (publishFailures.thisWeek > postsPublished.thisWeek && publishFailures.thisWeek > 0) reasons.push('More failed publish attempts than posts published this week');
    if (aiRows.length >= 10 && aiFailures / aiRows.length > 0.2) reasons.push(`${Math.round((aiFailures / aiRows.length) * 100)}% of AI calls failed this week`);
    if (revenue.pastDue) reasons.push(`${revenue.pastDue} subscription${revenue.pastDue === 1 ? '' : 's'} past due`);
    const critical = (keys.length > 0 && keysCoolingDown === keys.length) || switchesOff.some((s) => s.key === 'PUBLISHING');

    return {
      generatedAt: now,
      definitions: {
        week: 'This week is the last 7 days; last week is the 7 days before.',
        activeUser: 'Signed in or uploaded media in the period.',
        mrr: 'Current charged price (new-user price when set, including admin price changes) of active subscriptions managed by a payment provider (annual ÷ 12), per currency. Complimentary and trial plans are excluded. A customer who started on an older price may pay a different amount. Not a collected total.',
        aiCost: `Estimated from tokens reported by each provider and list prices (${PRICES_AS_OF}).`,
      },
      users: { total: totalUsers, active7d: active7, active30d: active30, newUsers, suspended, organizations: totalOrganizations },
      revenue: {
        counts: revenue.counts,
        byPlan: revenue.byPlan,
        pastDue: revenue.pastDue,
        mrrByCurrency: revenue.mrrByCurrency,
        payments: {
          succeeded30d: paymentsSucceeded30d,
          failed30d: paymentsFailed30d,
          eventsEverReceived: totalBillingEvents,
        },
      },
      posts: { created: postsCreated, published: postsPublished, failedAttempts: publishFailures, failedNow: postsFailedNow, failedOlder: postsFailedOlder, failedWindowDays: FAILED_POST_WINDOW_DAYS },
      uploads: { created: uploads, failed7d: uploadsFailed7d, stuck: uploadsStuck },
      ai: {
        calls7d: aiRows.length,
        failures7d: aiFailures,
        estimatedCostUsd7d: Math.round(aiCost * 10000) / 10000,
        unpricedCalls7d: unpriced,
        trackedSince: firstAiLog?.createdAt ?? null,
        keys: keys.length,
        keysCoolingDown,
      },
      connections: { expired: connectionsExpired },
      switchesOff,
      health: { status: critical ? ('critical' as const) : reasons.length ? ('attention' as const) : ('ok' as const), reasons },
    };
  }
}
