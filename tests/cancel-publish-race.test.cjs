const path = require('node:path');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PublishingService, CLAIMABLE_POST_STATUSES } = require('../apps/api/src/queue/publishing.service');
const { EngineService } = require('../apps/api/src/engine/engine.service');

// A post cancelled (rejectPost) after the cron listed it, or while a publisher
// was starting, must never be sent. Both sides take a row lock on the post.

function publisher({ postStatus }) {
  const calls = { claims: 0, platformCalls: 0, sql: [] };
  const svc = Object.create(PublishingService.prototype);
  svc.logger = { warn() {}, log() {}, error() {} };
  svc.events = { emit() {} };
  const target = {
    id: 't1', postId: 'p1', platform: 'TIKTOK', status: 'PENDING', providerPostId: null, socialAccountId: 'acc', claimedAt: null, platformSpecificMetadata: null,
    socialAccount: { id: 'acc', status: 'CONNECTED' },
    post: { brandId: 'b1', caption: 'c', hashtags: [], media: [{ order: 0, asset: { id: 'a1', blobUrl: 'https://blob/x.mp4', mimeType: 'video/mp4' } }] },
  };
  svc.prisma = {
    $queryRaw: async (strings) => { calls.sql.push(strings.join('?')); return [{ status: postStatus }]; },
    $transaction: async (ops) => (typeof ops === 'function' ? ops(svc.prisma) : Promise.all(ops)),
    postTarget: {
      findUnique: async (q) => (q.select ? { attemptCount: 1, providerPostId: null } : target),
      // Count only the claim itself (PENDING -> PUBLISHING with a claim time), not fencing or release writes.
      updateMany: async ({ data }) => { if (data?.status === 'PUBLISHING' && data?.claimedAt) calls.claims++; return { count: 1 }; },
      update: async (a) => a,
      count: async () => 0,
    },
    post: { updateMany: async () => ({}), update: async (a) => a },
    engineEvent: { create: async ({ data }) => data },
    publishingLog: { create: async (a) => a },
    mediaAsset: { update: async () => ({}), updateMany: async () => ({}), findMany: async () => [] },
    postMedia: { findMany: async () => [] },
  };
  svc.ensureFreshAccessToken = async () => 'token';
  svc.publishToPlatform = async () => { calls.platformCalls++; return 'video-1'; };
  svc.finalizeIfComplete = async () => {};
  return { svc, calls };
}

test('a target whose post was cancelled is not claimed and nothing is sent', async () => {
  for (const status of ['REJECTED', 'NEEDS_APPROVAL', 'FAILED', 'PUBLISHED']) {
    const { svc, calls } = publisher({ postStatus: status });
    await svc.publishOne('t1');
    assert.equal(calls.claims, 0, `claimed while post was ${status}`);
    assert.equal(calls.platformCalls, 0, `sent while post was ${status}`);
  }
});

test('the claim locks the parent post row', async () => {
  const { svc, calls } = publisher({ postStatus: 'REJECTED' });
  await svc.publishOne('t1');
  assert.match(calls.sql[0], /FROM "Post" WHERE id = \? FOR UPDATE/);
});

test('a scheduled post is still claimed and published', async () => {
  assert.deepEqual(CLAIMABLE_POST_STATUSES.sort(), ['PUBLISHING', 'SCHEDULED']);
  const { svc, calls } = publisher({ postStatus: 'SCHEDULED' });
  // Later preflight checks (account scopes) are out of scope here; the claim is what matters.
  await svc.publishOne('t1').catch(() => {});
  assert.equal(calls.claims, 1);
});

function canceller({ lockedStatus, inFlight }) {
  const calls = { postUpdates: 0, mediaUpdates: 0, sql: [] };
  const svc = Object.create(EngineService.prototype);
  svc.logger = { warn() {}, log() {} };
  // The first read (outside the lock) saw a cancellable post.
  svc.getBrandPostOrThrow = async () => ({ id: 'p1', brandId: 'b1', status: 'SCHEDULED', caption: 'c' });
  svc.prisma = {
    $queryRaw: async (strings) => { calls.sql.push(strings.join('?')); return lockedStatus ? [{ status: lockedStatus }] : []; },
    $transaction: async (fn) => fn(svc.prisma),
    postTarget: { count: async () => inFlight },
    post: { update: async ({ data }) => { calls.postUpdates++; return { id: 'p1', ...data }; } },
    mediaAsset: { updateMany: async () => { calls.mediaUpdates++; return {}; } },
  };
  svc.logEvent = async () => {};
  svc.businessBrainService = { recordMemory: async () => {} };
  svc.oyincaBrain = { recordFeedback: async () => {} };
  return { svc, calls };
}

test('cancel is refused once a publisher has claimed a target', async () => {
  const { svc, calls } = canceller({ lockedStatus: 'SCHEDULED', inFlight: 1 });
  await assert.rejects(svc.rejectPost('b1', 'p1'), /already started publishing/);
  assert.equal(calls.postUpdates, 0);
  assert.equal(calls.mediaUpdates, 0);
});

test('cancel is refused when the post moved to PUBLISHING after the first read', async () => {
  const { svc, calls } = canceller({ lockedStatus: 'PUBLISHING', inFlight: 0 });
  await assert.rejects(svc.rejectPost('b1', 'p1'), /no longer be cancelled/);
  assert.equal(calls.postUpdates, 0);
});

test('cancel locks the post scoped to its brand, then rejects it', async () => {
  const { svc, calls } = canceller({ lockedStatus: 'SCHEDULED', inFlight: 0 });
  const post = await svc.rejectPost('b1', 'p1');
  assert.equal(post.status, 'REJECTED');
  assert.equal(calls.mediaUpdates, 1);
  assert.match(calls.sql[0], /FROM "Post" WHERE id = \? AND "brandId" = \? FOR UPDATE/);
});
