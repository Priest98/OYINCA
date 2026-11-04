// Admin dashboard audit fixes (4 Nov 2026): pricing safety, accurate counts,
// customer search, suspension, roles, redaction and the System health page.
const path = require('node:path');
const fs = require('node:fs');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const api = (p) => path.join(__dirname, '../apps/api/src', p);
const web = (p) => fs.readFileSync(path.join(__dirname, '../apps/web/src', p), 'utf8');
const read = (p) => fs.readFileSync(api(p), 'utf8');

const { PricingAdminService, validatePriceAmounts } = require(api('billing/pricing-admin.service'));
const { requireCurrentPassword } = require(api('admin/step-up'));
const { summarizeRevenue, mergePriceCatalogue, chargedMonthly } = require(api('admin/revenue'));
const { CustomersService } = require(api('admin/customers.service'));
const { CustomerActionsService, LATE_HOLD_MS } = require(api('admin/customer-actions.service'));
const { PlatformAdminGuard } = require(api('auth/platform-admin.guard'));
const { redactUrl } = require(api('common/redact'));
const { LogsController } = require(api('admin/logs.controller'));
const { HealthController } = require(api('admin/health.controller'));
const { PublishingService } = require(api('queue/publishing.service'));
const { buildAdminContentInsights } = require(api('admin/content-insights'));

// ── Pricing ──

test('a price must be a whole number above 0; blank, 0, decimals and slipped digits are refused', () => {
  for (const bad of [0, Number(''), -5, 19.5, NaN, '29', null]) {
    assert.throws(() => validatePriceAmounts('USD', bad, null), /whole number above 0/, `regular ${bad}`);
  }
  assert.throws(() => validatePriceAmounts('USD', 29, 0), /new-user price/);
  assert.throws(() => validatePriceAmounts('USD', 29, 39), /cannot be higher/);
  assert.throws(() => validatePriceAmounts('USD', 290000, null), /extra digit/);
  assert.deepEqual(validatePriceAmounts('USD', 29, 19), { regular: 29, newUser: 19, charge: 19 });
  assert.deepEqual(validatePriceAmounts('NGN', 20000, null), { regular: 20000, newUser: null, charge: 20000 });
});

function pricingHarness() {
  const rows = [];
  const created = [];
  const prisma = {
    planPrice: {
      findFirst: async () => rows.find((r) => r.active) || null,
      updateMany: async ({ where }) => { const r = rows.find((x) => x.id === where.id && x.active === where.active); if (!r) return { count: 0 }; r.active = false; return { count: 1 }; },
      create: async ({ data }) => { const r = { ...data, id: 'p' + rows.length, createdAt: new Date() }; rows.push(r); return r; },
    },
    $transaction: async (fn) => fn(prisma),
  };
  const stripe = { createPrice: async (a) => { created.push(a); await new Promise((r) => setTimeout(r, 15)); return 'price_' + created.length; } };
  const svc = new PricingAdminService(prisma, stripe, { createPlan: async () => 'PLN_x' }, { record: async () => {} });
  return { svc, rows, created };
}
const priceParams = (o = {}) => ({ tier: 'PRO', currency: 'USD', billingInterval: 'MONTHLY', regularAmount: 29, newUserAmount: 19, adminUserId: 'a', adminEmail: 'a@x.com', ...o });

test('a blank regular price never reaches Stripe (it used to create a live $0 price)', async () => {
  const h = pricingHarness();
  await assert.rejects(() => h.svc.setPrice(priceParams({ regularAmount: Number(''), newUserAmount: null })), /whole number above 0/);
  assert.equal(h.created.length, 0);
  assert.equal(h.rows.length, 0);
});

test('two simultaneous saves: one wins, the other is told to reload, and only one price stays live', async () => {
  const h = pricingHarness();
  await h.svc.setPrice(priceParams({ newUserAmount: 19 }));
  const results = await Promise.allSettled([h.svc.setPrice(priceParams({ newUserAmount: 15 })), h.svc.setPrice(priceParams({ newUserAmount: 15 }))]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(String(results.find((r) => r.status === 'rejected').reason.message), /changed by someone else/);
  assert.equal(h.rows.filter((r) => r.active).length, 1);
  // Identical submissions share a Stripe idempotency key, so Stripe returns one Price.
  assert.equal(h.created[1].idempotencyKey, h.created[2].idempotencyKey);
  assert.match(read('../prisma/migrations/20261104160000_admin_hardening/migration.sql'), /CREATE UNIQUE INDEX[\s\S]*"PlanPrice"[\s\S]*WHERE "active" = true/);
});

test('changing a price needs the admin’s own password; a wrong one is 403, never a sign-out', async () => {
  const hash = await bcrypt.hash('right-password', 4);
  const prisma = { user: { findUnique: async () => ({ passwordHash: hash }) } };
  await assert.rejects(() => requireCurrentPassword(prisma, 'u1', ''), (e) => e.getStatus() === 403 && /Enter your password/.test(e.message));
  await assert.rejects(() => requireCurrentPassword(prisma, 'u1', 'wrong'), (e) => e.getStatus() === 403);
  await requireCurrentPassword(prisma, 'u1', 'right-password');
  await assert.rejects(() => requireCurrentPassword({ user: { findUnique: async () => ({ passwordHash: null }) } }, 'u1', 'x'), /Set a password/);
  assert.match(read('billing/pricing-admin.controller.ts'), /await requireCurrentPassword\(this\.prisma, user\.id, password\);\s*return this\.pricingAdminService\.setPrice/);
  const page = web('app/dashboard/admin/pricing/page.tsx');
  assert.match(page, /type="password"/);
  assert.match(page, /New customers will be charged/);
  assert.doesNotMatch(page, /Number\(regularAmount\)/);
});

// ── Accuracy ──

test('MRR counts what checkout charges, including admin price changes', () => {
  const paying = { plan: 'PRO', status: 'ACTIVE', provider: 'stripe', currency: 'USD', billingInterval: 'MONTHLY', currentPeriodEnd: null };
  assert.equal(summarizeRevenue([paying]).mrrByCurrency.USD, 19);
  const edited = mergePriceCatalogue([{ tier: 'PRO', currency: 'USD', billingInterval: 'MONTHLY', regularAmount: 35, newUserAmount: null }]);
  assert.equal(chargedMonthly(edited, 'PRO', 'USD', 'MONTHLY'), 35);
  assert.equal(summarizeRevenue([paying], Date.now(), edited).mrrByCurrency.USD, 35);
});

test('workspaces with no subscription record count as Free, so totals match the workspace count', () => {
  const r = summarizeRevenue([{ plan: 'FREE', status: 'ACTIVE', provider: null, currency: 'USD', billingInterval: 'MONTHLY', currentPeriodEnd: null }], Date.now(), undefined, 2);
  assert.equal(r.counts.free, 3);
  assert.equal(r.byPlan.FREE.free, 3);
});

test('the overview and Operations count failed posts over the same window, and say how many are older', () => {
  const overview = read('admin/admin.service.ts');
  assert.match(overview, /status: 'FAILED', updatedAt: \{ gte: failedSince \}/);
  assert.match(overview, /failedOlder: postsFailedOlder/);
  const ops = read('admin-ops/operations.service.ts');
  assert.match(ops, /const LIST_DAYS = FAILED_POST_WINDOW_DAYS;/);
  assert.match(ops, /failedPostsOlder/);
  assert.match(web('app/dashboard/admin/page.tsx'), /older, not listed/);
});

test('the plan panel shows current charged prices, not the static list', async () => {
  const src = read('admin-ops/operations.service.ts');
  assert.match(src, /async getPlans\(\)[\s\S]*mergePriceCatalogue\(await this\.priceOverrides\(\)\)/);
  assert.match(web('app/dashboard/admin/subscriptions/page.tsx'), /Charged \(USD \/ month\)/);
});

// ── Customers ──

function customersHarness() {
  const seen = {};
  const prisma = {
    user: { findMany: async (a) => { seen.userWhere = a.where; return a.where?.OR ? [{ id: 'u9' }] : []; } },
    organization: {
      count: async (a) => { seen.where = a.where; return 0; },
      findMany: async () => [],
    },
  };
  return { svc: new CustomersService(prisma), seen };
}

test('customer search finds a workspace by its owner’s or a member’s email', async () => {
  const h = customersHarness();
  await h.svc.list({ page: 1, limit: 25, search: 'ada@example.com' });
  assert.match(JSON.stringify(h.seen.userWhere), /"email":\{"contains":"ada@example.com"/);
  const or = h.seen.where.AND[0].OR;
  assert.ok(or.some((c) => c.ownerId && c.ownerId.in.includes('u9')));
  assert.ok(or.some((c) => c.members && c.members.some.userId.in.includes('u9')));
});

test('the Free filter includes workspaces with no subscription record; Pro does not', async () => {
  const h = customersHarness();
  await h.svc.list({ page: 1, limit: 25, plan: 'FREE' });
  assert.match(JSON.stringify(h.seen.where), /"subscription":\{"is":null\}/);
  await h.svc.list({ page: 1, limit: 25, plan: 'PRO' });
  assert.doesNotMatch(JSON.stringify(h.seen.where), /"is":null/);
});

test('customer search waits for typing to pause and ignores out-of-order responses', () => {
  const page = web('app/dashboard/admin/customers/page.tsx');
  assert.match(page, /setTimeout\(\(\) => setQuery\(search\.trim\(\)\), 300\)/);
  assert.match(page, /if \(active\) setData\(d\)/);
  assert.match(page, /aria-label="Filter by plan"/);
});

test('reactivating sends posts held over an hour back to the approval queue, and says how many', async () => {
  const audit = [];
  let updateWhere;
  const owner = { id: 'u1', email: 'c@x.com', platformRole: 'NONE', suspendedAt: new Date(), suspendedReason: 'x' };
  const prisma = {
    organization: { findUnique: async () => ({ ownerId: 'u1' }) },
    user: { findUnique: async () => owner, update: async ({ data }) => Object.assign(owner, data) },
    brand: { findMany: async () => [{ id: 'b1' }] },
    post: { updateMany: async ({ where, data }) => { updateWhere = { where, data }; return { count: 3 }; } },
  };
  const svc = new CustomerActionsService(prisma, { record: async (e) => audit.push(e) });
  const before = Date.now();
  const r = await svc.reactivate('o1', { reason: 'Resolved with the customer' }, { id: 'admin1' });
  assert.equal(r.latePostsReturnedToQueue, 3);
  assert.equal(updateWhere.data.status, 'NEEDS_APPROVAL');
  assert.equal(updateWhere.where.status, 'SCHEDULED');
  assert.ok(updateWhere.where.scheduledAt.lt.getTime() <= before - LATE_HOLD_MS + 1000);
  assert.deepEqual(updateWhere.where.targets, { none: { status: { in: ['PUBLISHED', 'PUBLISHING'] } } });
  assert.equal(audit[0].newState.latePostsReturnedToQueue, 3);
});

test('a suspended workspace can’t Publish Now or Retry, whichever member asks; nothing is claimed', async () => {
  let claimed = false;
  const prisma = {
    postTarget: { findUnique: async () => ({ id: 't1', postId: 'p1', socialAccount: {}, post: { brandId: 'b1', approvedAt: new Date(), media: [] } }) },
    brand: { findUnique: async () => ({ organization: { ownerId: 'owner1' } }) },
    user: { findUnique: async () => ({ suspendedAt: new Date() }) },
    $transaction: async () => { claimed = true; },
  };
  const svc = new PublishingService(prisma, {}, {}, { emit() {} }, {}, { getEntitlementsForBrand: async () => ({}) });
  await assert.rejects(() => svc.publishOne('t1'), /workspace is suspended/);
  assert.equal(claimed, false);
  const page = web('app/dashboard/admin/customers/[id]/page.tsx');
  assert.match(page, /otherMembers/);
  assert.match(page, /go back to their approval queue/);
});

// ── Roles, redaction, validation ──

const ctx = (platformRole, method) => ({ switchToHttp: () => ({ getRequest: () => ({ method, user: { platformRole } }) }) });

test('read-only admin roles can view the dashboard but change nothing; everyone else is refused', () => {
  const g = new PlatformAdminGuard();
  for (const role of ['OWNER', 'ADMIN']) { assert.equal(g.canActivate(ctx(role, 'GET')), true); assert.equal(g.canActivate(ctx(role, 'POST')), true); }
  for (const role of ['SUPPORT', 'DEVELOPER', 'READONLY']) {
    assert.equal(g.canActivate(ctx(role, 'GET')), true);
    for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) assert.throws(() => g.canActivate(ctx(role, m)), /view this but not change it/);
  }
  for (const role of ['NONE', undefined]) assert.throws(() => g.canActivate(ctx(role, 'GET')), /restricted to Oyinca administrators/);
});

test('stored error URLs keep the path and parameter names but never the values', () => {
  assert.equal(redactUrl('/api/oauth/tiktok/callback?code=abc123&state=xyz'), '/api/oauth/tiktok/callback?code=[REDACTED]&state=[REDACTED]');
  assert.equal(redactUrl('/api/posts'), '/api/posts');
  assert.equal(redactUrl(undefined), undefined);
  assert.match(read('common/error-capture.service.ts'), /const endpoint: string \| undefined = redactUrl\(/);
});

test('the Logs status filter must be an HTTP status code', async () => {
  const c = new LogsController({ listEvents: async (p) => p });
  await assert.rejects(() => c.list(undefined, undefined, undefined, 'abc'), /HTTP status code/);
  await assert.rejects(() => c.list(undefined, undefined, undefined, '42'), /HTTP status code/);
  assert.equal((await c.list(undefined, undefined, undefined, '500')).httpStatus, 500);
});

// ── System health, content stats, legacy marketing ──

test('System health reads its own summary (the overview no longer had these fields and the page crashed)', async () => {
  const prisma = {
    aiProviderKeyHealth: { findMany: async () => [{ totalRequests: 10, totalErrors: 2, disabledUntil: new Date(Date.now() + 60_000) }, { totalRequests: 5, totalErrors: 0, disabledUntil: null }] },
    socialAccount: { count: async () => 1 },
    post: { count: async ({ where }) => (where.status === 'PUBLISHED' ? 7 : where.updatedAt ? 2 : 9) },
  };
  const c = new HealthController({}, { record: async () => {} }, prisma);
  const s = await c.summary();
  assert.deepEqual(s.apiHealth, { aiProviderRequestsAllTime: 15, aiProviderErrorsAllTime: 2, aiKeysCurrentlyDisabled: 1, connectionsExpired: 1, unavailable: [] });
  assert.deepEqual(s.posts, { failedTotal: 9, failedLast7d: 2, publishedLast7d: 7 });
  const page = web('app/dashboard/admin/system-health/page.tsx');
  assert.match(page, /\/admin\/health\/summary/);
  assert.doesNotMatch(page, /apiFetch<[A-Za-z]+>\('\/admin\/overview'/);
  assert.doesNotMatch(page, /systemHealth/);
  assert.match(page, /setHealthError/);
});

test('content stats group in linear time and say when the video cap is hit', () => {
  const rows = Array.from({ length: 3000 }, (_, i) => ({ platformVideoId: 'v' + i, caption: '', postedAt: new Date(Date.UTC(2026, 9, 1 + (i % 28))), durationSec: 15, views: i, likes: 0, comments: 0, shares: 0, socialAccountId: 'a' + (i % 2), postTargetId: null, connectedAt: null, brandName: 'B', accountName: null, traits: null }));
  const t = Date.now();
  const out = buildAdminContentInsights(rows);
  assert.equal(out.totals.videos, 3000);
  assert.ok(Date.now() - t < 2000);
  assert.doesNotMatch(read('admin/content-insights.ts'), /\[\.\.\.\(byAccount\.get/);
  assert.match(read('admin/content-insights.controller.ts'), /capped, cap: CONTENT_VIDEO_CAP/);
});

test('the retired marketing section loads only when opened, once, and shows its errors', () => {
  assert.match(web('app/dashboard/admin/marketing/page.tsx'), /\{legacyOpen && <MarketingAdminDashboard \/>\}/);
  const legacy = web('components/marketing/MarketingAdminDashboard.tsx');
  assert.doesNotMatch(legacy, /catch \{\}/);
  assert.doesNotMatch(legacy, /Promise\.all\(\[fetchStats\(\), fetchEarlyAccess\(\), fetchCreators\(\)\]\)/);
  assert.match(legacy, /role="alert"/);
});

test('refresh clears the read cache, and list pages ignore out-of-order responses', () => {
  assert.match(web('app/dashboard/admin/AdminParts.tsx'), /invalidateApiCache\(\); onRefresh\(\);/);
  for (const p of ['errors', 'logs', 'audit-log']) {
    const src = web(`app/dashboard/admin/${p}/page.tsx`);
    assert.match(src, /if \(active\) setData\(d\)/, p);
    assert.match(src, /RefreshButton/, p);
  }
});
