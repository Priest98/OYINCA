"use client";

import { apiFetch, brandFetch } from './api';
import { type Currency } from './currency';

export type PlanTier = 'FREE' | 'PRO' | 'CREATOR' | 'AGENCY';
export type SubscriptionStatus = 'ACTIVE' | 'TRIALING' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';

export interface PlanEntitlements {
  tier: PlanTier;
  displayName: string;
  tagline: string;
  maxBrands: number;
  maxSocialAccountsPerBrand: number;
  maxTeamMembers: number;
  maxMonthlyPosts: number;
  maxMonthlyAiGenerations: number;
  maxStorageBytes: number;
  autopilotLevel: 'basic' | 'advanced';
  analyticsLevel: 'basic' | 'advanced';
  businessBrainLevel: 'basic' | 'advanced';
  aiRecommendations: boolean;
  contentRepurposing: boolean;
  clientManagement: boolean;
  whiteLabel: boolean;
  prioritySupport: boolean;
}

export type BillingInterval = 'MONTHLY' | 'ANNUAL';

export interface PlanPricing {
  regularMonthly: number | null;
  newUserMonthly: number | null;
  /** Total charged once a year (not a monthly rate) -- always 10x the matching monthly figure. Null wherever the monthly figure is null. */
  regularAnnual: number | null;
  newUserAnnual: number | null;
}

export interface BillingSummary {
  plan: PlanTier;
  subscribedPlan: PlanTier;
  status: SubscriptionStatus;
  /** What currency the active subscription is actually being charged in -- 'USD' (the schema default) for orgs that have never completed a paid checkout. */
  currency: Currency;
  /** Which billing cycle the active subscription is on -- 'MONTHLY' (the schema default) for orgs that have never completed a paid checkout. */
  billingInterval: BillingInterval;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  /** A real provider billing account exists (so Manage billing, invoices and a payment method can exist). False for the free plan and for plans set without a checkout. */
  hasBillingAccount: boolean;
  /** True exactly once, right after a genuine upgrade to Pro/Agency, until the user dismisses the welcome moment (see ProActivationModal). */
  showProActivation: boolean;
  entitlements: PlanEntitlements;
  usage: {
    aiGenerations: { used: number; limit: number };
    posts: { used: number; limit: number };
    storage: { used: number; limit: number };
    /** Live counts, not period counters -- disconnecting an account frees the slot immediately. */
    socialAccounts: { used: number; limit: number };
    clients: { used: number; limit: number };
    periodStart: string;
    periodEnd: string;
  };
}

/** Public plan catalogue -- no auth, safe for the marketing site. Pricing is nested per currency (USD/GBP/NGN); the server decides which currency a customer is billed in (getBillingMarket). */
export function getPlans() {
  return apiFetch<{ plans: PlanEntitlements[]; pricing: Record<PlanTier, Record<Currency, PlanPricing>> }>('/billing/plans');
}

export function getBillingSummary() {
  return brandFetch<BillingSummary>('/billing');
}

/** Currency defaults to the visitor's browser-detected currency (see lib/currency.ts) if not passed explicitly; billingInterval defaults to MONTHLY. */
/**
 * The server decides the currency from the customer's market
 * (apps/api/src/billing/billing-market.ts); the browser never sends one.
 * `billingCountry` is only used by the server when it can't tell where the
 * customer is.
 */
export async function startCheckout(plan: 'PRO' | 'CREATOR' | 'AGENCY', billingInterval?: BillingInterval, billingCountry?: BillingCountry): Promise<void> {
  const { url } = await brandFetch<{ url: string }>('/billing/checkout', {
    method: 'POST',
    body: JSON.stringify({ plan, billingInterval: billingInterval || 'MONTHLY', ...(billingCountry ? { billingCountry } : {}) }),
  });
  window.location.href = url;
}

export async function openBillingPortal(): Promise<void> {
  const { url } = await brandFetch<{ url: string }>('/billing/portal', { method: 'POST' });
  window.location.href = url;
}

/** Dismisses the one-time Pro/Agency activation welcome moment -- see BillingSummary.showProActivation. */
export async function markProActivationSeen(): Promise<void> {
  await brandFetch('/billing/activation-seen', { method: 'POST' });
}

/**
 * LOCAL DEV / QA ONLY -- calls the NODE_ENV-gated backend endpoint (see
 * BillingController.devSetPlan) that instantly switches the caller's own
 * org plan for testing Pro/Agency-gated features without a payment
 * provider, which isn't configured in local dev at all. The backend
 * enforces the NODE_ENV check independently; this is just the client for it.
 */
export async function devSetPlan(plan: PlanTier): Promise<{ organizationId: string; plan: PlanTier; status: SubscriptionStatus }> {
  return brandFetch('/billing/dev-set-plan', { method: 'POST', body: JSON.stringify({ plan }) });
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

/** Which of the three contextual-upgrade stages a usage percentage falls into (see #19 in the spec) -- null means "don't show anything". */
export function usageStage(percentUsed: number): 'approaching' | 'near' | 'reached' | null {
  if (percentUsed >= 100) return 'reached';
  if (percentUsed >= 90) return 'near';
  if (percentUsed >= 70) return 'approaching';
  return null;
}

export type BillingCountry = 'NG' | 'GB' | 'OTHER';
export interface BillingMarket {
  currency: Currency;
  country: string | null;
  source: 'subscription' | 'location' | 'chosen' | 'default';
  /** Location unknown: the customer may confirm their billing country. */
  canChooseCountry: boolean;
}

/** Which market this customer is billed in, as decided by the server (same rule checkout uses). */
export async function getBillingMarket(billingCountry?: BillingCountry): Promise<BillingMarket> {
  return brandFetch<BillingMarket>(`/billing/market${billingCountry ? `?country=${billingCountry}` : ''}`);
}


export interface BillingInvoice {
  id: string;
  number: string | null;
  date: string;
  status: 'paid' | 'open' | 'failed' | 'refunded' | 'void' | 'unknown';
  /** Minor units (cents/kobo). */
  amountMinor: number;
  currency: string;
  description: string | null;
  url: string | null;
  pdfUrl: string | null;
}
export interface BillingPaymentMethod {
  kind: 'card' | 'bank' | 'other';
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
}
export type BillingReadStatus = 'ok' | 'none' | 'unavailable';

/** Billing history from the payment provider (never stored locally). */
export function getInvoices() {
  return brandFetch<{ status: BillingReadStatus; invoices: BillingInvoice[] }>('/billing/invoices');
}

/** The masked default payment method, or an explicit empty/unavailable state. */
export function getPaymentMethod() {
  return brandFetch<{ status: BillingReadStatus; method: BillingPaymentMethod | null }>('/billing/payment-method');
}
