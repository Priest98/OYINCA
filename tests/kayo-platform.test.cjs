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
    post: table('post', 0), mediaAsset: { count: async () => { touched.push('mediaAsset.count'); return 0; }, findMany: async () => { touched.push('mediaAsset.findMany'); return []; } }, socialAccount: table('socialAccount', 0),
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

// ── staff actions ─────────────────────────────────────────────────────────
const Module = require('node:module');
const origLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (/engine\/engine\.service$/.test(request)) return { EngineService: class {} };
  if (/business-brain\/business-brain\.service$/.test(request)) return { BusinessBrainService: class {} };
  if (/admin-ops\/operations\.service$/.test(request)) return { OperationsService: class {} };
  return origLoad.call(this, request, parent, ...rest);
};
const PR = require(api('kayo/kayo-proposals'));
const { KayoActionsService } = require(api('kayo/kayo-actions.service'));

test('only one plain email address is ever extracted from a question', () => {
  assert.equal(P.extractEmail('look up Ada@Example.com please'), 'ada@example.com');
  assert.equal(P.extractEmail('who is the customer'), null);
});

test('a retry-upload proposal needs staff OWNER/ADMIN and a ref from this request', () => {
  const platformRefs = { U1: { id: 'asset-1', file: 'clip.mp4', status: 'FAILED' } };
  const ask = [{ type: 'retry_upload', ref: 'U1' }];
  const base = { refs: {}, role: 'OWNER', platformRefs };
  assert.equal(PR.buildProposalDrafts(ask, { ...base, platformRole: 'ADMIN' }).length, 1);
  assert.equal(PR.buildProposalDrafts(ask, { ...base, platformRole: 'OWNER' })[0].targetId, 'asset-1');
  for (const r of ['SUPPORT', 'DEVELOPER', 'READONLY', 'NONE', null, undefined]) assert.equal(PR.buildProposalDrafts(ask, { ...base, platformRole: r }).length, 0, String(r));
  assert.equal(PR.buildProposalDrafts([{ type: 'retry_upload', ref: 'asset-1' }], { ...base, platformRole: 'ADMIN' }).length, 0);
  assert.equal(PR.buildProposalDrafts(ask, { ...base, platformRole: 'ADMIN', platformRefs: undefined }).length, 0);
});

test('a customer who is a workspace OWNER is not staff: workspace role never unlocks a staff action', () => {
  const ask = [{ type: 'retry_upload', ref: 'U1' }];
  assert.equal(PR.buildProposalDrafts(ask, { refs: {}, role: 'OWNER', platformRole: 'NONE', platformRefs: { U1: { id: 'a', file: 'f', status: 'FAILED' } } }).length, 0);
});

function confirmHarness(platformRole) {
  const rows = new Map([['p1', { id: 'p1', userId: 'u1', brandId: 'b1', action: 'retry_upload', targetId: 'asset-9', params: {}, consumedAt: null, result: null, expiresAt: new Date(Date.now() + 60000) }]]);
  const calls = [];
  const prisma = {
    user: { findUnique: async () => ({ platformRole }) },
    kayoProposal: {
      findFirst: async ({ where }) => { const r = rows.get(where.id); return r && r.userId === where.userId && r.brandId === where.brandId ? r : null; },
      updateMany: async ({ where }) => { const r = rows.get(where.id); if (!r || r.consumedAt) return { count: 0 }; r.consumedAt = new Date(); return { count: 1 }; },
      update: async ({ where, data }) => Object.assign(rows.get(where.id), data),
    },
  };
  const operations = { retryUpload: async (id, actor) => { calls.push([id, actor]); } };
  return { svc: new KayoActionsService(prisma, {}, {}, operations), calls, rows };
}

test('confirming a retry runs the admin Operations retry as the staff member, and only for staff owner/admin', async () => {
  const h = confirmHarness('ADMIN');
  await h.svc.confirm('u1', 'b1', 'OWNER', 'p1', false);
  assert.deepEqual(h.calls, [['asset-9', { id: 'u1' }]]);
  for (const r of ['SUPPORT', 'NONE', null]) {
    const d = confirmHarness(r);
    await assert.rejects(d.svc.confirm('u1', 'b1', 'OWNER', 'p1', false), /role does not allow/);
    assert.equal(d.calls.length, 0);
    assert.equal(d.rows.get('p1').consumedAt, null);
  }
});

test('customer lookups are exact-email, counts only, and written to the audit log', async () => {
  const audit = []; const seenWhere = [];
  const prisma = {
    user: { findUnique: async ({ where, select }) => {
      if (where.id) return { platformRole: 'SUPPORT' };
      seenWhere.push(where);
      return where.email === 'ada@example.com' ? { id: 'cu1', createdAt: new Date('2026-01-02'), lastLogin: null, emailVerified: true, memberships: [{ organization: { subscription: { plan: 'PRO', status: 'ACTIVE' }, brands: [{ id: 'b1', name: 'Shoes' }] } }] } : null;
    }, count: async () => 0 },
    post: { count: async () => 0, groupBy: async () => [{ brandId: 'b1', status: 'FAILED', _count: { _all: 2 } }] },
    mediaAsset: { count: async () => 0, findMany: async () => [] },
    socialAccount: { count: async () => 0, findMany: async () => [{ brandId: 'b1', platform: 'TIKTOK', status: 'EXPIRED', accessToken: 'SECRET' }] },
    aiCallLog: { findMany: async () => [] }, publishingLog: { findMany: async () => [{ errorMessage: 'boom' }] },
    subscription: { groupBy: async () => [] }, kayoConversation: { count: async () => 0 },
  };
  const s = new KayoContextService(prisma, {}, {}, { record: async (a) => audit.push(a) });
  const d = await s.platformData('staff1', 7, 'look up Ada@Example.com');
  assert.deepEqual(seenWhere, [{ email: 'ada@example.com' }]);
  assert.equal(d.customer.plan, 'PRO');
  assert.deepEqual(d.customer.brands[0].posts, { FAILED: 2 });
  assert.doesNotMatch(JSON.stringify(d), /SECRET|accessToken/);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].adminUserId, 'staff1');
  assert.equal(audit[0].action, 'kayo.customer_lookup');
  const none = await s.platformData('staff1', 7, 'look up nobody@example.com');
  assert.equal(none.customer.found, false);
  assert.equal(audit.length, 2);
  const noEmail = await s.platformData('staff1', 7, 'how is the platform');
  assert.equal(noEmail.customer, undefined);
  assert.equal(audit.length, 2);
});

test('refs and ids stay out of the prompt block', () => {
  const block = P.platformBlock({ windowDays: 7, uploads: [{ ref: 'U1', file: 'a.mp4', status: 'FAILED', reason: '', attempts: 1 }], refs: { U1: { id: 'secret-asset-id', file: 'a.mp4', status: 'FAILED' } } });
  assert.match(block, /U1/);
  assert.doesNotMatch(block, /secret-asset-id/);
});
