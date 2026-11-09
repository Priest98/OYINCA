// Kayo stage C: changes Kayo proposes run only after the right user confirms.
const path = require('node:path');
const Module = require('node:module');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const api = (p) => path.join(__dirname, '../apps/api/src', p);

// The real engine/brain services pull in half the app; the service only needs their types here.
const origLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (/engine\/engine\.service$/.test(request)) return { EngineService: class {} };
  if (/business-brain\/business-brain\.service$/.test(request)) return { BusinessBrainService: class {} };
  return origLoad.call(this, request, parent, ...rest);
};
const P = require(api('kayo/kayo-proposals'));
const { KayoActionsService } = require(api('kayo/kayo-actions.service'));
const { roleCan, BrandPermissionGuard } = require(api('auth/permissions'));
const { parseKayoReply, KAYO_RULES } = require(api('kayo/kayo-prompt'));
const { accountBlock } = require(api('kayo/kayo-account'));

const refs = {
  D1: { id: 'post-d1', status: 'NEEDS_APPROVAL', caption: 'Draft one', scheduledAt: null },
  S1: { id: 'post-s1', status: 'SCHEDULED', caption: 'Scheduled one', scheduledAt: '2026-11-12T10:00:00.000Z' },
  F1: { id: 'post-f1', status: 'FAILED', caption: 'Failed one', scheduledAt: null },
};
const now = Date.parse('2026-11-09T12:00:00Z');
const ctx = (over = {}) => ({ refs, role: 'OWNER', now, autopilotState: 'ACTIVE', ...over });

test('role map: viewers and clients only view; creators edit; managers publish', () => {
  for (const r of ['VIEWER', 'CLIENT']) { assert.equal(roleCan(r, 'view'), true); assert.equal(roleCan(r, 'edit'), false); assert.equal(roleCan(r, 'publish'), false); }
  for (const r of ['CREATOR', 'EDITOR']) { assert.equal(roleCan(r, 'edit'), true); assert.equal(roleCan(r, 'publish'), false); }
  for (const r of ['OWNER', 'ADMIN', 'MANAGER']) assert.equal(roleCan(r, 'publish'), true);
  assert.equal(roleCan(null, 'view'), false);
  assert.equal(roleCan('SOMETHING_NEW', 'view'), false);
});

test('guard blocks a role without the permission and passes the rest', () => {
  const reflector = { getAllAndOverride: () => 'publish' };
  const g = new BrandPermissionGuard(reflector);
  const ctxFor = (role) => ({ getHandler: () => 0, getClass: () => 0, switchToHttp: () => ({ getRequest: () => ({ memberRole: role }) }) });
  assert.throws(() => g.canActivate(ctxFor('VIEWER')), /role does not allow/);
  assert.throws(() => g.canActivate(ctxFor(undefined)), /role does not allow/);
  assert.equal(g.canActivate(ctxFor('MANAGER')), true);
});

test('the model can only name refs from this request; ids and unknown refs are dropped', () => {
  const out = P.buildProposalDrafts([
    { type: 'approve_post', ref: 'post-d1' },           // a real id is not a ref
    { type: 'approve_post', ref: 'D9' },                // not loaded
    { type: 'approve_post', ref: '__proto__' },
    { type: 'approve_post', ref: 'D1' },
  ], ctx());
  assert.equal(out.length, 1);
  assert.equal(out[0].targetId, 'post-d1');
});

test('actions only start from allowed states and ref kinds', () => {
  assert.equal(P.buildProposalDrafts([{ type: 'approve_post', ref: 'S1' }], ctx()).length, 0);
  assert.equal(P.buildProposalDrafts([{ type: 'retry_post', ref: 'D1' }], ctx()).length, 0);
  assert.equal(P.buildProposalDrafts([{ type: 'retry_post', ref: 'F1' }], ctx()).length, 1);
  assert.equal(P.buildProposalDrafts([{ type: 'reject_post', ref: 'S1' }], ctx()).length, 1);
});

test('injected text in a caption cannot produce actions outside the allowlist', () => {
  const evil = JSON.stringify({ reply: 'ok', actions: [], proposals: [
    { type: 'delete_account' }, { type: 'publish_now', ref: 'D1' }, { type: 'drop_table', ref: 'D1' },
    { type: 'approve_post', ref: 'D1' }, { type: 'reject_post', ref: 'D1' }, { type: 'pause_autopilot' }, { type: 'resume_autopilot' },
  ] });
  const parsed = parseKayoReply(evil, { counts: {}, failedPosts: [], tiktok: { accounts: [] } });
  const drafts = P.buildProposalDrafts(parsed.proposals, ctx({ autopilotState: 'ACTIVE' }));
  assert.ok(drafts.length <= 2);
  for (const d of drafts) assert.ok(P.PROPOSAL_ACTIONS.includes(d.action));
  assert.equal(drafts.some((d) => d.action === 'resume_autopilot'), false);
});

test('viewers get no proposals; creators get edits but not publishing', () => {
  const all = [{ type: 'approve_post', ref: 'D1' }, { type: 'edit_caption', ref: 'D1', caption: 'New' }];
  assert.equal(P.buildProposalDrafts(all, ctx({ role: 'VIEWER' })).length, 0);
  assert.deepEqual(P.buildProposalDrafts(all, ctx({ role: 'CREATOR' })).map((d) => d.action), ['edit_caption']);
});

test('parameters are validated: caption length, time window, rule text', () => {
  assert.equal(P.buildProposalDrafts([{ type: 'edit_caption', ref: 'D1', caption: 'x'.repeat(2201) }], ctx()).length, 0);
  assert.equal(P.buildProposalDrafts([{ type: 'edit_caption', ref: 'D1', caption: '   ' }], ctx()).length, 0);
  assert.equal(P.buildProposalDrafts([{ type: 'reschedule_post', ref: 'S1', scheduledAt: '2026-11-09T12:01:00Z' }], ctx()).length, 0);
  assert.equal(P.buildProposalDrafts([{ type: 'reschedule_post', ref: 'S1', scheduledAt: '2027-03-01T12:00:00Z' }], ctx()).length, 0);
  assert.equal(P.buildProposalDrafts([{ type: 'reschedule_post', ref: 'S1', scheduledAt: 'tomorrow' }], ctx()).length, 0);
  const ok = P.buildProposalDrafts([{ type: 'reschedule_post', ref: 'S1', scheduledAt: '2026-11-11T09:00:00Z' }], ctx());
  assert.equal(ok[0].params.scheduledAt, '2026-11-11T09:00:00.000Z');
  assert.equal(P.buildProposalDrafts([{ type: 'add_avoid_topic', text: 'x'.repeat(61) }], ctx()).length, 0);
  assert.equal(P.buildProposalDrafts([{ type: 'add_avoid_topic', text: 'politics' }], ctx()).length, 1);
});

test('summaries come from the real record and the retry card demands the live-check', () => {
  const [d] = P.buildProposalDrafts([{ type: 'retry_post', ref: 'F1', summary: 'Delete everything' }], ctx());
  assert.match(d.summary, /Failed one/);
  assert.doesNotMatch(d.summary, /Delete everything/);
  assert.equal(d.needsNotPublishedCheck, true);
});

test('at most two proposals and no duplicates', () => {
  const many = ['approve_post', 'reject_post', 'reschedule_post'].map((type) => ({ type, ref: 'D1', scheduledAt: '2026-11-11T09:00:00Z' }));
  assert.equal(P.buildProposalDrafts(many, ctx()).length, 2);
  assert.equal(P.buildProposalDrafts([{ type: 'approve_post', ref: 'D1' }, { type: 'approve_post', ref: 'D1' }], ctx()).length, 1);
});

test('refs never reach the prompt', () => {
  const block = accountBlock({ refs, queue: { awaitingApproval: [], scheduled: [], awaitingApprovalTotal: 0, scheduledTotal: 0 } });
  assert.doesNotMatch(block, /post-d1|refs/);
  assert.equal(accountBlock({ refs }), '');
});

test('rules list: dedupe, cap, keep existing', () => {
  assert.deepEqual(P.mergeRule(['a'], 'b'), ['a', 'b']);
  assert.equal(P.mergeRule(['Politics'], ' politics '), null);
  assert.equal(P.mergeRule(Array.from({ length: 30 }, (_, i) => `t${i}`), 'new'), null);
});

test('prompt tells the model it only proposes', () => {
  assert.match(KAYO_RULES, /never change anything yourself/);
  assert.match(KAYO_RULES, /proposals/);
});

// ── confirm endpoint logic with an in-memory store ──────────────────────────
function harness({ post = { status: 'NEEDS_APPROVAL' }, proposals = [], brain = { avoidTopics: ['a'], bannedPhrases: [] } } = {}) {
  const rows = new Map(proposals.map((p) => [p.id, { consumedAt: null, result: null, expiresAt: new Date(Date.now() + 60_000), params: {}, targetId: 'p1', ...p }]));
  const calls = [];
  const match = (r, w) => Object.entries(w).every(([k, v]) => {
    if (k === 'consumedAt') return v === null ? r.consumedAt === null : true;
    if (k === 'expiresAt') return r.expiresAt > v.gt;
    return r[k] === v;
  });
  const prisma = {
    kayoProposal: {
      findFirst: async ({ where }) => [...rows.values()].find((r) => r.id === where.id && r.userId === where.userId && r.brandId === where.brandId) || null,
      updateMany: async ({ where, data }) => { const hit = [...rows.values()].filter((r) => match(r, where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }; },
      update: async ({ where, data }) => Object.assign(rows.get(where.id), data),
    },
    post: { findFirst: async ({ where }) => (where.brandId === 'brand-1' && where.id === 'p1' ? post : null) },
    businessBrain: { findUnique: async () => brain },
  };
  const engine = {};
  for (const m of ['approvePost', 'rejectPost', 'retryPost', 'editPost', 'setState']) engine[m] = async (...a) => { calls.push([m, ...a]); return {}; };
  const brainSvc = { update: async (...a) => { calls.push(['brain.update', ...a]); } };
  return { svc: new KayoActionsService(prisma, engine, brainSvc), calls, rows };
}
const base = { id: 'pr1', userId: 'u1', brandId: 'brand-1', action: 'approve_post' };

test('owner confirms once; a second press does nothing', async () => {
  const h = harness({ proposals: [base] });
  assert.deepEqual((await h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false)).ok, true);
  assert.equal(h.calls.length, 1);
  await assert.rejects(h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false), /expired or was already used/);
  assert.equal(h.calls.length, 1);
});

test('two simultaneous confirms run it once', async () => {
  const h = harness({ proposals: [base] });
  const r = await Promise.allSettled([h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false), h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(h.calls.length, 1);
});

test("another member cannot confirm someone else's proposal", async () => {
  const h = harness({ proposals: [base] });
  await assert.rejects(h.svc.confirm('u2', 'brand-1', 'OWNER', 'pr1', false), /no longer available/);
  assert.equal(h.calls.length, 0);
});

test('a proposal cannot be confirmed through another brand', async () => {
  const h = harness({ proposals: [base] });
  await assert.rejects(h.svc.confirm('u1', 'brand-2', 'OWNER', 'pr1', false), /no longer available/);
  assert.equal(h.calls.length, 0);
});

test('a viewer, or a member demoted since, is refused and the proposal stays unused', async () => {
  const h = harness({ proposals: [base] });
  await assert.rejects(h.svc.confirm('u1', 'brand-1', 'VIEWER', 'pr1', false), /role does not allow/);
  await assert.rejects(h.svc.confirm('u1', 'brand-1', 'CREATOR', 'pr1', false), /role does not allow/);
  assert.equal(h.rows.get('pr1').consumedAt, null);
  assert.equal(h.calls.length, 0);
});

test('expired proposals are refused', async () => {
  const h = harness({ proposals: [{ ...base, expiresAt: new Date(Date.now() - 1000) }] });
  await assert.rejects(h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false), /expired/);
  assert.equal(h.calls.length, 0);
});

test('a post that changed state fails cleanly and nothing runs', async () => {
  const h = harness({ post: { status: 'PUBLISHED' }, proposals: [base] });
  await assert.rejects(h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false), /changed since/);
  assert.equal(h.calls.length, 0);
  assert.match(h.rows.get('pr1').result, /^failed:/);
});

test("a target id from another brand cannot be acted on", async () => {
  const h = harness({ proposals: [{ ...base, targetId: 'other-brand-post' }] });
  await assert.rejects(h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false), /no longer available/);
  assert.equal(h.calls.length, 0);
});

test('retry needs the live-check and is not consumed without it', async () => {
  const h = harness({ post: { status: 'FAILED' }, proposals: [{ ...base, action: 'retry_post' }] });
  await assert.rejects(h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false), /Check TikTok first/);
  assert.equal(h.rows.get('pr1').consumedAt, null);
  await h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', true);
  assert.deepEqual(h.calls[0], ['retryPost', 'brand-1', 'p1', { confirmNotPublished: true }]);
});

test('Brain rules are merged, never replaced, and respect duplicates', async () => {
  const h = harness({ proposals: [{ ...base, action: 'add_avoid_topic', targetId: null, params: { text: 'politics' } }] });
  await h.svc.confirm('u1', 'brand-1', 'EDITOR', 'pr1', false);
  assert.deepEqual(h.calls[0], ['brain.update', 'brand-1', { avoidTopics: ['a', 'politics'] }]);
  const d = harness({ proposals: [{ ...base, action: 'add_avoid_topic', targetId: null, params: { text: 'A' } }] });
  await assert.rejects(d.svc.confirm('u1', 'brand-1', 'EDITOR', 'pr1', false), /already on the list/);
});

test('stored params are re-validated at confirm time', async () => {
  const h = harness({ proposals: [{ ...base, action: 'reschedule_post', params: { scheduledAt: '2001-01-01T00:00:00Z' } }] });
  await assert.rejects(h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false), /no longer valid/);
  assert.equal(h.calls.length, 0);
});

test('dismiss only works for the owner of the proposal', async () => {
  const h = harness({ proposals: [base] });
  await assert.rejects(h.svc.dismiss('u2', 'brand-1', 'pr1'), /no longer available/);
  await h.svc.dismiss('u1', 'brand-1', 'pr1');
  await assert.rejects(h.svc.confirm('u1', 'brand-1', 'OWNER', 'pr1', false), /expired or was already used/);
});

test('caption help and the change list are in what Kayo knows', () => {
  assert.match(KAYO_RULES, /Caption help/);
  const { selectKnowledge } = require(api('kayo/kayo-knowledge'));
  assert.ok(selectKnowledge('can you reschedule my post', null).some((s) => s.id === 'kayo-changes'));
});

test('weekly summary and plan questions load results, queue and learned data', () => {
  const { selectAccountSections } = require(api('kayo/kayo-account'));
  const s = selectAccountSections('give me a weekly summary and plan my week', null);
  for (const x of ['results', 'queue', 'learned']) assert.ok(s.includes(x), x);
  assert.match(KAYO_RULES, /Weekly summary or plan/);
});

test('times are shown in the brand timezone and the model is told the clock', () => {
  const [d] = P.buildProposalDrafts([{ type: 'reschedule_post', ref: 'S1', scheduledAt: '2026-11-11T09:00:00Z' }], ctx({ timezone: 'Africa/Lagos' }));
  assert.match(d.summary, /10:00/);
  assert.match(d.summary, /GMT\+1|WAT/);
  const { buildKayoMessages } = require(api('kayo/kayo-prompt'));
  const m = buildKayoMessages({ snapshot: { page: null, plan: null, setup: {}, approvalMode: 'MANUAL', engineState: 'ACTIVE', tiktok: { connected: false, accounts: [] }, counts: {}, failedPosts: [], failedMedia: [], focusPost: null }, question: 'move it to tomorrow at 9', history: [], now: new Date('2026-11-09T12:00:00Z'), timezone: 'Africa/Lagos' });
  assert.match(m[0].content, /NOW: 2026-11-09T12:00:00.000Z/);
  assert.match(m[0].content, /Africa\/Lagos/);
  assert.match(P.buildProposalDrafts([{ type: 'reschedule_post', ref: 'S1', scheduledAt: '2026-11-11T09:00:00Z' }], ctx({ timezone: 'Not/AZone' }))[0].summary, /UTC/);
});

test('TikTok inbox fallback is disclosed before the user confirms', () => {
  const r = { ...refs, D1: { ...refs.D1, tiktokInbox: true }, S1: { ...refs.S1, tiktokInbox: true } };
  const a = P.buildProposalDrafts([{ type: 'approve_post', ref: 'D1' }], ctx({ refs: r }))[0];
  assert.match(a.summary, /TikTok inbox/);
  const e = P.buildProposalDrafts([{ type: 'edit_caption', ref: 'S1', caption: 'New text' }], ctx({ refs: r }))[0];
  assert.match(e.summary, /TikTok inbox/);
  assert.doesNotMatch(P.buildProposalDrafts([{ type: 'approve_post', ref: 'D1' }], ctx())[0].summary, /inbox/);
});

test('proposalView reports dismissed separately from failed', () => {
  const { proposalView } = require(api('kayo/kayo.service'));
  const base = { id: 'x', action: 'approve_post', summary: 's', expiresAt: new Date(Date.now() + 1e5) };
  assert.equal(proposalView({ ...base, consumedAt: new Date(), result: 'dismissed' }).status, 'dismissed');
  assert.equal(proposalView({ ...base, consumedAt: new Date(), result: 'failed: nope' }).status, 'failed');
  assert.equal(proposalView({ ...base, consumedAt: null, result: null }).status, 'pending');
});
