// Regression tests for the security audit run-1 findings (fixed on branch
// security-fixes-run1). Fast, no database: fake Prisma objects and stubs.
const path = require('node:path');
const fs = require('node:fs');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const { OAuthService, UserFacingOAuthError, TikTokLinkNeedsSessionError } = require('../apps/api/src/oauth/oauth.service');
const { OAuthController } = require('../apps/api/src/oauth/oauth.controller');
const { AuthService } = require('../apps/api/src/auth/auth.service');
const { MarketingService } = require('../apps/api/src/marketing/marketing.service');
const { BusinessBrainController } = require('../apps/api/src/business-brain/business-brain.controller');
const { BrandsService } = require('../apps/api/src/brands/brands.service');
const { SameOriginJsonGuard } = require('../apps/api/src/auth/same-origin-json.guard');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---- 1. TikTok OAuth is bound to the browser that started it -------------
function tiktokService() {
  const rows = [];
  const calls = { consumed: 0 };
  const prisma = {
    oAuthTransaction: {
      create: async ({ data }) => { rows.push({ id: `t${rows.length + 1}`, consumedAt: null, ...data }); return rows.at(-1); },
      findUnique: async ({ where }) => rows.find((r) => r.stateHash === where.stateHash) || null,
      updateMany: async ({ where }) => { calls.consumed++; const r = rows.find((x) => x.id === where.id && !x.consumedAt); if (r) r.consumedAt = new Date(); return { count: r ? 1 : 0 }; },
    },
  };
  return { svc: new OAuthService(prisma, {}, {}, {}, {}, {}), rows, calls };
}

test('TikTok auth URL stores a hash of the browser nonce and refuses to start without one', async () => {
  process.env.TIKTOK_CLIENT_KEY = 'k';
  const { svc, rows } = tiktokService();
  await svc.getTikTokAuthUrl({ intent: 'LINK', userId: 'u1', brandId: 'b1', nonce: 'browser-nonce' });
  assert.equal(rows[0].nonceHash, sha('browser-nonce'));
  await assert.rejects(svc.getTikTokAuthUrl({ intent: 'LOGIN', nonce: '' }));
});

test('a TikTok callback from a different browser is rejected before the request is used or the code exchanged', async () => {
  process.env.TIKTOK_CLIENT_KEY = 'k';
  const { svc, calls } = tiktokService();
  const fetchCalls = [];
  const realFetch = global.fetch;
  global.fetch = async (...a) => { fetchCalls.push(a); throw new Error('no network in tests'); };
  try {
    const { state } = await svc.getTikTokAuthUrl({ intent: 'LINK', userId: 'attacker', brandId: 'attacker-brand', nonce: 'attacker-browser' });
    // A connection callback in another browser is parked for the signed-in
    // finish step; the victim (signed in as themselves) can never finish
    // the attacker's request.
    for (const nonce of ['', 'victim-browser-has-a-different-nonce']) {
      await assert.rejects(svc.handleTikTokCallback('victim-code', state, nonce), (e) => e instanceof TikTokLinkNeedsSessionError);
      await assert.rejects(svc.handleTikTokCallback('victim-code', state, nonce, 'victim'), (e) => e instanceof UserFacingOAuthError && /different Oyinca account/.test(e.message));
    }
    assert.equal(calls.consumed, 0, 'the transaction is not consumed by a rejected callback');
    assert.equal(fetchCalls.length, 0, 'no token exchange happens');

    // A sign-in (LOGIN) still needs the starting browser, session or not.
    const login = await svc.getTikTokAuthUrl({ intent: 'LOGIN', nonce: 'login-browser' });
    await assert.rejects(svc.handleTikTokCallback('c', login.state, '', 'someone'), (e) => e instanceof UserFacingOAuthError && /different browser/.test(e.message));
    assert.equal(calls.consumed, 0);

    // The browser that started the flow gets past the binding (it then stops
    // at the missing client secret in this test, after consuming the request).
    delete process.env.TIKTOK_CLIENT_SECRET;
    await assert.rejects(svc.handleTikTokCallback('code', state, 'attacker-browser'), /credentials are not configured/);
    assert.equal(calls.consumed, 1);

    // The account that started a connection can finish it from another
    // browser while signed in (TikTok app hand-back).
    const other = await svc.getTikTokAuthUrl({ intent: 'LINK', userId: 'owner', brandId: 'b', nonce: 'phone-browser' });
    await assert.rejects(svc.handleTikTokCallback('code', other.state, '', 'owner'), /credentials are not configured/);
    assert.equal(calls.consumed, 2, 'bound by the session, then used once');
  } finally {
    global.fetch = realFetch;
  }
});

test('TikTok login and connect set the httpOnly nonce cookie, and the callback reads and clears it', async () => {
  const cookies = [];
  const cleared = [];
  const res = { cookie: (n, v, o) => cookies.push({ n, v, o }), clearCookie: (n) => cleared.push(n), redirect: () => {} };
  const controller = Object.create(OAuthController.prototype);
  controller.logger = { log() {}, error() {}, warn() {} };
  controller.appUrl = 'https://app.example';
  let received;
  controller.oauthService = {
    createOAuthNonce: () => 'nonce-123',
    getTikTokAuthUrl: async (o) => { received = o; return { url: 'https://www.tiktok.com/x' }; },
    handleTikTokCallback: async (code, state, nonce) => { received = nonce; return { handle: 'h' }; },
  };
  await controller.getTikTokLogin(undefined, res); // no `app` challenge: an ordinary web sign-in
  assert.equal(received.nonce, 'nonce-123');
  assert.equal(cookies[0].n, 'oy_oauth_nonce');
  assert.equal(cookies[0].o.httpOnly, true);
  await controller.handleTikTokCallback({ headers: { cookie: 'oy_oauth_nonce=nonce-123' } }, 'c', 's', undefined, undefined, res);
  assert.equal(received, 'nonce-123');
  assert.ok(cleared.includes('oy_oauth_nonce'));
  assert.match(read('apps/api/prisma/migrations/20261017200000_oauth_transaction_nonce/migration.sql'), /ADD COLUMN IF NOT EXISTS "nonceHash" TEXT/);
});

// ---- 2. A pending signup cannot be activated with someone else's password --
function authService() {
  const pending = new Map();
  const users = [];
  const tx = {
    pendingRegistration: {
      findUnique: async ({ where }) => [...pending.values()].find((p) => p.tokenHash === where.tokenHash) || null,
      delete: async ({ where }) => { for (const [k, v] of pending) if (v.id === where.id) pending.delete(k); },
    },
    user: { findUnique: async ({ where }) => users.find((u) => u.email === where.email) || null, create: async ({ data }) => { const u = { id: `user_${users.length + 1}`, ...data }; users.push(u); return u; } },
    organization: { create: async () => ({ id: 'org1' }) },
    brand: { create: async () => ({ id: 'brand1' }) },
    $executeRaw: async () => 0,
    authEmailSend: { deleteMany: async () => ({}), count: async () => 0, create: async () => ({}) },
  };
  const prisma = {
    ...tx,
    pendingRegistration: {
      ...tx.pendingRegistration,
      upsert: async ({ where, create, update }) => { const cur = pending.get(where.email); pending.set(where.email, cur ? { ...cur, ...update } : { id: `p${pending.size + 1}`, ...create }); },
    },
    user: { ...tx.user, findFirst: async () => null },
    authEmailSend: { count: async () => 0, create: async () => ({}) },
    $transaction: async (fn) => fn(tx),
  };
  const mails = [];
  const email = { sendEmail: async (to, subject, html, text) => { mails.push({ to, text: String(text || html) }); } };
  const jwt = { sign: (p) => `jwt.${p.sub}` };
  return { svc: new AuthService(prisma, jwt, email, {}), mails, users };
}
const tokenFrom = (mail) => /token=([a-f0-9]+)/.exec(mail.text)[1];

test('a re-registration by someone else cannot set the password the victim activates', async () => {
  process.env.APP_URL = 'https://app.example';
  process.env.JWT_SECRET = 'test';
  const { svc, mails, users } = authService();
  await svc.register({ email: 'victim@example.test', password: 'VictimPass123!', fullName: 'Victim' });
  await svc.register({ email: 'Victim@Example.test ', password: 'AttackerPass123!', fullName: 'Victim' });
  const latest = tokenFrom(mails.at(-1)); // the link in the victim's inbox

  await assert.rejects(svc.verifyEmail({ token: latest }), (e) => e.getResponse().code === 'PASSWORD_REQUIRED');
  await assert.rejects(svc.verifyEmail({ token: latest, password: 'VictimPass123!' }), (e) => e.getResponse().code === 'PASSWORD_MISMATCH');
  assert.equal(users.length, 0, 'no account is activated with the attacker-chosen password');

  // The victim signs up again (now the last writer) and activates with their own password.
  await svc.register({ email: 'victim@example.test', password: 'VictimPass123!', fullName: 'Victim' });
  const result = await svc.verifyEmail({ token: tokenFrom(mails.at(-1)), password: 'VictimPass123!' });
  assert.equal(users.length, 1);
  assert.ok(await bcrypt.compare('VictimPass123!', users[0].passwordHash));
  assert.equal(await bcrypt.compare('AttackerPass123!', users[0].passwordHash), false);
  assert.ok(result.accessToken);
});

test('the verify page asks for the signup password and sends it with the token', () => {
  const page = read('apps/web/src/app/verify-email/page.tsx');
  assert.match(page, /JSON\.stringify\(\{ token: tokenToVerify, password \}\)/);
  assert.match(page, /Enter the password you chose when you signed up/);
  assert.doesNotMatch(page, /if \(token\) \{\s*handleVerifyToken\(token\);/);
});

// ---- 3. Anonymous marketing forms never return stored records -------------
function marketing(existing) {
  const prisma = {
    earlyAccessSignup: {
      findUnique: async ({ where }) => (where.email ? existing.signup : null),
      count: async () => 41,
      create: async ({ data }) => ({ id: 's-new', ...data, referralCount: 0, rewardTier: 'NONE', biggestProblem: data.biggestProblem }),
      update: async () => ({}),
    },
    foundingCreatorApplication: {
      findUnique: async () => existing.application,
      count: async () => 0,
      create: async ({ data }) => ({ id: 'a-new', ...data, adminNotes: null, cohortRole: null }),
    },
  };
  return new MarketingService(prisma, { notify: async () => {} });
}
const SIGNUP = { fullName: 'x', email: 'VICTIM@example.test', tiktokUsername: 'x', followerRange: 'x', niche: 'x', postingFrequency: 'x', country: 'x', biggestProblem: 'x', automationWish: 'x', heardFrom: 'x' };
const APPLY = { fullName: 'x', email: 'victim@example.test', country: 'x', preferredContact: 'x', tiktokUsername: 'x', followerRange: 'x', postingFrequency: 'x', niche: 'x', accountsManagedCount: 1, sampleVideoUrls: [], currentWorkflow: 'x', timeConsumingPart: 'x', videosPerWeek: 1, willingToTest7Days: 'NO', willingAutopilotChallenge: 'NO' };

test('submitting an existing email returns no data from the stored record', async () => {
  const victim = {
    signup: { id: 's1', fullName: 'Victim Person', biggestProblem: 'private', referralCode: 'OYC-VICTIM', position: 17 },
    application: { id: 'a1', preferredContact: 'whatsapp +000', internalScore: 71, scoreBreakdown: {}, adminNotes: 'admin-only', cohortRole: 'MID', status: 'CREATOR_REVIEW' },
  };
  const svc = marketing(victim);
  const a = await svc.registerEarlyAccess(SIGNUP);
  const b = await svc.applyFoundingCreator(APPLY);
  for (const r of [a, b]) {
    assert.equal(r.isExisting, true);
    assert.deepEqual(Object.keys(r).sort(), ['isExisting', 'message']);
    assert.doesNotMatch(JSON.stringify(r), /Victim Person|private|OYC-VICTIM|whatsapp|admin-only|71/);
  }
});

test('a new submission returns only the fields its own confirmation screen shows', async () => {
  const svc = marketing({ signup: null, application: null });
  const a = await svc.registerEarlyAccess(SIGNUP);
  assert.deepEqual(Object.keys(a.signup).sort(), ['fullName', 'position', 'referralCode', 'referralCount', 'rewardTier']);
  const b = await svc.applyFoundingCreator(APPLY);
  assert.deepEqual(Object.keys(b.application).sort(), ['id', 'preferredContact', 'status']);
  assert.doesNotMatch(JSON.stringify(b), /internalScore|scoreBreakdown|adminNotes|cohortRole/);
});

// ---- 4. Brain v1/decide consumes the AI generation quota -------------------
function decideController(result, { reserveThrows } = {}) {
  const calls = { reserve: 0, release: 0, decide: 0 };
  const c = Object.create(BusinessBrainController.prototype);
  c.entitlementsService = {
    reserveAiGeneration: async () => { calls.reserve++; if (reserveThrows) throw new Error('Monthly AI limit reached'); return 'org1'; },
    releaseAiGeneration: async () => { calls.release++; },
  };
  c.brain = { decide: async () => { calls.decide++; if (result instanceof Error) throw result; return result; } };
  return { c, calls };
}

test('decide reserves one AI generation before calling the model and keeps it on success', async () => {
  const { c, calls } = decideController({ caption: 'c', provider: 'gemini' });
  await c.decide('b1', { objective: 'post' });
  assert.deepEqual(calls, { reserve: 1, release: 0, decide: 1 });
});

test('decide refuses at the quota limit without calling the model, and returns the credit when nothing was generated', async () => {
  const limited = decideController({ provider: 'gemini' }, { reserveThrows: true });
  await assert.rejects(limited.c.decide('b1', { objective: 'post' }), /limit/);
  assert.equal(limited.calls.decide, 0);
  const fallback = decideController({ caption: '', provider: undefined });
  await fallback.c.decide('b1', { objective: 'post' });
  assert.equal(fallback.calls.release, 1);
  const failed = decideController(new Error('provider down'));
  await assert.rejects(failed.c.decide('b1', { objective: 'post' }));
  assert.equal(failed.calls.release, 1);
});

// ---- 5. Brand creation cap holds under concurrency ------------------------
test('concurrent brand creation cannot exceed the plan limit', async () => {
  let brands = 1;
  let lock = Promise.resolve();
  const statements = [];
  const tx = {
    $queryRaw: async (strings) => { statements.push(strings.join('?')); },
    brand: { count: async () => { await new Promise((r) => setTimeout(r, 5)); return brands; }, create: async ({ data }) => { brands++; return { id: `b${brands}`, ...data }; } },
  };
  const prisma = {
    brand: { count: async () => brands },
    // Models the row lock: transactions for the same organization run one at a time.
    $transaction: (fn) => { const run = lock.then(() => fn(tx)); lock = run.catch(() => {}); return run; },
  };
  const entitlements = {
    canCreateBrand: async () => ({ allowed: brands < 2 }),
    getEntitlementsForOrganization: async () => ({ maxBrands: 2, displayName: 'Creator' }),
  };
  const svc = new BrandsService(prisma, entitlements);
  const results = await Promise.allSettled([1, 2, 3, 4].map(() => svc.createForOrganization('org1', 'x')));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(brands, 2);
  assert.match(statements[0], /FOR UPDATE/);
});

// ---- 6. Session-setting routes refuse cross-site form posts ---------------
test('login and verify-email accept only same-site JSON requests', () => {
  const guard = new SameOriginJsonGuard();
  const ctx = (headers) => ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) });
  assert.throws(() => guard.canActivate(ctx({ 'content-type': 'application/x-www-form-urlencoded' })), /Oyinca app/);
  assert.throws(() => guard.canActivate(ctx({ 'content-type': 'text/plain' })), /Oyinca app/);
  assert.throws(() => guard.canActivate(ctx({ 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' })), /Oyinca app/);
  assert.equal(guard.canActivate(ctx({ 'content-type': 'application/json; charset=utf-8', 'sec-fetch-site': 'same-origin' })), true);
  assert.equal(guard.canActivate(ctx({ 'content-type': 'application/json', 'sec-fetch-site': 'same-site' })), true);
  assert.equal(guard.canActivate(ctx({ 'content-type': 'application/json' })), true);
  const controller = read('apps/api/src/auth/auth.controller.ts');
  assert.match(controller, /@UseGuards\(SameOriginJsonGuard\)\n  @Post\('login'\)/);
  assert.match(controller, /@UseGuards\(SameOriginJsonGuard\)\n  @Post\('verify-email'\)/);
});

test('TikTok finish step: signed-in, same-origin JSON, throttled; callback parks LINKs for it and keeps the app flow', () => {
  const c = fs.readFileSync(path.join(__dirname, '../apps/api/src/oauth/oauth.controller.ts'), 'utf8');
  const before = c.slice(c.indexOf("@Post('tiktok/finish')") - 220, c.indexOf("@Post('tiktok/finish')"));
  assert.match(before, /@UseGuards\(JwtAuthGuard, SameOriginJsonGuard\)/);
  assert.match(before, /@Throttle/);
  assert.match(c, /handleTikTokCallback\(body\.code, body\.state, '', req\.user\.id\)/);
  assert.match(c, /err instanceof TikTokLinkNeedsSessionError && !appChallenge/);
  const page = fs.readFileSync(path.join(__dirname, '../apps/web/src/app/auth/tiktok/finish/page.tsx'), 'utf8');
  assert.match(page, /window\.history\.replaceState\(null, '', '\/auth\/tiktok\/finish'\)/, 'the code leaves the address bar');
  assert.match(fs.readFileSync(path.join(__dirname, '../apps/web/src/lib/tiktok-finish.ts'), 'utf8'), /TTL_MS = 10 \* 60 \* 1000/);
});

test('security headers: structural CSP on every page, no Express banner, API responses not cached', () => {
  const cfg = fs.readFileSync(path.join(__dirname, '../apps/web/next.config.ts'), 'utf8');
  assert.match(cfg, /frame-ancestors 'self'; base-uri 'self'; object-src 'none'/);
  const port = fs.readFileSync(path.join(__dirname, '../apps/web/src/lib/backendPort.ts'), 'utf8');
  assert.match(port, /server\.disable\('x-powered-by'\)/);
  assert.match(port, /res\.setHeader\('Cache-Control', 'no-store'\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '../apps/api/src/media/media-proxy.controller.ts'), 'utf8'), /res\.setHeader\('Cache-Control', 'public, max-age=31536000, immutable'\)/, 'media proxy keeps its own caching');
});
