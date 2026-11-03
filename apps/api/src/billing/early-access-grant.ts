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
  brand?: { findFirst: (a: any) => Promise<any> };
  businessBrain?: { findUnique: (a: any) => Promise<any>; upsert: (a: any) => Promise<any> };
};

/**
 * Brand DNA: what the applicant told us about their brand becomes the
 * starting point of their Business Brain, so their first captions already
 * sound like them. Only empty fields are filled; nothing they set is
 * overwritten. Returns the fields it filled.
 */
export async function seedBrainFromApplication(prisma: GrantPrisma, organizationId: string, profile: Record<string, any>): Promise<string[]> {
  if (!prisma.brand || !prisma.businessBrain) return [];
  const brand = await prisma.brand.findFirst({ where: { organizationId }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!brand) return [];
  const current = (await prisma.businessBrain.findUnique({ where: { brandId: brand.id } })) || {};
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x && x !== 'Other') : []);
  const fill: Record<string, unknown> = {};
  if (!text(current.businessDescription) && text(profile.brandDescription)) fill.businessDescription = text(profile.brandDescription);
  if (!text(current.targetAudience) && text(profile.targetAudience)) fill.targetAudience = text(profile.targetAudience);
  if (!text(current.brandVoice) && text(profile.tone)) fill.brandVoice = text(profile.tone);
  const pillars = [...list(profile.niches), ...list(profile.contentTypes)];
  if (!list(current.contentPillars).length && pillars.length) fill.contentPillars = [...new Set(pillars)].slice(0, 8);
  if (!list(current.goals).length && text(profile.goal)) fill.goals = [text(profile.goal)];
  if (!Object.keys(fill).length) return [];
  await prisma.businessBrain.upsert({ where: { brandId: brand.id }, create: { brandId: brand.id, ...fill }, update: fill });
  return Object.keys(fill);
}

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

  // Seed their Brain whatever their plan: an accepted member who already
  // pays still gets their brand answers carried over.
  const seeded = profile.brainSeededAt ? [] : await seedBrainFromApplication(prisma, organizationId, profile).catch(() => []);
  const seedMark = seeded.length ? { brainSeededAt: now.toISOString(), brainSeededFields: seeded } : {};

  const subscription = await prisma.subscription.findUnique({ where: { organizationId } });
  if (!subscription || subscription.plan !== PlanTier.FREE || subscription.provider) {
    if (seeded.length) await prisma.foundingCreatorApplication.update({ where: { email }, data: { operatorProfile: { ...profile, ...seedMark } } });
    return { granted: false, reason: 'not-on-free' };
  }

  const until = new Date(now.getTime() + EARLY_ACCESS_DAYS * 24 * 60 * 60 * 1000);
  await prisma.subscription.update({
    where: { organizationId },
    data: { plan: PlanTier.PRO, status: SubscriptionStatus.TRIALING, provider: null, currentPeriodStart: now, currentPeriodEnd: until },
  });
  await prisma.foundingCreatorApplication.update({
    where: { email },
    data: { operatorProfile: { ...profile, ...seedMark, proGrantedAt: now.toISOString(), proUntil: until.toISOString(), proOrganizationId: organizationId } },
  });
  return { granted: true, reason: 'granted', until };
}
