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

function fakeClient(log, { failFirstGenerate = false } = {}) {
  let generateCalls = 0;
  return {
    files: {
      upload: async ({ file, config }) => { log.push(['upload', file.size, config.mimeType]); return { name: 'files/abc', state: 'PROCESSING' }; },
      get: async ({ name }) => { log.push(['get', name]); return { name, state: 'ACTIVE', uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc', mimeType: 'video/mp4' }; },
      delete: async ({ name }) => { log.push(['delete', name]); return {}; },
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
  assert.equal(MAX_VIDEO_ANALYSIS_BYTES, 64 * MB);
  assert.doesNotThrow(() => assertSupportedVideoSize('video/mp4', 30 * MB));
  assert.throws(() => assertSupportedVideoSize('video/mp4', 64 * MB + 1), /64 MB/);
  const policy = await new MediaService({}, {}, {
    getOrganizationIdForBrand: async () => 'org',
    checkStorageUsage: async () => ({ used: 0, limit: 500 * MB }),
  }).getUploadPolicy('brand');
  assert.equal(policy.maximumVideoSizeInBytes, 64 * MB);
});

test('a 30 MB video is uploaded to Gemini once, reused across a retry, then deleted', async () => {
  const provider = new GeminiProvider();
  const log = [];
  provider.client = fakeClient(log, { failFirstGenerate: true });
  const result = await withVideo(30 * MB, () => provider.complete(message, { maxTokens: 450, timeoutMs: 38_000 }));
  assert.equal(result.text, 'A tailor at work.');
  assert.equal(log.filter((l) => l[0] === 'upload').length, 1, 'uploaded once');
  assert.deepEqual(log.find((l) => l[0] === 'upload'), ['upload', 30 * MB, 'video/mp4']);
  const generates = log.filter((l) => l[0] === 'generate');
  assert.equal(generates.length, 2, 'the retry reused the uploaded file');
  for (const g of generates) assert.deepEqual(g[1], ['text', 'fileData']);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(log.at(-1), ['delete', 'files/abc']);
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

test('a video Gemini fails to process is reported, and the upload is still cleaned up', async () => {
  const provider = new GeminiProvider();
  const log = [];
  provider.client = fakeClient(log);
  provider.client.files.get = async ({ name }) => { log.push(['get', name]); return { name, state: 'FAILED', error: { message: 'corrupt' } }; };
  await assert.rejects(withVideo(20 * MB, () => provider.complete(message, { maxTokens: 450, timeoutMs: 28_000 })), /could not process this video \(corrupt\)/);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(log.at(-1), ['delete', 'files/abc']);
  assert.equal(log.filter((l) => l[0] === 'generate').length, 0);
});

test('a video over 64 MB is refused while downloading', async () => {
  const provider = new GeminiProvider();
  provider.client = fakeClient([]);
  await assert.rejects(withVideo(65 * MB, () => provider.complete(message, { maxTokens: 450, timeoutMs: 28_000 })), /64 MB/);
});
