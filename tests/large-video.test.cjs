// Videos up to 64 MB: small media stays inline, larger videos go through Gemini's Files API.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const { GeminiProvider } = require('../apps/api/src/ai-layer/providers/gemini.provider');
const { MAX_VIDEO_ANALYSIS_BYTES, INLINE_MEDIA_BYTES, assertSupportedVideoSize } = require('../apps/api/src/media/analysis-limits');
const { MediaService } = require('../apps/api/src/media/media.service');

const MB = 1024 * 1024;
const URL_ = 'https://store.public.blob.vercel-storage.com/brand/clip.mp4';
const message = [{ role: 'user', content: [{ type: 'text', text: 'Describe.' }, { type: 'video_url', video_url: { url: URL_, mimeType: 'video/mp4' } }] }];

function withVideo(bytes, fn) {
  const previous = global.fetch;
  global.fetch = async () => new Response(new Uint8Array(bytes));
  return fn().finally(() => { global.fetch = previous; });
}

// Stateful stand-in for Gemini's Files API: a file exists only after upload.
function fakeClient(log, { failFirstGenerate = false, store = new Map() } = {}) {
  let generateCalls = 0;
  return {
    store,
    files: {
      upload: async ({ file, config }) => {
        log.push(['upload', file.size, config.mimeType, config.name]);
        store.set(config.name, { name: config.name, state: 'PROCESSING' });
        return { name: config.name, state: 'PROCESSING' };
      },
      get: async ({ name }) => {
        log.push(['get', name]);
        if (!store.has(name)) { const e = new Error('not found'); e.status = 404; throw e; }
        const f = { name, state: 'ACTIVE', uri: `https://generativelanguage.googleapis.com/v1beta/${name}`, mimeType: 'video/mp4' };
        store.set(name, f);
        return f;
      },
      delete: async ({ name }) => { log.push(['delete', name]); store.delete(name); return {}; },
    },
    models: {
      generateContent: async ({ contents }) => {
        generateCalls++;
        log.push(['generate', contents[0].parts.map((p) => Object.keys(p)[0])]);
        if (failFirstGenerate && generateCalls === 1) { const e = new Error('{"error":{"status":"UNAVAILABLE"}}'); e.status = 503; throw e; }
        return { text: 'A tailor at work.', usageMetadata: { totalTokenCount: 5 } };
      },
    },
  };
}

test('the limit is 64 MB everywhere the server checks it', async () => {
  assert.equal(MAX_VIDEO_ANALYSIS_BYTES, 64_000_000);
  assert.doesNotThrow(() => assertSupportedVideoSize('video/mp4', 30 * MB));
  assert.throws(() => assertSupportedVideoSize('video/mp4', 64_000_001), /64 MB/);
  const policy = await new MediaService({}, {}, {
    getOrganizationIdForBrand: async () => 'org',
    checkStorageUsage: async () => ({ used: 0, limit: 500 * MB }),
  }).getUploadPolicy('brand');
  assert.equal(policy.maximumVideoSizeInBytes, 64_000_000);
});

test('a 30 MB video is uploaded to Gemini once, reused across a retry, then deleted', async () => {
  const provider = new GeminiProvider();
  const log = [];
  provider.client = fakeClient(log, { failFirstGenerate: true });
  const result = await withVideo(30 * MB, () => provider.complete(message, { maxTokens: 450, timeoutMs: 38_000 }));
  assert.equal(result.text, 'A tailor at work.');
  assert.equal(log.filter((l) => l[0] === 'upload').length, 1, 'uploaded once');
  const up = log.find((l) => l[0] === 'upload');
  assert.deepEqual(up.slice(0, 3), ['upload', 30 * MB, 'video/mp4']);
  assert.match(up[3], /^files\/oy-[0-9a-f]{32}$/);
  const generates = log.filter((l) => l[0] === 'generate');
  assert.equal(generates.length, 2, 'the retry reused the uploaded file');
  for (const g of generates) assert.deepEqual(g[1], ['text', 'fileData']);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(log.at(-1), ['delete', up[3]]);
});

test('a small video is still sent inline, with no Files API call', async () => {
  const provider = new GeminiProvider();
  const log = [];
  provider.client = fakeClient(log);
  await withVideo(2 * MB, () => provider.complete(message, { maxTokens: 450, timeoutMs: 28_000 }));
  assert.deepEqual(log.map((l) => l[0]), ['generate']);
  assert.deepEqual(log[0][1], ['text', 'inlineData']);
  assert.ok(INLINE_MEDIA_BYTES === 14 * MB);
});

test('a video Gemini fails to process is reported', async () => {
  const provider = new GeminiProvider();
  const log = [];
  provider.client = fakeClient(log);
  let gets = 0;
  provider.client.files.get = async ({ name }) => { gets++; if (gets === 1) { const e = new Error('nf'); e.status = 404; throw e; } return { name, state: 'FAILED', error: { message: 'corrupt' } }; };
  await assert.rejects(withVideo(20 * MB, () => provider.complete(message, { maxTokens: 450, timeoutMs: 28_000 })), /could not process this video \(corrupt\)/);
  assert.equal(log.filter((l) => l[0] === 'generate').length, 0);
});

test('a video over 64 MB is refused while downloading', async () => {
  const provider = new GeminiProvider();
  provider.client = fakeClient([]);
  await assert.rejects(withVideo(64_000_001, () => provider.complete(message, { maxTokens: 450, timeoutMs: 28_000 })), /64 MB/);
});

test('after a failed attempt the uploaded copy is kept, and the retry reuses it without uploading again', async () => {
  const store = new Map();
  const log1 = [];
  const first = new GeminiProvider();
  first.client = fakeClient(log1, { store });
  first.client.models.generateContent = async () => { const e = new Error('{"error":{"status":"INVALID_ARGUMENT"}}'); e.status = 400; throw e; };
  await assert.rejects(withVideo(40 * MB, () => first.complete(message, { maxTokens: 450, timeoutMs: 38_000 })));
  await new Promise((r) => setImmediate(r));
  assert.equal(log1.filter((l) => l[0] === 'delete').length, 0, 'kept for the retry');
  assert.equal(store.size, 1);

  const log2 = [];
  const retry = new GeminiProvider();
  retry.client = fakeClient(log2, { store });
  const result = await withVideo(40 * MB, () => retry.complete(message, { maxTokens: 450, timeoutMs: 38_000 }));
  assert.equal(result.text, 'A tailor at work.');
  assert.equal(log2.filter((l) => l[0] === 'upload').length, 0, 'no second upload');
  await new Promise((r) => setImmediate(r));
  assert.equal(store.size, 0, 'deleted after success');
});

test('a FAILED leftover copy is replaced by a fresh upload', async () => {
  const store = new Map();
  const log = [];
  const provider = new GeminiProvider();
  provider.client = fakeClient(log, { store });
  const realGet = provider.client.files.get;
  let first = true;
  provider.client.files.get = async (args) => { if (first) { first = false; store.set(args.name, {}); return { name: args.name, state: 'FAILED' }; } return realGet(args); };
  await withVideo(20 * MB, () => provider.complete(message, { maxTokens: 450, timeoutMs: 38_000 }));
  assert.deepEqual(log.filter((l) => ['delete', 'upload'].includes(l[0])).map((l) => l[0]).slice(0, 2), ['delete', 'upload']);
});
