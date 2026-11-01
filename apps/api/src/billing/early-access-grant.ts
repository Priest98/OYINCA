import { PlanTier, SubscriptionStatus } from '@prisma/client';

/**
 * Accepted early access members get Pro, free, for EARLY_ACCESS_DAYS.
 *
 * Runs from both ends so the order doesn't matter: when an admin accepts an
 * application (the person may already have an account), and when someone
 * verifies their email at signup (they may have been accepted first). Only a
 * Free, provider-less subscription is upgraded, so a paying customer is never
 * touched. The grant is a TRIALING subscription with no provider; once
 * currentPeriodEnd passes, EntitlementsService.effectivePlan treats it as Free.
 */
export const EARLY_ACCESS_DAYS = 60;

type GrantPrisma = {
  foundingCreatorApplication: { findUnique: (a: any) => Promise<any>; update: (a: any) => Promise<any> };
  user: { findUnique: (a: any) => Promise<any> };
  subscription: { findUnique: (a: any) => Promise<any>; update: (a: any) => Promise<any> };
};

export type GrantResult = { granted: boolean; reason: string; until?: Date };

export async function grantEarlyAccessPro(prisma: GrantPrisma, rawEmail: string, now = new Date()): Promise<GrantResult> {
  const email = (rawEmail || '').toLowerCase().trim();
  if (!email) return { granted: false, reason: 'no-email' };

  const application = await prisma.foundingCreatorApplication.findUnique({ where: { email } });
  if (!application || application.status !== 'ACCEPTED') return { granted: false, reason: 'not-accepted' };
  const profile = (application.operatorProfile && typeof application.operatorProfile === 'object') ? application.operatorProfile : {};
  if (profile.proGrantedAt) return { granted: false, reason: 'already-granted' };

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, memberships: { where: { role: 'OWNER' }, select: { organizationId: true }, take: 1 } },
  });
  const organizationId = user?.memberships?.[0]?.organizationId;
  if (!organizationId) return { granted: false, reason: 'no-account-yet' };

  const subscription = await prisma.subscription.findUnique({ where: { organizationId } });
  if (!subscription || subscription.plan !== PlanTier.FREE || subscription.provider) {
    return { granted: false, reason: 'not-on-free' };
  }

  const until = new Date(now.getTime() + EARLY_ACCESS_DAYS * 24 * 60 * 60 * 1000);
  await prisma.subscription.update({
    where: { organizationId },
    data: { plan: PlanTier.PRO, status: SubscriptionStatus.TRIALING, provider: null, currentPeriodStart: now, currentPeriodEnd: until },
  });
  await prisma.foundingCreatorApplication.update({
    where: { email },
    data: { operatorProfile: { ...profile, proGrantedAt: now.toISOString(), proUntil: until.toISOString(), proOrganizationId: organizationId } },
  });
  return { granted: true, reason: 'granted', until };
}
