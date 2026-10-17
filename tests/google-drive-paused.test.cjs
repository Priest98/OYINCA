const path = require('node:path');
const fs = require('node:fs');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EngineJobsService } = require('../apps/api/src/engine/engine-jobs.service');
const { OAuthController } = require('../apps/api/src/oauth/oauth.controller');
const { GOOGLE_DRIVE_PAUSED_MESSAGE } = require('../apps/api/src/engine/google-drive-flag');

// Google rejects Oyinca's OAuth client (invalid_client), so Drive import is
// paused behind GOOGLE_DRIVE_ENABLED / NEXT_PUBLIC_GOOGLE_DRIVE_ENABLED.
const web = (p) => fs.readFileSync(path.join(__dirname, '../apps/web/src', p), 'utf8');

function withFlag(value, fn) {
  const before = process.env.GOOGLE_DRIVE_ENABLED;
  if (value === undefined) delete process.env.GOOGLE_DRIVE_ENABLED; else process.env.GOOGLE_DRIVE_ENABLED = value;
  return Promise.resolve(fn()).finally(() => { if (before === undefined) delete process.env.GOOGLE_DRIVE_ENABLED; else process.env.GOOGLE_DRIVE_ENABLED = before; });
}

function jobs() {
  const calls = { db: 0, drive: 0 };
  const svc = Object.create(EngineJobsService.prototype);
  svc.logger = { log() {}, warn() {} };
  svc.prisma = { amaiEngineConfig: { findMany: async () => { calls.db++; return [{ id: 'c', brandId: 'b', googleRefreshToken: 'x', driveFolderId: 'f' }]; }, findUnique: async () => { calls.db++; return { id: 'c', brandId: 'b', googleRefreshToken: 'x', driveFolderId: 'f' }; } } };
  svc.driveService = { listNewFilesInFolder: async () => { calls.drive++; return []; }, downloadFile: async () => { calls.drive++; } };
  svc.encryption = { decrypt: (v) => v };
  return { svc, calls };
}

test('scheduled Drive sync is a no-op while paused (default: env unset)', () => withFlag(undefined, async () => {
  const { svc, calls } = jobs();
  assert.deepEqual(await svc.syncAllGoogleDrive(), { checked: 0, ingested: 0, paused: true });
  assert.equal(calls.db, 0); assert.equal(calls.drive, 0);
}));

test('manual Sync Now is a no-op while paused', () => withFlag('false', async () => {
  const { svc, calls } = jobs();
  const r = await svc.syncBrandDrive('b');
  assert.equal(r.paused, true); assert.equal(r.connected, false);
  assert.equal(calls.drive, 0);
}));

test('with the flag on, sync runs as before', () => withFlag('true', async () => {
  const { svc, calls } = jobs();
  const r = await svc.syncAllGoogleDrive();
  assert.equal(r.checked, 1); assert.equal(calls.drive, 1);
}));

function controller() {
  const calls = { authUrl: 0, callback: 0 };
  const c = Object.create(OAuthController.prototype);
  c.logger = { error() {}, log() {} };
  c.assertBrandAccess = async () => 'b';
  c.issueOAuthNonce = () => 'n';
  c.consumeOAuthNonce = () => 'n';
  c.oauthService = { getGoogleAuthUrl: () => { calls.authUrl++; return 'https://accounts.google.com/x'; }, handleGoogleCallback: async () => { calls.callback++; return { accountEmail: 'a' }; }, getGoogleFolders: async () => [], updateGoogleFolder: async () => ({}), disconnectGoogleDrive: async () => ({ success: true }) };
  const res = { url: null, redirect(u) { this.url = u; return u; } };
  return { c, calls, res };
}

test('connect sends people back to Media with the paused message and never reaches Google', () => withFlag(undefined, async () => {
  const { c, calls, res } = controller();
  await c.getGoogleConnect({ user: { id: 'u', brandId: 'b' } }, 'b', res);
  assert.equal(calls.authUrl, 0);
  assert.ok(res.url.endsWith(`/dashboard/media?error=${encodeURIComponent(GOOGLE_DRIVE_PAUSED_MESSAGE)}`), res.url);
}));

test('a stray callback cannot store a connection while paused', () => withFlag(undefined, async () => {
  const { c, calls, res } = controller();
  await c.handleGoogleCallback({}, 'code', 'state', undefined, res);
  assert.equal(calls.callback, 0);
  assert.match(res.url, /dashboard\/media\?error=/);
}));

test('folder listing and selection are refused while paused; disconnect still works', () => withFlag(undefined, async () => {
  const { c } = controller();
  await assert.rejects(c.getGoogleFolders({ user: { id: 'u', brandId: 'b' } }, 'b'), /paused/);
  await assert.rejects(c.updateGoogleFolder({ user: { id: 'u', brandId: 'b' } }, { folderId: 'f' }), /paused/);
  assert.deepEqual(await c.disconnectGoogleDrive({ user: { id: 'u', brandId: 'b' } }, 'b'), { success: true });
}));

test('with the flag on, connect still starts the Google flow', () => withFlag('true', async () => {
  const { c, calls, res } = controller();
  await c.getGoogleConnect({ user: { id: 'u', brandId: 'b' } }, 'b', res);
  assert.equal(calls.authUrl, 1);
  assert.equal(res.url, 'https://accounts.google.com/x');
}));

test('web: Drive entry points and claims are behind NEXT_PUBLIC_GOOGLE_DRIVE_ENABLED', () => {
  assert.match(web('lib/featureFlags.ts'), /GOOGLE_DRIVE_ENABLED = process\.env\.NEXT_PUBLIC_GOOGLE_DRIVE_ENABLED === 'true'/);
  const media = web('app/dashboard/media/page.tsx');
  assert.match(media, /GOOGLE_DRIVE_ENABLED \? <MediaSourceSection \/> : <DrivePausedNotice \/>/);
  assert.match(media, /localStorage\.removeItem\('amai_connected_google'\)/);
  assert.match(media, /<UploadDropzone/, 'direct upload stays on the page');
  assert.match(web('app/dashboard/page.tsx'), /GOOGLE_DRIVE_ENABLED && bootstrap\?\.accounts\.googleDrive/);
  assert.match(web('components/landing/Pricing.tsx'), /GOOGLE_DRIVE_ENABLED \? \["Google Drive folder sync"\] : \[\]/);
  assert.match(web('components/landing/faq-items.ts'), /GOOGLE_DRIVE_ENABLED\s*\?/);
  assert.match(web('components/onboarding/tourSteps.ts'), /GOOGLE_DRIVE_ENABLED\s*\?/);
  assert.doesNotMatch(web('app/layout.tsx'), /Google Drive content sourcing/);
});
