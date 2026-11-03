import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { resolveBillingMarket } from './billing-market';
import { PrismaService } from '../prisma/prisma.service';
import { PlanTier, SubscriptionStatus, BillingInterval } from '@prisma/client';
import type { BillingInvoice, BillingPaymentMethod, NormalizedSubscriptionEvent, PaymentProvider } from './providers/payment-provider.interface';
import { StripeProviderService } from './providers/stripe-provider.service';
import { PaystackProviderService } from './providers/paystack-provider.service';
import { EntitlementsService } from './entitlements.service';
import { UsageService } from './usage.service';
import { getAppUrl } from '../common/app-url.util';
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES, getPlanEntitlements } from './plans.config';
import type { SupportedCurrency } from './plans.config';
import type { OrganizationContext } from '../common/organization-context.service';

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private prisma: PrismaService,
    private stripeProvider: StripeProviderService,
    private paystackProvider: PaystackProviderService,
    private entitlementsService: EntitlementsService,
    private usageService: UsageService,
    @Optional() private featureFlags?: FeatureFlagsService,
  ) {}

  /**
   * Which provider actually handles a checkout in this currency. Paystack
   * has no real GBP support (see PaystackProviderService's header comment),
   * so NGN is the only currency it's ever asked to charge -- USD and GBP
   * both go to Stripe, which supports both natively (plus Apple/Google Pay
   * and, for GBP, Bacs Direct Debit). This is the one place that decision
   * lives; nothing else should be picking a provider by currency.
   */
  private providerForCurrency(currency: SupportedCurrency): PaymentProvider {
    return currency === 'NGN' ? this.paystackProvider : this.stripeProvider;
  }

  /** Looks up the provider an *existing* subscription was created through, by the name persisted on Subscription.provider at webhook time. */
  private providerByName(name: string | null): PaymentProvider {
    if (name === 'paystack') return this.paystackProvider;
    if (name === 'stripe') return this.stripeProvider;
    throw new BadRequestException(`No billing provider on this subscription (provider="${name}") -- upgrade first to create one.`);
  }

  getPlanSummaryFromContext(context: OrganizationContext) {
    return {
      plan: context.effectivePlan,
      subscribedPlan: context.subscription.plan,
      status: context.subscription.status,
      entitlements: context.entitlements,
    };
  }

  async getBillingSummary(brandId: string) {
    const organizationId = await this.entitlementsService.getOrganizationIdForBrand(brandId);
    const subscription = await this.entitlementsService.getSubscription(organizationId);
    const effectivePlan = this.entitlementsService.effectivePlan(subscription);
    const entitlements = getPlanEntitlements(effectivePlan);
    const period = this.usageService.getCurrentPeriod();

    // Countable (non-metered) entitlements. These are live counts rather
    // than period counters -- disconnecting an account frees the slot
    // immediately, so a stored tally would drift. Clients only matter on a
    // plan that allows more than one, but the number is cheap and lets the
    // UI decide whether to show it.
    const [usage, storageAggregate, socialAccountCount, clientCount] = await Promise.all([
      this.usageService.getAllUsage(organizationId),
      this.prisma.mediaAsset.aggregate({
        // Same rule as EntitlementsService.checkStorageUsage: only stored files count.
        where: { brand: { organizationId }, blobUrl: { not: null } },
        _sum: { sizeBytes: true },
      }),
      this.prisma.socialAccount.count({ where: { brand: { organizationId } } }),
      this.prisma.brand.count({ where: { organizationId } }),
    ]);

    const storageUsed = storageAggregate._sum.sizeBytes ?? 0;
    return {
      plan: effectivePlan,
      subscribedPlan: subscription.plan,
      status: subscription.status,
      currency: subscription.currency as SupportedCurrency,
      billingInterval: subscription.billingInterval,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      currentPeriodEnd: subscription.currentPeriodEnd,
      /** True once a real provider checkout created a billing account, so "Manage billing", invoices and a payment method can exist. A plan set without one (admin grant, local dev) has none. */
      hasBillingAccount: Boolean(subscription.provider && (subscription.providerCustomerId || subscription.providerSubscriptionId)),
      // Drives the one-time "Welcome to Pro/Agency" activation moment (see
      // Subscription.proActivationSeenAt's own doc comment for the full
      // reset rules). effectivePlan, not the raw subscribedPlan, so a
      // lapsed subscription that's fallen back to FREE access never shows
      // an upgrade celebration it's no longer entitled to.
      showProActivation: effectivePlan !== PlanTier.FREE && subscription.proActivationSeenAt === null,
      entitlements,
      usage: {
        aiGenerations: { used: usage.AI_GENERATION, limit: entitlements.maxMonthlyAiGenerations },
        posts: { used: usage.POST_PUBLISHED, limit: entitlements.maxMonthlyPosts },
        storage: { used: storageUsed, limit: entitlements.maxStorageBytes },
        // maxSocialAccountsPerBrand is a per-brand ceiling; for a single-brand
        // Free/Pro org that equals the org total, and for Agency the useful
        // comparison is still per-brand, so the limit is reported as-is
        // rather than multiplied by brand count (which would imply a pooled
        // allowance that isn't how the entitlement is enforced).
        socialAccounts: { used: socialAccountCount, limit: entitlements.maxSocialAccountsPerBrand },
        clients: { used: clientCount, limit: entitlements.maxBrands },
        periodStart: period.start,
        periodEnd: period.end,
      },
    };
  }

  async startCheckout(
    brandId: string,
    userEmail: string,
    plan: 'PRO' | 'CREATOR' | 'AGENCY',
    market: { requestCountry: string | null; chosenCountry?: string | null },
    requestedInterval?: string,
  ) {
    await this.featureFlags?.assertEnabled('NEW_PURCHASES', 'New purchases are paused for now. Your current plan is unaffected.');
    const organizationId = await this.entitlementsService.getOrganizationIdForBrand(brandId);
    const subscription = await this.entitlementsService.getSubscription(organizationId);
    const appUrl = getAppUrl();

    // The server decides the market and currency (billing-market.ts); a
    // currency sent by the browser is never used, so the charge always
    // matches the regional price this server showed.
    const { currency } = resolveBillingMarket({ subscription, ...market });

    const billingInterval: BillingInterval =
      requestedInterval === BillingInterval.ANNUAL ? BillingInterval.ANNUAL : BillingInterval.MONTHLY;

    const provider = this.providerForCurrency(currency);

    // A providerCustomerId only means something to the provider that issued
    // it -- an org that previously paid via Paystack (NGN) has a Paystack
    // customer code, not a Stripe customer id. Now that currency picks the
    // provider, a currency switch (e.g. NGN -> USD) can mean switching
    // providers too, so a mismatched id must never be forwarded: Stripe
    // would try to look up a customer that doesn't exist in its own
    // account and fail the whole checkout.
    const existingProviderCustomerId =
      subscription.provider === provider.name ? subscription.providerCustomerId : null;

    return provider.createCheckoutSession({
      organizationId,
      userEmail,
      plan: PlanTier[plan] as Exclude<PlanTier, 'FREE'>,
      currency,
      billingInterval,
      existingProviderCustomerId,
      successUrl: `${appUrl}/dashboard/settings?tab=billing&checkout=success`,
      cancelUrl: `${appUrl}/dashboard/settings?tab=billing&checkout=cancelled`,
    });
  }

  /** The market this customer is billed in, for the billing page (same rule checkout uses). */
  async getBillingMarket(brandId: string, market: { requestCountry: string | null; chosenCountry?: string | null }) {
    const organizationId = await this.entitlementsService.getOrganizationIdForBrand(brandId);
    const subscription = await this.entitlementsService.getSubscription(organizationId);
    return resolveBillingMarket({ subscription, ...market });
  }

  /** LOCAL DEV / QA ONLY -- see the NODE_ENV guard in BillingController.devSetPlan, the actual enforcement point. */
  async devSetPlan(brandId: string, plan: PlanTier) {
    const organizationId = await this.entitlementsService.getOrganizationIdForBrand(brandId);
    const existing = await this.prisma.subscription.findUnique({ where: { organizationId } });
    // Same "reset on genuine upgrade" rule as the real webhook path, so the
    // activation moment is actually testable locally without a payment
    // provider.
    const resetActivation = plan !== PlanTier.FREE && plan !== existing?.plan;
    const subscription = await this.prisma.subscription.upsert({
      where: { organizationId },
      update: { plan, status: SubscriptionStatus.ACTIVE, ...(resetActivation ? { proActivationSeenAt: null } : {}) },
      create: { organizationId, plan, status: SubscriptionStatus.ACTIVE },
    });
    return { organizationId, plan: subscription.plan, status: subscription.status };
  }

  /** Called once the user dismisses the Pro/Agency activation welcome moment (see Subscription.proActivationSeenAt). */
  async markActivationSeen(brandId: string) {
    const organizationId = await this.entitlementsService.getOrganizationIdForBrand(brandId);
    await this.prisma.subscription.update({
      where: { organizationId },
      data: { proActivationSeenAt: new Date() },
    });
    return { ok: true };
  }

  /**
   * Billing history, straight from the payment provider (nothing is stored
   * locally, so there is no migration and no stale copy). Returns an explicit
   * state instead of throwing: a provider outage must not break the billing
   * page, and an org that has never paid simply has no history.
   */
  async getInvoices(brandId: string): Promise<{ status: 'ok' | 'none' | 'unavailable'; invoices: BillingInvoice[] }> {
    const organizationId = await this.entitlementsService.getOrganizationIdForBrand(brandId);
    const subscription = await this.entitlementsService.getSubscription(organizationId);
    if (!subscription.provider || (!subscription.providerCustomerId && !subscription.providerSubscriptionId)) return { status: 'none', invoices: [] };
    try {
      const invoices = await this.providerByName(subscription.provider).listInvoices({
        providerCustomerId: subscription.providerCustomerId,
        providerSubscriptionId: subscription.providerSubscriptionId,
        limit: 24,
      });
      return { status: invoices.length ? 'ok' : 'none', invoices };
    } catch (error) {
      this.logger.warn(`Invoice history unavailable (${subscription.provider}): ${error instanceof Error ? error.message : 'unknown error'}`);
      return { status: 'unavailable', invoices: [] };
    }
  }

  /** The masked default payment method, or an explicit empty/unavailable state. Never returns a full card number. */
  async getPaymentMethod(brandId: string): Promise<{ status: 'ok' | 'none' | 'unavailable'; method: BillingPaymentMethod | null }> {
    const organizationId = await this.entitlementsService.getOrganizationIdForBrand(brandId);
    const subscription = await this.entitlementsService.getSubscription(organizationId);
    if (!subscription.provider || (!subscription.providerCustomerId && !subscription.providerSubscriptionId)) return { status: 'none', method: null };
    try {
      const method = await this.providerByName(subscription.provider).getPaymentMethod({
        providerCustomerId: subscription.providerCustomerId,
        providerSubscriptionId: subscription.providerSubscriptionId,
      });
      return { status: method ? 'ok' : 'none', method };
    } catch (error) {
      this.logger.warn(`Payment method unavailable (${subscription.provider}): ${error instanceof Error ? error.message : 'unknown error'}`);
      return { status: 'unavailable', method: null };
    }
  }

  async openBillingPortal(brandId: string) {
    const organizationId = await this.entitlementsService.getOrganizationIdForBrand(brandId);
    const subscription = await this.entitlementsService.getSubscription(organizationId);
    // Which of these is required depends on the active provider (Stripe
    // needs providerCustomerId, Paystack needs providerSubscriptionId) --
    // both are passed through and PaymentProvider.createPortalSession picks
    // whichever it needs, so the check here is just "has this org ever
    // completed a paid checkout at all".
    if (!subscription.providerCustomerId && !subscription.providerSubscriptionId) {
      throw new BadRequestException('No billing account yet -- upgrade first to create one.');
    }
    const appUrl = getAppUrl();
    return this.providerByName(subscription.provider).createPortalSession({
      providerCustomerId: subscription.providerCustomerId,
      providerSubscriptionId: subscription.providerSubscriptionId,
      returnUrl: `${appUrl}/dashboard/settings?tab=billing`,
    });
  }

  /**
   * The only place a Subscription row gets written from a payment event.
   * Requires the raw request body (see billing.controller.ts + the express
   * middleware wired in backendPort.ts) so the provider's signature can be
   * verified against the exact bytes it signed -- a re-serialized/parsed
   * JSON body would fail verification even for a genuine event.
   *
   * Both providers post to the same /billing/webhook URL now (configure
   * both the Stripe and Paystack dashboards to point here) -- which one
   * sent this request is determined by which signature header is present,
   * exactly like the header check this replaces used to assume only one
   * provider could ever be configured at a time.
   */
  async handleWebhook(rawBody: Buffer, stripeSignature?: string, paystackSignature?: string): Promise<{ received: boolean }> {
    const provider = stripeSignature ? this.stripeProvider : paystackSignature ? this.paystackProvider : null;
    if (!provider) {
      throw new BadRequestException('No recognized webhook signature header (stripe-signature / x-paystack-signature).');
    }
    const event = provider.verifyWebhookSignature(rawBody, (stripeSignature ?? paystackSignature)!);

    // Idempotency: providers retry webhook delivery on any non-2xx response
    // or timeout, so the same event id can arrive more than once.
    const alreadyProcessed = await this.prisma.billingWebhookEvent.findUnique({
      where: { provider_eventId: { provider: provider.name, eventId: event.id } },
    });
    if (alreadyProcessed) {
      this.logger.log(`[billing_event] Duplicate webhook ${event.id} (${event.type}) -- already processed, skipping.`);
      return { received: true };
    }

    const normalized = await provider.extractSubscriptionEvent(event.type, event.data);
    if (normalized) {
      await this.applySubscriptionEvent(normalized, provider.name);
    } else {
      this.logger.log(`[billing_event] Webhook ${event.type} received, no subscription state change needed.`);
    }

    await this.prisma.billingWebhookEvent.create({
      data: { provider: provider.name, eventId: event.id, type: event.type },
    });

    return { received: true };
  }

  private async applySubscriptionEvent(normalized: NormalizedSubscriptionEvent, providerName: string) {
    // Prefer matching by organizationId when the provider surfaced one
    // (Stripe does, via subscription_data.metadata set at checkout -- see
    // StripeProviderService.extractSubscriptionEvent). This is what makes
    // the very first webhook for a brand-new checkout linkable at all: the
    // Subscription row for this org already exists (created FREE at signup/
    // first-touch, see EntitlementsService.getSubscription) but has no
    // providerCustomerId/providerSubscriptionId yet, so the old id-only
    // match below can never find it on a first purchase.
    //
    // Paystack's Subscription object has no metadata field (only its
    // Transaction/Customer objects do, and neither is wired to carry
    // organizationId today), so normalized.organizationId is always
    // undefined for Paystack events -- known gap, falls through to the
    // id-only match, which still works for every event *after* the first
    // one since providerCustomerId/providerSubscriptionId get persisted
    // below once linked.
    let existing = normalized.organizationId
      ? await this.prisma.subscription.findUnique({ where: { organizationId: normalized.organizationId } })
      : null;

    if (!existing) {
      existing = await this.prisma.subscription.findFirst({
        where: {
          OR: [
            { providerSubscriptionId: normalized.providerSubscriptionId },
            { providerCustomerId: normalized.providerCustomerId },
          ],
        },
      });
    }

    // Paystack does not copy Initialize Transaction metadata onto its
    // Subscription object. On the first subscription webhook there is
    // therefore no stored provider id to match yet. Its canonical customer
    // object does carry a verified email, so use that only when the email
    // resolves to exactly one organization membership. Refusing ambiguous
    // matches prevents a user who belongs to multiple workspaces from having
    // a payment attached to an arbitrary one.
    if (!existing && providerName === 'paystack' && normalized.customerEmail) {
      const candidates = await this.prisma.subscription.findMany({
        where: {
          organization: {
            members: { some: { user: { email: normalized.customerEmail } } },
          },
        },
        take: 2,
      });
      if (candidates.length === 1) {
        existing = candidates[0];
      } else if (candidates.length > 1) {
        this.logger.warn(
          `[billing_event] Paystack customer email matched multiple Oyinca organizations; refusing an ambiguous first-subscription association.`,
        );
      }
    }

    if (!existing) {
      this.logger.warn(
        `[billing_event] Webhook for provider subscription ${normalized.providerSubscriptionId} / customer ${normalized.providerCustomerId} matched no local Subscription row -- was the checkout session's metadata.organizationId set correctly?`,
      );
      return;
    }

    const status = SubscriptionStatus[normalized.status];
    // A genuine upgrade (moving to a *different*, non-FREE plan -- covers
    // Free->Pro, Free->Agency, and Pro->Agency) gets a fresh activation
    // welcome moment; a same-plan renewal webhook or a downgrade doesn't
    // replay it. See Subscription.proActivationSeenAt's doc comment.
    const isUpgrade = normalized.plan !== PlanTier.FREE && normalized.plan !== existing.plan;
    await this.prisma.subscription.update({
      where: { id: existing.id },
      data: {
        plan: normalized.plan,
        status,
        currency: normalized.currency,
        billingInterval: normalized.billingInterval,
        provider: providerName,
        providerCustomerId: normalized.providerCustomerId,
        providerSubscriptionId: normalized.providerSubscriptionId,
        currentPeriodStart: normalized.currentPeriodStart,
        currentPeriodEnd: normalized.currentPeriodEnd,
        cancelAtPeriodEnd: normalized.cancelAtPeriodEnd,
        ...(isUpgrade ? { proActivationSeenAt: null } : {}),
      },
    });

    this.logger.log(
      `[billing_event] upgrade_succeeded org=${existing.organizationId} plan=${normalized.plan} status=${status} provider=${providerName}`,
    );
  }
}
