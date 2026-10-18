// Real-Postgres check of the cancel/publish race (not part of `npm test`: it needs a disposable database).
// Usage: TEST_DATABASE_URL=postgresql://... node tests/integration/cancel-publish-race.pg.cjs
// Runs a real PublishingService.publishOne() and EngineService.rejectPost() against the same
// post concurrently, many times, with the platform call replaced by a slow stub. Invariant: a
// post the user successfully cancelled is never sent, and a post that was sent was never
// reported as cancelled.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { PublishingService } = require('../../apps/api/src/queue/publishing.service');
const { EngineService } = require('../../apps/api/src/engine/engine.service');

const url = process.env.TEST_DATABASE_URL;
if (!url) { console.log('TEST_DATABASE_URL not set; skipping.'); process.exit(0); }
const prisma = new PrismaClient({ datasources: { db: { url } } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function seed() {
  const org = await prisma.organization.create({ data: { name: 'Race Org', slug: `race-${Date.now()}-${Math.random()}`, ownerId: 'u1' } });
  const brand = await prisma.brand.create({ data: { name: 'Race Brand', organizationId: org.id } });
  const account = await prisma.socialAccount.create({ data: { brandId: brand.id, platform: 'INSTAGRAM', platformAccountId: `ig-${Math.random()}`, accessToken: 'x' } });
  return { brand, account };
}

async function scenario({ brand, account }, delays) {
  const post = await prisma.post.create({ data: { brandId: brand.id, caption: 'race', status: 'SCHEDULED', scheduledAt: new Date(), approvedAt: new Date() } });
  const target = await prisma.postTarget.create({ data: { postId: post.id, socialAccountId: account.id, platform: 'INSTAGRAM' } });
  let sent = 0;
  const pub = Object.create(PublishingService.prototype);
  pub.prisma = prisma; pub.logger = { log() {}, warn() {}, error() {} }; pub.events = { emit() {} };
  // Everything after the claim is stubbed: the race is decided at the claim.
  pub.publishToPlatform = async () => { sent++; await sleep(5); return 'live-1'; };
  pub.finalizeIfComplete = async () => {};
  pub.ensureFreshAccessToken = async () => 'token';
  const eng = Object.create(EngineService.prototype);
  eng.prisma = prisma; eng.logger = { log() {}, warn() {} }; eng.logEvent = async () => {};
  eng.businessBrainService = { recordMemory: async () => {} }; eng.oyincaBrain = { recordFeedback: async () => {} };

  const runPublish = (async () => { await sleep(delays[0]); await pub.publishOne(target.id).catch(() => {}); })();
  const runCancel = (async () => { await sleep(delays[1]); try { await eng.rejectPost(brand.id, post.id); return 'cancelled'; } catch { return 'refused'; } })();
  const [, cancel] = await Promise.all([runPublish, runCancel]);
  const finalTarget = await prisma.postTarget.findUnique({ where: { id: target.id } });
  const claimed = finalTarget.attemptCount > 0;
  return { cancel, claimed, sent };
}

(async () => {
  const ctx = await seed();
  const tally = { cancelledNotSent: 0, refusedAndSent: 0, refusedNotSent: 0 };
  for (let i = 0; i < 200; i++) {
    const delays = [Math.floor(Math.random() * 6), Math.floor(Math.random() * 6)];
    const r = await scenario(ctx, delays);
    // The unsafe outcome this fix prevents: user told "cancelled", post claimed/sent anyway.
    assert.ok(!(r.cancel === 'cancelled' && (r.claimed || r.sent)), `cancelled post was claimed/sent (run ${i}, delays ${delays})`);
    if (r.cancel === 'cancelled') tally.cancelledNotSent++; else if (r.claimed) tally.refusedAndSent++; else tally.refusedNotSent++;
  }
  console.log('200 concurrent cancel/publish runs:', JSON.stringify(tally));
  assert.ok(tally.cancelledNotSent > 0 && tally.refusedAndSent > 0, 'both interleavings should have occurred');
  console.log('PASS: no cancelled post was ever claimed or sent');
  await prisma.$disconnect();
})().catch(async (e) => { console.error('FAIL', e.message); await prisma.$disconnect(); process.exit(1); });
