// Regression tests for the October 2026 pipeline-speed work: query counts on
// the critical path, the scheduler's diversity-skip bug, and queue limits.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SchedulingService } = require('../apps/api/src/engine/scheduling.service');
const { OyincaBrainService } = require('../apps/api/src/business-brain/oyinca-brain.service');
const { MediaService } = require('../apps/api/src/media/media.service');
const { dispatchMediaProcessing } = require('../apps/api/src/engine/media-dispatch');

function calendarPrisma(posts, counter) {
  const inRange = (p, w) => {
    if (p.brandId !== w.brandId || p.status === 'REJECTED' || !p.scheduledAt) return false;
    const t = p.scheduledAt.getTime(); const s = w.scheduledAt;
    if (s.gte && t < s.gte.getTime()) return false;
    if (s.lt && t >= s.lt.getTime()) return false;
    return true;
  };
  return {
    post: {
      count: async () => { counter.q++; return posts.length; },
      findMany: async ({ where }) => { counter.q++; return posts.filter((p) => inRange(p, where)).sort((a, b) => a.scheduledAt - b.scheduledAt); },
      findFirst: async ({ where }) => { counter.q++; return posts.filter((p) => inRange(p, where)).sort((a, b) => b.scheduledAt - a.scheduledAt)[0] || null; },
    },
    platformPostingSlot: { findMany: async () => { counter.q++; return [0, 1, 2, 3, 4, 5, 6].flatMap((d) => [
      { platform: 'TIKTOK', dayOfWeek: d, priority: 1, hour: 9, minute: 0 },
      { platform: 'TIKTOK', dayOfWeek: d, priority: 2, hour: 18, minute: 0 },
    ]); } },
  };
}

const cfg = { postsPerDay: 2, scheduleStartFrom: 'TOMORROW', customStartDate: null, timeZone: 'Africa/Lagos', schedulingPlatform: 'TIKTOK' };

test('slot search reads the calendar in a constant number of queries', async () => {
  const counter = { q: 0 };
  const posts = [];
  const base = Date.now();
  for (let i = 0; i < 40; i++) posts.push({ brandId: 'b1', status: 'SCHEDULED', contentCategory: i % 2 ? 'product' : 'general', scheduledAt: new Date(base + (i + 1) * 12 * 3600_000) });
  const slot = await new SchedulingService(calendarPrisma(posts, counter)).assignNextSlot('b1', cfg, { mediaKind: 'image', contentCategory: 'educational' });
  assert.ok(slot.scheduledAt > new Date());
  assert.ok(counter.q <= 4, `expected at most 4 queries, got ${counter.q}`);
});

test('a post matching the latest post category still gets a real slot, not the now+1h fallback', async () => {
  const counter = { q: 0 };
  const tomorrow9 = new Date(Date.now() + 2 * 86400_000);
  const posts = [{ brandId: 'b1', status: 'SCHEDULED', contentCategory: 'general', scheduledAt: tomorrow9 }];
  const slot = await new SchedulingService(calendarPrisma(posts, counter)).assignNextSlot('b1', cfg, { mediaKind: 'image', contentCategory: 'general' });
  assert.notEqual(slot.priorityUsed, 99, 'previously every candidate was rejected and the post fell back to now+1h');
  assert.ok(slot.scheduledAt.getTime() > Date.now() + 2 * 3600_000);
});

test('brain tenant lookups are memoized within an instance', async () => {
  let reads = 0;
  const service = Object.create(OyincaBrainService.prototype);
  service.prisma = { brand: { findUnique: async () => { reads++; return { id: 'b1', organizationId: 'o1' }; } } };
  service.tenantCache = new Map();
  await service.tenant('b1'); await service.tenant('b1'); await service.tenant('b1');
  assert.equal(reads, 1);
  service.prisma.brand.findUnique = async () => null;
  await assert.rejects(service.tenant('missing'));
});

test('upload progress polls only the requested assets, scoped to the brand', async () => {
  let where;
  const service = new MediaService({ mediaAsset: { findMany: async (args) => { where = args.where; return []; } } }, {}, {});
  await service.getAssets('b1', undefined, 'a1, a2,,a3');
  assert.deepEqual(where, { brandId: 'b1', id: { in: ['a1', 'a2', 'a3'] } });
});

test('generation jobs may run three at a time', async () => {
  const prev = { t: process.env.QSTASH_TOKEN, c: process.env.CRON_SECRET, a: process.env.APP_URL, f: global.fetch };
  process.env.QSTASH_TOKEN = 't'; process.env.CRON_SECRET = 's'; process.env.APP_URL = 'https://app.example';
  const headers = [];
  global.fetch = async (_url, init) => { headers.push(init.headers); return { ok: true, text: async () => '' }; };
  try {
    await dispatchMediaProcessing('a1');
    await dispatchMediaProcessing('a1', 'optimize-media');
    assert.equal(headers[0]['Upstash-Flow-Control-Value'], 'parallelism=3,rate=30,period=1m');
    assert.equal(headers[1]['Upstash-Flow-Control-Value'], 'parallelism=2,rate=30,period=1m');
    assert.match(headers[0]['Upstash-Flow-Control-Key'], /-v2$/);
  } finally {
    global.fetch = prev.f;
    for (const [k, v] of [['QSTASH_TOKEN', prev.t], ['CRON_SECRET', prev.c], ['APP_URL', prev.a]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
