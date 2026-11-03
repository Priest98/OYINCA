// Several Gemini keys: discovered from GEMINI_API_KEY, GEMINI_API_KEY_2..10,
// round-robined, and a key whose quota is spent is benched at once while the
// same request moves on to the next key.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ApiKeyManagerService } = require('../apps/api/src/ai-layer/key-manager/api-key-manager.service');
const { AiGatewayService } = require('../apps/api/src/ai-layer/ai-gateway.service');
const { AiProviderRequestError } = require('../apps/api/src/ai-layer/interfaces/ai-provider.interface');

const prisma = { aiProviderKeyHealth: { findMany: async () => [], upsert: async () => ({}) } };
function withKeys(fn) {
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) if (/^GEMINI_API_KEY/.test(k)) delete process.env[k];
  Object.assign(process.env, { GEMINI_API_KEY: 'k1', GEMINI_API_KEY_2: 'k2', GEMINI_API_KEY_3: 'k3', GEMINI_API_KEY_4: 'k4', GEMINI_API_KEY_5: 'k5', AI_PROVIDER_ORDER: 'gemini' });
  return Promise.resolve(fn()).finally(() => { process.env = saved; });
}

test('five Gemini keys are discovered', () => withKeys(() => {
  const km = new ApiKeyManagerService(prisma);
  assert.deepEqual(km.discoverKeys('gemini').map((k) => k.label), ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'GEMINI_API_KEY_4', 'GEMINI_API_KEY_5']);
}));

test('a spent daily quota benches the key immediately; a one-off error does not', () => withKeys(async () => {
  const km = new ApiKeyManagerService(prisma);
  km.reportFailure('gemini', 'GEMINI_API_KEY', '429 RESOURCE_EXHAUSTED: Quota exceeded for GenerateRequestsPerDayPerProjectPerModel');
  km.reportFailure('gemini', 'GEMINI_API_KEY_2', '503 UNAVAILABLE');
  const picks = new Set();
  for (let i = 0; i < 10; i++) picks.add((await km.getNextKey('gemini')).label);
  assert.equal(picks.has('GEMINI_API_KEY'), false);
  assert.equal(picks.has('GEMINI_API_KEY_2'), true);
}));

test('the same request moves to the next key when one is out of quota', () => withKeys(async () => {
  const km = new ApiKeyManagerService(prisma);
  const used = [];
  const gemini = {
    name: 'gemini', model: 'gemini-test', supportsMultipleKeys: true, isConfigured: () => true,
    complete: async (_m, _o, key) => {
      used.push(key);
      if (used.length < 3) throw new AiProviderRequestError('429 RESOURCE_EXHAUSTED quota exceeded per day', { httpStatus: 429 });
      return { text: 'ok' };
    },
  };
  const groq = { name: 'groq', model: 'g', supportsMultipleKeys: true, isConfigured: () => false, complete: async () => ({ text: 'x' }) };
  const gw = new AiGatewayService(km, groq, gemini);
  const r = await gw.generate({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 10, label: 'test' });
  assert.equal(r.text, 'ok');
  assert.equal(used.length, 3);
  assert.equal(new Set(used).size, 3); // three different keys
}));

test('a revoked key and a rate-limited key are skipped silently; the third key answers', () => withKeys(async () => {
  const km = new ApiKeyManagerService(prisma);
  const used = [];
  const errs = [
    new AiProviderRequestError('API key not valid. Please pass a valid API key. (API_KEY_INVALID)', { httpStatus: 400 }),
    new AiProviderRequestError('Too many requests', { httpStatus: 429 }),
  ];
  const gemini = {
    name: 'gemini', model: 'gemini-test', supportsMultipleKeys: true, isConfigured: () => true,
    complete: async (_m, _o, key) => { used.push(key); const e = errs[used.length - 1]; if (e) throw e; return { text: 'ok' }; },
  };
  const groq = { name: 'groq', model: 'g', supportsMultipleKeys: true, isConfigured: () => false, complete: async () => ({ text: 'x' }) };
  const failures = [];
  const r = await new AiGatewayService(km, groq, gemini).generate({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 10, label: 'test', failures });
  assert.equal(r.text, 'ok');
  assert.equal(new Set(used).size, 3);
  assert.deepEqual(failures, []); // nothing surfaced when a key worked
}));

test('a malformed request is not retried on every key', () => withKeys(async () => {
  const km = new ApiKeyManagerService(prisma);
  let calls = 0;
  const gemini = {
    name: 'gemini', model: 'gemini-test', supportsMultipleKeys: true, isConfigured: () => true,
    complete: async () => { calls++; throw new AiProviderRequestError('Invalid JSON payload received.', { httpStatus: 400 }); },
  };
  const groq = { name: 'groq', model: 'g', supportsMultipleKeys: true, isConfigured: () => false, complete: async () => ({ text: 'x' }) };
  const failures = [];
  const r = await new AiGatewayService(km, groq, gemini).generate({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 10, label: 'test', failures });
  assert.equal(r, null);
  assert.equal(calls, 1);
  assert.ok(failures.length >= 1);
}));
