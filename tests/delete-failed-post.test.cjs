const path = require('node:path');
const fs = require('node:fs');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EngineService } = require('../apps/api/src/engine/engine.service');

// Deleting a failed post: only FAILED, never anything live, media kept.
function engine({ status = 'FAILED', live = 0, deletedCount = 1 } = {}) {
  const calls = { deleted: [], mediaUpdates: [], events: [] };
  const svc = Object.create(EngineService.prototype);
  svc.getBrandPostOrThrow = async () => ({ id: 'p1', brandId: 'b1', status });
  const tx = {
    postTarget: { count: async () => live },
    postMedia: { findMany: async () => [{ assetId: 'a1' }] },
    post: { deleteMany: async (args) => { calls.deleted.push(args); return { count: deletedCount }; } },
    mediaAsset: { updateMany: async (args) => { calls.mediaUpdates.push(args); return { count: 1 }; } },
  };
  svc.prisma = { $transaction: async (fn) => fn(tx) };
  svc.logEvent = async (_b, type, data) => { calls.events.push({ type, ...data }); };
  return { svc, calls };
}

test('a failed post is deleted, guarded on status, and its media is unlinked but kept', async () => {
  const { svc, calls } = engine();
  assert.deepEqual(await svc.deleteFailedPost('b1', 'p1'), { deleted: true, id: 'p1' });
  assert.deepEqual(calls.deleted[0].where, { id: 'p1', brandId: 'b1', status: 'FAILED' });
  const media = calls.mediaUpdates[0];
  assert.deepEqual(media.where, { id: { in: ['a1'] }, brandId: 'b1', linkedPostId: 'p1' });
  assert.equal(media.data.linkedPostId, null);
  assert.equal(media.data.processingNextAttemptAt, null, 'not picked up by automatic resume');
  assert.equal(calls.events.length, 1);
});

test('only failed posts can be deleted', async () => {
  for (const status of ['SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'NEEDS_APPROVAL']) {
    const { svc, calls } = engine({ status });
    await assert.rejects(svc.deleteFailedPost('b1', 'p1'), /Only posts that failed/);
    assert.equal(calls.deleted.length, 0, status);
  }
});

test('a post with a target that published or is publishing is never deleted', async () => {
  const { svc, calls } = engine({ live: 1 });
  await assert.rejects(svc.deleteFailedPost('b1', 'p1'), /cannot be deleted/);
  assert.equal(calls.deleted.length, 0);
  assert.equal(calls.mediaUpdates.length, 0);
});

test('a retry that started meanwhile wins: nothing is unlinked when the guarded delete matches no row', async () => {
  const { svc, calls } = engine({ deletedCount: 0 });
  await assert.rejects(svc.deleteFailedPost('b1', 'p1'), /changed while deleting/);
  assert.equal(calls.mediaUpdates.length, 0);
  assert.equal(calls.events.length, 0);
});

test('the dashboard offers Delete beside Retry, behind a confirmation, and the API exposes it', () => {
  const ui = fs.readFileSync(path.join(__dirname, '../apps/web/src/components/dashboard/FailedPosts.tsx'), 'utf8');
  assert.match(ui, /method: "DELETE"/);
  assert.match(ui, /title="Delete this post\?"/);
  assert.match(ui, /setConfirming\(post\)/, 'the row button only opens the confirmation');
  const ctrl = fs.readFileSync(path.join(__dirname, '../apps/api/src/posts/posts.controller.ts'), 'utf8');
  assert.match(ctrl, /@Delete\(':postId'\)[\s\S]*deleteFailedPost/);
});
