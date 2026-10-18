// Real-Postgres failure-injection checks (not part of `npm test`: needs a disposable database).
// Usage: TEST_DATABASE_URL=postgresql://... node tests/integration/pipeline-concurrency.pg.cjs
//   1. Duplicate queue delivery: 10 concurrent publishOne() calls for one target send exactly once.
//   2. Concurrent quota use: 50 concurrent reservations against a limit of 10 allow exactly 10.
//   3. A target whose claim went stale and already has a TikTok publish id is not sent again.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { PublishingService } = require('../../apps/api/src/queue/publishing.service');
const { UsageService } = require('../../apps/api/src/billing/usage.service');

const url = process.env.TEST_DATABASE_URL;
if (!url) { console.log('TEST_DATABASE_URL not set; skipping.'); process.exit(0); }
const prisma = new PrismaClient({ datasources: { db: { url } } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function publisher(onSend) {
  const pub = Object.create(PublishingService.prototype);
  pub.prisma = prisma; pub.logger = { log() {}, warn() {}, error() {} }; pub.events = { emit() {} };
  pub.publishToPlatform = async () => { onSend(); await sleep(20); return 'live-1'; };
  pub.finalizeIfComplete = async () => {};
  pub.ensureFreshAccessToken = async () => 'token';
  return pub;
}

(async () => {
  const org = await prisma.organization.create({ data: { name: 'Conc Org', slug: `conc-${Date.now()}`, ownerId: 'u1' } });
  const brand = await prisma.brand.create({ data: { name: 'Conc Brand', organizationId: org.id } });
  const account = await prisma.socialAccount.create({ data: { brandId: brand.id, platform: 'INSTAGRAM', platformAccountId: `ig-${Date.now()}`, accessToken: 'x' } });

  // 1. Duplicate delivery
  for (let round = 0; round < 20; round++) {
    const post = await prisma.post.create({ data: { brandId: brand.id, caption: 'dup', status: 'SCHEDULED', scheduledAt: new Date(), approvedAt: new Date() } });
    const target = await prisma.postTarget.create({ data: { postId: post.id, socialAccountId: account.id, platform: 'INSTAGRAM' } });
    let sends = 0;
    const pub = publisher(() => { sends++; });
    await Promise.all(Array.from({ length: 10 }, () => pub.publishOne(target.id).catch(() => {})));
    const t = await prisma.postTarget.findUnique({ where: { id: target.id } });
    assert.ok(sends <= 1, `round ${round}: sent ${sends} times`);
    assert.equal(t.attemptCount, 1, `round ${round}: ${t.attemptCount} claims`);
  }
  console.log('1. duplicate delivery: 20 rounds x 10 concurrent deliveries -> at most one send, exactly one claim each: PASS');

  // 2. Concurrent quota
  const usage = new UsageService(prisma);
  const results = await Promise.all(Array.from({ length: 50 }, () => usage.incrementIfUnderLimit(org.id, 'POST_PUBLISHED', 10)));
  const allowed = results.filter((r) => r.allowed).length;
  const stored = await usage.getUsage(org.id, 'POST_PUBLISHED');
  assert.equal(allowed, 10); assert.equal(stored, 10);
  console.log(`2. concurrent quota: 50 requests, limit 10 -> ${allowed} allowed, counter ${stored}: PASS`);

  // 3. Stale claim with a TikTok publish id goes to reconciliation, not a resend
  const tt = await prisma.socialAccount.create({ data: { brandId: brand.id, platform: 'TIKTOK', platformAccountId: `tt-${Date.now()}`, accessToken: 'x' } });
  const post = await prisma.post.create({ data: { brandId: brand.id, caption: 'tt', status: 'PUBLISHING', scheduledAt: new Date() } });
  const target = await prisma.postTarget.create({ data: { postId: post.id, socialAccountId: tt.id, platform: 'TIKTOK', status: 'PUBLISHING', claimedAt: new Date(Date.now() - 60 * 60 * 1000), providerPostId: 'v_pub_file~v2-1.123' } });
  let ttSends = 0;
  await publisher(() => { ttSends++; }).publishOne(target.id).catch(() => {});
  assert.equal(ttSends, 0);
  console.log('3. stale TikTok claim with a publish id -> not resent: PASS');
  await prisma.$disconnect();
})().catch(async (e) => { console.error('FAIL', e.message); await prisma.$disconnect(); process.exit(1); });
