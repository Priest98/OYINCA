import { PlanTier, BillingInterval } from '@prisma/client';
import type { SupportedCurrency } from '../plans.config';

/**
 * Everything the rest of the billing system needs from a payment provider,
 * so provider-specific code (Stripe today; Paddle/LemonSqueezy/whatever
 * tomorrow) never leaks outside providers/*.ts. BillingService and the
 * controller only ever talk to this interface.
 */
export interface CheckoutSessionResult {
  url: string;
}

export interface PortalSessionResult {
  url: string;
}

/** A provider-agnostic shape for the fields BillingService needs from a webhook-carried subscription object. */
export interface NormalizedSubscriptionEvent {
  providerCustomerId: string;
  providerSubscriptionId: string;
  /**
   * Set when the provider's own subscription object carries it directly
   * (Stripe: subscription_data.metadata.organizationId, set at checkout and
   * read straight back off the webhook payload -- no extra API call).
   * Paystack's Subscription object has no metadata field at all (only its
   * Transaction and Customer objects do, and neither is wired to carry
   * organizationId today), so this is undefined for Paystack events; the
   * first-link lookup falls back to matching by provider customer/
   * subscription id in that case. See BillingService.applySubscriptionEvent.
   */
  organizationId?: string;
  /**
   * Provider-verified customer email. Paystack subscription objects do not
   * retain transaction metadata, so this is a guarded first-webhook fallback
   * for accounts that belong to exactly one Oyinca organization.
   */
  customerEmail?: string;
  billingInterval: BillingInterval;
  plan: PlanTier;
  /** Derived from the provider's own Price/line-item currency, not guessed -- what the customer is actually being charged in. */
  currency: SupportedCurrency;
  status: 'ACTIVE' | 'TRIALING' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
}

/** A provider-agnostic invoice/receipt line as shown in the billing history. Amounts are in the currency's minor unit (cents/kobo). */
export interface BillingInvoice {
  /** Provider's own id for the charge/invoice. */
  id: string;
  /** Human-readable number or reference, when the provider has one. */
  number: string | null;
  /** When the charge happened (or the invoice was created). ISO string. */
  date: string;
  status: 'paid' | 'open' | 'failed' | 'refunded' | 'void' | 'unknown';
  amountMinor: number;
  currency: string;
  /** What was billed for, as the provider describes it. Null when the provider doesn't say. */
  description: string | null;
  /** A hosted receipt/invoice URL, only when the provider supplies a real one. */
  url: string | null;
  /** A direct PDF link, only when the provider supplies a real one. */
  pdfUrl: string | null;
}

/** The customer's default card, masked. Never carries a full number. */
export interface BillingPaymentMethod {
  kind: 'card' | 'bank' | 'other';
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
}

export interface PaymentProvider {
  readonly name: string;

  /** Recent charges for this customer, newest first. Read-only; no local copy is kept. */
  listInvoices(params: { providerCustomerId: string | null; providerSubscriptionId: string | null; limit: number }): Promise<BillingInvoice[]>;

  /** The customer's default payment method, masked, or null when the provider has none on file. */
  getPaymentMethod(params: { providerCustomerId: string | null; providerSubscriptionId: string | null }): Promise<BillingPaymentMethod | null>;

  /** Starts a hosted checkout flow for the given plan+currency; success/cancel redirect back into the app. */
  createCheckoutSession(params: {
    organizationId: string;
    userEmail: string;
    plan: Exclude<PlanTier, 'FREE'>;
    currency: SupportedCurrency;
    billingInterval: BillingInterval;
    existingProviderCustomerId: string | null;
    successUrl: string;
    cancelUrl: string;
  }): Promise<CheckoutSessionResult>;

  /**
   * Hosted "manage my billing" page (update card, view invoices, cancel) --
   * avoids Oyinca ever storing card details. Different providers key this off
   * different things (Stripe: customer id; Paystack: subscription code), so
   * both are passed through and each implementation uses whichever it
   * needs.
   */
  createPortalSession(params: {
    providerCustomerId: string | null;
    providerSubscriptionId: string | null;
    returnUrl: string;
  }): Promise<PortalSessionResult>;

  /**
   * Verifies the raw request body against the provider's signature header.
   * Throws if the signature is invalid -- callers must never process an
   * unverified payload as if it were real.
   */
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string): { id: string; type: string; data: unknown };

  /**
   * Normalizes a provider-specific subscription payload into the shape
   * BillingService understands, or null if the event type isn't
   * subscription-related. Async because a provider may need to call back
   * out to its own API for the canonical current state rather than trusting
   * a webhook payload's shape for every event type (Paystack: most event
   * types only carry a subscription_code, not the full plan/currency, so
   * this fetches the authoritative record instead of guessing from partial
   * payload shapes).
   */
  extractSubscriptionEvent(eventType: string, data: unknown): Promise<NormalizedSubscriptionEvent | null>;
}
