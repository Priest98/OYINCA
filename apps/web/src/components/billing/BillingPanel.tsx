"use client";

import React, { useCallback, useEffect, useState } from 'react';
import {
  formatBytes,
  getInvoices,
  getPaymentMethod,
  usageStage,
  type BillingInterval,
  type BillingInvoice,
  type BillingPaymentMethod,
  type BillingReadStatus,
  type BillingSummary,
  type PlanEntitlements,
  type PlanTier,
} from '@/lib/billing';
import { CURRENCY_SYMBOLS, type Currency } from '@/lib/currency';
import { isNativeApp } from '@/lib/native';

type PurchasableTier = 'PRO' | 'CREATOR' | 'AGENCY';

interface BillingPanelProps {
  billing: BillingSummary;
  /** Plan entitlements from the public catalogue, so plan cards show the real limits. */
  plans: PlanEntitlements[] | null;
  displayPrice: (tier: PurchasableTier) => string | null;
  interval: BillingInterval;
  onIntervalChange: (interval: BillingInterval) => void;
  onUpgrade: (tier: PurchasableTier) => void;
  checkoutLoading: PurchasableTier | null;
  onManage: () => void;
  portalLoading: boolean;
  /** Message shown when the monthly post allowance is used up (plan-specific wording). */
  postLimitMessage: string;
  /** Local-development plan switcher; renders nothing in production. */
  devTools?: React.ReactNode;
}

const dateFormat = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** Invoice amounts arrive in minor units (cents/kobo); show whole amounts without a trailing ".00". */
function formatMinor(minor: number, currency: string): string {
  const symbol = CURRENCY_SYMBOLS[currency as Currency] ?? `${currency} `;
  const major = minor / 100;
  return `${symbol}${major.toLocaleString('en-US', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

const cardLabel = (m: BillingPaymentMethod) => {
  const brand = m.brand ? m.brand.charAt(0).toUpperCase() + m.brand.slice(1) : null;
  if (m.kind === 'card' && m.last4) return `${brand ?? 'Card'} ending ${m.last4}`;
  if (m.kind === 'bank') return brand ? `${brand} bank account` : 'Bank account';
  return 'Payment method on file';
};

function StatusBadge({ label, tone }: { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' }) {
  const palette = {
    ok: ['var(--accent-success-subtle)', 'var(--accent-success)'],
    warn: ['var(--accent-warning-subtle)', 'var(--accent-warning)'],
    bad: ['var(--accent-error-subtle, var(--accent-warning-subtle))', 'var(--accent-error)'],
    muted: ['var(--bg-surface-sunken)', 'var(--text-secondary)'],
  }[tone];
  return (
    <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ backgroundColor: palette[0], color: palette[1] }}>
      {label}
    </span>
  );
}

const SUBSCRIPTION_STATUS: Record<BillingSummary['status'], { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' }> = {
  ACTIVE: { label: 'Active', tone: 'ok' },
  TRIALING: { label: 'Trial', tone: 'ok' },
  PAST_DUE: { label: 'Payment due', tone: 'warn' },
  CANCELLED: { label: 'Cancelled', tone: 'muted' },
  EXPIRED: { label: 'Expired', tone: 'muted' },
};

const INVOICE_STATUS: Record<BillingInvoice['status'], { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' }> = {
  paid: { label: 'Paid', tone: 'ok' },
  open: { label: 'Open', tone: 'warn' },
  failed: { label: 'Failed', tone: 'bad' },
  refunded: { label: 'Refunded', tone: 'muted' },
  void: { label: 'Not completed', tone: 'muted' },
  unknown: { label: 'Unknown', tone: 'muted' },
};

/** One metered allowance: label, "x of y", a slim bar, and a quiet note only when it matters. */
function UsageRow({ label, used, limit, format, note }: { label: string; used: number; limit: number; format?: (n: number) => string; note?: string | null }) {
  const unlimited = limit === -1;
  const fmt = format ?? ((n: number) => n.toLocaleString('en-US'));
  const percent = unlimited ? 0 : Math.min(100, Math.round((used / Math.max(limit, 1)) * 100));
  const stage = unlimited ? null : usageStage(percent);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{label}</span>
        <span className="text-body-sm tabular-nums" style={{ color: 'var(--text-secondary)' }}>
          {unlimited ? `${fmt(used)} · Unlimited` : `${fmt(used)} of ${fmt(limit)}`}
        </span>
      </div>
      {!unlimited && (
        <div
          className="mt-2 h-1 rounded-full overflow-hidden"
          style={{ backgroundColor: 'var(--bg-surface-sunken)' }}
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(used, limit)}
        >
          <div className="h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: stage === 'reached' || stage === 'near' ? 'var(--accent-warm-deep, var(--accent-warning))' : 'var(--accent-primary)' }} />
        </div>
      )}
      {note && <p className="mt-1.5 text-caption" style={{ color: 'var(--text-secondary)' }}>{note}</p>}
    </div>
  );
}

function SubscriptionSummary({ billing, latestPaid, onManage, portalLoading, postLimitMessage, canManage }: {
  billing: BillingSummary;
  canManage: boolean;
  latestPaid: BillingInvoice | null;
  onManage: () => void;
  portalLoading: boolean;
  postLimitMessage: string;
}) {
  const tier = billing.entitlements.displayName;
  const status = SUBSCRIPTION_STATUS[billing.status];
  const paidPlan = billing.plan !== 'FREE';
  const intervalLabel = billing.billingInterval === 'ANNUAL' ? 'year' : 'month';
  // Price and expected charge come from the last real payment, never from a
  // guess: new-customer pricing can differ from the regular price.
  const priceFromHistory = paidPlan && billing.hasBillingAccount && latestPaid ? formatMinor(latestPaid.amountMinor, latestPaid.currency) : null;
  const postsStage = billing.usage.posts.limit > 0 ? usageStage(Math.round((billing.usage.posts.used / billing.usage.posts.limit) * 100)) : null;
  const accounts = billing.usage.socialAccounts;
  const accountsFull = accounts.limit !== -1 && accounts.used >= accounts.limit;

  return (
    <section className="exec-card card-pad flex flex-col gap-6" aria-labelledby="billing-plan-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 id="billing-plan-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>{tier} plan</h3>
            <StatusBadge label={status.label} tone={status.tone} />
          </div>
          <p className="mt-2 text-body-sm max-w-prose" style={{ color: 'var(--text-secondary)' }}>{billing.entitlements.tagline}</p>
        </div>
        {canManage && (
          <button type="button" onClick={onManage} disabled={portalLoading} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold whitespace-nowrap touch-target disabled:opacity-60">
            {portalLoading ? 'Opening…' : 'Manage subscription'}
          </button>
        )}
      </div>

      {paidPlan && (priceFromHistory || billing.currentPeriodEnd) && (
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-4 border-t pt-5" style={{ borderColor: 'var(--border-subtle)' }}>
          {priceFromHistory && (
            <div>
              <dt className="text-caption" style={{ color: 'var(--text-muted)' }}>Price</dt>
              <dd className="mt-1 text-body-sm font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>{priceFromHistory} / {intervalLabel}</dd>
            </div>
          )}
          {billing.currentPeriodEnd && (
            <div>
              <dt className="text-caption" style={{ color: 'var(--text-muted)' }}>{billing.cancelAtPeriodEnd ? 'Active until' : 'Next renewal'}</dt>
              <dd className="mt-1 text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{dateFormat(billing.currentPeriodEnd)}</dd>
            </div>
          )}
          {priceFromHistory && !billing.cancelAtPeriodEnd && billing.currentPeriodEnd && (
            <div>
              <dt className="text-caption" style={{ color: 'var(--text-muted)' }}>Expected charge</dt>
              <dd className="mt-1 text-body-sm font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>{priceFromHistory}</dd>
            </div>
          )}
        </dl>
      )}
      {paidPlan && billing.cancelAtPeriodEnd && billing.currentPeriodEnd && (
        <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
          Your {tier} plan won’t renew. It stays active until {dateFormat(billing.currentPeriodEnd)}.
        </p>
      )}

      <div className="flex flex-col gap-5 border-t pt-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <UsageRow
          label="Posts this month"
          used={billing.usage.posts.used}
          limit={billing.usage.posts.limit}
          note={postsStage === 'reached' ? postLimitMessage : postsStage === 'near' ? 'You’re close to this month’s post limit.' : null}
        />
        <UsageRow
          label="TikTok accounts"
          used={accounts.used}
          limit={accounts.limit}
          note={accountsFull ? `All ${accounts.limit} account slot${accounts.limit === 1 ? '' : 's'} on ${tier} ${accounts.limit === 1 ? 'is' : 'are'} in use. A larger plan adds more.` : null}
        />
        {billing.entitlements.maxBrands !== 1 && (
          <UsageRow label="Client workspaces" used={billing.usage.clients.used} limit={billing.usage.clients.limit} />
        )}
        <dl className="grid grid-cols-2 gap-4 text-body-sm">
          <div>
            <dt className="text-caption" style={{ color: 'var(--text-muted)' }}>Captions written this month</dt>
            <dd className="mt-1 tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {billing.usage.aiGenerations.used.toLocaleString('en-US')} of {billing.usage.aiGenerations.limit === -1 ? 'unlimited' : billing.usage.aiGenerations.limit.toLocaleString('en-US')}
            </dd>
          </div>
          <div>
            <dt className="text-caption" style={{ color: 'var(--text-muted)' }}>Storage</dt>
            <dd className="mt-1 tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {formatBytes(billing.usage.storage.used)} of {billing.usage.storage.limit === -1 ? 'unlimited' : formatBytes(billing.usage.storage.limit)}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

function PaymentMethodCard({ billing, state, method, onRetry, onManage, portalLoading, canManage }: {
  billing: BillingSummary;
  canManage: boolean;
  state: 'loading' | BillingReadStatus;
  method: BillingPaymentMethod | null;
  onRetry: () => void;
  onManage: () => void;
  portalLoading: boolean;
}) {
  return (
    <section className="exec-card card-pad flex flex-col gap-4" aria-labelledby="billing-payment-title">
      <h3 id="billing-payment-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>Payment method</h3>
      {state === 'loading' && (
        <div className="space-y-2" aria-busy="true" aria-label="Loading payment method">
          <div className="skeleton h-5 w-2/3 rounded" />
          <div className="skeleton h-4 w-1/3 rounded" />
        </div>
      )}
      {state === 'ok' && method && (
        <div>
          <p className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{cardLabel(method)}</p>
          {method.expMonth && method.expYear && (
            <p className="mt-1 text-body-sm tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              Expires {String(method.expMonth).padStart(2, '0')}/{method.expYear}
            </p>
          )}
        </div>
      )}
      {state === 'none' && (
        <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
          {billing.hasBillingAccount
            ? 'No payment method is on file with your provider.'
            : billing.plan === 'FREE'
              ? 'You’re on the free plan, so nothing is charged. A payment method is added when you subscribe.'
              : 'This plan isn’t billed through a card, so there is no payment method to manage.'}
        </p>
      )}
      {state === 'unavailable' && (
        <div className="space-y-3" role="alert">
          <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>We couldn’t load your payment method right now. Nothing has changed.</p>
          <button type="button" onClick={onRetry} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Try again</button>
        </div>
      )}
      {canManage && state !== 'loading' && (
        <div className="mt-auto pt-1">
          <button type="button" onClick={onManage} disabled={portalLoading} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">
            {portalLoading ? 'Opening…' : 'Update payment details'}
          </button>
          <p className="mt-2 text-caption" style={{ color: 'var(--text-muted)' }}>Opens your payment provider’s secure page. Oyinca never stores card details.</p>
        </div>
      )}
    </section>
  );
}

function DownloadCell({ invoice }: { invoice: BillingInvoice }) {
  const link = invoice.pdfUrl ?? invoice.url;
  if (link) {
    return (
      <a href={link} target="_blank" rel="noopener noreferrer" className="text-body-sm font-semibold underline underline-offset-2" style={{ color: 'var(--accent-primary)' }}>
        {invoice.pdfUrl ? 'Download PDF' : 'View receipt'}
      </a>
    );
  }
  return (
    <span className="text-body-sm" style={{ color: 'var(--text-muted)' }} title="Your payment provider doesn’t issue a downloadable invoice for this payment.">
      Not available
    </span>
  );
}

const INITIAL_ROWS = 6;

function InvoiceHistory({ state, invoices, onRetry }: { state: 'loading' | BillingReadStatus; invoices: BillingInvoice[]; onRetry: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? invoices : invoices.slice(0, INITIAL_ROWS);
  return (
    <section className="exec-card card-pad" aria-labelledby="billing-invoices-title">
      <h3 id="billing-invoices-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>Invoice history</h3>

      {state === 'loading' && (
        <div className="mt-5 space-y-3" aria-busy="true" aria-label="Loading invoices">
          {[0, 1, 2].map((i) => <div key={i} className="skeleton h-9 w-full rounded" />)}
        </div>
      )}
      {state === 'none' && (
        <p className="mt-3 text-body-sm" style={{ color: 'var(--text-secondary)' }}>No invoices yet. Your payments appear here after your first charge.</p>
      )}
      {state === 'unavailable' && (
        <div className="mt-3 space-y-3" role="alert">
          <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>Invoice history isn’t available right now. Your plan and payments are unchanged.</p>
          <button type="button" onClick={onRetry} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target">Try again</button>
        </div>
      )}

      {state === 'ok' && invoices.length > 0 && (
        <>
          {/* Wide screens: a real table. */}
          <div className="mt-4 hidden sm:block overflow-x-auto">
            <table className="w-full text-body-sm">
              <thead>
                <tr className="text-left" style={{ color: 'var(--text-muted)' }}>
                  <th scope="col" className="py-2 pr-4 font-semibold text-caption">Invoice</th>
                  <th scope="col" className="py-2 pr-4 font-semibold text-caption">Billing date</th>
                  <th scope="col" className="py-2 pr-4 font-semibold text-caption">Status</th>
                  <th scope="col" className="py-2 pr-4 font-semibold text-caption text-right">Amount</th>
                  <th scope="col" className="py-2 pr-4 font-semibold text-caption">Plan</th>
                  <th scope="col" className="py-2 font-semibold text-caption text-right">Invoice</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((inv) => {
                  const st = INVOICE_STATUS[inv.status];
                  return (
                    <tr key={inv.id} className="border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                      <td className="py-3 pr-4 font-semibold max-w-[14rem] truncate" style={{ color: 'var(--text-primary)' }} title={inv.number ?? inv.id}>{inv.number ?? inv.id}</td>
                      <td className="py-3 pr-4 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>{dateFormat(inv.date)}</td>
                      <td className="py-3 pr-4"><StatusBadge label={st.label} tone={st.tone} /></td>
                      <td className="py-3 pr-4 text-right tabular-nums whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>{formatMinor(inv.amountMinor, inv.currency)}</td>
                      <td className="py-3 pr-4" style={{ color: 'var(--text-secondary)' }}>{inv.description ?? '—'}</td>
                      <td className="py-3 text-right whitespace-nowrap"><DownloadCell invoice={inv} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Phones: one labelled row per invoice, no sideways scrolling. */}
          <ul className="mt-4 sm:hidden divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {rows.map((inv) => {
              const st = INVOICE_STATUS[inv.status];
              return (
                <li key={inv.id} className="py-3 space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-body-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{inv.number ?? inv.id}</span>
                    <span className="text-body-sm font-semibold tabular-nums whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>{formatMinor(inv.amountMinor, inv.currency)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-caption" style={{ color: 'var(--text-secondary)' }}>{dateFormat(inv.date)}{inv.description ? ` · ${inv.description}` : ''}</span>
                    <StatusBadge label={st.label} tone={st.tone} />
                  </div>
                  <div><DownloadCell invoice={inv} /></div>
                </li>
              );
            })}
          </ul>

          {invoices.length > INITIAL_ROWS && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-3 text-body-sm font-semibold underline underline-offset-2 touch-target" style={{ color: 'var(--accent-primary)' }}>
              {showAll ? 'Show fewer' : `Show all ${invoices.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function limitLines(e: PlanEntitlements): string[] {
  const n = (v: number, one: string, many: string) => (v === -1 ? `Unlimited ${many}` : `${v.toLocaleString('en-US')} ${v === 1 ? one : many}`);
  const lines: string[] = [];
  if (e.clientManagement) lines.push(n(e.maxBrands, 'client workspace', 'client workspaces'));
  else lines.push(n(e.maxBrands, 'managed account', 'managed accounts'));
  if (e.maxTeamMembers > 1) lines.push(n(e.maxTeamMembers, 'team member', 'team members'));
  lines.push(`${n(e.maxMonthlyPosts, 'post', 'posts')} a month`);
  lines.push(`${formatBytes(e.maxStorageBytes)} storage`);
  if (e.whiteLabel) lines.push('White-label');
  return lines;
}

function PlanCard({ entitlements, price, cta, onSelect, loading, disabled, primary }: {
  entitlements: PlanEntitlements;
  price: string | null;
  cta: string;
  onSelect: () => void;
  loading: boolean;
  disabled: boolean;
  primary: boolean;
}) {
  return (
    <div className="flex flex-col rounded-[var(--radius-lg)] border p-5" style={{ borderColor: primary ? 'var(--accent-primary)' : 'var(--border-subtle)', backgroundColor: 'var(--surface-recessed, var(--bg-surface-sunken))' }}>
      <h4 className="text-body font-bold" style={{ color: 'var(--text-primary)' }}>{entitlements.displayName}</h4>
      {price && <p className="mt-1 text-body-sm font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>{price}</p>}
      <ul className="mt-3 space-y-1 text-body-sm flex-1" style={{ color: 'var(--text-secondary)' }}>
        {limitLines(entitlements).map((l) => <li key={l}>{l}</li>)}
      </ul>
      <button
        type="button"
        onClick={onSelect}
        disabled={disabled}
        className={`${primary ? 'btn-primary-gradient' : 'btn-secondary'} mt-5 w-full px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60`}
      >
        {loading ? 'Redirecting…' : cta}
      </button>
    </div>
  );
}

function UpgradePlans({ billing, plans, displayPrice, interval, onIntervalChange, onUpgrade, checkoutLoading }: Pick<BillingPanelProps, 'billing' | 'plans' | 'displayPrice' | 'interval' | 'onIntervalChange' | 'onUpgrade' | 'checkoutLoading'>) {
  const entitlementsFor = (tier: PlanTier) => plans?.find((p) => p.tier === tier) ?? null;
  const offered: PurchasableTier[] = billing.plan === 'FREE' ? ['PRO', 'CREATOR', 'AGENCY'] : billing.plan === 'PRO' ? ['CREATOR', 'AGENCY'] : billing.plan === 'CREATOR' ? ['AGENCY'] : [];
  if (!offered.length) return null;
  const cards = offered.map((tier) => ({ tier, e: entitlementsFor(tier) })).filter((c): c is { tier: PurchasableTier; e: PlanEntitlements } => Boolean(c.e));
  return (
    <section id="plans" className="exec-card card-pad space-y-5 scroll-mt-24" aria-labelledby="billing-plans-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h3 id="billing-plans-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>Upgrade your plan</h3>
          <p className="mt-2 text-body-sm" style={{ color: 'var(--text-secondary)' }}>Prices are shown in the currency you’re billed in.</p>
        </div>
        <div role="group" aria-label="Billing cycle" className="inline-flex rounded-[var(--radius-md)] border overflow-hidden" style={{ borderColor: 'var(--border-subtle)' }}>
          {(['MONTHLY', 'ANNUAL'] as const).map((i) => (
            <button
              key={i}
              type="button"
              aria-pressed={interval === i}
              onClick={() => onIntervalChange(i)}
              className="px-3.5 py-2 text-body-sm font-bold touch-target"
              style={{ backgroundColor: interval === i ? 'var(--accent-primary)' : 'transparent', color: interval === i ? 'var(--text-on-accent)' : 'var(--text-primary)' }}
            >
              {i === 'MONTHLY' ? 'Monthly' : 'Annual (2 months free)'}
            </button>
          ))}
        </div>
      </div>
      {cards.length === 0 ? (
        <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>Plan details couldn’t load. Refresh to try again.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {cards.map(({ tier, e }, idx) => (
            <PlanCard
              key={tier}
              entitlements={e}
              price={displayPrice(tier)}
              cta={`Start ${e.displayName}`}
              onSelect={() => onUpgrade(tier)}
              loading={checkoutLoading === tier}
              disabled={checkoutLoading !== null}
              primary={idx === 0 || tier === 'CREATOR'}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * The Billing tab of Settings: subscription summary beside the payment
 * method, the invoice history across the full width, then plan upgrades.
 * Invoices and the payment method are read live from the payment provider
 * through the billing API (nothing is stored or invented here).
 */
export default function BillingPanel(props: BillingPanelProps) {
  const { onManage, portalLoading } = props;
  // Inside the Android/iOS app, plan changes and payment management are not
  // offered yet (store billing rules): the page becomes read-only.
  const [inApp, setInApp] = useState(false);
  useEffect(() => { setInApp(isNativeApp()); }, []);
  const billing = props.billing;
  const canManage = billing.hasBillingAccount && !inApp;
  const [invoiceState, setInvoiceState] = useState<'loading' | BillingReadStatus>('loading');
  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);
  const [methodState, setMethodState] = useState<'loading' | BillingReadStatus>('loading');
  const [method, setMethod] = useState<BillingPaymentMethod | null>(null);

  const loadInvoices = useCallback(() => {
    if (!billing.hasBillingAccount) { setInvoiceState('none'); setInvoices([]); return; }
    setInvoiceState('loading');
    getInvoices().then((r) => { setInvoices(r.invoices); setInvoiceState(r.status); }).catch(() => setInvoiceState('unavailable'));
  }, [billing.hasBillingAccount]);

  const loadMethod = useCallback(() => {
    if (!billing.hasBillingAccount) { setMethodState('none'); setMethod(null); return; }
    setMethodState('loading');
    getPaymentMethod().then((r) => { setMethod(r.method); setMethodState(r.status); }).catch(() => setMethodState('unavailable'));
  }, [billing.hasBillingAccount]);

  useEffect(loadInvoices, [loadInvoices]);
  useEffect(loadMethod, [loadMethod]);

  const latestPaid = invoices.find((i) => i.status === 'paid') ?? null;

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-h2" style={{ color: 'var(--text-primary)' }}>Billing</h2>
        <p className="mt-1 text-body-sm" style={{ color: 'var(--text-secondary)' }}>Manage your subscription, payments and invoices.</p>
      </header>

      {billing.status === 'PAST_DUE' && (
        <div className="exec-card p-4 flex flex-wrap items-center justify-between gap-4" role="alert" style={{ borderColor: 'var(--accent-warning)', backgroundColor: 'var(--accent-warning-subtle)' }}>
          <div>
            <p className="text-body-sm font-bold" style={{ color: 'var(--text-primary)' }}>We couldn’t process your {billing.entitlements.displayName} payment.</p>
            <p className="mt-0.5 text-caption" style={{ color: 'var(--text-secondary)' }}>Update your payment method to keep {billing.entitlements.displayName} features active.</p>
          </div>
          {canManage && (
            <button type="button" onClick={onManage} disabled={portalLoading} className="btn-primary-gradient px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold whitespace-nowrap touch-target disabled:opacity-60">
              {portalLoading ? 'Opening…' : 'Update payment details'}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-6 items-stretch">
        <SubscriptionSummary canManage={canManage} billing={billing} latestPaid={latestPaid} onManage={onManage} portalLoading={portalLoading} postLimitMessage={props.postLimitMessage} />
        <PaymentMethodCard canManage={canManage} billing={billing} state={methodState} method={method} onRetry={loadMethod} onManage={onManage} portalLoading={portalLoading} />
      </div>

      <InvoiceHistory state={invoiceState} invoices={invoices} onRetry={loadInvoices} />

      {inApp ? (
        <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>Plan changes aren’t available in the app yet.</p>
      ) : (
      <UpgradePlans
        billing={billing}
        plans={props.plans}
        displayPrice={props.displayPrice}
        interval={props.interval}
        onIntervalChange={props.onIntervalChange}
        onUpgrade={props.onUpgrade}
        checkoutLoading={props.checkoutLoading}
      />
      )}

      {props.devTools}
    </div>
  );
}
