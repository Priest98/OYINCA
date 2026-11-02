// Admin customer page: every post the customer has, any age, filterable by
// days and status, with the latest synced TikTok counts per post.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CustomersService } = require('../apps/api/src/admin/customers.service');

function svc() {
  const seen = {};
  const prisma = {
    organization: { findUnique: async () => ({ brands: [{ id: 'b1', name: 'Lekki Bakes' }] }) },
    post: {
      count: async ({ where }) => { seen.where = where; return 2; },
      findMany: async (args) => { seen.args = args; return [
        { id: 'p1', brandId: 'b1', caption: 'Old post', status: 'PUBLISHED', postType: 'SINGLE', scheduledAt: null, publishedAt: new Date('2026-09-01'), createdAt: new Date('2026-09-01'), targets: [{ id: 't1', platform: 'TIKTOK', status: 'PUBLISHED' }] },
        { id: 'p2', brandId: 'b1', caption: 'Unsynced', status: 'FAILED', postType: 'CAROUSEL', scheduledAt: new Date('2026-10-30'), publishedAt: null, createdAt: new Date('2026-10-29'), targets: [{ id: 't2', platform: 'TIKTOK', status: 'FAILED' }] },
      ]; },
    },
    platformVideo: { findMany: async () => [{ postTargetId: 't1', views: 1200, likes: 40, comments: 3, shares: 2, lastSyncedAt: new Date() }] },
  };
  return { service: new CustomersService(prisma), seen };
}

test('all time by default: posts older than 7 days are listed, with stats when synced', async () => {
  const { service, seen } = svc();
  const r = await service.listPosts('org', { page: 1, limit: 50 });
  assert.equal(r.total, 2);
  assert.equal(seen.where.OR, undefined); // no date filter
  assert.equal(r.items[0].stats.views, 1200);
  assert.equal(r.items[0].brand, 'Lekki Bakes');
  assert.equal(r.items[1].stats, null);
});

test('days and status narrow the list', async () => {
  const { service, seen } = svc();
  await service.listPosts('org', { days: 30, status: 'PUBLISHED', page: 2, limit: 50 });
  assert.equal(seen.where.status, 'PUBLISHED');
  assert.equal(seen.where.OR.length, 3);
  assert.equal(seen.args.skip, 50);
});
