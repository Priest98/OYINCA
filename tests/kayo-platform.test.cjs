// Kayo's staff-only platform context must never reach a customer.
const path = require('node:path');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const api = (p) => path.join(__dirname, '../apps/api/src', p);
const P = require(api('kayo/kayo-platform'));
const { KayoContextService } = require(api('kayo/kayo-context.service'));
const { buildKayoMessages } = require(api('kayo/kayo-prompt'));

test('only staff roles count, and only for platform questions', () => {
  for (const r of ['NONE', undefined, null, '', 'member', 'owner']) assert.equal(P.wantsPlatform(r, 'how is the platform doing'), false, String(r));
  assert.equal(P.wantsPlatform('SUPPORT', 'how is the platform doing'), true);
  assert.equal(P.wantsPlatform('ADMIN', 'how do I reset my password'), false);
});

function svc(role) {
  const touched = [];
  const table = (name, value) => new Proxy({}, { get: (_, fn) => async () => { touched.push(`${name}.${String(fn)}`); return value; } });
  const prisma = {
    user: { findUnique: async () => (role === undefined ? null : { platformRole: role }), count: async () => { touched.push('user.count'); return 3; } },
    post: table('post', 0), mediaAsset: table('mediaAsset', 0), socialAccount: table('socialAccount', 0),
    aiCallLog: table('aiCallLog', [{ ok: true, errorCategory: null }, { ok: false, errorCategory: 'rate_limit' }]),
    publishingLog: table('publishingLog', [{ errorMessage: 'Failed for @shop 12345678 https://x.y/z' }]),
    subscription: table('subscription', [{ plan: 'FREE', _count: { _all: 4 } }]),
    kayoConversation: table('kayoConversation', 1),
  };
  return { s: new KayoContextService(prisma, {}, {}), touched };
}

test('a customer (any platformRole but staff) gets nothing and no cross-customer table is read', async () => {
  for (const role of ['NONE', undefined, 'member']) {
    const { s, touched } = svc(role);
    assert.equal(await s.platformData('u1'), null);
    assert.deepEqual(touched, []);
  }
});

test('staff get counts only: no captions, emails or handles', async () => {
  const { s } = svc('SUPPORT');
  const d = await s.platformData('u1');
  assert.equal(d.ai.failures, 1);
  assert.equal(d.ai.failureRate, 50);
  const text = JSON.stringify(d);
  assert.doesNotMatch(text, /@shop|12345678|https:/);
  assert.match(text, /\[handle\]/);
  assert.deepEqual(d.subscriptionsByPlan, [{ plan: 'FREE', count: 4 }]);
});

test('the PLATFORM block is only in the prompt when given, and the rules forbid repeating it', () => {
  const snap = { page: null, plan: null, setup: {}, approvalMode: 'MANUAL', engineState: 'ACTIVE', tiktok: { connected: false, accounts: [] }, counts: {}, failedPosts: [], failedMedia: [], focusPost: null };
  const without = buildKayoMessages({ snapshot: snap, question: 'hi', history: [] })[0].content;
  assert.doesNotMatch(without, /PLATFORM \(JSON/);
  const withP = buildKayoMessages({ snapshot: snap, question: 'hi', history: [], platform: { windowDays: 7, newUsers: 1 } })[0].content;
  assert.match(withP, /PLATFORM \(JSON, staff only\)/);
  assert.match(without, /never repeat it to anyone else/i);
});

test('the service decides from the database role, not from anything the request supplies', () => {
  const src = require('node:fs').readFileSync(api('kayo/kayo.service.ts'), 'utf8');
  assert.match(src, /select: \{ platformRole: true \}/);
  assert.doesNotMatch(src, /req\.user\.platformRole|body\.platform/);
});
