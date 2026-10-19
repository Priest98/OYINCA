// Kayo audit (19 Oct 2026): one test per confirmed failure point (FP-01..08).
// Each test failed before its fix. Browser behaviour for FP-02/03/04/08 is
// also exercised end to end; these tests pin the logic and the copy.
const path = require('node:path');
const fs = require('node:fs');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { AiGatewayService } = require('../apps/api/src/ai-layer/ai-gateway.service');
const { KAYO_KNOWLEDGE, selectKnowledge } = require('../apps/api/src/kayo/kayo-knowledge');

function webModule(file) {
  const code = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const ctx = { exports: {}, require: () => ({}) };
  vm.runInNewContext(code, ctx);
  return ctx.exports;
}

function gatewayWith(calls) {
  const keyManager = { getNextKey: async (p) => ({ label: `${p}-1`, value: 'k' }), reportSuccess() {}, reportFailure() {} };
  const groq = { name: 'groq', model: 'qwen/qwen3.8-27b', supportsMultipleKeys: true, isConfigured: () => true,
    complete: async (messages) => { calls.push('groq'); return { text: 'groq answer', tokensUsed: 1 }; } };
  const gemini = { name: 'gemini', model: 'gemini', supportsMultipleKeys: false, isConfigured: () => true,
    complete: async () => { calls.push('gemini'); return { text: 'gemini answer', tokensUsed: 1 }; } };
  const gateway = new AiGatewayService(keyManager, groq, gemini);
  gateway.logger = { log() {}, warn() {}, error() {} };
  return gateway;
}

test('FP-01: images may use Groq (its model accepts images); only video is Gemini-only', async () => {
  const saved = process.env.AI_PROVIDER_ORDER;
  delete process.env.AI_PROVIDER_ORDER;
  try {
    const imageCalls = [];
    const image = await gatewayWith(imageCalls).generate({ label: 'vision analysis', maxTokens: 10,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: 'https://x.public.blob.vercel-storage.com/a.png' } }] }] });
    assert.deepEqual(imageCalls, ['groq']);
    assert.equal(image.provider, 'groq');

    const videoCalls = [];
    await gatewayWith(videoCalls).generate({ label: 'media-analysis', maxTokens: 10,
      messages: [{ role: 'user', content: [{ type: 'video_url', video_url: { url: 'https://x.public.blob.vercel-storage.com/v.mp4', mimeType: 'video/mp4' } }] }] });
    assert.deepEqual(videoCalls, ['gemini']);
  } finally {
    if (saved === undefined) delete process.env.AI_PROVIDER_ORDER; else process.env.AI_PROVIDER_ORDER = saved;
  }
});

test('FP-02: an account that needs reconnecting is recognised, and the Accounts page shows Reconnect outside the menu', () => {
  const { accountNeedsReconnect } = webModule('apps/web/src/lib/setup-flow.ts');
  assert.equal(accountNeedsReconnect({ needsReauth: true }), true);
  assert.equal(accountNeedsReconnect({ status: 'EXPIRED' }), true);
  assert.equal(accountNeedsReconnect({ health: 'REAUTH_REQUIRED' }), true);
  assert.equal(accountNeedsReconnect({ health: 'EXPIRING_SOON' }), true);
  assert.equal(accountNeedsReconnect({ status: 'CONNECTED', health: 'CONNECTED', needsReauth: false }), false);
  assert.equal(accountNeedsReconnect(undefined), false);
  const page = read('apps/web/src/app/dashboard/integrations/page.tsx');
  assert.match(page, /accountNeedsReconnect\(tiktokAccounts\[0\]\)/);
  assert.match(page, /data-testid="tiktok-reconnect"/);
});

test('FP-03: Settings follows ?tab= changes after it has loaded', () => {
  const page = read('apps/web/src/app/dashboard/settings/page.tsx');
  assert.match(page, /const tabParam = searchParams\.get\('tab'\)/);
  assert.match(page, /if \(tabParam !== seenTabParam\) \{[^]*?isSettingsTab\(tabParam\)\) setActiveTab\(tabParam\)/);
});

test('FP-04: following a Kayo action on a phone closes the full-screen panel', () => {
  const panel = read('apps/web/src/components/kayo/KayoHelp.tsx');
  assert.match(panel, /onAction/);
  assert.match(panel, /matchMedia\('\(max-width: 640px\)'\)/);
});

test('FP-05: Kayo names the real approval-queue buttons', () => {
  const review = KAYO_KNOWLEDGE.find((s) => s.id === 'review').body;
  assert.ok(!/Publish now/.test(review), 'there is no "Publish now" button');
  assert.match(review, /"Share"/);
  assert.match(review, /"Edit"/);
  const queue = read('apps/web/src/app/dashboard/approval-queue/page.tsx');
  for (const label of ['Approve', 'Reject', 'Edit', 'Schedule', 'Share']) {
    assert.match(queue, new RegExp(`<span>${label}</span>`), `button "${label}" exists in the queue`);
    if (label !== 'Approve') assert.match(review, new RegExp(`"${label}"`));
  }
});

test('FP-06: sample captions are described as a Pro-and-up feature, matching the entitlement', () => {
  const brain = KAYO_KNOWLEDGE.find((s) => s.id === 'brain').body;
  assert.match(brain, /"Sample posts"[^.]*Pro and up/);
  assert.match(read('apps/api/src/business-brain/business-brain.service.ts'), /'writingSamples',/);
  // Every field Kayo names exists on the Settings screen with that exact label.
  const settings = read('apps/web/src/app/dashboard/settings/page.tsx');
  for (const [, label] of brain.matchAll(/"([^"]+)"/g)) {
    assert.ok(settings.includes(`label="${label}"`) || settings.includes(`label="${label.replace(/'/g, '&apos;')}"`), `Settings has a field labelled "${label}"`);
  }
});

test('FP-07: Kayo knows how to move a post, and the question routes to that answer', () => {
  const publish = KAYO_KNOWLEDGE.find((s) => s.id === 'publish').body;
  assert.match(publish, /Calendar, drag/);
  const ids = selectKnowledge('How do I move a post?', '/dashboard/calendar').map((s) => s.id);
  assert.ok(ids.includes('publish'));
  assert.match(read('apps/web/src/app/dashboard/calendar/page.tsx'), /rescheduleToDay/);
});

test('FP-08: the snapshot never loads access tokens (and inputs stay 16px through the global rule)', () => {
  // The 16px half of FP-08 was a false positive: globals.css forces 16px on
  // every input with !important, verified in the browser on the old build.
  assert.match(read('apps/web/src/app/globals.css'), /input, select, textarea \{\s*font-size: 16px !important;/);
  const ctx = read('apps/api/src/kayo/kayo-context.service.ts');
  const query = ctx.match(/socialAccount\.findMany\(\{[^]*?\}\)\.catch/)[0];
  assert.match(query, /select:/);
  assert.ok(!/accessToken/.test(query));
});
