import { PLAN_PRICING, SupportedCurrency, SUPPORTED_CURRENCIES } from '../billing/plans.config';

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
  /** Monthly list price of paid subscriptions, per currency (annual ÷ 12). Never summed across currencies. */
  mrrByCurrency: Record<SupportedCurrency, number>;
};

export function summarizeRevenue(rows: SubscriptionRow[], now = Date.now()): RevenueSummary {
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
    const price = PLAN_PRICING[row.plan][currency];
    const monthly = row.billingInterval === 'ANNUAL' && price.regularAnnual ? price.regularAnnual / 12 : price.regularMonthly;
    if (monthly) mrrByCurrency[currency] += monthly;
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
