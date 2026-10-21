const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const source = read('apps/web/src/lib/setup-flow.ts');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const ctx = { exports: {} };
vm.runInNewContext(code, ctx);
const f = ctx.exports;

const facts = (over = {}) => ({ completed: false, describedBusiness: false, tiktokConnected: false, connectSkipped: false, hasMedia: false, ...over });

test('a brand-new user starts with Kayo\'s hello', () => {
  assert.equal(f.firstSetupStep(facts()), 'hello');
});

test('setup resumes at the first unfinished step, from server state', () => {
  assert.equal(f.firstSetupStep(facts({ describedBusiness: true })), 'connect');
  assert.equal(f.firstSetupStep(facts({ describedBusiness: true, tiktokConnected: true })), 'upload');
  assert.equal(f.firstSetupStep(facts({ describedBusiness: true, connectSkipped: true })), 'upload');
  // Something already done elsewhere skips the hello but still asks the one question.
  assert.equal(f.firstSetupStep(facts({ tiktokConnected: true })), 'about');
  assert.equal(f.firstSetupStep(facts({ hasMedia: true })), 'about');
});

test('a user who finished setup is never sent through it again', () => {
  assert.equal(f.firstSetupStep(facts({ completed: true })), 'finished');
  assert.equal(f.firstSetupStep(facts({ completed: true, describedBusiness: false })), 'finished');
});

test('progress counts only the three real steps', () => {
  assert.equal(f.stepNumber('about'), 1);
  assert.equal(f.stepNumber('connect'), 2);
  assert.equal(f.stepNumber('upload'), 3);
  assert.equal(f.stepNumber('hello'), null);
  assert.equal(f.stepNumber('done'), null);
});

test('the one answer round-trips through the Business Brain description', () => {
  for (const [cat, detail] of [['Fashion', ''], ['Food', 'Jollof and small chops in Lagos'], ['Small business', 'Handmade bags']]) {
    const stored = f.composeDescription(cat, detail);
    const back = f.parseDescription(stored);
    assert.equal(back.category, cat);
    assert.equal(back.detail, detail);
  }
  assert.equal(f.composeDescription('Something else', '  Wedding   photography '), 'Wedding photography');
  assert.deepEqual({ ...f.parseDescription('Wedding photography') }, { category: 'Something else', detail: 'Wedding photography' });
});

test('an existing free-text description from the old quiz counts as answered', () => {
  const back = f.parseDescription('We make handmade leather bags for people who want something that lasts.');
  assert.equal(back.category, 'Something else');
  assert.ok(back.detail.length > 0);
  assert.deepEqual({ ...f.parseDescription(null) }, { category: null, detail: '' });
});

test('"Something else" needs words; other categories stand alone', () => {
  assert.equal(f.canSaveAnswer(null, 'anything'), false);
  assert.equal(f.canSaveAnswer('Tech', ''), true);
  assert.equal(f.canSaveAnswer('Something else', ''), false);
  assert.equal(f.canSaveAnswer('Something else', 'Pet grooming'), true);
});

const run = (over = {}) => ({ tiktokConnected: false, hasMedia: false, hasApproved: false, pendingCount: 0, ...over });

test('the dashboard checklist reflects real state and Kayo names the next step', () => {
  assert.deepEqual([...f.firstRunChecklist(run()).map((i) => i.done)], [false, false, false]);
  assert.match(f.firstRunLine(run()), /connecting TikTok/);
  assert.match(f.firstRunLine(run({ tiktokConnected: true })), /Upload a video or photo/);
  assert.match(f.firstRunLine(run({ tiktokConnected: true, hasMedia: true, pendingCount: 1 })), /draft is ready/);
  assert.match(f.firstRunLine(run({ tiktokConnected: true, hasMedia: true })), /being prepared/);
  assert.match(f.firstRunLine(run({ hasMedia: true, pendingCount: 1 })), /Connect TikTok next/);
  assert.equal(f.firstRunLine(run({ tiktokConnected: true, hasMedia: true, hasApproved: true })), null);
});

test('the business question is a checklist step once known, leading to the guided page', () => {
  // unknown: the step stays hidden rather than flashing in
  assert.equal(Array.from(f.firstRunChecklist(run()), (i) => i.key).includes('describe'), false);
  const items = Array.from(f.firstRunChecklist(run({ describedBusiness: false })));
  assert.equal(items[0].key, 'describe');
  assert.equal(items[0].href, '/welcome');
  assert.match(f.firstRunLine(run({ describedBusiness: false })), /what your business does/);
  // described: ticked, and the next step takes over
  assert.match(f.firstRunLine(run({ describedBusiness: true })), /connecting TikTok/);
  assert.equal(f.firstRunLine(run({ describedBusiness: true, tiktokConnected: true, hasMedia: true, hasApproved: true })), null);
  // the read happens only while setup is unfinished
  const home = read('apps/web/src/app/dashboard/page.tsx');
  assert.match(home, /if \(!setupUnfinished \|\| describedBusiness !== undefined\) return;/);
});

test('connection problems come from the health check, not status alone', () => {
  const ok = { platform: 'TIKTOK', status: 'CONNECTED', health: 'CONNECTED' };
  assert.equal(f.connectionAttention([ok]), null);
  assert.equal(f.connectionAttention([]), null);
  assert.equal(f.connectionAttention([{ ...ok, health: 'REAUTH_REQUIRED' }]).tone, 'error');
  assert.equal(f.connectionAttention([{ ...ok, status: 'EXPIRED' }]).tone, 'error');
  const soon = f.connectionAttention([{ ...ok, health: 'EXPIRING_SOON', daysUntilExpiry: 1 }]);
  assert.equal(soon.tone, 'warning');
  assert.match(soon.line, /in 1 day\./);
  assert.match(f.connectionAttention([{ ...ok, health: 'EXPIRING_SOON', daysUntilExpiry: null }]).line, /soon/);
  // Kayo never jokes about a failure.
  assert.doesNotMatch(f.connectionAttention([{ ...ok, health: 'REAUTH_REQUIRED' }]).line, /!|oops|uh-oh/i);
});

test('new accounts land on the dashboard; the guided setup page is never forced', () => {
  const ctxSrc = read('apps/web/src/components/onboarding/OnboardingContext.tsx');
  assert.doesNotMatch(ctxSrc, /router\.replace\('\/welcome'\)/);
  assert.match(read('apps/web/src/app/dashboard/page.tsx'), /<FirstRunChecklist/);
  assert.equal(fs.existsSync(path.join(root, 'apps/web/src/components/onboarding/BrainCaptureWizard.tsx')), false);
});

test('a TikTok round trip started in setup returns to setup with a fixed code only', () => {
  const accounts = read('apps/web/src/app/dashboard/integrations/page.tsx');
  assert.match(accounts, /SETUP_RETURN_KEY/);
  assert.match(accounts, /connect_error=\$\{error === 'access_denied' \? 'denied' : 'failed'\}/);
  const welcome = read('apps/web/src/app/welcome/page.tsx');
  // The page maps the code to its own words; the URL's text is never rendered.
  assert.match(welcome, /connectErrorCode === 'denied'/);
  assert.doesNotMatch(welcome, /\{params\.get\('connect_error'\)\}/);
});

test('setup reaches the same endpoints as the rest of the app', () => {
  const welcome = read('apps/web/src/app/welcome/page.tsx');
  assert.match(welcome, /\/oauth\/tiktok\/connect\?brandId=/);
  assert.match(welcome, /'\/business-brain', \{ method: 'PATCH'/);
  assert.match(welcome, /'\/auth\/onboarding'/);
  assert.match(welcome, /<UploadDropzone onDraftReady=\{onDraftReady\}/);
});

test('user-facing errors name the Accounts page, matching the menu', () => {
  for (const p of ['apps/api/src/engine/engine.service.ts', 'apps/api/src/queue/publishing.service.ts', 'apps/api/src/oauth/oauth.service.ts', 'apps/api/src/oauth/tiktok-post-settings.ts']) {
    assert.doesNotMatch(read(p), /in Integrations/, p);
  }
  assert.doesNotMatch(read('apps/api/src/engine/engine.service.ts'), /'Instagram & TikTok'/);
});
