const path = require('node:path');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PublishingService } = require('../apps/api/src/queue/publishing.service');

// Production, 15 Oct 2026: 9 MediaAssets stayed SCHEDULED behind FAILED
// posts, so the Media Library showed uploads as scheduled that never would be.
function service({ published = 0, failed = 1, connected = [] } = {}) {
  const calls = { media: [], posts: [] };
  const svc = Object.create(PublishingService.prototype);
  svc.logger = { warn() {}, log() {} };
  svc.events = { emit() {} };
  svc.storage = { deleteFile: async () => {} };
  svc.prisma = {
    postTarget: { count: async ({ where }) => (where.status?.in ? 0 : where.status === 'PUBLISHED' ? published : where.status === 'FAILED' ? failed : 1) },
    post: { update: async (args) => { calls.posts.push(args); return { id: args.where.id, ...args.data }; } },
    postMedia: { findMany: async () => [{ assetId: 'img1' }, { assetId: 'img2' }, { assetId: 'img3' }] },
    mediaAsset: { updateMany: async (args) => { calls.media.push(args); return { count: 3 }; }, findMany: async () => [] },
    socialAccount: { findMany: async () => connected },
    engineEvent: { create: async ({ data }) => data },
  };
  return { svc, calls };
}

test('a post that fails everywhere marks every carousel image FAILED, not just one', async () => {
  const { svc, calls } = service({ published: 0, failed: 2 });
  await svc.finalizeIfComplete('p1', 'TIKTOK', null, 'img1');
  assert.equal(calls.posts[0].data.status, 'FAILED');
  assert.deepEqual(calls.media[0].where, { id: { in: ['img1', 'img2', 'img3'] }, status: 'SCHEDULED' });
  assert.equal(calls.media[0].data.status, 'FAILED');
});

test('a post that published somewhere never has its media marked failed', async () => {
  const { svc, calls } = service({ published: 1, failed: 1 });
  await svc.finalizeIfComplete('p1', 'INSTAGRAM', 'ig1', 'img1');
  assert.equal(calls.posts[0].data.status, 'PUBLISHED');
  assert.ok(!calls.media.some((c) => c.data.status === 'FAILED'));
});

test('a post with no connected account left fails with its media', async () => {
  const { svc, calls } = service({ connected: [] });
  const targets = await svc.attachTargetsForConnectedAccounts('p1', 'b1');
  assert.deepEqual(targets, []);
  assert.equal(calls.posts[0].data.status, 'FAILED');
  assert.equal(calls.media[0].data.status, 'FAILED');
  assert.match(calls.media[0].data.lastErrorMessage, /Connect an account/);
});
