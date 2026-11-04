"use client";

import { errorText } from '@/lib/errors';
import { LoadingStatus, SkeletonListRows } from '@/components/ui/Skeleton';
import React, { useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatPrice, CURRENCY_SYMBOLS, type Currency } from '@/lib/currency';
import Modal from '@/components/ui/Modal';
import RetryPanel from '@/components/ui/RetryPanel';

type PlanTier = 'PRO' | 'CREATOR' | 'AGENCY';
type BillingInterval = 'MONTHLY' | 'ANNUAL';

const TIER_LABELS: Record<PlanTier, string> = { PRO: 'Pro', CREATOR: 'Creator', AGENCY: 'Agency' };

interface PriceRow {
  tier: PlanTier;
  currency: Currency;
  billingInterval: BillingInterval;
  regularAmount: number | null;
  newUserAmount: number | null;
  source: 'database' | 'static_config';
  providerObjectId: string | null;
  updatedByEmail: string | null;
  updatedAt: string | null;
}

const TIERS: PlanTier[] = ['PRO', 'CREATOR', 'AGENCY'];
const CURRENCIES: Currency[] = ['USD', 'GBP', 'NGN'];
const INTERVALS: BillingInterval[] = ['MONTHLY', 'ANNUAL'];

/**
 * Oyinca's internal pricing console. Every save here creates a REAL, new,
 * live Stripe Price or Paystack Plan (see PricingAdminService.setPrice on
 * the backend) -- both providers' price objects are immutable once
 * created, so there is no "undo" on a save, only "set a new one." Existing
 * subscribers are never affected: this only changes what NEW checkouts are
 * offered.
 */
export default function AdminPricingPage() {
  const [rows, setRows] = useState<PriceRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<PriceRow | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    apiFetch<{ prices: PriceRow[] }>('/admin/pricing')
      .then((d) => setRows(d.prices))
      .catch((e: unknown) => setError(errorText(e) || "Couldn't load pricing."))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const cell = (tier: PlanTier, currency: Currency, interval: BillingInterval): PriceRow | undefined =>
    rows?.find((r) => r.tier === tier && r.currency === currency && r.billingInterval === interval);

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-h1" style={{ color: 'var(--text-primary)' }}>Pricing</h1>
        <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Changing a price here creates a real, new Stripe Price or Paystack Plan and applies to new checkouts
          immediately. Existing subscribers keep billing at whatever rate they signed up at.
        </p>
      </div>

      {loading ? (
        <LoadingStatus label="Loading…" className="p-5"><SkeletonListRows count={5} /></LoadingStatus>
      ) : error || !rows ? (
        <RetryPanel message={error || 'Pricing is not available.'} onRetry={load} label="Retry pricing" />
      ) : (
        <div className="space-y-8">
          {TIERS.map((tier) => (
            <div key={tier} className="space-y-3">
              <h2 className="text-h3" style={{ color: 'var(--text-primary)' }}>{TIER_LABELS[tier]}</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {CURRENCIES.map((currency) => (
                  <div key={currency} className="exec-card card-pad space-y-3">
                    <p className="text-caption font-bold" style={{ color: 'var(--text-muted)' }}>
                      {currency} ({CURRENCY_SYMBOLS[currency]})
                    </p>
                    {INTERVALS.map((interval) => {
                      const row = cell(tier, currency, interval);
                      return (
                        <div key={interval} className="flex items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--card-border)' }}>
                          <div>
                            <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                              {interval === 'MONTHLY' ? 'Monthly' : 'Annual'}
                            </p>
                            <p className="text-body-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                              {row?.newUserAmount != null ? formatPrice(row.newUserAmount, currency) : row?.regularAmount != null ? formatPrice(row.regularAmount, currency) : 'N/A'}
                            </p>
                            {row?.regularAmount != null && row.newUserAmount != null && row.newUserAmount !== row.regularAmount && (
                              <p className="text-caption line-through" style={{ color: 'var(--text-muted)' }}>
                                {formatPrice(row.regularAmount, currency)}
                              </p>
                            )}
                            <p className="text-caption" style={{ color: row?.source === 'database' ? 'var(--accent-success)' : 'var(--text-muted)' }}>
                              {row?.source === 'database' ? `Live · set by ${row.updatedByEmail}` : 'Static default'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setEditing(
                                row || {
                                  tier,
                                  currency,
                                  billingInterval: interval,
                                  regularAmount: null,
                                  newUserAmount: null,
                                  source: 'static_config',
                                  providerObjectId: null,
                                  updatedByEmail: null,
                                  updatedAt: null,
                                },
                              )
                            }
                            className="btn-secondary p-2 rounded-[var(--radius-md)] touch-target"
                            aria-label={`Edit ${tier} ${currency} ${interval}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <EditPriceModal
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function EditPriceModal({ row, onClose, onSaved }: { row: PriceRow; onClose: () => void; onSaved: () => void }) {
  const [regularAmount, setRegularAmount] = useState(row.regularAmount != null ? String(row.regularAmount) : '');
  const [newUserAmount, setNewUserAmount] = useState(row.newUserAmount != null ? String(row.newUserAmount) : '');
  const [confirmed, setConfirmed] = useState(false);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Whole currency units only (PlanPrice stores integers). A blank field is
  // not 0: Number('') is 0, and a 0 charge would make the plan free.
  const parse = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : null);
  const regularParsed = parse(regularAmount);
  const newUserParsed = newUserAmount.trim() === '' ? null : parse(newUserAmount);
  const charge = newUserAmount.trim() === '' ? regularParsed : newUserParsed;
  const amountsValid = regularParsed !== null && regularParsed > 0 && (newUserAmount.trim() === '' || (newUserParsed !== null && newUserParsed > 0 && newUserParsed <= regularParsed));

  const submit = async () => {
    const regular = regularParsed;
    const newUser = newUserAmount.trim() === '' ? null : newUserParsed;
    if (regular === null || regular <= 0) {
      setError('Enter the regular price as a whole number above 0.');
      return;
    }
    if (newUserAmount.trim() !== '' && (newUser === null || newUser <= 0)) {
      setError('Enter the new-user price as a whole number above 0, or leave it blank.');
      return;
    }
    if (newUser !== null && newUser > regular) {
      setError('The new-user price cannot be higher than the regular price.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/admin/pricing', {
        method: 'POST',
        body: JSON.stringify({
          tier: row.tier,
          currency: row.currency,
          billingInterval: row.billingInterval,
          regularAmount: regular,
          newUserAmount: newUser,
          password,
        }),
      });
      onSaved();
    } catch (e) {
      setError(errorText(e) || 'Could not save this price. Check that the required Stripe/Paystack setup (Product id / secret key) is configured.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`${TIER_LABELS[row.tier]} · ${row.currency} · ${row.billingInterval === 'MONTHLY' ? 'Monthly' : 'Annual'}`} maxWidth="448px">
      <div className="space-y-4">
        <div>
          <p className="text-caption mt-1" style={{ color: 'var(--accent-warning)' }}>
            This creates a new live {row.currency === 'NGN' ? 'Paystack Plan' : 'Stripe Price'}. New checkouts use it immediately; existing subscribers are unaffected.
          </p>
        </div>

        <label className="block">
          <span className="text-caption font-bold" style={{ color: 'var(--text-muted)' }}>Regular price (display “was” price)</span>
          <input aria-label="Regular price"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={regularAmount}
            onChange={(e) => setRegularAmount(e.target.value)}
            className="mt-1 w-full rounded-[var(--radius-md)] border px-3 py-2 text-body-sm"
            style={{ borderColor: 'var(--card-border)', backgroundColor: 'var(--bg-surface-sunken)', color: 'var(--text-primary)' }}
          />
        </label>

        <label className="block">
          <span className="text-caption font-bold" style={{ color: 'var(--text-muted)' }}>New-user price (leave blank for no promo; this is the amount actually charged)</span>
          <input aria-label="New-user price"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={newUserAmount}
            onChange={(e) => setNewUserAmount(e.target.value)}
            className="mt-1 w-full rounded-[var(--radius-md)] border px-3 py-2 text-body-sm"
            style={{ borderColor: 'var(--card-border)', backgroundColor: 'var(--bg-surface-sunken)', color: 'var(--text-primary)' }}
          />
        </label>

        <p className="text-body-sm font-semibold" role="status" style={{ color: 'var(--text-primary)' }}>
          {amountsValid && charge !== null
            ? `New customers will be charged ${charge.toLocaleString('en-US')} ${row.currency} per ${row.billingInterval === 'MONTHLY' ? 'month' : 'year'}.`
            : 'Enter whole numbers above 0. The new-user price can’t be higher than the regular price.'}
        </p>

        <label className="block">
          <span className="text-caption font-bold" style={{ color: 'var(--text-muted)' }}>Your password (required for price changes)</span>
          <input aria-label="Your password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-[var(--radius-md)] border px-3 py-2 text-body-sm"
            style={{ borderColor: 'var(--card-border)', backgroundColor: 'var(--bg-surface-sunken)', color: 'var(--text-primary)' }}
          />
        </label>

        {error && <p className="text-caption" role="alert" style={{ color: 'var(--accent-error)' }}>{error}</p>}

        <label className="flex items-start gap-2">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
          <span className="text-caption" style={{ color: 'var(--text-secondary)' }}>
            I understand this creates a real, live, irreversible {row.currency === 'NGN' ? 'Paystack Plan' : 'Stripe Price'} and confirm the amount above.
          </span>
        </label>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-secondary px-4 py-2 rounded-[var(--radius-md)] text-xs font-bold touch-target">
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!confirmed || saving || !amountsValid || !password}
            className="btn-primary-gradient px-4 py-2 rounded-[var(--radius-md)] text-xs font-bold touch-target disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save price'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
