/**
 * Growth numbers that are MEASURED from Oyinca's own tables, never estimated by
 * an AI model. The functions here are pure (rows in, numbers out) so they can be
 * tested; `gatherMetricRows` is the only part that touches the database.
 *
 * What is measured and what is not:
 *  - measured: signups, TikTok connections, publications, activation, repeat
 *    publishing, "still publishing", paying subscriptions.
 *  - estimated: monthly recurring revenue. It is list prices for the active
 *    subscriptions, shown as a low-high range (new-user price to regular price),
 *    NOT payments received. Real revenue needs the payment provider's records.
 *  - not available: visitors beyond tracked page views, cost per signup (no
 *    marketing spend is recorded anywhere).
 */
import { PLAN_PRICING } from '../billing/plans.config';

export interface OrgRow { id: string; createdAt: Date }
export interface BrandRow { id: string; organizationId: string }
export interface PostGroupRow { brandId: string; published: number; firstPublishedAt: Date | null; lastPublishedAt: Date | null; anySubmitted: number }
export interface SubRow { plan: string; status: string; currency: string; billingInterval: string }
export interface PriceRow { tier: string; currency: string; billingInterval: string; regularAmount: number; newUserAmount: number | null }
export interface MetricRows {
  now: Date;
  orgs: OrgRow[];
  brands: BrandRow[];
  tiktokBrandIds: string[];
  posts: PostGroupRow[];
  subs: SubRow[];
  prices: PriceRow[];
  users: { total: number; last7: number; last30: number };
  pageViewSessions30: number;
  earlyAccessSignups: number;
}

export interface Pct { value: number | null; of: number }
const pct = (num: number, den: number): Pct => ({ value: den > 0 ? Math.round((num / den) * 1000) / 10 : null, of: den });
const DAY = 86_400_000;

export function medianHours(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const m = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  return Math.round(m * 10) / 10;
}

/** Monthly list price for one subscription, as { low, high } in its own currency. */
export function monthlyRange(sub: SubRow, prices: PriceRow[]): { low: number; high: number } | null {
  if (sub.plan === 'FREE') return null;
  const override = prices.find((p) => p.tier === sub.plan && p.currency === sub.currency && p.billingInterval === sub.billingInterval);
  let regular: number | null; let newUser: number | null;
  if (override) { regular = override.regularAmount; newUser = override.newUserAmount; }
  else {
    const row = (PLAN_PRICING as any)[sub.plan]?.[sub.currency];
    if (!row) return null;
    const annual = sub.billingInterval === 'ANNUAL';
    regular = annual ? row.regularAnnual : row.regularMonthly;
    newUser = annual ? row.newUserAnnual : row.newUserMonthly;
  }
  if (regular == null) return null;
  const div = sub.billingInterval === 'ANNUAL' ? 12 : 1;
  const low = (newUser ?? regular) / div; const high = regular / div;
  return { low: Math.round(low * 100) / 100, high: Math.round(high * 100) / 100 };
}

export function computeMetrics(r: MetricRows) {
  const brandOrg = new Map(r.brands.map((b) => [b.id, b.organizationId]));
  const connectedOrgs = new Set<string>();
  for (const id of r.tiktokBrandIds) { const o = brandOrg.get(id); if (o) connectedOrgs.add(o); }

  // Per organisation: first and last publication, and publication count.
  const perOrg = new Map<string, { published: number; first: Date | null; last: Date | null; submitted: number }>();
  for (const p of r.posts) {
    const o = brandOrg.get(p.brandId); if (!o) continue;
    const cur = perOrg.get(o) ?? { published: 0, first: null, last: null, submitted: 0 };
    cur.published += p.published; cur.submitted += p.anySubmitted;
    if (p.firstPublishedAt && (!cur.first || p.firstPublishedAt < cur.first)) cur.first = p.firstPublishedAt;
    if (p.lastPublishedAt && (!cur.last || p.lastPublishedAt > cur.last)) cur.last = p.lastPublishedAt;
    perOrg.set(o, cur);
  }
  const orgCreated = new Map(r.orgs.map((o) => [o.id, o.createdAt]));
  const activated = [...perOrg.entries()].filter(([, v]) => v.published >= 1);
  const repeat = activated.filter(([, v]) => v.published >= 2);
  const submittedOrgs = [...perOrg.values()].filter((v) => v.submitted >= 1).length;

  const hours = activated.map(([id, v]) => { const c = orgCreated.get(id); return c && v.first ? (v.first.getTime() - c.getTime()) / 3_600_000 : null; }).filter((h): h is number => h != null && h >= 0);

  // "Still publishing": activated long enough ago, and posted again within the window. This is not a cohort retention curve.
  const still = (days: number) => {
    const eligible = activated.filter(([, v]) => v.first && r.now.getTime() - v.first.getTime() >= days * DAY);
    const kept = eligible.filter(([, v]) => v.last && r.now.getTime() - v.last.getTime() <= days * DAY);
    return pct(kept.length, eligible.length);
  };

  const paying = r.subs.filter((s) => s.plan !== 'FREE' && s.status === 'ACTIVE');
  const trialing = r.subs.filter((s) => s.plan !== 'FREE' && s.status === 'TRIALING').length;
  const pastDue = r.subs.filter((s) => s.plan !== 'FREE' && s.status === 'PAST_DUE').length;
  const mrr: Record<string, { low: number; high: number }> = {};
  let unpriced = 0;
  for (const s of paying) {
    const range = monthlyRange(s, r.prices);
    if (!range) { unpriced++; continue; }
    const cur = mrr[s.currency] ?? { low: 0, high: 0 };
    cur.low = Math.round((cur.low + range.low) * 100) / 100; cur.high = Math.round((cur.high + range.high) * 100) / 100;
    mrr[s.currency] = cur;
  }

  const orgs = r.orgs.length;
  return {
    asOf: r.now.toISOString(),
    measured: {
      websiteSessions30d: r.pageViewSessions30,
      earlyAccessSignups: r.earlyAccessSignups,
      registeredUsers: r.users.total, registered7d: r.users.last7, registered30d: r.users.last30,
      accounts: orgs,
      tiktokConnected: connectedOrgs.size,
      contentSubmitted: submittedOrgs,
      activated: activated.length,
      repeatPublishers: repeat.length,
      payingCustomers: paying.length, trialing, pastDue,
      medianHoursToFirstPublication: medianHours(hours),
    },
    rates: {
      registrationToConnection: pct(connectedOrgs.size, orgs),
      connectionToActivation: pct([...connectedOrgs].filter((id) => (perOrg.get(id)?.published ?? 0) >= 1).length, connectedOrgs.size),
      activation: pct(activated.length, orgs),
      repeatPublishing: pct(repeat.length, activated.length),
      stillPublishing7d: still(7), stillPublishing30d: still(30),
      freeToPaid: pct(paying.length, orgs),
    },
    estimated: {
      monthlyRecurringRevenue: mrr, mrrBasis: 'List prices of active paid subscriptions, shown as a low (new-user price) to high (regular price) range. Not payments received.', unpricedSubscriptions: unpriced,
    },
    notAvailable: ['Cost per signup and customer acquisition cost (no marketing spend is recorded)', 'Revenue actually received (needs the payment provider records)', 'Website visitors who did not load a tracked page'],
  };
}
export type Metrics = ReturnType<typeof computeMetrics>;

/** Where each user stands in the journey, for Customer Success. Counts only, no personal details. */
export interface UserStage { orgId: string; stage: 'REGISTERED' | 'CONNECTED' | 'SUBMITTED' | 'PUBLISHED' | 'REPEAT'; daysSinceSignup: number; daysSinceLastPublish: number | null }
export function userStages(r: MetricRows): UserStage[] {
  const brandOrg = new Map(r.brands.map((b) => [b.id, b.organizationId]));
  const connected = new Set(r.tiktokBrandIds.map((b) => brandOrg.get(b)).filter(Boolean) as string[]);
  const agg = new Map<string, { published: number; submitted: number; last: Date | null }>();
  for (const p of r.posts) {
    const o = brandOrg.get(p.brandId); if (!o) continue;
    const c = agg.get(o) ?? { published: 0, submitted: 0, last: null };
    c.published += p.published; c.submitted += p.anySubmitted;
    if (p.lastPublishedAt && (!c.last || p.lastPublishedAt > c.last)) c.last = p.lastPublishedAt;
    agg.set(o, c);
  }
  return r.orgs.map((o) => {
    const a = agg.get(o.id);
    const stage: UserStage['stage'] = (a?.published ?? 0) >= 2 ? 'REPEAT' : (a?.published ?? 0) === 1 ? 'PUBLISHED' : (a?.submitted ?? 0) >= 1 ? 'SUBMITTED' : connected.has(o.id) ? 'CONNECTED' : 'REGISTERED';
    return { orgId: o.id, stage, daysSinceSignup: Math.floor((r.now.getTime() - o.createdAt.getTime()) / DAY), daysSinceLastPublish: a?.last ? Math.floor((r.now.getTime() - a.last.getTime()) / DAY) : null };
  });
}

const NEXT_STEP: Record<UserStage['stage'], string> = {
  REGISTERED: 'connect their TikTok account', CONNECTED: 'upload their first video', SUBMITTED: 'approve and schedule their first post',
  PUBLISHED: 'publish a second post', REPEAT: 'keep a regular posting rhythm',
};
export const nextStepFor = (stage: UserStage['stage']) => NEXT_STEP[stage];

/** Stuck = has not reached a publication and signed up at least `minDays` ago; or published but quiet for `quietDays`. */
export function stuckUsers(stages: UserStage[], minDays = 3, quietDays = 14): UserStage[] {
  return stages.filter((s) => (s.stage === 'REGISTERED' || s.stage === 'CONNECTED' || s.stage === 'SUBMITTED') ? s.daysSinceSignup >= minDays : (s.daysSinceLastPublish ?? 0) >= quietDays);
}

/** Reads the rows. Aggregates in the database where the data is large; no personal details leave this function. */
export async function gatherMetricRows(prisma: any, now = new Date()): Promise<MetricRows> {
  const d7 = new Date(now.getTime() - 7 * DAY); const d30 = new Date(now.getTime() - 30 * DAY);
  const [orgs, brands, tiktok, postGroups, subs, prices, usersTotal, users7, users30, sessions, signups] = await Promise.all([
    prisma.organization.findMany({ select: { id: true, createdAt: true }, take: 20000 }),
    prisma.brand.findMany({ select: { id: true, organizationId: true }, take: 50000 }),
    prisma.socialAccount.findMany({ where: { platform: 'TIKTOK', status: 'CONNECTED' }, select: { brandId: true }, take: 50000 }),
    prisma.post.groupBy({ by: ['brandId'], where: { status: 'PUBLISHED' }, _count: { _all: true }, _min: { publishedAt: true }, _max: { publishedAt: true } }),
    prisma.subscription.findMany({ select: { plan: true, status: true, currency: true, billingInterval: true }, take: 20000 }),
    prisma.planPrice.findMany({ where: { active: true }, select: { tier: true, currency: true, billingInterval: true, regularAmount: true, newUserAmount: true } }).catch(() => []),
    prisma.user.count(), prisma.user.count({ where: { createdAt: { gte: d7 } } }), prisma.user.count({ where: { createdAt: { gte: d30 } } }),
    prisma.marketingAttributionEvent.findMany({ where: { eventType: 'PAGE_VIEW', createdAt: { gte: d30 } }, distinct: ['sessionId'], select: { sessionId: true }, take: 100000 }).then((x: unknown[]) => x.length).catch(() => 0),
    prisma.earlyAccessSignup.count().catch(() => 0),
  ]);
  const submitted = await prisma.post.groupBy({ by: ['brandId'], where: { status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'NEEDS_APPROVAL'] } }, _count: { _all: true } });
  const sub = new Map<string, number>(submitted.map((g: any) => [g.brandId, g._count._all]));
  const pub = new Map<string, any>(postGroups.map((g: any) => [g.brandId, g]));
  const ids = new Set<string>([...sub.keys(), ...pub.keys()]);
  const posts: PostGroupRow[] = [...ids].map((brandId) => ({ brandId, published: pub.get(brandId)?._count._all ?? 0, firstPublishedAt: pub.get(brandId)?._min.publishedAt ?? null, lastPublishedAt: pub.get(brandId)?._max.publishedAt ?? null, anySubmitted: sub.get(brandId) ?? 0 }));
  return { now, orgs, brands, tiktokBrandIds: tiktok.map((t: any) => t.brandId), posts, subs, prices, users: { total: usersTotal, last7: users7, last30: users30 }, pageViewSessions30: sessions, earlyAccessSignups: signups };
}
