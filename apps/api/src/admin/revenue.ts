import { PLAN_PRICING, PlanPricing, SupportedCurrency, SUPPORTED_CURRENCIES } from '../billing/plans.config';

type Tier = 'FREE' | 'PRO' | 'CREATOR' | 'AGENCY';
export type PriceCatalogue = Record<Tier, Record<SupportedCurrency, PlanPricing>>;
/** An admin price edit (active PlanPrice row), whole currency units. */
export type PriceOverride = { tier: string; currency: string; billingInterval: string; regularAmount: number; newUserAmount: number | null };

/**
 * plans.config prices with admin edits (active PlanPrice rows) on top: the
 * same precedence checkout uses (PricingAdminService.getEffectivePricing).
 */
export function mergePriceCatalogue(overrides: PriceOverride[]): PriceCatalogue {
  const out = JSON.parse(JSON.stringify(PLAN_PRICING)) as PriceCatalogue;
  for (const o of overrides) {
    const cell = (out as any)[o.tier]?.[o.currency] as PlanPricing | undefined;
    if (!cell) continue;
    if (o.billingInterval === 'ANNUAL') { cell.regularAnnual = o.regularAmount; cell.newUserAnnual = o.newUserAmount; }
    else { cell.regularMonthly = o.regularAmount; cell.newUserMonthly = o.newUserAmount; }
  }
  return out;
}

/**
 * What a subscription on this cell is actually charged per month. Checkout
 * charges the new-user price when one is set, else the regular price; the
 * regular price is otherwise only a "was" price on the pricing page.
 */
export function chargedMonthly(catalogue: PriceCatalogue, plan: Tier, currency: SupportedCurrency, interval: 'MONTHLY' | 'ANNUAL'): number | null {
  const p = catalogue[plan]?.[currency];
  if (!p) return null;
  if (interval === 'ANNUAL') {
    const annual = p.newUserAnnual ?? p.regularAnnual;
    return annual ? annual / 12 : null;
  }
  return p.newUserMonthly ?? p.regularMonthly;
}

/**
 * How each subscription counts for revenue. Only a subscription the payment
 * provider manages (provider set) is ever revenue; one an admin or the early
 * access programme granted (provider null) is complimentary, however good it
 * looks. A record existing never means money was collected.
 *
 *   paid          provider-managed, ACTIVE or PAST_DUE (PAST_DUE is flagged)
 *   trial         provider-managed, TRIALING (a card-backed trial, not yet paid)
 *   complimentary paid tier, no provider, not lapsed (granted Pro/Agency)
 *   free          everything else: Free, cancelled, expired, lapsed grants
 */
export type SubscriptionRow = {
  plan: 'FREE' | 'PRO' | 'CREATOR' | 'AGENCY';
  status: 'ACTIVE' | 'TRIALING' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';
  provider: string | null;
  currency: string;
  billingInterval: 'MONTHLY' | 'ANNUAL';
  currentPeriodEnd: Date | null;
};

export type RevenueClass = 'paid' | 'trial' | 'complimentary' | 'free';

export function classifySubscription(row: SubscriptionRow, now = Date.now()): RevenueClass {
  if (row.plan === 'FREE') return 'free';
  if (row.provider) {
    if (row.status === 'ACTIVE' || row.status === 'PAST_DUE') return 'paid';
    if (row.status === 'TRIALING') return 'trial';
    return 'free';
  }
  const live = row.status === 'ACTIVE' || row.status === 'TRIALING';
  const lapsed = row.currentPeriodEnd !== null && row.currentPeriodEnd.getTime() <= now;
  return live && !lapsed ? 'complimentary' : 'free';
}

export type RevenueSummary = {
  counts: Record<RevenueClass, number>;
  pastDue: number;
  byPlan: Record<string, Record<RevenueClass, number>>;
  /** Monthly charged price of paid subscriptions, per currency (annual ÷ 12). Never summed across currencies. */
  mrrByCurrency: Record<SupportedCurrency, number>;
};

/**
 * `withoutRecord`: organizations that have no Subscription row yet (created
 * before billing; EntitlementsService treats them as Free and backfills the
 * row on first use). They count as Free so totals match the workspace count.
 */
export function summarizeRevenue(rows: SubscriptionRow[], now = Date.now(), catalogue: PriceCatalogue = PLAN_PRICING as PriceCatalogue, withoutRecord = 0): RevenueSummary {
  const counts: Record<RevenueClass, number> = { paid: 0, trial: 0, complimentary: 0, free: 0 };
  const byPlan: Record<string, Record<RevenueClass, number>> = {};
  const mrrByCurrency: Record<SupportedCurrency, number> = { USD: 0, GBP: 0, NGN: 0 };
  let pastDue = 0;
  for (const row of rows) {
    const cls = classifySubscription(row, now);
    counts[cls] += 1;
    byPlan[row.plan] = byPlan[row.plan] || { paid: 0, trial: 0, complimentary: 0, free: 0 };
    byPlan[row.plan][cls] += 1;
    if (cls !== 'paid') continue;
    if (row.status === 'PAST_DUE') { pastDue += 1; continue; } // not collecting, so not MRR
    const currency = (SUPPORTED_CURRENCIES as readonly string[]).includes(row.currency) ? (row.currency as SupportedCurrency) : 'USD';
    const monthly = chargedMonthly(catalogue, row.plan, currency, row.billingInterval);
    if (monthly) mrrByCurrency[currency] += monthly;
  }
  if (withoutRecord > 0) {
    counts.free += withoutRecord;
    byPlan.FREE = byPlan.FREE || { paid: 0, trial: 0, complimentary: 0, free: 0 };
    byPlan.FREE.free += withoutRecord;
  }
  for (const c of Object.keys(mrrByCurrency) as SupportedCurrency[]) mrrByCurrency[c] = Math.round(mrrByCurrency[c] * 100) / 100;
  return { counts, pastDue, byPlan, mrrByCurrency };
}

const PAYMENT_OK = /(invoice\.paid|invoice\.payment_succeeded|charge\.succeeded|charge\.success|payment_intent\.succeeded)/;
const PAYMENT_FAILED = /(invoice\.payment_failed|charge\.failed|payment_intent\.payment_failed)/;

/** Payment outcomes as reported by the provider's own webhooks. */
export function classifyPaymentEvent(type: string): 'succeeded' | 'failed' | null {
  if (PAYMENT_OK.test(type)) return 'succeeded';
  if (PAYMENT_FAILED.test(type)) return 'failed';
  return null;
}
