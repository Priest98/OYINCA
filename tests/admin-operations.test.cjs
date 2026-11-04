// Admin dashboard upgrade (phases 1 and 2): true revenue, audited customer
// actions, enforced suspension, server-side switches, AI cost visibility and
// the append-only audit log.
const path = require('node:path');
const fs = require('node:fs');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');

const api = (p) => path.join(__dirname, '../apps/api/src', p);
const read = (p) => fs.readFileSync(api(p), 'utf8');
const { summarizeRevenue, classifySubscription, classifyPaymentEvent } = require(api('admin/revenue'));
const { callCostUsd, modelPrices, priceFor } = require(api('admin/ai-pricing'));
const { summarizeAi, redact } = require(api('admin-ops/operations.service'));
const { FeatureFlagsService } = require(api('feature-flags/feature-flags.service'));
const { CustomerActionsService } = require(api('admin/customer-actions.service'));
const { JwtStrategy } = require(api('auth/jwt.strategy'));
const { PublishingService } = require(api('queue/publishing.service'));
const { MediaService } = require(api('media/media.service'));
const { BillingService } = require(api('billing/billing.service'));
const { AuthService } = require(api('auth/auth.service'));
const { AiGatewayService } = require(api('ai-layer/ai-gateway.service'));

const NOW = Date.parse('2026-11-03T12:00:00Z');
const sub = (o) => ({ plan: 'PRO', status: 'ACTIVE', provider: null, currency: 'USD', billingInterval: 'MONTHLY', currentPeriodEnd: null, ...o });

/** A FeatureFlagsService over an in-memory table. */
function flagsWith(rows = []) {
  const table = new Map(rows.map((r) => [r.key, { ...r }]));
  const prisma = {
    featureFlag: {
      findMany: async () => [...table.values()],
      findUnique: async ({ where }) => table.get(where.key) || null,
      upsert: async ({ where, create, update }) => { table.set(where.key, { ...(table.get(where.key) || create), ...update, key: where.key }); },
    },
  };
  return new FeatureFlagsService(prisma);
}
const off = (key) => flagsWith([{ key, enabled: false }]);

// ── Revenue ──

test('complimentary and trial plans are never MRR; only provider-billed subscriptions count', () => {
  const rows = [
    sub({}), // granted Pro, no provider
    sub({ plan: 'AGENCY', status: 'TRIALING', currentPeriodEnd: new Date(NOW + 86_400_000) }), // early access style grant
    sub({ provider: 'stripe' }), // paying Pro, monthly
    sub({ provider: 'stripe', billingInterval: 'ANNUAL' }), // paying Pro, annual: charged 190 / 12
    sub({ provider: 'paystack', status: 'TRIALING' }), // card trial, not yet paid
    sub({ provider: 'stripe', status: 'PAST_DUE' }), // not collecting
    sub({ plan: 'FREE' }),
  ];
  const r = summarizeRevenue(rows, NOW);
  assert.deepEqual(r.counts, { paid: 3, trial: 1, complimentary: 2, free: 1 });
  assert.equal(r.pastDue, 1);
  // MRR is what checkout charges: the new-user price when one is set ($19 / $190), not the $29 "was" price.
  assert.equal(r.mrrByCurrency.USD, Math.round((19 + 190 / 12) * 100) / 100);
  assert.equal(r.mrrByCurrency.GBP, 0);
});

test('a lapsed grant counts as free, and nothing complimentary ever produces revenue', () => {
  assert.equal(classifySubscription(sub({ status: 'TRIALING', currentPeriodEnd: new Date(NOW - 1000) }), NOW), 'free');
  assert.equal(classifySubscription(sub({ status: 'CANCELLED', provider: 'stripe' }), NOW), 'free');
  const allComp = summarizeRevenue([sub({}), sub({ plan: 'AGENCY' }), sub({ plan: 'CREATOR' })], NOW);
  assert.deepEqual(allComp.mrrByCurrency, { USD: 0, GBP: 0, NGN: 0 });
});

test('payment outcomes come only from provider webhook event types', () => {
  assert.equal(classifyPaymentEvent('invoice.paid'), 'succeeded');
  assert.equal(classifyPaymentEvent('charge.success'), 'succeeded');
  assert.equal(classifyPaymentEvent('invoice.payment_failed'), 'failed');
  assert.equal(classifyPaymentEvent('checkout.session.completed'), null); // a checkout is not a collected payment
  assert.equal(classifyPaymentEvent('customer.subscription.updated'), null);
});

// ── AI cost ──

test('AI cost uses reported tokens and list prices, per call, per post and per provider', () => {
  assert.equal(callCostUsd('gemini-flash-latest', 1_000_000, 0), 0.75);
  assert.equal(callCostUsd('gemini-flash-latest', 0, 1_000_000), 3.75);
  assert.equal(callCostUsd('unknown-model', 100, 100), null);
  assert.equal(priceFor('gemini-flash-lite-latest').input, 0.3); // exact beats prefix
  const rows = [
    { provider: 'gemini', model: 'gemini-flash-latest', keyLabel: 'GEMINI_API_KEY', operation: 'caption', ok: true, errorCategory: null, inputTokens: 2000, outputTokens: 400, durationMs: 900, brandId: 'b1' },
    { provider: 'gemini', model: 'gemini-flash-latest', keyLabel: 'GEMINI_API_KEY_2', operation: 'caption', ok: false, errorCategory: 'rate_limit', inputTokens: null, outputTokens: null, durationMs: 100, brandId: 'b1' },
    { provider: 'groq', model: 'qwen/qwen3.8-27b', keyLabel: null, operation: 'brain', ok: true, errorCategory: null, inputTokens: 1000, outputTokens: 1000, durationMs: 300, brandId: 'b2' },
  ];
  const s = summarizeAi(rows, 2);
  const expected = (2000 * 0.75 + 400 * 3.75 + 1000 * 0.8 + 1000 * 4) / 1e6;
  assert.equal(s.calls, 3);
  assert.equal(s.failures, 1);
  assert.equal(s.estimatedCostUsd, Math.round(expected * 10000) / 10000);
  assert.equal(s.costPerPublishedPostUsd, Math.round((expected / 2) * 10000) / 10000);
  assert.deepEqual(s.errors, [{ category: 'rate_limit', count: 1 }]);
  assert.equal(s.byKey.length, 3);
  assert.equal(summarizeAi([], 0).costPerPublishedPostUsd, null);
});

test('prices can be overridden by AI_MODEL_PRICES without a code change', () => {
  const t = modelPrices('{"gemini-flash-latest":{"input":1,"output":2},"bad":{"input":"x"}}');
  assert.deepEqual(t['gemini-flash-latest'], { input: 1, output: 2 });
  assert.equal(t.bad, undefined);
  assert.deepEqual(modelPrices('not json')['gemini-flash-latest'], { input: 0.75, output: 3.75 });
});

test('the gateway logs every call with tokens, and failures with their category', async () => {
  const created = [];
  const prisma = { aiCallLog: { create: async ({ data }) => { created.push(data); return data; } } };
  const km = { discoverKeys: () => [] };
  const groq = { name: 'groq', model: 'qwen/qwen3.8-27b', isConfigured: () => true, complete: async () => ({ text: 'ok', tokensUsed: 30, inputTokens: 20, outputTokens: 10 }) };
  const gemini = { name: 'gemini', model: 'gemini-flash-latest', isConfigured: () => false, complete: async () => ({ text: 'x' }) };
  const saved = process.env.AI_PROVIDER_ORDER;
  process.env.AI_PROVIDER_ORDER = 'groq';
  try {
    const r = await new AiGatewayService(km, groq, gemini, prisma).generate({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 10, label: 'caption', brandId: 'b1' });
    assert.equal(r.text, 'ok');
    await new Promise((res) => setImmediate(res));
    assert.equal(created.length, 1);
    assert.equal(created[0].ok, true);
    assert.equal(created[0].inputTokens, 20);
    assert.equal(created[0].outputTokens, 10);
    assert.equal(created[0].brandId, 'b1');
    assert.equal(created[0].model, 'qwen/qwen3.8-27b');
  } finally {
    process.env.AI_PROVIDER_ORDER = saved;
  }
});

test('credentials are redacted from error text shown to admins', () => {
  const t = redact('failed with key AIzaSyA1234567890abcdefghijklmnop and Bearer abcdefghijklmnopqrstuvwxyz at https://x?key=secret&a=1');
  assert.ok(!t.includes('AIzaSy'));
  assert.ok(!t.includes('abcdefghijklmnopqrstuvwxyz'));
  assert.ok(!t.includes('secret'));
});

// ── Switches ──

test('a switch with no row is on; turning it off is enforced and remembered', async () => {
  const flags = flagsWith();
  assert.equal(await flags.isEnabled('PUBLISHING'), true);
  const r = await flags.set('PUBLISHING', false, 'Incident: TikTok API errors', 'admin1');
  assert.deepEqual(r, { previous: true, enabled: false });
  assert.equal(await flags.isEnabled('PUBLISHING'), false);
  await assert.rejects(() => flags.assertEnabled('PUBLISHING', 'paused'), (e) => e.getStatus() === 503 && e.getResponse().code === 'FEATURE_OFF_PUBLISHING');
});

test('a database error keeps the last known state instead of switching the product off', async () => {
  let fail = false;
  const prisma = { featureFlag: { findMany: async () => { if (fail) throw new Error('db down'); return [{ key: 'AUTOPILOT', enabled: false }]; } } };
  const flags = new FeatureFlagsService(prisma);
  assert.equal(await flags.isEnabled('AUTOPILOT'), false);
  fail = true;
  flags.cache.at = 0; // expire the cache
  assert.equal(await flags.isEnabled('AUTOPILOT'), false);
  assert.equal(await flags.isEnabled('PUBLISHING'), true);
});

test('PUBLISHING off: the pass sends nothing and fails nothing; Publish Now explains the pause', async () => {
  let touched = false;
  const prisma = new Proxy({}, { get: () => { touched = true; return new Proxy({}, { get: () => async () => [] }); } });
  const svc = new PublishingService(prisma, {}, {}, { emit() {} }, {}, {}, off('PUBLISHING'));
  const r = await svc.publishDuePosts();
  assert.equal(r.paused, true);
  assert.equal(touched, false);
  await assert.rejects(() => svc.publishOne('t1'), (e) => e.getStatus() === 503 && /paused/i.test(e.getResponse().message));
  assert.equal(touched, false);
});

test('AI_PROCESSING off: an upload waits as it is, with no dispatch and no error', async () => {
  const writes = [];
  const asset = { id: 'a1', brandId: 'b1', status: 'PENDING', linkedPostId: null };
  const prisma = { mediaAsset: { findFirst: async () => asset, updateMany: async (a) => { writes.push(a); return { count: 1 }; } } };
  const svc = new MediaService(prisma, {}, {}, undefined, off('AI_PROCESSING'));
  assert.equal(await svc.triggerProcessing('b1', 'a1'), asset);
  assert.equal(await svc.triggerProcessing('b1', 'a1', { automatic: true }), asset);
  assert.equal(writes.length, 0);
});

test('NEW_PURCHASES and NEW_SIGNUPS off refuse checkout and sign-up on the server', async () => {
  const billing = new BillingService({}, {}, {}, {}, {}, off('NEW_PURCHASES'));
  await assert.rejects(() => billing.startCheckout('b1', 'a@b.c', 'PRO', { requestCountry: null }), (e) => e.getResponse().code === 'FEATURE_OFF_NEW_PURCHASES');
  const auth = new AuthService({ authIdentity: { findUnique: async () => null } }, {}, {}, {}, off('NEW_SIGNUPS'));
  await assert.rejects(() => auth.register({ email: 'new@example.com', password: 'x' }), (e) => e.getResponse().code === 'FEATURE_OFF_NEW_SIGNUPS');
  await assert.rejects(() => auth.resolveTikTokUser({ openId: 'o1' }), (e) => e.getResponse().code === 'FEATURE_OFF_NEW_SIGNUPS');
});

test('switch enforcement points are wired where each feature runs', () => {
  assert.match(read('engine/engine.service.ts'), /engineActive: config\.state === EngineState\.ACTIVE && autopilotSwitchOn/);
  assert.match(read('engine/engine.service.ts'), /isEnabled\('AI_PROCESSING'\)/);
  assert.match(read('auth/auth.service.ts'), /assertEnabled\('NEW_SIGNUPS'/);
  assert.match(read('oauth/oauth.service.ts'), /FEATURE_OFF_NEW_SIGNUPS/);
});

// ── Customer actions ──

function actionsHarness({ subscription, owner }) {
  const audit = [];
  const state = { subscription: subscription && { ...subscription }, owner: owner && { ...owner } };
  const prisma = {
    organization: { findUnique: async () => ({ ownerId: owner?.id || 'u1' }) },
    brand: { findMany: async () => [] },
    post: { updateMany: async () => ({ count: 0 }) },
    user: {
      findUnique: async () => state.owner,
      update: async ({ data }) => { Object.assign(state.owner, data); return state.owner; },
    },
    subscription: {
      findUnique: async () => state.subscription && { ...state.subscription },
      updateMany: async ({ where, data }) => {
        if (where.provider === null && state.subscription.provider) return { count: 0 };
        Object.assign(state.subscription, data);
        return { count: 1 };
      },
    },
  };
  const auditLog = { record: async (e) => audit.push(e) };
  return { svc: new CustomerActionsService(prisma, auditLog), audit, state };
}
const actor = { id: 'admin1', ip: '1.2.3.4', userAgent: 'test' };

test('a plan change needs a reason, is audited before/after, and an end date makes it lapse on its own', async () => {
  const { svc, audit, state } = actionsHarness({ subscription: { plan: 'FREE', status: 'ACTIVE', provider: null, currentPeriodEnd: null } });
  await assert.rejects(() => svc.changePlan('o1', { plan: 'PRO' }, actor), /reason/i);
  await assert.rejects(() => svc.changePlan('o1', { plan: 'PRO', until: '2000-01-01', reason: 'Founding creator' }, actor), /future/);
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString();
  await svc.changePlan('o1', { plan: 'AGENCY', until, reason: 'Agency pilot for a month' }, actor);
  assert.equal(state.subscription.plan, 'AGENCY');
  assert.equal(state.subscription.status, 'TRIALING'); // ended by EntitlementsService.effectivePlan at the date
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, 'customer.plan_change');
  assert.equal(audit[0].previousState.plan, 'FREE');
  assert.equal(audit[0].newState.plan, 'AGENCY');
  assert.equal(audit[0].newState.reason, 'Agency pilot for a month');
  assert.equal(audit[0].ipAddress, '1.2.3.4');
});

test('a provider-billed subscription is never edited from the admin dashboard', async () => {
  const { svc, audit, state } = actionsHarness({ subscription: { plan: 'PRO', status: 'ACTIVE', provider: 'stripe', currentPeriodEnd: null } });
  await assert.rejects(() => svc.changePlan('o1', { plan: 'FREE', reason: 'Downgrade request' }, actor), /billed through stripe/);
  assert.equal(state.subscription.plan, 'PRO');
  assert.equal(audit.length, 0);
});

test('suspend and reactivate are audited; admins and yourself cannot be suspended', async () => {
  const h = actionsHarness({ owner: { id: 'u1', email: 'c@x.com', platformRole: 'NONE', suspendedAt: null, suspendedReason: null } });
  await assert.rejects(() => h.svc.suspend('o1', { reason: 'no' }, actor), /reason/i);
  await h.svc.suspend('o1', { reason: 'Chargeback investigation' }, actor);
  assert.ok(h.state.owner.suspendedAt instanceof Date);
  await assert.rejects(() => h.svc.suspend('o1', { reason: 'Chargeback investigation' }, actor), /already/);
  await h.svc.reactivate('o1', { reason: 'Resolved with the customer' }, actor);
  assert.equal(h.state.owner.suspendedAt, null);
  assert.deepEqual(h.audit.map((a) => a.action), ['customer.suspend', 'customer.reactivate']);

  const admin = actionsHarness({ owner: { id: 'u2', email: 'a@x.com', platformRole: 'ADMIN', suspendedAt: null } });
  await assert.rejects(() => admin.svc.suspend('o1', { reason: 'Testing this out' }, actor), /admin accounts/);
  const self = actionsHarness({ owner: { id: 'admin1', email: 'me@x.com', platformRole: 'NONE', suspendedAt: null } });
  await assert.rejects(() => self.svc.suspend('o1', { reason: 'Testing this out' }, actor), /your own/);
});

test('a suspended account loses every session and cannot sign in', async () => {
  const user = { id: 'u1', sessionVersion: 0, suspendedAt: new Date(), passwordHash: 'h' };
  const strategy = new JwtStrategy({ user: { findUnique: async () => user } });
  await assert.rejects(() => strategy.validate({ sub: 'u1', sv: 0 }), /ACCOUNT_SUSPENDED/);
  user.suspendedAt = null;
  const ok = await strategy.validate({ sub: 'u1', sv: 0, brandId: 'b1' });
  assert.equal(ok.passwordHash, undefined);
  assert.match(read('auth/auth.service.ts'), /if \(user\.suspendedAt\) \{\s*throw new ForbiddenException\('ACCOUNT_SUSPENDED/);
  assert.match(read('oauth/oauth.service.ts'), /user\.suspendedAt\) throw new UserFacingOAuthError/);
});

// ── Admin routes and audit log ──

test('every admin mutation requires same-origin JSON and is rate limited', () => {
  const files = ['admin/customers.controller.ts', 'admin/errors.controller.ts', 'admin/health.controller.ts', 'admin/admin.controller.ts', 'admin-ops/admin-ops.controller.ts', 'billing/pricing-admin.controller.ts', 'marketing/marketing.controller.ts'];
  for (const f of files) {
    const src = read(f);
    const routes = [...src.matchAll(/@(Post|Patch|Put|Delete)\(([^)]*)\)/g)];
    for (const m of routes) {
      if (f.startsWith('marketing') && !/admin\//.test(m[2])) continue; // public forms
      const window = src.slice(Math.max(0, m.index - 260), m.index + 260);
      assert.match(window, /SameOriginJsonGuard/, `${f} ${m[0]} needs SameOriginJsonGuard`);
      assert.match(window, /@Throttle/, `${f} ${m[0]} needs a rate limit`);
    }
  }
});

test('early access decisions are written to the audit log', () => {
  const src = read('marketing/marketing.controller.ts');
  assert.match(src, /action: 'early_access\.status_change'/);
  assert.match(src, /proGrant: updated\.proGrant/);
});

test('the audit log is append-only in the database, and the customer retry never re-sends a post', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../apps/api/prisma/migrations/20261103100000_admin_operations/migration.sql'), 'utf8');
  assert.match(sql, /BEFORE UPDATE OR DELETE ON "AuditLog"/);
  assert.match(sql, /ALTER TABLE "AiCallLog" ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /ALTER TABLE "FeatureFlag" ENABLE ROW LEVEL SECURITY/);
  const ops = read('admin-ops/operations.service.ts');
  assert.doesNotMatch(ops, /publishOne|publishDuePosts/);
  assert.match(ops, /already has a post/);
});
