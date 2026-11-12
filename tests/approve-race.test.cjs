const path = require('node:path');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EngineService } = require('../apps/api/src/engine/engine.service');

// Two approve requests for one post (double-click, network retry) both passed
// the NEEDS_APPROVAL check and both took a monthly post credit.
function engine({ moved, sample = false }) {
  const calls = { reserved: 0, released: 0, published: 0 };
  const svc = Object.create(EngineService.prototype);
  svc.logger = { warn() {}, log() {} };
  svc.getBrandPostOrThrow = async () => ({ id: 'p1', brandId: 'b1', status: 'NEEDS_APPROVAL', caption: 'c', hashtags: [], ctaText: null, scheduledAt: new Date() });
  svc.attachConnectedTargetsIfNone = async () => {};
  svc.runPublishPreflight = async () => {};
  svc.applyTikTokPostSettings = async () => {};
  svc.entitlementsService = { reservePostSlot: async () => { calls.reserved++; }, releasePostSlot: async () => { calls.released++; } };
  svc.prisma = {
    postMedia: { findMany: async () => (sample ? [{ asset: { filename: 'Oyinca-Sample.mp4' } }] : []) },
    post: { updateMany: async () => ({ count: moved }), findUniqueOrThrow: async () => ({ id: 'p1', status: 'SCHEDULED' }) },
    mediaAsset: { updateMany: async () => ({}) },
    postTarget: { findMany: async () => [] },
  };
  svc.businessBrainService = { recordMemory: async () => {} };
  svc.oyincaBrain = { recordFeedback: async () => {} };
  svc.logEvent = async () => {};
  svc.publishingService = { publishOne: async () => { calls.published++; } };
  return { svc, calls };
}

test('the request that loses an approve race gets its post credit back and publishes nothing', async () => {
  const { svc, calls } = engine({ moved: 0 });
  await assert.rejects(svc.approvePost('b1', 'p1', { publishNow: true }), /already approved/);
  assert.equal(calls.reserved, 1);
  assert.equal(calls.released, 1);
  assert.equal(calls.published, 0);
});

test('the request that moves the post keeps exactly one credit', async () => {
  const { svc, calls } = engine({ moved: 1 });
  const post = await svc.approvePost('b1', 'p1', {});
  assert.equal(post.status, 'SCHEDULED');
  assert.equal(calls.reserved, 1);
  assert.equal(calls.released, 0);
});

test('the welcome sample clip cannot be approved: it is refused before any post credit is taken', async () => {
  const { svc, calls } = engine({ moved: 1, sample: true });
  await assert.rejects(svc.approvePost('b1', 'p1', { publishNow: true }), /sample clip/);
  assert.equal(calls.reserved, 0);
  assert.equal(calls.published, 0);
});
