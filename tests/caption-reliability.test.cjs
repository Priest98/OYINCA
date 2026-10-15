const path = require('node:path');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { GeminiProvider } = require('../apps/api/src/ai-layer/providers/gemini.provider');
const { OyincaBrainService } = require('../apps/api/src/business-brain/oyinca-brain.service');
const { extractJsonObject, normalizeConfidence } = require('../apps/api/src/business-brain/brain-policy');

function timeoutError() {
  const error = new Error('Request timed out');
  error.name = 'AbortError';
  return error;
}

test('a hung Gemini call leaves time for the alternate model (production 15 Oct)', async () => {
  const provider = new GeminiProvider();
  const calls = [];
  provider.client = { models: { generateContent: async ({ model, config }) => {
    calls.push({ model, timeout: config.httpOptions.timeout });
    if (model === 'gemini-flash-latest') throw timeoutError();
    return { text: 'A branded title card.', usageMetadata: { totalTokenCount: 9 } };
  } } };
  const result = await provider.complete([{ role: 'user', content: 'Describe.' }], { maxTokens: 450, timeoutMs: 28_000 });
  assert.deepEqual(calls.map((c) => c.model), ['gemini-flash-latest', 'gemini-flash-lite-latest']);
  assert.ok(calls[0].timeout <= Math.ceil(28_000 * 0.55), `first attempt capped (got ${calls[0].timeout}ms)`);
  assert.ok(calls[0].timeout >= 12_000, 'but never below the floor a normal video analysis needs');
  assert.equal(result.model, 'gemini-flash-lite-latest');
});

test('the last possible attempt may use the whole remaining budget', async () => {
  const provider = new GeminiProvider();
  const timeouts = [];
  provider.client = { models: { generateContent: async ({ config }) => { timeouts.push(config.httpOptions.timeout); throw timeoutError(); } } };
  await assert.rejects(provider.complete([{ role: 'user', content: 'x' }], { maxTokens: 10, timeoutMs: 60_000 }));
  assert.ok(timeouts.length >= 2 && timeouts.length <= 3, 'still bounded to three calls');
  assert.ok(timeouts[0] < 60_000);
});

test('caption JSON is recovered from think blocks, prose and fences', () => {
  const object = '{"caption":"Meet Oyinca.","hashtags":["#Oyinca","AI"],"confidence":0.8}';
  assert.equal(extractJsonObject(`<think>plan the post</think>\n${object}`), object);
  assert.equal(extractJsonObject(`Here is the post:\n\`\`\`json\n${object}\n\`\`\``), object);
  assert.equal(extractJsonObject('no json here'), null);
  assert.equal(normalizeConfidence(0.82), 0.82);
  assert.equal(normalizeConfidence('0.82'), 0.82);
  assert.equal(normalizeConfidence(82), null, 'a bare number above 1 is ambiguous');
  assert.equal(normalizeConfidence('82'), null);
  assert.equal(normalizeConfidence('82%'), 0.82);
  assert.equal(normalizeConfidence(undefined), 0.5, 'missing confidence stays conservative');
  assert.equal(normalizeConfidence(-1), null);
  assert.equal(normalizeConfidence(250), null);
  assert.equal(normalizeConfidence('high'), null);

  const parse = (raw) => OyincaBrainService.prototype.parseDecision.call({}, raw);
  const parsed = parse('<think>…</think> Sure! {"caption":"Meet Oyinca. #Oyinca","hashtags":"#Oyinca #AI","confidence":"85%"}');
  assert.equal(parsed.caption, 'Meet Oyinca.', 'hashtags stay out of the caption');
  assert.deepEqual(parsed.hashtags, ['#Oyinca', '#AI']);
  assert.equal(parsed.confidence, 0.85);
  assert.equal(parse('{"caption":"","hashtags":["#a"],"confidence":0.9}'), null, 'an empty caption is still rejected');
  assert.equal(parse('{"caption":"ok","hashtags":[],"confidence":0.9}'), null, 'no hashtags is still rejected');
});

function brainWith(replies) {
  const brain = Object.create(OyincaBrainService.prototype);
  let calls = 0;
  brain.tenant = async () => ({ organizationId: 'org' });
  brain.getRelevantContext = async () => ({ identity: [], learnedInsights: [] });
  brain.evaluate = async () => ({ reasonCodes: [], action: 'REQUIRE_APPROVAL', overallConfidence: 0.5 });
  brain.recordEventInBackground = () => {};
  brain.prisma = { brainDecision: { create: async ({ data }) => ({ id: 'd1', ...data }) } };
  brain.gateway = { generate: async (req) => {
    const reply = replies[calls++];
    if (reply === undefined || reply === null) return null;
    return req.validate(reply) ? { text: reply, provider: 'groq', model: 'm' } : null;
  } };
  return { brain, calls: () => calls };
}

test('decide retries once when the first reply is unusable, then succeeds', async () => {
  const { brain, calls } = brainWith(['not json at all', '{"caption":"Meet Oyinca.","hashtags":["#Oyinca"],"confidence":0.7}']);
  const decision = await brain.decide('b1', { objective: 'Prepare one TIKTOK post about Oyinca.' });
  assert.equal(calls(), 2);
  assert.equal(decision.caption, 'Meet Oyinca.');
});

test('decide makes at most two gateway calls and still fails safely', async () => {
  const { brain, calls } = brainWith([null, null, '{"caption":"never reached","hashtags":["#x"],"confidence":0.9}']);
  const decision = await brain.decide('b1', { objective: 'x' });
  assert.equal(calls(), 2, 'bounded spend');
  assert.equal(decision.caption, '', 'falls back to the safe empty decision; the engine reports it');
});

test('a cancelled request is not retried', async () => {
  const { brain, calls } = brainWith([null, '{"caption":"x","hashtags":["#x"],"confidence":0.9}']);
  const controller = new AbortController();
  controller.abort();
  const decision = await brain.decide('b1', { objective: 'x', signal: controller.signal });
  assert.equal(calls(), 1);
  assert.equal(decision.caption, '');
});
