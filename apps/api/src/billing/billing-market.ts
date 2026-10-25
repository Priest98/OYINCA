import { DEFAULT_CURRENCY, type SupportedCurrency } from './plans.config';

/**
 * Which market (and so which fixed price table and currency) a customer is
 * billed in. The server decides; the browser never picks a currency. Order:
 *   1. A live paid subscription keeps its currency, so the pricing page,
 *      checkout, renewals and billing history always agree.
 *   2. The request's country (Vercel sets x-vercel-ip-country at the edge).
 *   3. Only when no country is known: the billing country the customer
 *      chose, else the default (USD).
 * Location is a starting point, not proof: the payment provider still takes
 * the card and billing details at checkout. Prices come from the fixed
 * per-market table in plans.config.ts (no live exchange rates).
 */
const COUNTRY_CURRENCY: Record<string, SupportedCurrency> = { NG: 'NGN', GB: 'GBP' };
/** Billing countries a customer can confirm when their location is unknown. */
export const BILLING_COUNTRIES = ['NG', 'GB', 'OTHER'] as const;
export type BillingCountry = (typeof BILLING_COUNTRIES)[number];

const PAID_STATUSES = new Set(['ACTIVE', 'TRIALING', 'PAST_DUE']);

export interface BillingMarket {
  currency: SupportedCurrency;
  /** ISO country the decision came from, when known. */
  country: string | null;
  source: 'subscription' | 'location' | 'chosen' | 'default';
  /** True when the location is unknown and the customer may confirm their billing country. */
  canChooseCountry: boolean;
}

export function currencyForCountry(country: string | null | undefined): SupportedCurrency {
  if (!country) return DEFAULT_CURRENCY;
  return COUNTRY_CURRENCY[country.trim().toUpperCase()] ?? DEFAULT_CURRENCY;
}

/** The edge-provided country for a request, or null (local dev, unknown). */
export function requestCountry(headers: Record<string, string | string[] | undefined>): string | null {
  for (const name of ['x-vercel-ip-country', 'cf-ipcountry']) {
    const raw = headers[name];
    const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase();
    // XX / T1 are "unknown" / Tor in edge geolocation, not real countries.
    if (value && /^[A-Z]{2}$/.test(value) && value !== 'XX' && value !== 'T1') return value;
  }
  return null;
}

export function resolveBillingMarket(input: {
  subscription?: { plan: string; status: string; currency: string; providerSubscriptionId?: string | null } | null;
  requestCountry: string | null;
  chosenCountry?: string | null;
}): BillingMarket {
  const sub = input.subscription;
  if (sub && sub.plan !== 'FREE' && PAID_STATUSES.has(sub.status) && sub.providerSubscriptionId) {
    const currency = (['USD', 'GBP', 'NGN'] as const).find((c) => c === sub.currency) ?? DEFAULT_CURRENCY;
    return { currency, country: null, source: 'subscription', canChooseCountry: false };
  }
  if (input.requestCountry) {
    return { currency: currencyForCountry(input.requestCountry), country: input.requestCountry, source: 'location', canChooseCountry: false };
  }
  const chosen = input.chosenCountry?.trim().toUpperCase();
  if (chosen && (BILLING_COUNTRIES as readonly string[]).includes(chosen)) {
    return { currency: currencyForCountry(chosen === 'OTHER' ? null : chosen), country: chosen === 'OTHER' ? null : chosen, source: 'chosen', canChooseCountry: true };
  }
  return { currency: DEFAULT_CURRENCY, country: null, source: 'default', canChooseCountry: true };
}
