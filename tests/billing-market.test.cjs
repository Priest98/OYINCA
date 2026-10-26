// Automatic regional pricing: the server decides the billing market; the
// browser never picks a currency, and checkout charges what the page showed.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveBillingMarket, requestCountry } = require('../apps/api/src/billing/billing-market');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('location decides the market; unknown location defaults to USD and may be confirmed', () => {
  assert.equal(resolveBillingMarket({ requestCountry: 'NG' }).currency, 'NGN');
  assert.equal(resolveBillingMarket({ requestCountry: 'GB' }).currency, 'GBP');
  assert.equal(resolveBillingMarket({ requestCountry: 'US' }).currency, 'USD');
  assert.equal(resolveBillingMarket({ requestCountry: 'DE' }).currency, 'USD');
  const unknown = resolveBillingMarket({ requestCountry: null });
  assert.deepEqual([unknown.currency, unknown.source, unknown.canChooseCountry], ['USD', 'default', true]);
  assert.equal(resolveBillingMarket({ requestCountry: null, chosenCountry: 'NG' }).currency, 'NGN');
});

test('a chosen country never overrides a known location (no switching to a cheaper market)', () => {
  const m = resolveBillingMarket({ requestCountry: 'US', chosenCountry: 'NG' });
  assert.equal(m.currency, 'USD');
  assert.equal(m.canChooseCountry, false);
});

test('a live paid subscription keeps its currency, so checkout, renewals and history agree', () => {
  const sub = { plan: 'PRO', status: 'ACTIVE', currency: 'NGN', providerSubscriptionId: 'SUB_1' };
  assert.equal(resolveBillingMarket({ subscription: sub, requestCountry: 'GB' }).currency, 'NGN');
  // free or cancelled: location again
  assert.equal(resolveBillingMarket({ subscription: { ...sub, plan: 'FREE' }, requestCountry: 'GB' }).currency, 'GBP');
  assert.equal(resolveBillingMarket({ subscription: { ...sub, status: 'CANCELLED' }, requestCountry: 'GB' }).currency, 'GBP');
});

test('the edge country header is read safely; unknown/Tor codes count as unknown', () => {
  assert.equal(requestCountry({ 'x-vercel-ip-country': 'ng' }), 'NG');
  assert.equal(requestCountry({ 'x-vercel-ip-country': 'XX' }), null);
  assert.equal(requestCountry({ 'cf-ipcountry': 'T1' }), null);
  assert.equal(requestCountry({}), null);
});

test('checkout ignores any client currency and there is no currency picker', () => {
  const ctrl = read('apps/api/src/billing/billing.controller.ts');
  assert.doesNotMatch(ctrl, /@Body\('currency'\)/);
  assert.match(read('apps/api/src/billing/billing.service.ts'), /const \{ currency \} = resolveBillingMarket\(\{ subscription, \.\.\.market \}\);/);
  const settings = read('apps/web/src/app/dashboard/settings/page.tsx');
  assert.doesNotMatch(settings, /Billing currency/);
  assert.doesNotMatch(settings, /detectCurrency/);
  assert.match(read('apps/web/src/components/billing/BillingPanel.tsx'), /aria-label="Billing cycle"/, 'monthly/annual stays');
  const client = read('apps/web/src/lib/billing.ts');
  const checkout = client.slice(client.indexOf('export async function startCheckout'), client.indexOf('export async function openBillingPortal'));
  assert.doesNotMatch(checkout, /currency/i, 'the checkout request never carries a currency');
});

test('usage warnings name the limit that was actually reached', () => {
  const bar = read('apps/web/src/components/billing/UsageBar.tsx');
  assert.match(bar, /You’ve reached your \{what\} limit on/);
  assert.doesNotMatch(bar, /You’ve reached your \{planName \|\| 'plan'\} limit\./);
  assert.match(bar, /\{monthly \? ' this month' : ''\}/);
});
