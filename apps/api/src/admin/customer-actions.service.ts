import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PlanTier, PostStatus, SubscriptionStatus, TargetStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from './audit-log.service';

export type AdminActor = { id: string; ip?: string; userAgent?: string };

const MAX_GRANT_DAYS = 730;
/** A held post later than this when its account is reactivated goes back to the approval queue. */
export const LATE_HOLD_MS = 60 * 60 * 1000;
const PLAN_VALUES = Object.values(PlanTier) as string[];

type SubSnapshot = { plan: PlanTier; status: SubscriptionStatus; provider: string | null; currentPeriodEnd: Date | null };
type OwnerSnapshot = { id: string; email: string; platformRole: string; suspendedAt: Date | null; suspendedReason: string | null };

/** A reason is required for every admin change; it is stored in the audit log. */
export function cleanReason(raw: unknown): string {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  if (reason.length < 5) throw new BadRequestException('Give a reason (at least 5 characters). It is kept in the audit log.');
  if (reason.length > 500) throw new BadRequestException('Keep the reason under 500 characters.');
  return reason;
}

/**
 * The changes an Oyinca admin can make to a customer account (an
 * Organization and its owner). Every change needs a reason and is written
 * to the append-only audit log with the state before and after.
 *
 * Plan changes only touch complimentary subscriptions (no payment
 * provider). A subscription Stripe or Paystack manages is never edited
 * here: the provider is the source of truth and a local edit would drift
 * from what the customer is billed.
 */
@Injectable()
export class CustomerActionsService {
  constructor(private readonly prisma: PrismaService, private readonly auditLog: AuditLogService) {}

  private async owner(organizationId: string): Promise<OwnerSnapshot> {
    const org = (await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { ownerId: true } })) as { ownerId: string } | null;
    if (!org) throw new NotFoundException('Customer not found.');
    const user = (await this.prisma.user.findUnique({
      where: { id: org.ownerId },
      select: { id: true, email: true, platformRole: true, suspendedAt: true, suspendedReason: true },
    })) as OwnerSnapshot | null;
    if (!user) throw new NotFoundException('This customer has no owner account.');
    return user;
  }

  async changePlan(organizationId: string, body: { plan?: unknown; until?: unknown; reason?: unknown }, actor: AdminActor) {
    const reason = cleanReason(body?.reason);
    const plan = String(body?.plan || '');
    if (!PLAN_VALUES.includes(plan)) throw new BadRequestException(`Choose a plan: ${PLAN_VALUES.join(', ')}.`);

    let until: Date | null = null;
    if (body?.until !== undefined && body?.until !== null && body?.until !== '') {
      if (plan === PlanTier.FREE) throw new BadRequestException('An end date only applies to a complimentary paid plan.');
      until = new Date(String(body.until));
      if (Number.isNaN(until.getTime())) throw new BadRequestException('The end date is not a valid date.');
      if (until.getTime() <= Date.now()) throw new BadRequestException('The end date must be in the future.');
      if (until.getTime() > Date.now() + MAX_GRANT_DAYS * 86_400_000) throw new BadRequestException('A complimentary plan can run for up to 2 years.');
    }

    const before = (await this.prisma.subscription.findUnique({
      where: { organizationId },
      select: { plan: true, status: true, provider: true, currentPeriodEnd: true },
    })) as SubSnapshot | null;
    if (!before) throw new NotFoundException('This customer has no subscription record.');
    if (before.provider) {
      throw new BadRequestException(`This subscription is billed through ${before.provider}. Change it there so billing and access stay in step.`);
    }

    const now = new Date();
    // With an end date the grant is a provider-less TRIALING subscription,
    // which EntitlementsService.effectivePlan ends on its own at that date.
    const data = plan === PlanTier.FREE
      ? { plan: PlanTier.FREE, status: SubscriptionStatus.ACTIVE, currentPeriodStart: now, currentPeriodEnd: null, cancelAtPeriodEnd: false }
      : { plan: plan as PlanTier, status: until ? SubscriptionStatus.TRIALING : SubscriptionStatus.ACTIVE, currentPeriodStart: now, currentPeriodEnd: until, cancelAtPeriodEnd: false };

    // Only update the row we inspected: if a provider took it over meanwhile, nothing changes.
    const result = await this.prisma.subscription.updateMany({ where: { organizationId, provider: null }, data });
    if (!result.count) throw new BadRequestException('The subscription changed while you were editing it. Reload and try again.');

    const after: SubSnapshot = { plan: data.plan, status: data.status, provider: null, currentPeriodEnd: data.currentPeriodEnd };
    await this.auditLog.record({
      adminUserId: actor.id,
      action: 'customer.plan_change',
      resourceType: 'Subscription',
      resourceId: organizationId,
      previousState: before,
      newState: { ...after, reason },
      ipAddress: actor.ip,
      userAgent: actor.userAgent,
    });
    return { subscription: after };
  }

  async suspend(organizationId: string, body: { reason?: unknown }, actor: AdminActor) {
    const reason = cleanReason(body?.reason);
    const owner = await this.owner(organizationId);
    if (owner.id === actor.id) throw new ForbiddenException('You cannot suspend your own account.');
    if (owner.platformRole === 'OWNER' || owner.platformRole === 'ADMIN') throw new ForbiddenException('Oyinca admin accounts cannot be suspended here.');
    if (owner.suspendedAt) throw new BadRequestException('This account is already suspended.');

    const suspendedAt = new Date();
    await this.prisma.user.update({ where: { id: owner.id }, data: { suspendedAt, suspendedReason: reason } });
    await this.auditLog.record({
      adminUserId: actor.id,
      action: 'customer.suspend',
      resourceType: 'User',
      resourceId: owner.id,
      previousState: { suspendedAt: null, organizationId },
      newState: { suspendedAt, reason, organizationId },
      ipAddress: actor.ip,
      userAgent: actor.userAgent,
    });
    return { suspendedAt, suspendedReason: reason };
  }

  async reactivate(organizationId: string, body: { reason?: unknown }, actor: AdminActor) {
    const reason = cleanReason(body?.reason);
    const owner = await this.owner(organizationId);
    if (!owner.suspendedAt) throw new BadRequestException('This account is not suspended.');

    await this.prisma.user.update({ where: { id: owner.id }, data: { suspendedAt: null, suspendedReason: null } });

    // Posts held while suspended would otherwise all go out at the next check,
    // possibly days late. Anything more than LATE_HOLD_MS past its time goes
    // back to the customer's approval queue so they choose when it posts.
    const brands = (await this.prisma.brand.findMany({ where: { organizationId }, select: { id: true } })) as { id: string }[];
    const late = brands.length
      ? await this.prisma.post.updateMany({
          where: { brandId: { in: brands.map((b) => b.id) }, status: PostStatus.SCHEDULED, scheduledAt: { lt: new Date(Date.now() - LATE_HOLD_MS) }, targets: { none: { status: { in: [TargetStatus.PUBLISHED, TargetStatus.PUBLISHING] } } } },
          data: { status: PostStatus.NEEDS_APPROVAL },
        })
      : { count: 0 };

    await this.auditLog.record({
      adminUserId: actor.id,
      action: 'customer.reactivate',
      resourceType: 'User',
      resourceId: owner.id,
      previousState: { suspendedAt: owner.suspendedAt, suspendedReason: owner.suspendedReason, organizationId },
      newState: { suspendedAt: null, reason, organizationId, latePostsReturnedToQueue: late.count },
      ipAddress: actor.ip,
      userAgent: actor.userAgent,
    });
    return { suspendedAt: null, latePostsReturnedToQueue: late.count };
  }
}
