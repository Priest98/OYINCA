const path = require('node:path');
const fs = require('node:fs');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { classifyAiError, sanitizeProviderMessage } = require('../apps/api/src/ai-layer/util/classify-ai-error');
const { AiProviderRequestError } = require('../apps/api/src/ai-layer/interfaces/ai-provider.interface');
const { GeminiProvider } = require('../apps/api/src/ai-layer/providers/gemini.provider');
const { AiGatewayService } = require('../apps/api/src/ai-layer/ai-gateway.service');
const { OyincaBrainService } = require('../apps/api/src/business-brain/oyinca-brain.service');
const { EngineService } = require('../apps/api/src/engine/engine.service');
const { MediaService } = require('../apps/api/src/media/media.service');
const failure = require('../apps/api/src/media/media-failure');

// The exact production error observed on 2026-10-14 for every video upload.
const PROD_503 = '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}';
function sdkError(status, message) {
  const error = new Error(message);
  error.name = 'ApiError';
  error.status = status;
  return error;
}

test('provider errors are classified, and messages are sanitized', () => {
  assert.equal(classifyAiError(new AiProviderRequestError(PROD_503, { httpStatus: 503, code: 'UNAVAILABLE' })).category, 'provider_unavailable');
  assert.equal(classifyAiError(new AiProviderRequestError('API key not valid', { httpStatus: 400 })).category, 'auth');
  assert.equal(classifyAiError(new AiProviderRequestError('denied', { httpStatus: 403 })).category, 'auth');
  assert.equal(classifyAiError(new AiProviderRequestError('You exceeded your current quota, please check your plan and billing', { httpStatus: 429 })).category, 'quota');
  assert.equal(classifyAiError(new AiProviderRequestError('Rate limit reached for requests per minute', { httpStatus: 429 })).category, 'rate_limit');
  assert.equal(classifyAiError(new AiProviderRequestError('models/x is not found for API version v1beta', { httpStatus: 404 })).category, 'unsupported_model');
  assert.equal(classifyAiError(new AiProviderRequestError('Gemini returned an empty response (finishReason: MAX_TOKENS).', { code: 'empty_max_tokens' })).category, 'invalid_output');
  assert.equal(classifyAiError(new Error('AI request timed out after 28000ms')).category, 'timeout');
  assert.equal(classifyAiError(new Error('Video exceeds the current native-analysis limit of 14 MiB.')).category, 'invalid_media');
  const clean = sanitizeProviderMessage('failed key=AIzaSyA1234567890abcdefghijk Bearer sk_live_abc https://blob.example/x.mp4');
  assert.doesNotMatch(clean, /AIza|sk_live|blob\.example/);
});

test('Gemini retries an overloaded model with backoff, then its alternate model', async () => {
  const provider = new GeminiProvider();
  const models = [];
  provider.client = { models: { generateContent: async ({ model }) => {
    models.push(model);
    if (models.length === 1) throw sdkError(503, PROD_503);
    return { text: 'A tailor finishing a garment.', usageMetadata: { totalTokenCount: 12 } };
  } } };
  const result = await provider.complete([{ role: 'user', content: 'Describe.' }], { maxTokens: 450, timeoutMs: 20_000 });
  assert.deepEqual(models, ['gemini-flash-latest', 'gemini-flash-lite-latest']);
  assert.equal(result.model, 'gemini-flash-lite-latest');
  assert.equal(result.text, 'A tailor finishing a garment.');
});

test('Gemini makes at most three calls and never retries credential errors', async () => {
  const provider = new GeminiProvider();
  let calls = 0;
  provider.client = { models: { generateContent: async () => { calls++; throw sdkError(503, PROD_503); } } };
  await assert.rejects(provider.complete([{ role: 'user', content: 'x' }], { maxTokens: 10, timeoutMs: 20_000 }), (e) => e.details.httpStatus === 503);
  assert.equal(calls, 3);

  calls = 0;
  provider.client = { models: { generateContent: async () => { calls++; throw sdkError(400, 'API key not valid. Please pass a valid API key.'); } } };
  await assert.rejects(provider.complete([{ role: 'user', content: 'x' }], { maxTokens: 10, timeoutMs: 20_000 }));
  assert.equal(calls, 1, 'permanent errors are not retried');

  calls = 0;
  provider.client = { models: { generateContent: async () => { calls++; throw sdkError(429, 'You exceeded your current quota, please check your plan and billing details.'); } } };
  await assert.rejects(provider.complete([{ role: 'user', content: 'x' }], { maxTokens: 10, timeoutMs: 20_000 }));
  assert.equal(calls, 1, 'quota exhaustion is not retried');
});

test('an unavailable model is skipped for the alternate, and empty output is explicit', async () => {
  const provider = new GeminiProvider();
  const models = [];
  provider.client = { models: { generateContent: async ({ model }) => {
    models.push(model);
    if (model === 'gemini-flash-latest') throw sdkError(404, 'models/gemini-flash-latest is not found for API version v1beta');
    return { text: 'ok' };
  } } };
  assert.equal((await provider.complete([{ role: 'user', content: 'x' }], { maxTokens: 10, timeoutMs: 20_000 })).model, 'gemini-flash-lite-latest');
  assert.deepEqual(models, ['gemini-flash-latest', 'gemini-flash-lite-latest']);

  provider.client = { models: { generateContent: async () => ({ text: '', candidates: [{ finishReason: 'SAFETY' }] }) } };
  await assert.rejects(provider.complete([{ role: 'user', content: 'x' }], { maxTokens: 10, timeoutMs: 20_000 }), /finishReason: SAFETY/);
});

test('the gateway reports classified failures instead of discarding them', async () => {
  const keyManager = { getNextKey: async () => null, reportSuccess() {}, reportFailure() {} };
  const groq = { name: 'groq', model: 'g', supportsMultipleKeys: true, isConfigured: () => true, complete: async () => { throw new Error('groq must not receive video'); } };
  const gemini = { name: 'gemini', model: 'gemini-flash-latest', supportsMultipleKeys: false, isConfigured: () => true,
    complete: async () => { throw new AiProviderRequestError(PROD_503, { httpStatus: 503, code: 'UNAVAILABLE' }); } };
  const gateway = new AiGatewayService(keyManager, groq, gemini);
  gateway.logger = { log() {}, warn() {} };
  const failures = [];
  const result = await gateway.generate({ label: 'media-analysis:a', maxTokens: 10, failures,
    messages: [{ role: 'user', content: [{ type: 'video_url', video_url: { url: 'https://x.public.blob.vercel-storage.com/v.mp4', mimeType: 'video/mp4' } }] }] });
  assert.equal(result, null);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].provider, 'gemini');
  assert.equal(failures[0].category, 'provider_unavailable');
  assert.equal(failures[0].httpStatus, 503);
});

function brainWith(asset, generate) {
  const updates = [];
  const brain = Object.create(OyincaBrainService.prototype);
  brain.tenant = async () => ({ organizationId: 'org' });
  brain.prisma = { mediaAsset: { findFirst: async ({ where }) => (where.brandId === asset.brandId && where.id === asset.id ? asset : null), update: async (a) => { updates.push(a); return a; } } };
  brain.gateway = { generate };
  return { brain, updates };
}

test('a provider outage becomes a retryable, diagnosable analysis error; the media is untouched', async () => {
  const asset = { id: 'v1', brandId: 'b1', blobUrl: 'https://x.public.blob.vercel-storage.com/v.mp4', mimeType: 'video/mp4', sizeBytes: 4_000_000, visionTopic: null };
  const { brain, updates } = brainWith(asset, async (req) => {
    req.failures.push({ provider: 'gemini', model: 'gemini-flash-latest', category: 'provider_unavailable', httpStatus: 503, code: 'UNAVAILABLE', message: 'high demand' });
    return null;
  });
  await assert.rejects(brain.analyzeVideo('b1', 'v1'), (e) => {
    assert.equal(e.name, 'MediaAnalysisError');
    assert.equal(e.category, 'provider_unavailable');
    assert.equal(e.autoRetry, true);
    assert.equal(e.reference, 'gemini/gemini-flash-latest 503 UNAVAILABLE');
    assert.equal(e.getStatus(), 503);
    return true;
  });
  assert.equal(updates.length, 0, 'no fabricated analysis is stored');
});

test('retrying reuses a stored analysis instead of calling the AI again', async () => {
  const asset = { id: 'v1', brandId: 'b1', blobUrl: 'https://x.public.blob.vercel-storage.com/v.mp4', mimeType: 'video/mp4', sizeBytes: 1, visionTopic: 'A tailor at work' };
  let calls = 0;
  const { brain } = brainWith(asset, async () => { calls++; return null; });
  assert.equal(await brain.analyzeVideo('b1', 'v1'), 'A tailor at work');
  assert.equal(calls, 0);
  await assert.rejects(brain.analyzeVideo('other-brand', 'v1'), /not found/);
});

test('failed attempts back off for transient causes and stop for permanent ones', async () => {
  const now = Date.now();
  const transient = new failure.MediaAnalysisError('provider_unavailable', [{ provider: 'gemini', model: 'gemini-flash-latest', category: 'provider_unavailable', httpStatus: 503, code: 'UNAVAILABLE', message: '' }]);
  assert.ok(failure.nextAutomaticAttempt(transient, 1, now).getTime() - now === 2 * 60_000);
  assert.ok(failure.nextAutomaticAttempt(transient, 2, now).getTime() - now === 10 * 60_000);
  assert.equal(failure.nextAutomaticAttempt(transient, 3, now), null);
  for (const category of ['auth', 'quota', 'unsupported_model', 'invalid_media', 'not_configured']) {
    assert.equal(failure.nextAutomaticAttempt(new failure.MediaAnalysisError(category), 1, now), null, category);
  }
  const stored = failure.storedFailureMessage(transient);
  assert.match(stored, /busy right now/);
  assert.match(stored, /ref: gemini\/gemini-flash-latest 503 UNAVAILABLE/);
  assert.doesNotMatch(stored, /Video understanding is temporarily unavailable/);
});

test('failMediaAttempt records the cause and always releases the AI reservation', async () => {
  const writes = [];
  const released = [];
  const engine = Object.create(EngineService.prototype);
  engine.logger = { warn() {}, log() {}, error() {} };
  engine.prisma = { mediaAsset: { updateMany: async (args) => { writes.push(args); return { count: 1 }; } } };
  engine.entitlementsService = { releaseMediaAiGeneration: async (id, attempt) => released.push([id, attempt]) };
  await engine.failMediaAttempt('v1', 1, new failure.MediaAnalysisError('auth', [{ provider: 'gemini', category: 'auth', httpStatus: 403, message: '' }]));
  assert.equal(writes[0].where.processingAttempts, 1, 'a late failure cannot overwrite a newer attempt');
  assert.equal(writes[0].data.status, 'FAILED');
  assert.equal(writes[0].data.processingNextAttemptAt, null);
  assert.match(writes[0].data.lastErrorMessage, /can’t write captions right now/);
  assert.deepEqual(released, [['v1', 1]]);

  engine.prisma = { mediaAsset: { updateMany: async () => { throw new Error('db down'); } } };
  await assert.rejects(engine.failMediaAttempt('v2', 2, new Error('x')));
  assert.deepEqual(released[1], ['v2', 2], 'reservation released even when the status write fails');
});

function mediaServiceFor(asset, engine) {
  const writes = [];
  const prisma = { mediaAsset: {
    findFirst: async ({ where }) => (where.brandId === asset.brandId && where.id === asset.id ? asset : null),
    updateMany: async (args) => { writes.push(args); return { count: 1 }; },
  } };
  const service = new MediaService(prisma, {}, { releaseMediaAiGeneration: async () => {} }, engine);
  service.logger = { warn() {}, log() {} };
  return { service, writes };
}

async function withoutQueue(run) {
  const saved = { QSTASH_TOKEN: process.env.QSTASH_TOKEN, CRON_SECRET: process.env.CRON_SECRET };
  delete process.env.QSTASH_TOKEN; delete process.env.CRON_SECRET;
  try { return await run(); } finally { Object.assign(process.env, saved); for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; }
}

test('automatic retries run only when due, never reset the attempt limit, and work without the queue', async () => {
  await withoutQueue(async () => {
    const ran = [];
    const engine = { handleMediaUploaded: async ({ mediaAssetId }) => ran.push(mediaAssetId) };
    const base = { brandId: 'b1', linkedPostId: null, processingIntent: 'SINGLE', mimeType: 'video/mp4', sizeBytes: 1, createdAt: new Date(Date.now() - 600_000) };

    let ctx = mediaServiceFor({ ...base, id: 'due', status: 'FAILED', processingAttempts: 1, processingNextAttemptAt: new Date(Date.now() - 1000) }, engine);
    await ctx.service.triggerProcessing('b1', 'due', { automatic: true });
    assert.deepEqual(ran, ['due'], 'due retry runs inline when the queue is down');
    assert.equal(ctx.writes.length, 0, 'automatic retry does not reset attempts');

    for (const asset of [
      { ...base, id: 'later', status: 'FAILED', processingAttempts: 1, processingNextAttemptAt: new Date(Date.now() + 60_000) },
      { ...base, id: 'exhausted', status: 'FAILED', processingAttempts: 3, processingNextAttemptAt: new Date(Date.now() - 1000) },
      { ...base, id: 'permanent', status: 'FAILED', processingAttempts: 1, processingNextAttemptAt: null },
      { ...base, id: 'linked', status: 'FAILED', processingAttempts: 1, linkedPostId: 'p1', processingNextAttemptAt: new Date(Date.now() - 1000) },
      { ...base, id: 'fresh', status: 'PENDING', processingAttempts: 0, processingNextAttemptAt: null, createdAt: new Date() },
      { ...base, id: 'staged', status: 'PENDING', processingIntent: 'STAGED', processingAttempts: 0, processingNextAttemptAt: null },
    ]) {
      ctx = mediaServiceFor(asset, engine);
      await ctx.service.triggerProcessing('b1', asset.id, { automatic: true });
    }
    assert.deepEqual(ran, ['due'], 'not-due, exhausted, permanent, linked, fresh and carousel-staged assets are left alone');

    ctx = mediaServiceFor({ ...base, id: 'stalled', status: 'PENDING', processingAttempts: 0, processingNextAttemptAt: null }, engine);
    await ctx.service.triggerProcessing('b1', 'stalled', { automatic: true });
    assert.deepEqual(ran, ['due', 'stalled'], 'an upload whose processing never started is started');
  });
});

test('explicit retry stays tenant-scoped and reuses the uploaded media', async () => {
  await withoutQueue(async () => {
    const ran = [];
    const asset = { id: 'v1', brandId: 'b1', linkedPostId: null, status: 'FAILED', mimeType: 'video/mp4', sizeBytes: 1, aiReservationOrgId: null, processingAttempts: 2 };
    const { service, writes } = mediaServiceFor(asset, { handleMediaUploaded: async ({ mediaAssetId }) => ran.push(mediaAssetId) });
    await assert.rejects(service.triggerProcessing('another-brand', 'v1'), /not found/);
    await service.triggerProcessing('b1', 'v1');
    assert.equal(writes[0].where.brandId, 'b1');
    assert.deepEqual(writes[0].where.status, { in: ['PENDING', 'FAILED'] });
    assert.equal(writes[0].data.processingAttempts, 0);
    assert.equal('blobUrl' in writes[0].data, false, 'the original upload is reused');
    assert.deepEqual(ran, ['v1']);
  });
});

test('retrying cannot publish or bypass approval', () => {
  const media = read('apps/api/src/media/media.service.ts');
  const resume = media.slice(media.indexOf('private async resumeScheduledAttempt'), media.indexOf('Found via production data'));
  assert.doesNotMatch(resume, /publish|approve/i);
  // The engine's single creation path still decides NEEDS_APPROVAL vs AUTO.
  assert.match(read('apps/api/src/engine/engine.service.ts'), /const postStatus = willAutoPublish \? PostStatus\.SCHEDULED : PostStatus\.NEEDS_APPROVAL;/);
});

test('upload UI states match the backend and the pipeline limits', () => {
  const dropzone = read('apps/web/src/components/media/UploadDropzone.tsx');
  assert.doesNotMatch(dropzone, /Media uploaded\. Caption generation failed\." : item\.error/, 'the server reason is shown');
  assert.match(dropzone, /Uploaded safely\. \$\{item\.error/);
  assert.match(dropzone, /\?mode=auto/);
  assert.match(dropzone, /Next automatic try at/);
  assert.match(dropzone, /disabled=\{item\.retrying\}/);
  assert.doesNotMatch(dropzone, /\.mkv|x-matroska|MKV/);
  assert.match(read('apps/web/src/lib/upload-file.ts'), /MAX_VIDEO_SIZE_BYTES = 64_000_000/);
  assert.match(dropzone, /from "@\/lib\/upload-file"/);
  for (const file of ['apps/web/src/app/api/media-upload-token/route.ts', 'apps/api/src/media/media.service.ts', 'apps/api/src/media/media.controller.ts']) {
    assert.doesNotMatch(read(file), /x-matroska/, file);
  }
  const library = read('apps/web/src/app/dashboard/media/page.tsx');
  assert.match(library, /Waiting to start/);
  assert.match(library, /Retrying soon/);
  assert.match(library, /process\?mode=auto/);
  assert.match(library, /\.slice\(0, 2\)/, 'library resumes at most two per load');
});
