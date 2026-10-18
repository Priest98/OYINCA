// Real-Postgres checks for the security audit run-2 fixes. Not part of `npm test`.
// Run: TEST_DATABASE_URL=... node tests/integration/autopilot-authority.pg.cjs
//
// 1. The publish-time autopilot check runs inside the claim transaction. Production
//    uses a one-connection pool (prisma.service.ts), so nothing inside that
//    transaction may use the plain client. This runs with connection_limit=1.
// 2. The per-recipient auth email budget holds under concurrent requests.
const h = require('./phase1/harness.cjs');
const { PrismaClient } = require('@prisma/client');
const { PublishingService } = require('../../apps/api/src/queue/publishing.service');
const { AuthService } = require('../../apps/api/src/auth/auth.service');

const { prisma, seedTenant, seedPost, reset, quiet, encryption } = h;
const url = process.env.TEST_DATABASE_URL;
const single = new PrismaClient({ datasources: { db: { url: `${url}${url.includes('?') ? '&' : '?'}connection_limit=1&pool_timeout=10` } } });

function publisher(released) {
  // getEntitlementsForBrand performs a real query on the same one-connection client,
  // exactly like EntitlementsService does.
  const entitlements = {
    getEntitlementsForBrand: async (brandId) => { await single.brand.findUnique({ where: { id: brandId } }); return { autopilotLevel: 'advanced' }; },
    releasePostSlot: async () => { released.count++; },
    reservePostSlot: async () => {},
  };
  const pub = new PublishingService(single, encryption, { deleteFile: async () => {} }, { emit() {} }, { getOptimizedUrl: async () => null }, entitlements);
  pub.logger = quiet;
  return pub;
}

async function autopilotPost(state) {
  const t = await seedTenant();
  const p = await seedPost(t, { kind: 'photo' });
  await prisma.post.update({ where: { id: p.post.id }, data: { approvedAt: null } });
  await prisma.postTarget.update({ where: { id: p.target.id }, data: { platform: 'INSTAGRAM' } });
  await prisma.socialAccount.update({ where: { id: t.account.id }, data: { platform: 'INSTAGRAM' } });
  await prisma.amaiEngineConfig.create({ data: { brandId: t.brand.id, state, approvalMode: 'AUTO' } });
  return { t, p };
}

(async () => {
  const results = [];
  await reset();

  // 1a. Autopilot on: the post is claimed and handed to the platform (no transaction timeout).
  {
    const { p } = await autopilotPost('ACTIVE');
    const released = { count: 0 };
    const pub = publisher(released);
    let sent = 0;
    pub.publishToPlatform = async () => { sent++; return '17890000000000001'; };
    pub.ensureFreshAccessToken = async () => 'token';
    const started = Date.now();
    await pub.publishOne(p.target.id);
    const post = await prisma.post.findUnique({ where: { id: p.post.id } });
    results.push({ check: 'autopilot ON publishes under a 1-connection pool', ok: sent === 1 && post.status === 'PUBLISHED', sent, status: post.status, ms: Date.now() - started });
  }

  // 1b. Autopilot paused: not claimed, back to the queue, credit returned, media ready.
  {
    const { p } = await autopilotPost('PAUSED');
    const released = { count: 0 };
    const pub = publisher(released);
    let sent = 0;
    pub.publishToPlatform = async () => { sent++; return 'x'; };
    await pub.publishOne(p.target.id);
    const post = await prisma.post.findUnique({ where: { id: p.post.id } });
    const target = await prisma.postTarget.findUnique({ where: { id: p.target.id } });
    const media = await prisma.mediaAsset.findMany({ where: { id: { in: p.assets.map((a) => a.id) } } });
    results.push({ check: 'autopilot PAUSED returns the post to the queue', ok: sent === 0 && post.status === 'NEEDS_APPROVAL' && target.status === 'PENDING' && released.count === 1 && media.every((m) => m.status === 'READY'), sent, status: post.status, released: released.count });
  }

  // 2. Ten concurrent verification requests for one address: exactly five pass.
  {
    await prisma.authEmailSend.deleteMany({});
    const auth = new AuthService(prisma, { sign: () => 'jwt' }, { sendEmail: async () => true }, {});
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => auth.reserveAuthEmail('race@example.com', 'verify')));
    const allowed = outcomes.filter((o) => o === 'ok').length;
    const resets = await Promise.all(Array.from({ length: 3 }, () => auth.reserveAuthEmail('race@example.com', 'reset')));
    results.push({ check: 'email budget holds under 10 concurrent requests', ok: allowed === 5 && resets.every((o) => o === 'ok'), allowed, resetsAllowed: resets.filter((o) => o === 'ok').length });
  }

  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}: ${r.check} ${JSON.stringify(r)}`);
  await single.$disconnect();
  await prisma.$disconnect();
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch(async (e) => { console.error('FAIL', e); await single.$disconnect(); await prisma.$disconnect(); process.exit(1); });
