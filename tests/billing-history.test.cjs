// Billing history and payment method: read straight from the payment provider.
// No invoice is ever invented: an org that never paid has none, a provider
// failure is an explicit "unavailable" state (never a 500 that breaks the
// billing page), and Paystack, which has no invoice PDF, offers no download.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PaystackProviderService } = require('../apps/api/src/billing/providers/paystack-provider.service');
const { StripeProviderService } = require('../apps/api/src/billing/providers/stripe-provider.service');
const { BillingService } = require('../apps/api/src/billing/billing.service');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

function service(subscription, provider) {
  const fake = {
    logger: { warn() {}, log() {} },
    entitlementsService: {
      getOrganizationIdForBrand: async () => 'org_1',
      getSubscription: async () => subscription,
    },
    providerByName: () => provider,
  };
  return {
    invoices: () => BillingService.prototype.getInvoices.call(fake, 'brand_1'),
    method: () => BillingService.prototype.getPaymentMethod.call(fake, 'brand_1'),
  };
}

const paid = { provider: 'paystack', providerCustomerId: 'CUS_x', providerSubscriptionId: 'SUB_x' };

test('an organization that never paid has no history and no payment method, and the provider is not called', async () => {
  let called = 0;
  const provider = { listInvoices: async () => { called++; return []; }, getPaymentMethod: async () => { called++; return null; } };
  const s = service({ provider: null, providerCustomerId: null, providerSubscriptionId: null }, provider);
  assert.deepEqual(await s.invoices(), { status: 'none', invoices: [] });
  assert.deepEqual(await s.method(), { status: 'none', method: null });
  assert.equal(called, 0);
});

test('a provider failure is an explicit unavailable state, not an error', async () => {
  const provider = { listInvoices: async () => { throw new Error('Paystack down'); }, getPaymentMethod: async () => { throw new Error('Paystack down'); } };
  const s = service(paid, provider);
  assert.deepEqual(await s.invoices(), { status: 'unavailable', invoices: [] });
  assert.deepEqual(await s.method(), { status: 'unavailable', method: null });
});

test('real provider rows are passed through as ok', async () => {
  const row = { id: '1', number: 'ref', date: '2026-10-01T00:00:00.000Z', status: 'paid', amountMinor: 1800000, currency: 'NGN', description: 'Creator', url: null, pdfUrl: null };
  const s = service(paid, { listInvoices: async () => [row], getPaymentMethod: async () => ({ kind: 'card', brand: 'visa', last4: '4081', expMonth: 12, expYear: 2030 }) });
  assert.deepEqual(await s.invoices(), { status: 'ok', invoices: [row] });
  assert.equal((await s.method()).status, 'ok');
});

test('Paystack: the transaction list becomes invoices with no fake download link, and amounts stay in kobo', async () => {
  const p = new PaystackProviderService({});
  const calls = [];
  p.paystackFetch = async (url) => {
    calls.push(url);
    if (url.startsWith('/customer/')) return { id: 4242 };
    return [
      { id: 11, reference: 'oy_ref_1', amount: 1800000, currency: 'NGN', status: 'success', paid_at: '2026-10-01T10:00:00.000Z', plan_object: { name: 'Oyinca Creator Monthly' } },
      { id: 12, reference: 'oy_ref_2', amount: 1800000, currency: 'NGN', status: 'failed', created_at: '2026-09-01T10:00:00.000Z' },
    ];
  };
  const rows = await p.listInvoices({ providerCustomerId: 'CUS_x', providerSubscriptionId: null, limit: 12 });
  assert.match(calls[1], /^\/transaction\?customer=4242&perPage=12$/);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].status, rows[0].amountMinor, rows[0].currency, rows[0].description, rows[0].url, rows[0].pdfUrl], ['paid', 1800000, 'NGN', 'Oyinca Creator Monthly', null, null]);
  assert.equal(rows[1].status, 'failed');
  assert.deepEqual(await new PaystackProviderService({}).listInvoices({ providerCustomerId: null, providerSubscriptionId: null, limit: 5 }), []);
});

test('Paystack: payment method is masked to brand, last four and expiry', async () => {
  const p = new PaystackProviderService({});
  p.paystackFetch = async () => ({ authorizations: [
    { channel: 'bank', bank: 'GTB', reusable: true },
    { channel: 'card', brand: 'visa', last4: '4081', exp_month: '12', exp_year: '2030', reusable: true, authorization_code: 'AUTH_secret', bin: '408408' },
  ] });
  const m = await p.getPaymentMethod({ providerCustomerId: 'CUS_x', providerSubscriptionId: null });
  assert.deepEqual(m, { kind: 'card', brand: 'visa', last4: '4081', expMonth: 12, expYear: 2030 });
  assert.equal(JSON.stringify(m).includes('AUTH_secret'), false);
  p.paystackFetch = async () => ({ authorizations: [] });
  assert.equal(await p.getPaymentMethod({ providerCustomerId: 'CUS_x', providerSubscriptionId: null }), null);
});

test('Stripe: invoices carry the hosted and PDF links, the card is masked', async () => {
  const p = new StripeProviderService({});
  p.client = () => ({
    invoices: { list: async () => ({ data: [{ id: 'in_1', number: 'ABC-0001', created: 1790000000, status_transitions: { paid_at: 1790000100 }, status: 'paid', amount_paid: 1500, amount_due: 0, currency: 'usd', lines: { data: [{ description: '1 x Oyinca Pro' }] }, hosted_invoice_url: 'https://invoice.stripe.com/i/x', invoice_pdf: 'https://pay.stripe.com/x.pdf' }] }) },
    customers: { retrieve: async () => ({ invoice_settings: { default_payment_method: { card: { brand: 'visa', last4: '4242', exp_month: 4, exp_year: 2031 } } } }) },
  });
  const [inv] = await p.listInvoices({ providerCustomerId: 'cus_1', providerSubscriptionId: null, limit: 12 });
  assert.deepEqual([inv.number, inv.status, inv.amountMinor, inv.currency, inv.url, inv.pdfUrl], ['ABC-0001', 'paid', 1500, 'USD', 'https://invoice.stripe.com/i/x', 'https://pay.stripe.com/x.pdf']);
  assert.deepEqual(await p.getPaymentMethod({ providerCustomerId: 'cus_1', providerSubscriptionId: null }), { kind: 'card', brand: 'visa', last4: '4242', expMonth: 4, expYear: 2031 });
});

test('the routes keep the same guards as the rest of billing, and the UI has no currency selector', () => {
  const c = read('apps/api/src/billing/billing.controller.ts');
  for (const route of ['billing/invoices', 'billing/payment-method']) {
    const at = c.indexOf(`@Get('brands/:brandId/${route}')`);
    assert.ok(at > 0, `${route} route exists`);
    assert.match(c.slice(at - 160, at), /@UseGuards\(JwtAuthGuard, BrandAccessGuard(, BrandPermissionGuard)?\)/);
    assert.match(c.slice(at - 160, at), /RequireBrandPermission\('manage'\)/, `${route} is for owners and admins`);
  }
  const ui = read('apps/web/src/components/billing/BillingPanel.tsx');
  assert.equal(/Billing country|billing-country|setBillingCountry|currencySelect/i.test(ui), false);
});
