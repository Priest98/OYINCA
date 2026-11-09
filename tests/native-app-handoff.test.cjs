// Native app (Android/iOS shell) sign-in handoff: sign-in runs in the phone's
// browser and the session comes back into the app's WebView through
// oyinca://auth/callback. The deep link carries only a single-use, short-lived
// code; redeeming it also needs the verifier that never left the app (PKCE).
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { AppHandoffService, isValidAppChallenge, challengeForVerifier, appCallbackUrl } = require('../apps/api/src/oauth/app-handoff.service');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

function fakePrisma() {
  const rows = [];
  return {
    rows,
    oAuthTransaction: {
      create: async ({ data }) => { const r = { id: String(rows.length + 1), consumedAt: null, ...data }; rows.push(r); return r; },
      findUnique: async ({ where }) => rows.find((r) => r.stateHash === where.stateHash) || null,
      updateMany: async ({ where, data }) => { const r = rows.find((x) => x.id === where.id && x.consumedAt === null); if (!r) return { count: 0 }; Object.assign(r, data); return { count: 1 }; },
    },
    user: { findUnique: async ({ where }) => (where.id === 'user_1' ? { id: 'user_1', email: 'a@b.c', sessionVersion: 0 } : null) },
  };
}
const auth = { generateAuthResponse: async (user) => ({ accessToken: 'jwt-for-' + user.id, user: { id: user.id }, expiresAt: new Date(), maxAgeMs: 1000 }) };
const pair = () => { const verifier = crypto.randomBytes(32).toString('base64url'); return { verifier, challenge: challengeForVerifier(verifier) }; };

test('a handoff code is redeemed only with the verifier, and only once', async () => {
  const prisma = fakePrisma(); const svc = new AppHandoffService(prisma, auth);
  const { verifier, challenge } = pair();
  assert.equal(isValidAppChallenge(challenge), true);
  const code = await svc.createLoginHandoff('user_1', challenge);
  assert.equal(prisma.rows[0].stateHash.includes(code), false, 'only a hash of the code is stored');
  // Someone who intercepted the deep link but has no verifier gets nothing, and the real code survives.
  await assert.rejects(svc.exchangeLoginHandoff(code, pair().verifier), /expired/);
  assert.equal(prisma.rows[0].consumedAt, null);
  const session = await svc.exchangeLoginHandoff(code, verifier);
  assert.equal(session.accessToken, 'jwt-for-user_1');
  await assert.rejects(svc.exchangeLoginHandoff(code, verifier), /expired/, 'single use');
});

test('an expired handoff code or a connect ticket cannot be used as a sign-in code', async () => {
  const prisma = fakePrisma(); const svc = new AppHandoffService(prisma, auth);
  const { verifier, challenge } = pair();
  const code = await svc.createLoginHandoff('user_1', challenge);
  prisma.rows[0].expiresAt = new Date(Date.now() - 1);
  await assert.rejects(svc.exchangeLoginHandoff(code, verifier), /expired/);
  const ticket = await svc.createConnectTicket('user_1', 'brand_1', challenge);
  await assert.rejects(svc.exchangeLoginHandoff(ticket, verifier), /expired/);
});

test('a connect ticket is single-use and carries user, brand and challenge', async () => {
  const prisma = fakePrisma(); const svc = new AppHandoffService(prisma, auth);
  const { challenge } = pair();
  const ticket = await svc.createConnectTicket('user_1', 'brand_1', challenge);
  assert.deepEqual(await svc.consumeConnectTicket(ticket), { userId: 'user_1', brandId: 'brand_1', challenge });
  assert.equal(await svc.consumeConnectTicket(ticket), null);
  assert.equal(await svc.consumeConnectTicket('x'.repeat(43)), null);
});

test('malformed challenges and verifiers are refused', async () => {
  const svc = new AppHandoffService(fakePrisma(), auth);
  await assert.rejects(svc.createLoginHandoff('user_1', 'short'), /Invalid/);
  assert.equal(isValidAppChallenge('a'.repeat(44)), false);
  assert.equal(isValidAppChallenge('a+b/'.padEnd(43, 'c')), false);
  await assert.rejects(svc.exchangeLoginHandoff('c'.repeat(43), 'not a verifier'), /expired/);
});

test('the deep link only ever carries URL-encoded plain values', () => {
  assert.equal(appCallbackUrl({ error: 'a&b=c' }), 'oyinca://auth/callback?error=a%26b%3Dc');
});

test('routes: the browser binding stays, the app flow is opt-in, exchange and ticket are same-origin JSON', () => {
  const c = read('apps/api/src/oauth/oauth.controller.ts');
  const cb = c.slice(c.indexOf("@Get('tiktok/callback')"), c.indexOf("@Post('tiktok/refresh')"));
  assert.ok(cb.indexOf('consumeOAuthNonce') < cb.indexOf('oauthService.handleTikTokCallback('), 'nonce is still checked by the normal callback');
  assert.match(cb, /if \(appChallenge\)/);
  const at = (route) => c.slice(c.indexOf(route) - 200, c.indexOf(route));
  assert.match(at("@Post('app/exchange')"), /@UseGuards\(SameOriginJsonGuard\)/);
  assert.match(at("@Post('app/exchange')"), /@Throttle/);
  assert.match(at("@Post('app/connect-ticket')"), /@UseGuards\(JwtAuthGuard, SameOriginJsonGuard\)/);
  const ticket = c.slice(c.indexOf("@Post('app/connect-ticket')"), c.indexOf("@Get('tiktok/connect-app')"));
  assert.match(ticket, /assertBrandAccess\(req\.user\.id, targetBrand, 'manage'\)/, 'brand membership and the manage role are checked before a ticket is issued');
  const connectApp = c.slice(c.indexOf("@Get('tiktok/connect-app')"), c.indexOf("@Get('tiktok/callback')"));
  assert.match(connectApp, /assertBrandAccess\(claim\.userId, claim\.brandId, 'manage'\)/);
  assert.match(connectApp, /issueOAuthNonce\(res\)/, 'the system-browser leg is nonce-bound like any web flow');
});

test('web: the app opens TikTok in the system browser and hides payments; the website is unchanged', () => {
  const n = read('apps/web/src/lib/native.ts');
  assert.match(n, /\/oauth\/tiktok\/login\?app=/);
  assert.match(n, /crypto\.subtle\.digest\('SHA-256'/);
  assert.doesNotMatch(n, /verifier=/, 'the verifier never goes into a URL');
  const btn = read('apps/web/src/components/auth/TikTokAuthButton.tsx');
  assert.match(btn, /href=\{`\$\{API_BASE\}\/oauth\/tiktok\/login`\}/, 'the website still uses the plain link');
  assert.match(btn, /if \(isNativeApp\(\)\) \{ e\.preventDefault\(\); void startNativeTikTokLogin\(\); \}/);
  const bp = read('apps/web/src/components/billing/BillingPanel.tsx');
  assert.match(bp, /const canManage = billing\.hasBillingAccount && !inApp;/);
  assert.match(bp, /\{inApp \? \(/);
  const m = read('mobile/android/app/src/main/AndroidManifest.xml');
  assert.match(m, /android:scheme="oyinca" android:host="auth" android:path="\/callback"/);
  const cfg = JSON.parse(read('mobile/capacitor.config.json'));
  assert.equal(cfg.server.url, 'https://oyinca.com/app', 'the app opens the mobile interface');
  assert.deepEqual(cfg.server.allowNavigation, ['oyinca.com', 'www.oyinca.com'], 'provider pages never load inside the app');
});

test('mobile interface: the app routes map website screens to /app and the review screen keeps TikTok rules', () => {
  const n = read('apps/web/src/lib/native.ts');
  assert.match(n, /'\/dashboard\/approval-queue': '\/app\/queue'/);
  assert.match(n, /&next=\$\{encodeURIComponent\('\/app\/home'\)\}/);
  const complete = read('apps/web/src/app/auth/tiktok/complete/page.tsx');
  assert.match(complete, /\^\\\/app\(\\\/\|\$\)/, 'only /app destinations are honoured');
  const review = read('apps/web/src/app/app/review/page.tsx');
  assert.match(review, /<TikTokPostSettings /, 'the same TikTok panel as the website');
  assert.match(review, /disabled=\{!!busy \|\| !!blocked\}/, 'Approve waits for TikTok choices');
  assert.match(review, /tiktokSettings = tiktok\.settings/);
  const shell = read('apps/web/src/components/mobile/MobileShell.tsx');
  assert.match(shell, /if \(!isAuthenticated\(\)\) \{ router\.replace\('\/app\/welcome'\)/);
});

