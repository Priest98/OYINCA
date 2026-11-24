// Regression tests for the security audit run-2 findings (branch
// security-fixes-run2). Fast, no database: fake Prisma objects and stubs.
const path = require('node:path');
const fs = require('node:fs');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ValidationPipe } = require('@nestjs/common');

const { RegisterDto, ForgotPasswordDto, LoginDto, ResendVerificationDto } = require('../apps/api/src/auth/dto');
const { AuthService } = require('../apps/api/src/auth/auth.service');
const { EmailService, EmailDeliveryError } = require('../apps/api/src/email/email.service');
const { PublishingService } = require('../apps/api/src/queue/publishing.service');
const { EngineService } = require('../apps/api/src/engine/engine.service');
const { decideAutopilot } = require('../apps/api/src/engine/autopilot-policy');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validate = (metatype, value) => pipe.transform(value, { type: 'body', metatype });

// ---- 1. An address the mail library would deliver elsewhere is refused ----
const QUOTED = ['"attacker@evil.example x"@oyinca.example', '"a@evil.example <b>"@oyinca.example', '"x y"@oyinca.example', 'Name <a@b.example>'];

test('every auth email field rejects quoted, display-name and other ambiguous addresses', async () => {
  for (const email of QUOTED) {
    await assert.rejects(validate(RegisterDto, { email, password: 'longenough1', fullName: 'A', acceptedTerms: true }), (e) => e.getStatus() === 400, email);
    await assert.rejects(validate(ForgotPasswordDto, { email }), (e) => e.getStatus() === 400);
    await assert.rejects(validate(ResendVerificationDto, { email }), (e) => e.getStatus() === 400);
    await assert.rejects(validate(LoginDto, { email, password: 'x' }), (e) => e.getStatus() === 400);
  }
  for (const email of ['person@example.com', 'first.last+tag@sub.example.co.uk', 'a_b-c@example.ng']) {
    const dto = await validate(RegisterDto, { email, password: 'longenough1', fullName: 'A', acceptedTerms: true });
    assert.equal(dto.email, email);
  }
});

test('the email service refuses an ambiguous recipient before any provider call and pins the SMTP envelope', async () => {
  const env = { ...process.env };
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_USER: 'u', SMTP_PASS: 'p', EMAIL_FROM: 'auth@oyinca.example' });
  delete process.env.RESEND_API_KEY;
  try {
    const svc = new EmailService();
    const sent = [];
    svc.isConfigured = () => true;
    svc.getTransporter = () => ({ sendMail: async (m) => { sent.push(m); return { accepted: [m.to], rejected: [] }; } });
    for (const to of QUOTED) {
      await assert.rejects(svc.sendEmail(to, 's', '<p>x</p>', 'x'), (e) => e instanceof EmailDeliveryError && e.code === 'EMAIL_REJECTED');
    }
    assert.equal(sent.length, 0, 'nothing reached the mail library');
    await svc.sendEmail('person@example.com', 's', '<p>x</p>', 'x');
    assert.deepEqual(sent[0].envelope.to, ['person@example.com']);
  } finally {
    process.env = env;
  }
});

// ---- 2. Auth emails are budgeted per recipient, across IPs and instances --
function authService() {
  const sends = []; // shared across "instances": it is the database
  const mails = [];
  const pending = new Map();
  const users = new Map([['member@example.com', { id: 'u1', email: 'member@example.com', emailVerified: true }]]);
  const authEmailSend = {
    deleteMany: async () => ({}),
    count: async ({ where }) => sends.filter((r) => r.recipientHash === where.recipientHash && r.purpose === where.purpose && r.createdAt >= where.createdAt.gte).length,
    create: async ({ data }) => { sends.push({ ...data, createdAt: new Date() }); return data; },
  };
  const prisma = {
    authEmailSend,
    $transaction: async (fn) => fn({ $executeRaw: async () => 0, authEmailSend }),
    user: { findUnique: async ({ where }) => users.get(where.email) || null, update: async () => ({}) },
    pendingRegistration: {
      findUnique: async ({ where }) => pending.get(where.email) || null,
      upsert: async ({ where, create, update }) => { pending.set(where.email, { id: 'p', ...(pending.get(where.email) || create), ...update }); },
      update: async () => ({}),
    },
  };
  const email = { sendEmail: async (to) => { mails.push(to); return true; } };
  const make = () => new AuthService(prisma, { sign: () => 'jwt' }, email, {});
  return { make, mails, pending };
}

test('a single address gets at most five auth emails an hour, however many instances or IPs ask', async () => {
  process.env.APP_URL = 'https://app.example';
  const { make, mails } = authService();
  const instanceA = make();
  const instanceB = make();
  for (let i = 0; i < 4; i++) await (i % 2 ? instanceA : instanceB).register({ email: 'victim@example.com', password: 'longenough1', fullName: 'V' });
  await instanceB.resendVerification({ email: 'victim@example.com' });
  assert.equal(mails.length, 5);
  await assert.rejects(instanceA.register({ email: 'victim@example.com', password: 'longenough1', fullName: 'V' }), (e) => e.getStatus() === 429);
  await assert.rejects(instanceB.resendVerification({ email: 'victim@example.com' }), (e) => e.getStatus() === 429);
  assert.equal(mails.length, 5, 'refused requests send nothing');
});

test('an over-budget password reset sends nothing but answers exactly like a normal one', async () => {
  const { make, mails } = authService();
  const svc = make();
  const normal = await svc.forgotPassword({ email: 'member@example.com' });
  for (let i = 0; i < 6; i++) await svc.forgotPassword({ email: 'member@example.com' });
  assert.equal(mails.length, 5);
  const overBudget = await svc.forgotPassword({ email: 'member@example.com' });
  assert.deepEqual(overBudget, normal);
  assert.match(read('apps/api/prisma/migrations/20261018160000_auth_email_send_budget/migration.sql'), /ENABLE ROW LEVEL SECURITY/);
});

// ---- 3. Withdrawn autopilot authority stops queued, never-approved posts --
function publishOneService({ approvedAt, config, plan = 'advanced', platforms = ['INSTAGRAM'] }) {
  const calls = { claimed: 0, queued: null, platform: 0, events: [] };
  const tx = {
    $queryRaw: async (strings) => (strings.join('').includes('FROM "Post"') ? [{ status: 'SCHEDULED', approvedAt, brandId: 'b1' }] : [{ status: 'PENDING', submittedAt: null, providerPostId: null }]),
    amaiEngineConfig: { findUnique: async () => config },
    postTarget: { findMany: async () => platforms.map((platform) => ({ platform })), updateMany: async (a) => { if (a.data?.status === 'PUBLISHING' && a.data?.attemptCount) calls.claimed++; return { count: 1 }; } },
    post: { updateMany: async (a) => { calls.queued = a; return { count: 1 }; } },
  };
  const svc = Object.create(PublishingService.prototype);
  svc.logger = { log() {}, warn() {}, error() {} };
  svc.events = { emit() {} };
  svc.entitlementsService = { getEntitlementsForBrand: async () => ({ autopilotLevel: plan }), releasePostSlot: async () => { calls.released = (calls.released || 0) + 1; } };
  svc.prisma = {
    postTarget: { findUnique: async () => ({ id: 't1', postId: 'p1', platform: platforms[0], socialAccount: { id: 'a1' }, post: { id: 'p1', brandId: 'b1', status: 'SCHEDULED', approvedAt, media: [] } }) },
    postMedia: { findMany: async () => [{ assetId: 'm1' }] },
    mediaAsset: { updateMany: async (a) => { calls.media = a; return { count: 1 }; } },
    engineEvent: { create: async ({ data }) => { calls.events.push(data); return data; } },
    $transaction: async (fn) => fn(tx),
  };
  svc.publishToPlatform = async () => { calls.platform++; return 'id'; };
  return { svc, calls };
}

test('a never-approved autopilot post is not claimed once the engine is paused or set to Manual; it returns to the queue', async () => {
  for (const config of [{ state: 'PAUSED', approvalMode: 'AUTO' }, { state: 'ACTIVE', approvalMode: 'MANUAL' }, null]) {
    const { svc, calls } = publishOneService({ approvedAt: null, config });
    await svc.publishOne('t1');
    assert.equal(calls.claimed, 0, JSON.stringify(config));
    assert.equal(calls.platform, 0);
    assert.deepEqual(calls.queued.data, { status: 'NEEDS_APPROVAL' });
    assert.equal(calls.queued.where.approvedAt, null);
    assert.equal(calls.released, 1, 'the autopilot post credit is given back');
    assert.deepEqual(calls.media.data, { status: 'READY' });
  }
  const downgraded = publishOneService({ approvedAt: null, config: { state: 'ACTIVE', approvalMode: 'AUTO' }, plan: 'basic' });
  await downgraded.svc.publishOne('t1');
  assert.equal(downgraded.calls.claimed, 0);
  const tiktok = publishOneService({ approvedAt: null, config: { state: 'ACTIVE', approvalMode: 'AUTO' }, platforms: ['TIKTOK'] });
  await tiktok.svc.publishOne('t1');
  assert.equal(tiktok.calls.claimed, 0, 'an autopilot post never gains a TikTok send at publish time');
});

test('autopilot posts still publish while autopilot is on, and approved posts are untouched by the check', async () => {
  const on = publishOneService({ approvedAt: null, config: { state: 'ACTIVE', approvalMode: 'AUTO' } });
  await on.svc.publishOne('t1').catch(() => {});
  assert.equal(on.calls.claimed, 1);
  assert.equal(on.calls.queued, null);
  const approved = publishOneService({ approvedAt: new Date(), config: { state: 'PAUSED', approvalMode: 'MANUAL' } });
  await approved.svc.publishOne('t1').catch(() => {});
  assert.equal(approved.calls.claimed, 1, 'a post a person approved keeps its slot');
});

test('pausing or switching to Manual returns queued, never-approved posts to the Approval Queue', async () => {
  const updates = [];
  const svc = Object.create(EngineService.prototype);
  svc.getOrCreateConfig = async () => ({ id: 'c1' });
  svc.logEvent = async () => {};
  svc.entitlementsService = { getEntitlementsForBrand: async () => ({ autopilotLevel: 'advanced' }) };
  let released = 0;
  svc.entitlementsService.releasePostSlot = async () => { released++; };
  svc.prisma = {
    amaiEngineConfig: { update: async () => ({}) },
    post: {
      findMany: async ({ where }) => { assert.deepEqual(where, { brandId: 'b1', status: 'SCHEDULED', approvedAt: null }); return [{ id: 'p1' }, { id: 'p2' }]; },
      updateMany: async (a) => { updates.push(a); return { count: 2 }; },
    },
    postMedia: { findMany: async () => [{ assetId: 'm1' }, { assetId: 'm2' }] },
    mediaAsset: { updateMany: async () => ({ count: 2 }) },
  };
  await svc.setState('b1', 'PAUSED');
  await svc.setApprovalMode('b1', 'MANUAL');
  await svc.setState('b1', 'ACTIVE');
  assert.equal(updates.length, 2);
  for (const u of updates) assert.deepEqual(u, { where: { id: { in: ['p1', 'p2'] }, status: 'SCHEDULED', approvedAt: null }, data: { status: 'NEEDS_APPROVAL' } });
  assert.equal(released, 4, 'one credit back per returned post');
});

// ---- 4. Autopilot cannot decide for accounts that do not exist yet --------
test('autopilot never auto-schedules a post that has no connected account', () => {
  const base = { engineActive: true, approvalModeAuto: true, advancedAutopilot: true, brainAccepted: true };
  assert.deepEqual(decideAutopilot({ ...base, platforms: [] }), { autoPublish: false, reason: 'no_connected_account' });
  assert.deepEqual(decideAutopilot({ ...base, platforms: ['INSTAGRAM'] }), { autoPublish: true });
  assert.equal(decideAutopilot({ ...base, platforms: ['INSTAGRAM', 'TIKTOK'] }).autoPublish, false);
});

test('flooding verification emails cannot use up a member\'s password-reset budget', async () => {
  const { make, mails } = authService();
  const svc = make();
  for (let i = 0; i < 5; i++) await svc.register({ email: 'member2@example.com', password: 'longenough1', fullName: 'M' }).catch(() => {});
  await assert.rejects(svc.register({ email: 'member2@example.com', password: 'longenough1', fullName: 'M' }), (e) => e.getStatus() === 429);
  const before = mails.length;
  await svc.forgotPassword({ email: 'member@example.com' });
  assert.equal(mails.length, before + 1, 'the reset budget is separate');
});

test('a person pressing Retry counts as approval, so the post is not bounced by the autopilot check', () => {
  const src = read('apps/api/src/engine/engine.service.ts');
  const retry = src.slice(src.indexOf('async retryPost'), src.indexOf('async retryPost') + 4000);
  assert.match(retry, /updateMany\(\{ where: \{ id: postId, approvedAt: null \}, data: \{ approvedAt: new Date\(\) \} \}\)/);
});

test('sign-up is refused unless the person confirmed the Terms, Privacy Policy and minimum age', async () => {
  await assert.rejects(validate(RegisterDto, { email: 'a@example.com', password: 'longenough1', fullName: 'A' }), (e) => e.getStatus() === 400);
  await assert.rejects(validate(RegisterDto, { email: 'a@example.com', password: 'longenough1', fullName: 'A', acceptedTerms: false }), (e) => e.getStatus() === 400);
  const dto = await validate(RegisterDto, { email: 'a@example.com', password: 'longenough1', fullName: 'A', acceptedTerms: true });
  assert.equal(dto.acceptedTerms, true);
});
