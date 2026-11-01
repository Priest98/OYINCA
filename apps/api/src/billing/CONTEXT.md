# Billing and entitlements context

## Purpose

Billing owns plan definitions, regional prices, checkout/provider webhooks, subscriptions, usage reservations, and server-authoritative feature entitlements. Stripe and Paystack are adapters behind the payment-provider contract.

## Important files and data

- `plans.config.ts`, `billing.constants.ts`: plan capabilities and stable identifiers.
- `billing.service.ts`: checkout, webhook normalization, subscription state.
- `entitlements.service.ts`, `usage.service.ts`: authorization and atomic usage accounting.
- `providers`: Stripe/Paystack-specific calls and signature verification.
- `GET brands/:brandId/billing/invoices` and `.../payment-method`: read live from the payment provider (`PaymentProvider.listInvoices` / `getPaymentMethod`); nothing is stored. Responses are `{status: 'ok'|'none'|'unavailable'}`: `none` when the org has no provider billing account (the provider is not called), `unavailable` on provider failure (never a 500). Paystack has no invoice PDF, so its rows carry no download link; payment methods are masked (brand, last four, expiry). `BillingSummary.hasBillingAccount` gates Manage billing in the UI.
- Prisma: `Subscription`, `PlanPrice`, `UsageRecord`, `BillingWebhookEvent`.

## Invariants

- Every organization has a subscription row, including Free.
- Client UI is never authoritative for access or quotas.
- Guards such as `EntitlementGuard` are read-only fast-fails. Any route that spends AI calls must call `reserveAiGeneration` before the provider call and release on failure or empty output (`business-brain.controller.ts` decide/contentIdeas; `GrowthService` comment replies and caption optimization, which also run from webhooks and skip the AI call when the plan allowance is used up). Count-capped creates (brands) lock the organization row and count and insert in one transaction.
- Verify webhook signatures and process provider events idempotently.
- Reserve usage before costly work; release reservations after failed work where the existing flow requires it.
- Do not silently change plan identifiers, limits, subscription enforcement, or provider association rules.

## Complimentary trials

An accepted early access applicant gets `PRO` / `TRIALING` with no provider and `currentPeriodEnd` 60 days out (`early-access-grant.ts`). Only Free, provider-less subscriptions are upgraded. `effectivePlan` treats a provider-less `TRIALING` subscription past `currentPeriodEnd` as Free, so the grant ends without a job.

## Validation

Inspect billing controllers, provider tests in `tests/production-regressions.test.cjs`, landing plan-intent tests, and affected checkout UI. Major pricing changes require checking regional display and both payment providers.
