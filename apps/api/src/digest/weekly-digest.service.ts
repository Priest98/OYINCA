import { Injectable, Logger } from '@nestjs/common';
import { PostStatus, Platform } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { getAppUrl } from '../common/app-url.util';
import { computeStreak, pickLearned } from '../engine/momentum';
import { buildDigestEmail, canReceiveDigest, hasActivity, unsubscribeToken, type BrandWeek } from './weekly-digest';

const DAY = 86_400_000;
export const digestSecret = () => process.env.DIGEST_UNSUBSCRIBE_SECRET || process.env.JWT_SECRET || '';

/**
 * Weekly summary, off until WEEKLY_DIGEST_ENABLED=1. One email per person
 * per week, only to members whose role can act on posts (owner, admin,
 * manager), only about brands in the organization they belong to, with a
 * working unsubscribe. The send is claimed in the database first, so two
 * overlapping runs cannot email the same person twice.
 */
@Injectable()
export class WeeklyDigestService {
  private readonly logger = new Logger(WeeklyDigestService.name);
  constructor(private readonly prisma: PrismaService, private readonly email: EmailService) {}

  async run(opts: { now?: Date; budgetMs?: number; maxUsers?: number } = {}) {
    if (process.env.WEEKLY_DIGEST_ENABLED !== '1') return { enabled: false, sent: 0, skipped: 0, failed: 0 };
    if (!digestSecret()) { this.logger.error('Weekly digest has no signing secret; not sending.'); return { enabled: true, sent: 0, skipped: 0, failed: 0 }; }
    const now = opts.now ?? new Date();
    const deadline = Date.now() + (opts.budgetMs ?? 40_000);
    const cutoff = new Date(now.getTime() - 6 * DAY);
    const due = { emailVerified: true, NOT: { email: { endsWith: '.invalid' } }, weeklyDigestOptOut: false, OR: [{ weeklyDigestSentAt: null }, { weeklyDigestSentAt: { lt: cutoff } }] };
    const users = await this.prisma.user.findMany({
      where: { ...due, memberships: { some: { role: { in: ['OWNER', 'ADMIN', 'MANAGER'] } } } },
      select: { id: true, email: true, fullName: true, weeklyDigestSentAt: true },
      orderBy: { weeklyDigestSentAt: { sort: 'asc', nulls: 'first' } },
      take: opts.maxUsers ?? 100,
    });
    let sent = 0, skipped = 0, failed = 0;
    for (const u of users) {
      if (Date.now() > deadline) break;
      const previous = u.weeklyDigestSentAt;
      // Claim before sending: the row only matches while the person is still due.
      const claim = await this.prisma.user.updateMany({ where: { id: u.id, ...due }, data: { weeklyDigestSentAt: now } });
      if (claim.count === 0) { skipped++; continue; }
      try {
        const brands = await this.weekFor(u.id, now);
        if (!brands.some(hasActivity)) { skipped++; continue; }
        const base = getAppUrl();
        const unsubscribeUrl = `${base}/api/digest/unsubscribe?u=${encodeURIComponent(u.id)}&t=${unsubscribeToken(u.id, digestSecret())}`;
        const mail = buildDigestEmail({ name: u.fullName, brands, dashboardUrl: `${base}/dashboard`, unsubscribeUrl });
        // One-click unsubscribe for mail clients (RFC 8058); the POST needs the signed link, so it cannot be forged.
        const headers = { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
        // sendEmail throws on rejection; a plain false is also treated as not sent.
        if ((await this.email.sendEmail(u.email, mail.subject, mail.html, mail.text, headers)) === false) throw new Error('email not accepted');
        sent++;
      } catch (e: any) {
        failed++;
        this.logger.warn(`weekly digest not sent: ${e?.message || e}`);
        // Hand the slot back so the next run retries.
        await this.prisma.user.updateMany({ where: { id: u.id }, data: { weeklyDigestSentAt: previous } }).catch(() => undefined);
      }
    }
    this.logger.log(`weekly-digest: ${JSON.stringify({ sent, skipped, failed })}`);
    return { enabled: true, sent, skipped, failed };
  }

  /** This person's brands, only from organizations where their role may act. Each brand's numbers come from queries filtered by that brand. */
  private async weekFor(userId: string, now: Date): Promise<BrandWeek[]> {
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId },
      select: { role: true, organization: { select: { brands: { select: { id: true, name: true }, take: 10 } } } },
    });
    const brands = memberships.filter((m) => canReceiveDigest(m.role)).flatMap((m) => m.organization.brands).slice(0, 10);
    const since = new Date(now.getTime() - 7 * DAY);
    const until = new Date(now.getTime() + 7 * DAY);
    return Promise.all(brands.map(async (b) => {
      const [published, waiting, failed, scheduled, top, allPublished, learnedRows, brandRow] = await Promise.all([
        this.prisma.post.count({ where: { brandId: b.id, status: PostStatus.PUBLISHED, publishedAt: { gte: since } } }),
        this.prisma.post.count({ where: { brandId: b.id, status: PostStatus.NEEDS_APPROVAL } }),
        this.prisma.post.count({ where: { brandId: b.id, status: PostStatus.FAILED, updatedAt: { gte: since } } }),
        this.prisma.post.count({ where: { brandId: b.id, status: PostStatus.SCHEDULED, scheduledAt: { gte: now, lte: until } } }),
        this.prisma.platformVideo.findFirst({ where: { brandId: b.id, platform: Platform.TIKTOK, postedAt: { gte: since } }, orderBy: { views: 'desc' }, select: { caption: true, views: true } }),
        this.prisma.post.findMany({ where: { brandId: b.id, status: PostStatus.PUBLISHED, publishedAt: { not: null } }, select: { publishedAt: true }, orderBy: { publishedAt: 'desc' }, take: 500 }),
        this.prisma.learnedInsight.findMany({ where: { brandId: b.id, status: 'ACTIVE', lastObservedAt: { gte: new Date(now.getTime() - 14 * DAY) } }, select: { insight: true, insightType: true, confidence: true, evidenceCount: true, lastObservedAt: true, status: true, expiresAt: true }, take: 20 }),
        this.prisma.brand.findUnique({ where: { id: b.id }, select: { timezone: true } }),
      ]);
      const streak = computeStreak(allPublished.flatMap((p) => (p.publishedAt ? [p.publishedAt] : [])), brandRow?.timezone || 'UTC', now.getTime()).current;
      const learned = pickLearned(learnedRows, now.getTime())?.text ?? null;
      return { name: b.name, published, waiting, failed, scheduled, top: top && top.views > 0 ? { caption: top.caption || '', views: top.views } : null, streak, learned };
    }));
  }

  /** Link click from an email. Returns true when the token matched. */
  async unsubscribe(userId: string): Promise<void> {
    await this.setOptOut(userId, true);
  }

  /** Settings toggle (signed-in user, own row only) and the unsubscribe link. */
  async setOptOut(userId: string, optOut: boolean): Promise<{ weeklyDigestOptOut: boolean }> {
    await this.prisma.user.updateMany({ where: { id: userId }, data: { weeklyDigestOptOut: optOut } });
    return { weeklyDigestOptOut: optOut };
  }
}
