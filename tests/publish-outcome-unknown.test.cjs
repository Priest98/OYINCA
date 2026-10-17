const path = require('node:path');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PublishingService, PublishOutcomeUnknownError, publishingFetch } = require('../apps/api/src/queue/publishing.service');

// A publish attempt interrupted before Oyinca heard back may already be live.
// It must never be sent again automatically.
function service({ platform = 'TIKTOK', status = 'PUBLISHING', providerPostId = null, afterFailure = null, postStatus = 'PUBLISHING', submitted = true } = {}) {
  const calls = { targetUpdates: [], events: [], platformCalls: 0 };
  const svc = Object.create(PublishingService.prototype);
  svc.logger = { warn() {}, log() {}, error() {} };
  svc.events = { emit() {} };
  const target = {
    id: 't1', postId: 'p1', platform, status, providerPostId, socialAccountId: 'acc', claimedAt: new Date(0), platformSpecificMetadata: null,
    socialAccount: { id: 'acc', status: 'CONNECTED' },
    post: { brandId: 'b1', caption: 'c', hashtags: [], media: [{ order: 0, asset: { id: 'a1', blobUrl: 'https://blob/x.mp4', mimeType: 'video/mp4' } }] },
  };
  svc.prisma = {
    postTarget: {
      findUnique: async (q) => (q.select ? { attemptCount: 1, providerPostId: afterFailure ?? providerPostId } : target),
      updateMany: (args) => { calls.targetUpdates.push(args); return Promise.resolve({ count: 1 }); },
      update: (args) => { calls.targetUpdates.push(args); return Promise.resolve(args); },
      count: async () => 0,
    },
    post: { updateMany: async () => ({}), update: async (a) => a },
    engineEvent: { create: async ({ data }) => { calls.events.push(data); return data; } },
    publishingLog: { create: (a) => Promise.resolve(a) },
    mediaAsset: { update: async () => ({}), updateMany: async () => ({}), findMany: async () => [] },
    postMedia: { findMany: async () => [] },
    // First raw query locks the post; the second reads the target's previous attempt.
    $queryRaw: async (strings) => (strings.join('?').includes('"PostTarget"')
      ? [{ status, submittedAt: submitted ? new Date(0) : null, providerPostId }]
      : [{ status: postStatus }]),
    $transaction: async (ops) => (typeof ops === 'function' ? ops(svc.prisma) : Promise.all(ops)),
  };
  svc.publishToPlatform = async () => { calls.platformCalls++; return 'new-id'; };
  svc.ensureFreshAccessToken = async () => 'token';
  svc.assertCarouselPlatformSupport = () => {};
  svc.mediaOptimization = { getOptimizedUrl: async () => null };
  svc.finalizeIfComplete = async () => {};
  return { svc, calls };
}

test('a target reclaimed from a run that had started sending is not sent again; it is unresolved', async () => {
  const { svc, calls } = service({ platform: 'INSTAGRAM', submitted: true });
  await assert.rejects(svc.publishOne('t1'), (e) => e instanceof PublishOutcomeUnknownError);
  assert.equal(calls.platformCalls, 0);
  const fail = calls.targetUpdates.find((u) => u.data?.status === 'FAILED');
  assert.ok(fail, 'target ends FAILED');
  assert.ok(fail.data.unresolvedAt instanceof Date, 'and is marked unresolved, so Retry needs the creator to confirm');
  assert.ok(calls.events.some((e) => /may already be live/.test(e.message)));
});

test('a target reclaimed from a run that never reached the platform is simply retried', async () => {
  const { svc, calls } = service({ platform: 'INSTAGRAM', submitted: false });
  await svc.publishOne('t1').catch(() => {});
  assert.equal(calls.platformCalls, 1, 'nothing was sent before, so sending now cannot duplicate');
  assert.ok(!calls.targetUpdates.some((u) => u.data?.unresolvedAt), 'not marked unresolved');
});

// a ref'd timer (AbortSignal.timeout is unref'd and lets the test runner exit first)
function timeoutSignal(ms) { const c = new AbortController(); setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms); return c.signal; }

test('a timed-out publishing call becomes outcome-unknown, not a retryable error', async () => {
  const original = global.fetch;
  // A platform that never answers: the request only ends when its signal aborts.
  global.fetch = (_url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  });
  try {
    await assert.rejects(
      publishingFetch('TIKTOK', 'https://open.tiktokapis.com/upload', { signal: timeoutSignal(20) }),
      (e) => e instanceof PublishOutcomeUnknownError,
    );
    // a dropped or reset connection is just as ambiguous: the request may have
    // been acted on, so it is never treated as a retryable error either
    global.fetch = async () => { throw new TypeError('fetch failed'); };
    await assert.rejects(publishingFetch('TIKTOK', 'https://x'), (e) => e instanceof PublishOutcomeUnknownError);
  } finally {
    global.fetch = original;
  }
});
