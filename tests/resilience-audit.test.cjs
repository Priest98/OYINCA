// Resilience audit (20 Oct 2026) and its independent review: regression tests for F2, F3, F6, F7, F8, F10 and
// the Kayo foreign-key indexes. See docs/audits/2026-10-20-resilience-audit.md.
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { PublishingService } = require('../apps/api/src/queue/publishing.service');
const { PublishFailureAlertsListener } = require('../apps/api/src/health/publish-failure-alerts.listener');
const { GrowthService } = require('../apps/api/src/growth/growth.service');
const { PostsService } = require('../apps/api/src/posts/posts.service');
const quiet = { log() {}, warn() {}, error() {} };

test('F2: Preview and Development builds skip production migrations; Production still runs them', () => {
  const run = (env) => spawnSync(process.execPath, ['scripts/migrate-deploy.cjs'], {
    cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, DATABASE_URL: '', DIRECT_URL: '', ...env },
  });
  for (const VERCEL_ENV of ['preview', 'development']) {
    const r = run({ VERCEL_ENV });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /Skipping database migrations/);
  }
  const prod = run({ VERCEL_ENV: 'production' });
  assert.notEqual(prod.status, 0, 'production proceeds to migrate (and fails here only because no database is configured)');
  assert.match(prod.stderr, /not configured/);
});

function publisherWith(optimizer) {
  const pub = Object.create(PublishingService.prototype);
  pub.logger = quiet; pub.mediaOptimization = optimizer;
  return pub;
}

test('F6: a TikTok photo with no TikTok copy gets one made before sending', async () => {
  const made = new Set(); const calls = [];
  const pub = publisherWith({
    async optimizeForPlatforms(id, brand, platforms) { calls.push([id, brand, platforms]); made.add(id); return []; },
    async getOptimizedUrl(id) { return made.has(id) ? `https://blob/opt-${id}.jpg` : null; },
  });
  assert.equal(await pub.ensureTikTokPhotoCopy({ id: 'a1', mimeType: 'image/png' }, 'b1'), 'https://blob/opt-a1.jpg');
  assert.deepEqual(calls, [['a1', 'b1', ['TIKTOK']]]);
});

test('F6: if no copy can be made, a PNG is refused before calling TikTok; a JPEG may go as is', async () => {
  const pub = publisherWith({ async optimizeForPlatforms() { throw new Error('sharp failed'); }, async getOptimizedUrl() { return null; } });
  await assert.rejects(pub.ensureTikTokPhotoCopy({ id: 'a2', mimeType: 'image/png' }, 'b1'), /JPEG or WebP/);
  assert.equal(await pub.ensureTikTokPhotoCopy({ id: 'a3', mimeType: 'image/jpeg' }, 'b1'), null);
  // a synchronous throw from the optimizer is contained too
  const sync = publisherWith({ optimizeForPlatforms() { throw new Error('boom'); }, async getOptimizedUrl() { return null; } });
  assert.equal(await sync.ensureTikTokPhotoCopy({ id: 'a4', mimeType: 'image/webp' }, 'b1'), null);
  const src = read('apps/api/src/queue/publishing.service.ts');
  assert.match(src, /for \(const \[i, asset\] of orderedMediaAssets\.entries\(\)\)/, 'copies are made one at a time');
  assert.match(src, /ensureTikTokPhotoCopy\(asset, target\.post\.brandId, copyDeadline\)/, 'within one budget per attempt');
});

test('F6: a slow conversion yields to the next pass instead of running into the function timeout', async () => {
  let release;
  const pub = publisherWith({
    optimizeForPlatforms: () => new Promise((r) => { release = r; }),
    async getOptimizedUrl() { return null; },
  });
  const started = Date.now();
  await assert.rejects(pub.ensureTikTokPhotoCopy({ id: 'a5', mimeType: 'image/png' }, 'b1', Date.now() + 50), /still preparing this photo/);
  assert.ok(Date.now() - started < 1000, 'stops at the budget');
  await assert.rejects(pub.ensureTikTokPhotoCopy({ id: 'a6', mimeType: 'image/jpeg' }, 'b1', Date.now() - 1), /still preparing this photo/, 'no budget left: nothing is attempted');
  release();
});

test('F7: in-flight posts say whether they wait for the creator in TikTok, without exposing provider ids', async () => {
  const svc = Object.create(PostsService.prototype);
  svc.opportunisticPublish = async () => {};
  let query;
  svc.prisma = { post: { findMany: async (q) => { query = q; return [
    { id: 'p1', targets: [{ platform: 'TIKTOK', status: 'PUBLISHING', providerPostId: 'inbox:v_123' }] },
    { id: 'p2', targets: [{ platform: 'TIKTOK', status: 'PUBLISHING', providerPostId: 'v_pub_456' }] },
  ]; } } };
  const posts = await svc.getPosts('b1', 'PUBLISHING');
  assert.equal(query.include.targets.select.providerPostId, true);
  assert.equal(posts[0].targets[0].awaitingCreator, true);
  assert.equal(posts[1].targets[0].awaitingCreator, false);
  assert.ok(!('providerPostId' in posts[0].targets[0]) && !('providerPostId' in posts[1].targets[0]));
  // other statuses unchanged and never read the provider id
  await svc.getPosts('b1', 'SCHEDULED');
  assert.equal(query.include.targets.select.providerPostId, undefined);
  const page = read('apps/web/src/app/dashboard/scheduled/page.tsx');
  assert.match(page, /\/posts\?status=PUBLISHING/);
  assert.match(page, /Waiting for you in TikTok/);
});

function growth({ allowed = true, reply = 'Thanks!' } = {}) {
  const log = { ai: 0, released: 0 };
  const svc = Object.create(GrowthService.prototype);
  svc.logger = quiet;
  svc.prisma = { growthSettings: { findUnique: async () => ({ autoReplyComments: true, optimizeHashtags: true, commentTone: 'friendly' }) } };
  svc.ai = { generateText: async () => { log.ai++; if (reply instanceof Error) throw reply; return reply; } };
  svc.entitlements = {
    reserveAiGeneration: async () => { if (!allowed) throw new Error('limit reached'); return 'org1'; },
    releaseAiGeneration: async () => { log.released++; },
  };
  return { svc, log };
}

test('F8: comment replies and caption optimization use the plan AI allowance', async () => {
  let g = growth({ allowed: false });
  assert.equal(await g.svc.generateCommentReply('b1', 'nice', 'cap'), '');
  assert.equal(g.log.ai, 0, 'no AI call over the limit');
  assert.equal(await g.svc.optimizeCaption('b1', 'raw'), 'raw');
  assert.equal(g.log.ai, 0);

  g = growth({ reply: 'Thanks!' });
  assert.equal(await g.svc.generateCommentReply('b1', 'nice', 'cap'), 'Thanks!');
  assert.equal(g.log.released, 0, 'a successful call keeps its reservation');

  g = growth({ reply: null });
  assert.equal(await g.svc.generateCommentReply('b1', 'nice', 'cap'), '');
  assert.equal(g.log.released, 1, 'an empty answer is refunded');

  g = growth({ reply: new Error('provider down') });
  assert.equal(await g.svc.generateCommentReply('b1', 'nice', 'cap'), '');
  assert.equal(g.log.released, 1, 'a failed call is refunded');
});

test('F10: each publish failure raises one Telegram alert, escaped and without captions', async () => {
  const sent = [];
  const listener = new PublishFailureAlertsListener({ send: async (t) => { sent.push(t); return true; } });
  listener.logger = quiet;
  await listener.onActivity({ type: 'PUBLISH_SUCCEEDED', brandId: 'b1', postId: 'p0', message: 'ok' });
  await listener.onActivity({ type: 'PUBLISH_FAILED', brandId: 'b1', postId: 'p1', message: 'TikTok said <bad> & stopped' });
  await listener.onActivity({ type: 'PUBLISH_FAILED', brandId: 'b1', postId: 'p1', message: 'again' });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /&lt;bad&gt; &amp; stopped/);
  assert.match(sent[0], /p1/);
  // the same post failing again after the window (e.g. after a retry) alerts again
  listener.alerted.set('p1', Date.now() - 31 * 60_000);
  await listener.onActivity({ type: 'PUBLISH_FAILED', brandId: 'b1', postId: 'p1', message: 'failed after retry' });
  assert.equal(sent.length, 2);
  // a Telegram failure never escapes into publishing
  const broken = new PublishFailureAlertsListener({ send: async () => { throw new Error('telegram down'); } });
  broken.logger = quiet;
  await broken.onActivity({ type: 'PUBLISH_FAILED', brandId: 'b1', postId: 'p2', message: 'x' });
  assert.match(read('apps/api/src/health/health.module.ts'), /PublishFailureAlertsListener/);
});

test('F3: the migration history starts with a baseline, so an empty database can be built', () => {
  const dir = path.join(root, 'apps/api/prisma/migrations');
  const migrations = fs.readdirSync(dir).filter((d) => /^\d{14}_/.test(d)).sort();
  assert.equal(migrations[0], '20260801000000_baseline', 'baseline sorts before every other migration');
  const sql = fs.readFileSync(path.join(dir, migrations[0], 'migration.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE "Organization"/);
  assert.match(sql, /CREATE UNIQUE INDEX "uq_post_brand_scheduled_at_active" ON "Post" \("brandId", "scheduledAt"\)\s+WHERE status NOT IN \('PUBLISHED', 'FAILED', 'REJECTED'\)/);
  // nothing a later migration creates may be created again by the baseline
  for (const m of migrations.slice(1)) {
    const later = fs.readFileSync(path.join(dir, m, 'migration.sql'), 'utf8');
    for (const [, table] of later.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"(\w+)"/g)) {
      assert.ok(!sql.includes(`CREATE TABLE "${table}"`), `${table} is created by ${m}, not the baseline`);
    }
  }
  const script = read('scripts/migrate-deploy.cjs');
  assert.match(script, /resolve', '--applied', BASELINE/);
  assert.match(script, /tables\.has\('Organization'\)/, 'only existing schemas skip the baseline');
});

test('F8: a redelivered comment webhook doesn\u2019t spend AI allowance again', async () => {
  const { WebhooksService } = require('../apps/api/src/webhooks/webhooks.service');
  let generated = 0;
  const svc = Object.create(WebhooksService.prototype);
  svc.logger = quiet;
  svc.prisma = {
    socialAccount: { findFirst: async () => ({ id: 's1', brandId: 'b1' }) },
    pendingCommentReply: { findUnique: async ({ where }) => (where.platform_originalCommentId.originalCommentId === 'c1' ? { id: 'r1' } : null), create: async () => ({}) },
    postTarget: { findFirst: async () => null },
  };
  svc.growthService = { generateCommentReply: async () => { generated++; return 'Thanks!'; } };
  const handler = 'processIncomingComment';
  await svc[handler]('TIKTOK', 'acct', 'post1', 'c1', 'nice', 'cap');
  assert.equal(generated, 0, 'already queued: no AI call');
  await svc[handler]('TIKTOK', 'acct', 'post1', 'c2', 'nice', 'cap');
  assert.equal(generated, 1);
});

test('Kayo foreign keys have covering indexes, in the schema and an additive migration', () => {
  const schema = read('apps/api/prisma/schema.prisma');
  const kayoConvo = schema.match(/model KayoConversation \{[^}]*\}/)[0];
  const kayoAtt = schema.match(/model KayoAttachment \{[^}]*\}/)[0];
  assert.match(kayoConvo, /@@index\(\[brandId\]\)/);
  assert.match(kayoAtt, /@@index\(\[conversationId\]\)/);
  assert.match(kayoAtt, /@@index\(\[messageId\]\)/);
  const sql = read('apps/api/prisma/migrations/20261020170000_kayo_foreign_key_indexes/migration.sql');
  assert.ok(!/DROP|ALTER TABLE .* DROP|DELETE/i.test(sql), 'additive only');
  assert.equal((sql.match(/CREATE INDEX IF NOT EXISTS/g) || []).length, 3);
});

test('F9 upgrades: the patched versions are pinned and the blob 1.0 overwrite change is handled', () => {
  const lock = JSON.parse(read('package-lock.json')).packages;
  const at = (k) => lock[k]?.version;
  const gte = (v, min) => { const a = v.split('.').map(Number), b = min.split('.').map(Number); for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; } return true; };
  assert.ok(gte(at('node_modules/next'), '15.5.28'), 'next has the RCE fix');
  assert.equal(lock['apps/web/node_modules/next'], undefined, 'the web app uses the patched root copy, not an older nested one');
  assert.ok(gte(at('node_modules/multer'), '2.1.1'));
  assert.ok(gte(at('node_modules/nodemailer'), '8.0.9'));
  assert.ok(gte(at('node_modules/sharp'), '0.35.5'));
  for (const k of ['node_modules/@vercel/blob/node_modules/undici', 'apps/web/node_modules/undici']) if (lock[k]) assert.ok(gte(lock[k].version, '6.23.0'), `${k} is a patched undici`);
  const storage = read('apps/api/src/storage/blob-provider.ts');
  assert.match(storage, /addRandomSuffix: !options\?\.exact,[\s\S]*?allowOverwrite: true/, 'exact-path upload can still replace its file');
});
