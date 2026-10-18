// One-off cleanup of files left behind by published media.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { MediaCleanupService } = require('../apps/api/src/admin/media-cleanup.service');

function world() {
  const assets = [
    // Fully published TikTok post that kept its original + one copy.
    { id: 'tt', blobUrl: 'u/tt.mp4', status: 'PUBLISHED', sizeBytes: 100, posts: [{ status: 'PUBLISHED', targets: ['PUBLISHED'] }], copies: [{ blobUrl: 'u/tt-opt.mp4', thumbnailUrl: 'u/tt-thumb.jpg', sizeBytes: 50, passthrough: false }] },
    // Published but one target failed: keep for retry.
    { id: 'partial', blobUrl: 'u/p.mp4', status: 'PUBLISHED', sizeBytes: 70, posts: [{ status: 'PUBLISHED', targets: ['PUBLISHED', 'FAILED'] }], copies: [] },
    // Original freed earlier; copies left behind (one passthrough to the old original).
    { id: 'ig', blobUrl: null, status: 'PUBLISHED', sizeBytes: 80, posts: [{ status: 'PUBLISHED', targets: ['PUBLISHED'] }], copies: [{ blobUrl: 'u/ig-opt.jpg', thumbnailUrl: null, sizeBytes: 30, passthrough: false }, { blobUrl: 'u/ig.jpg', thumbnailUrl: null, sizeBytes: 80, passthrough: true }] },
    // Unrelated live asset that happens to share a copy URL (must survive).
    { id: 'live', blobUrl: 'u/ig-opt.jpg', status: 'READY', sizeBytes: 10, posts: [], copies: [] },
  ];
  const deleted = [];
  const writes = [];
  const inSet = (id, w) => (!w.id ? true : w.id.in ? w.id.in.includes(id) : w.id.notIn ? !w.id.notIn.includes(id) : true);
  const prisma = {
    mediaAsset: {
      findMany: async ({ where, select }) => assets.filter((a) => {
        if (!inSet(a.id, where)) return false;
        if (where.blobUrl === null && a.blobUrl !== null) return false;
        if (where.blobUrl && where.blobUrl.not === null && a.blobUrl === null) return false;
        if (where.blobUrl && where.blobUrl.in && !where.blobUrl.in.includes(a.blobUrl)) return false;
        if (where.status && a.status !== where.status) return false;
        if (where.postMedia && !a.posts.length) return false;
        if (where.optimizedVersions && !a.copies.length) return false;
        return true;
      }).map((a) => ({
        id: a.id, blobUrl: a.blobUrl,
        postMedia: a.posts.map((p) => ({ post: { status: p.status, targets: p.targets.map((status) => ({ status })) } })),
        optimizedVersions: a.copies,
      })),
      aggregate: async ({ where }) => ({ _sum: { sizeBytes: assets.filter((a) => where.id.in.includes(a.id)).reduce((n, a) => n + a.sizeBytes, 0) } }),
      updateMany: (args) => { writes.push(['clear', args.where.id.in]); return Promise.resolve(); },
    },
    optimizedMediaAsset: {
      findMany: async ({ where }) => assets.filter((a) => !where.mediaAssetId.notIn.includes(a.id)).flatMap((a) => a.copies)
        .filter((c) => where.OR.some((o) => (o.blobUrl && o.blobUrl.in.includes(c.blobUrl)) || (o.thumbnailUrl && o.thumbnailUrl.in.includes(c.thumbnailUrl)))),
      aggregate: async ({ where }) => ({ _sum: { sizeBytes: assets.filter((a) => where.mediaAssetId.in.includes(a.id)).flatMap((a) => a.copies).filter((c) => !c.passthrough).reduce((n, c) => n + c.sizeBytes, 0) } }),
      deleteMany: (args) => { writes.push(['copies', args.where.mediaAssetId.in]); return Promise.resolve(); },
    },
    $transaction: async (ops) => Promise.all(ops),
  };
  const service = new MediaCleanupService(prisma, { deleteFile: async (u) => { deleted.push(u); } });
  service.logger = { log() {} };
  return { service, deleted, writes };
}

test('dry run reports and changes nothing', async () => {
  const { service, deleted, writes } = world();
  const r = await service.cleanupPublishedLeftovers(true);
  assert.equal(r.dryRun, true);
  assert.equal(r.publishedAssetsFreed, 1, 'only the fully published TikTok asset');
  assert.equal(r.leftoverCopyAssets, 1);
  assert.equal(r.skippedSharedUrls, 1, 'the copy URL a live asset uses is protected');
  assert.equal(r.bytes, 100 + 50 + 30);
  assert.deepEqual(deleted, []);
  assert.deepEqual(writes, []);
});

test('confirmed run frees only eligible files, records first', async () => {
  const { service, deleted, writes } = world();
  const r = await service.cleanupPublishedLeftovers(false);
  assert.deepEqual(deleted.sort(), ['u/ig.jpg', 'u/tt-opt.mp4', 'u/tt-thumb.jpg', 'u/tt.mp4'].sort());
  assert.ok(!deleted.includes('u/p.mp4'), 'a post with a failed target keeps its file');
  assert.ok(!deleted.includes('u/ig-opt.jpg'), 'a URL another asset uses is never deleted');
  assert.deepEqual(writes, [['clear', ['tt']], ['copies', ['tt', 'ig']]]);
  assert.equal(r.files, 4);
});

test('the endpoint is owner-only, same-origin, dry run by default, and audited', () => {
  const src = fs.readFileSync(path.join(__dirname, '../apps/api/src/admin/admin.controller.ts'), 'utf8');
  assert.match(src, /@UseGuards\(JwtAuthGuard, PlatformAdminGuard\)/);
  assert.match(src, /@Post\('media\/cleanup-published'\)\n\s+@UseGuards\(SameOriginJsonGuard\)/);
  assert.match(src, /const dryRun = confirm !== 'delete';/);
  assert.match(src, /action: 'media\.cleanup_published'/);
});
