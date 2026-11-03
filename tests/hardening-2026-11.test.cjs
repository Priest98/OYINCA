// Hardening pass, Nov 2026: regressions for issues found with production evidence.
const path = require('node:path');
const fs = require('node:fs');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { HealthEngineService, HEALTH_RETENTION_DAYS, SNAPSHOT_WINDOW_DAYS } = require('../apps/api/src/health/health-engine.service');

test('CI builds the workspace packages before the regression tests (two suites could not load without it)', () => {
  const ci = read('.github/workflows/ci.yml');
  const build = ci.indexOf('npm run build --workspace=@marketing-os/oyinca-skills');
  const tests = ci.indexOf('run: npm test');
  assert.ok(build > 0 && tests > build, 'workspace build must run before npm test');
  assert.match(ci, /Web lint/);
});

test('the health snapshot reads a bounded window, not the whole history', async () => {
  let args;
  const svc = new HealthEngineService({ healthCheckResult: { findMany: async (a) => { args = a; return []; } } }, {});
  const before = Date.now();
  await svc.getLatestSnapshot();
  const from = args.where.checkedAt.gte.getTime();
  assert.equal(args.distinct[0], 'subsystem');
  assert.ok(Math.abs(before - SNAPSHOT_WINDOW_DAYS * 86_400_000 - from) < 5000);
});

test('each health run prunes history older than the retention window, and a failed prune never fails the run', async () => {
  const deletes = [];
  const prisma = {
    healthCheckResult: {
      create: async () => ({}),
      deleteMany: async (a) => { deletes.push(a); throw new Error('db hiccup'); },
    },
  };
  const svc = new HealthEngineService(prisma, {});
  // Only the tail of runAll matters here; skip the individual checks.
  for (const k of ['checkDatabase', 'checkAiProviders', 'checkSocialConnections', 'checkScheduler', 'checkAutoPilot']) svc[k] = async () => ({ subsystem: k, status: 'OK' });
  svc.checkConfiguration = () => ({ subsystem: 'configuration', status: 'OK' });
  svc.persistAndRaise = async () => {};
  const results = await svc.runAll();
  assert.ok(results.length > 0);
  assert.equal(deletes.length, 1);
  const cutoff = deletes[0].where.checkedAt.lt.getTime();
  assert.ok(Math.abs(Date.now() - HEALTH_RETENTION_DAYS * 86_400_000 - cutoff) < 5000);
});

test('admin failure counts exclude assets of rejected posts (they are FAILED but nothing needs fixing)', () => {
  assert.match(read('apps/api/src/admin/admin.service.ts'), /status: 'FAILED', linkedPostId: null, updatedAt/);
  assert.match(read('apps/api/src/admin-ops/operations.service.ts'), /status: 'FAILED', linkedPostId: null, updatedAt: \{ gte: listSince \}/);
});

test('a preview deployment without production secrets answers 503 and does not log a boot error per request', () => {
  const src = read('apps/web/src/app/api/[...path]/route.ts');
  const previewBranch = src.indexOf("process.env.VERCEL_ENV === 'preview'");
  const errorLog = src.indexOf("console.error('[api-proxy] backend failed to boot'");
  assert.ok(previewBranch > 0 && errorLog > previewBranch, 'preview handling must come before the error log');
  assert.match(src, /PREVIEW_NO_BACKEND/);
  assert.match(src, /status: 503/);
});

test('the append-only audit trigger function has a pinned search_path', () => {
  const sql = read('apps/api/prisma/migrations/20261103130000_audit_fn_search_path/migration.sql');
  assert.match(sql, /ALTER FUNCTION public\.audit_log_append_only\(\) SET search_path = ''/);
});

test('one page view starts at most one background publish pass per brand (calendar lists four statuses)', async () => {
  const { PostsService, OPPORTUNISTIC_PUBLISH_DEBOUNCE_MS } = require('../apps/api/src/posts/posts.service');
  PostsService.lastOpportunisticPass.clear();
  const passes = [];
  const prisma = { post: { findMany: async () => [] } };
  const svc = new PostsService(prisma, { publishDuePosts: async (b) => { passes.push(b); return {}; } });
  for (const s of ['NEEDS_APPROVAL', 'SCHEDULED', 'PUBLISHED', 'FAILED']) await svc.getPosts('brand-1', s);
  await svc.getPosts('brand-2');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(passes, ['brand-1', 'brand-2']);
  // After the window a new pass may start again.
  PostsService.lastOpportunisticPass.set('brand-1', Date.now() - OPPORTUNISTIC_PUBLISH_DEBOUNCE_MS - 1);
  await svc.getPosts('brand-1');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(passes, ['brand-1', 'brand-2', 'brand-1']);
});

test('OWASP A07: a missing account costs the same bcrypt work as a wrong password, and failures are logged without the password', async () => {
  const bcrypt = require('bcryptjs');
  const { AuthService } = require('../apps/api/src/auth/auth.service');
  const compared = [];
  const realCompare = bcrypt.compare;
  bcrypt.compare = async (pw, hash) => { compared.push(hash); return false; };
  const logs = [];
  try {
    const svc = new AuthService({ user: { findUnique: async () => null } }, {}, {}, {});
    svc.logger = { warn: (m) => logs.push(m), log() {}, error() {} };
    await assert.rejects(() => svc.login({ email: 'Nobody@Example.com', password: 'secret-pass-123' }), /Invalid email address or password/);
  } finally {
    bcrypt.compare = realCompare;
  }
  assert.equal(compared.length, 1);
  assert.equal(compared[0], AuthService.TIMING_DUMMY_HASH);
  assert.equal(logs.length, 1);
  const event = JSON.parse(logs[0]);
  assert.equal(event.event, 'auth_login_failed');
  assert.equal(event.reason, 'no_account');
  assert.match(event.account, /^[0-9a-f]{12}$/);
  assert.ok(!logs[0].includes('secret-pass-123') && !logs[0].toLowerCase().includes('nobody@example.com'));
});

test('OWASP A02: production CORS does not allow a credentialed localhost origin', () => {
  assert.match(read('apps/web/src/lib/backendPort.ts'), /process\.env\.NODE_ENV === 'production' \? undefined : 'http:\/\/localhost:3000'/);
  assert.match(read('apps/api/src/main.ts'), /NODE_ENV === 'production' \? \[frontendUrl\]/);
});

test('OWASP A08: CI workflows run with a read-only token', () => {
  for (const f of ['.github/workflows/ci.yml', '.github/workflows/playwright.yml', '.github/workflows/production-db-migrate.yml']) {
    assert.match(read(f), /permissions:\s*\n\s*contents: read/, f);
  }
});

// ── Security decisions (3 Nov): sign-out revocation, account lock, sign-up enumeration, bot check ──

test('signing out revokes every session: sessionVersion is bumped only for a valid current token', async () => {
  const { AuthService } = require('../apps/api/src/auth/auth.service');
  const updates = [];
  const prisma = { user: { updateMany: async (a) => { updates.push(a); return { count: 1 }; } } };
  const jwt = { verifyAsync: async (t) => { if (t !== 'good') throw new Error('bad'); return { sub: 'u1', sv: 3 }; } };
  const svc = new AuthService(prisma, jwt, {}, {});
  assert.equal(await svc.revokeSessions('good'), true);
  assert.deepEqual(updates[0], { where: { id: 'u1', sessionVersion: 3 }, data: { sessionVersion: { increment: 1 } } });
  assert.equal(await svc.revokeSessions('forged'), false);
  assert.equal(updates.length, 1);
  const ctrl = read('apps/api/src/auth/auth.controller.ts');
  assert.match(ctrl, /await this\.authService\.revokeSessions\(token\)/);
});

test('an account is locked after repeated failed sign-ins, the lock is refused with 429, and a correct password or reset clears it', async () => {
  const { AuthService } = require('../apps/api/src/auth/auth.service');
  const bcrypt = require('bcryptjs');
  const sqlCalls = [];
  let lockedSeconds = 0;
  const flat = (q) => (q.strings || q.sql || []).join ? (q.strings || [q.sql]).join('?') : String(q.sql);
  const prisma = {
    user: { findUnique: async () => null },
    $queryRaw: async (q) => { const t = flat(q); sqlCalls.push(['q', t]); return lockedSeconds && /blockedUntil" > now\(\)/.test(t) ? [{ seconds: lockedSeconds }] : []; },
    $executeRaw: async (q) => { sqlCalls.push(['x', flat(q)]); return 1; },
  };
  const svc = new AuthService(prisma, {}, {}, {});
  svc.logger = { warn() {}, log() {}, error() {} };
  const realCompare = bcrypt.compare;
  bcrypt.compare = async () => false;
  try {
    await assert.rejects(() => svc.login({ email: 'a@b.co', password: 'wrong-pass-1' }), /Invalid email address or password/);
    assert.ok(sqlCalls.some(([k, t]) => k === 'x' && /INSERT INTO "ThrottleCounter"/.test(t)), 'failure is counted');
    lockedSeconds = 600;
    await assert.rejects(() => svc.login({ email: 'a@b.co', password: 'any' }), (e) => e.getStatus() === 429 && /10 minutes/.test(e.getResponse().message));
  } finally {
    bcrypt.compare = realCompare;
  }
  assert.equal(AuthService.LOGIN_FAILURES_BEFORE_LOCK, 10);
  const src = read('apps/api/src/auth/auth.service.ts');
  assert.match(src, /await this\.clearFailedLogins\(cleanEmail\);\s*\n\s*await this\.prisma\.user\.update/);
  assert.match(src, /await this\.clearFailedLogins\(user\.email/);
});

test('signing up with an existing email gives the normal response and emails the owner instead of saying it exists', async () => {
  const { AuthService } = require('../apps/api/src/auth/auth.service');
  const sent = [];
  const prisma = {
    user: { findUnique: async () => ({ id: 'u1', email: 'taken@example.com' }) },
    authEmailSend: { create: async () => ({}) },
    $queryRaw: async () => [{ allowed: true }],
  };
  const svc = new AuthService(prisma, {}, { sendEmail: async (...a) => { sent.push(a); } }, {});
  svc.reserveAuthEmail = async () => 'ok';
  const r = await svc.register({ email: 'Taken@Example.com', password: 'longenough1', fullName: 'X' });
  assert.equal(r.success, true);
  assert.equal(r.signupPending, true);
  assert.equal(r.email, 'taken@example.com');
  assert.equal(sent.length, 1);
  assert.match(sent[0][1], /already have an Oyinca account/);
  assert.doesNotMatch(read('apps/api/src/auth/auth.service.ts'), /An account with this email address already exists/);
});

test('bot check: skipped without a secret, required and verified with one, and a Cloudflare outage does not block applicants', async () => {
  const { verifyTurnstile } = require('../apps/api/src/common/turnstile');
  assert.deepEqual(await verifyTurnstile(undefined, '1.2.3.4', { secret: '' }), { ok: true, skipped: true });
  await assert.rejects(() => verifyTurnstile(undefined, '1.2.3.4', { secret: 's' }), (e) => e.getResponse().code === 'BOT_CHECK_REQUIRED');
  let sentBody;
  const ok = async (_u, init) => { sentBody = String(init.body); return { json: async () => ({ success: true }) }; };
  assert.deepEqual(await verifyTurnstile('tok', '1.2.3.4', { secret: 's', fetchImpl: ok }), { ok: true });
  assert.match(sentBody, /response=tok/);
  assert.match(sentBody, /remoteip=1\.2\.3\.4/);
  const no = async () => ({ json: async () => ({ success: false, 'error-codes': ['invalid-input-response'] }) });
  await assert.rejects(() => verifyTurnstile('tok', undefined, { secret: 's', fetchImpl: no }), (e) => e.getResponse().code === 'BOT_CHECK_FAILED');
  const down = async () => { throw new Error('ETIMEDOUT'); };
  assert.deepEqual(await verifyTurnstile('tok', undefined, { secret: 's', fetchImpl: down }), { ok: true, degraded: true });
  const ctrl = read('apps/api/src/marketing/marketing.controller.ts');
  assert.match(ctrl, /await verifyTurnstile\(dto\.turnstileToken, req\?\.ip\);\s*\n\s*const \{ turnstileToken: _token, \.\.\.application \} = dto;/);
  assert.match(read('apps/web/src/components/marketing/EarlyAccessApplication.tsx'), /turnstileToken: turnstileToken \|\| undefined/);
});
