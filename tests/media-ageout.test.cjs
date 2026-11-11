// Phase 0 of the R2 migration: scheduled cleanup of uploads that sat
// unused for 30 days, and visibility of how much of Vercel Blob's Hobby
// cap we are using.
const path = require('node:path');
const fs = require('node:fs');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');

const api = (p) => path.join(__dirname, '../apps/api/src', p);
const read = (p) => fs.readFileSync(api(p), 'utf8');
const { MediaAgeOutService } = require(api('admin/media-ageout.service'));
const { StorageUsageService } = require(api('admin/storage-usage.service'));

function ageOutHarness({ assets = [] } = {}) {
  const deleted = [];
  // Three different findMany shapes land here: the candidates read (select
  // id+sizeBytes), the storedFileUrls read (select blobUrl + optimizedVersions),
  // and the "shared with another asset" check (where.id.notIn).
  const findMany = async (q) => {
    if (q.where && q.where.id && q.where.id.notIn) return [];
    if (q.select && Object.prototype.hasOwnProperty.call(q.select, 'blobUrl')) {
      return assets.map((a) => ({ blobUrl: a.blobUrl, optimizedVersions: (a.copies || []).map((c) => ({ blobUrl: c, thumbnailUrl: null })) }));
    }
    return assets.map((a) => ({ id: a.id, sizeBytes: a.sizeBytes ?? 0 }));
  };
  const prisma = {
    mediaAsset: {
      findMany,
      updateMany: async ({ where, data }) => { deleted.push({ op: 'nullBlob', ids: where.id.in, data }); return { count: where.id.in.length }; },
    },
    optimizedMediaAsset: {
      findMany: async () => [],
      deleteMany: async ({ where }) => { deleted.push({ op: 'deleteCopies', ids: where.mediaAssetId.in }); return { count: 0 }; },
    },
    $transaction: async (ops) => { for (const op of ops) await op; },
  };
  const storage = { deleteFile: async (url) => deleted.push({ op: 'delFile', url }) };
  return { svc: new MediaAgeOutService(prisma, storage), deleted };
}

test('age-out counts the batch, returns bytes, and deletes files when not a dry run', async () => {
  const h = ageOutHarness({
    assets: [
      { id: 'a1', blobUrl: 'https://blob/a1', sizeBytes: 200 * 1024 * 1024, copies: ['https://blob/a1-t.jpg'] },
      { id: 'a2', blobUrl: 'https://blob/a2', sizeBytes: 50 * 1024 * 1024 },
    ],
  });
  const dry = await h.svc.run(true);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.freed, 2);
  assert.equal(dry.files, 3);
  assert.equal(h.deleted.length, 0);
  const real = await h.svc.run(false);
  assert.equal(real.dryRun, false);
  assert.ok(real.bytes >= 250 * 1024 * 1024);
  const ops = h.deleted.map((d) => d.op);
  assert.deepEqual(ops.slice(0, 2).sort(), ['deleteCopies', 'nullBlob']);
  assert.equal(h.deleted.filter((d) => d.op === 'delFile').length, 3);
});

test('age-out picks the right criteria: file + 30 days old + not in flight', () => {
  const src = read('admin/media-ageout.service.ts');
  // 30-day cutoff
  assert.match(src, /AGE_OUT_DAYS = 30/);
  assert.match(src, /updatedAt: \{ lt: cutoff \}/);
  // never NULL-blob a file that is still waiting to publish
  assert.match(src, /NOT: \{ postMedia: \{ some: \{ post: \{ status: \{ in: \[PostStatus\.SCHEDULED, PostStatus\.PUBLISHING, PostStatus\.PUBLISHED\]/);
  // the "abandoned" statuses
  assert.match(src, /PostStatus\.REJECTED, PostStatus\.FAILED, PostStatus\.NEEDS_APPROVAL, PostStatus\.DRAFT/);
  // failed uploads and failed/rejected posts get a short grace instead of a month
  assert.match(src, /FAILED_GRACE_DAYS = 2/);
  assert.match(src, /updatedAt: \{ lt: failedCutoff \}, status: MediaStatus\.FAILED/);
  assert.match(src, /updatedAt: \{ lt: failedCutoff \}, postMedia: \{ some: \{\}, every: \{ post: \{ status: \{ in: \[PostStatus\.REJECTED, PostStatus\.FAILED\]/);
  // only looks at assets that still have a file
  assert.match(src, /blobUrl: \{ not: null \}/);
  // batches so a long run can't hog the function budget
  assert.match(src, /BATCH = 200/);
});

test('storage usage reports GB, hobby ratio, and warns above 70%', async () => {
  const prisma = {
    mediaAsset: { aggregate: async () => ({ _count: { _all: 10 }, _sum: { sizeBytes: 800_000_000 } }) },
    optimizedMediaAsset: { aggregate: async () => ({ _count: { _all: 2 }, _sum: { sizeBytes: 50_000_000 } }) },
  };
  const sent = [];
  const telegram = { send: async (t) => { sent.push(t); return true; } };
  const svc = new StorageUsageService(prisma, telegram);
  const snap = await svc.snapshot();
  assert.equal(snap.storedFiles, 12);
  assert.equal(snap.storageGB, 0.85);
  assert.equal(snap.hobbyRatio, 0.85);
  assert.equal(snap.warn, true);
  const alert = await svc.checkAndAlert();
  assert.equal(alert.warned, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /85% of Hobby limit/);
  assert.match(sent[0], /blocks Blob for 30 days/);
});

test('storage usage is silent when below the warn ratio', async () => {
  const prisma = {
    mediaAsset: { aggregate: async () => ({ _count: { _all: 1 }, _sum: { sizeBytes: 100_000_000 } }) },
    optimizedMediaAsset: { aggregate: async () => ({ _count: { _all: 0 }, _sum: { sizeBytes: 0 } }) },
  };
  const sent = [];
  const svc = new StorageUsageService(prisma, { send: async (t) => sent.push(t) });
  const alert = await svc.checkAndAlert();
  assert.equal(alert.warned, false);
  assert.equal(sent.length, 0);
});

test('daily cron runs age-out and the storage check, and the admin endpoint is guarded and audited', () => {
  const cron = fs.readFileSync(api('cron/cron.controller.ts'), 'utf8');
  assert.match(cron, /this\.mediaAgeOut\.run\(false\)/);
  assert.match(cron, /this\.storageUsage\.checkAndAlert\(\)/);
  const admin = fs.readFileSync(api('admin/admin.controller.ts'), 'utf8');
  assert.match(admin, /@Post\('media\/age-out'\)/);
  assert.match(admin, /@UseGuards\(SameOriginJsonGuard\)/);
  assert.match(admin, /action: 'media\.age_out'/);
  assert.match(admin, /@Get\('storage\/usage'\)/);
});
