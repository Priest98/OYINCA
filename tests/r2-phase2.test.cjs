// Phase 2 of the R2 migration: signed multipart uploads, files served through
// Oyinca's own domain, per-brand opt-in. Offline: S3 calls are stubbed.
const path = require('node:path');
const fs = require('node:fs');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.APP_URL = 'https://oyinca.com';
process.env.R2_BUCKET = 'oyincamedia';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { S3Client } = require('@aws-sdk/client-s3');

const api = (p) => path.join(__dirname, '../apps/api/src', p);
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const urls = require(api('storage/r2-urls'));
const { R2StorageProvider, R2_PART_BYTES } = require(api('storage/r2-provider'));
const { StorageService } = require(api('storage/storage.service'));
const { MediaR2UploadService } = require(api('media/media-r2-upload.service'));
const { MediaR2FileController } = require(api('media/media-r2-file.controller'));

function stubClient(handler) {
  const client = new S3Client({ region: 'auto', endpoint: 'https://acct.r2.cloudflarestorage.com', credentials: { accessKeyId: 'AKIDTEST', secretAccessKey: 'secrettest' } });
  const sent = [];
  client.send = async (cmd) => { sent.push(cmd); return handler(cmd); };
  return { client, sent };
}

test('R2 file URLs are same-origin, key-safe, and round-trip', () => {
  const url = urls.r2FileUrl('brand1/123-abc-a.png');
  assert.equal(url, 'https://oyinca.com/api/media/r2/brand1/123-abc-a.png');
  assert.equal(urls.r2KeyFromUrl(url), 'brand1/123-abc-a.png');
  for (const bad of [
    'https://evil.example.com/api/media/r2/brand1/a.png',
    'https://oyinca.com/api/media/r2/brand1/../a.png',
    'https://oyinca.com/api/media/r2/brand1/a/b.png',
    'https://oyinca.com/api/media/r2/brand1/a.png?x=1',
    'https://oyinca.com/api/media/proxy/brand1/a.png',
    'https://u:p@oyinca.com/api/media/r2/brand1/a.png',
    'nope',
  ]) assert.equal(urls.r2KeyFromUrl(bad), null, bad);
});

test('R2 provider writes unique brand-prefixed keys and serves them via our domain', async () => {
  const { client, sent } = stubClient(() => ({}));
  const p = new R2StorageProvider(client);
  const out = await p.put('brand1/1700-my file.png', Buffer.from('x'), 'image/png');
  assert.match(out.key, /^brand1\/\d+-[0-9a-f]{12}-/);
  assert.equal(out.url, urls.r2FileUrl(out.key));
  assert.equal(sent[0].input.Bucket, 'oyincamedia');
  assert.equal(sent[0].input.ContentType, 'image/png');
  await assert.rejects(() => p.put('a/b', 'x', 'text/plain', { exact: true }), /exact-path/);
  assert.equal(p.owns(out.url), true);
  assert.equal(p.owns('https://x.public.blob.vercel-storage.com/a'), false);
});

test('R2 head reads the stored object and delete targets the key', async () => {
  const { client, sent } = stubClient((cmd) => (cmd.constructor.name === 'HeadObjectCommand' ? { ContentLength: 42, ContentType: 'video/mp4' } : {}));
  const p = new R2StorageProvider(client);
  const url = urls.r2FileUrl('brand1/9-aa-v.mp4');
  assert.deepEqual(await p.head(url), { url, pathname: 'brand1/9-aa-v.mp4', size: 42, contentType: 'video/mp4' });
  await p.delete(url);
  assert.equal(sent.at(-1).input.Key, 'brand1/9-aa-v.mp4');
  await assert.rejects(() => p.delete('https://oyinca.com/other'), /Not an R2/);
});

test('multipart: parts are signed offline, completed in order, and unsafe keys refused', async () => {
  const { client, sent } = stubClient((cmd) => (cmd.constructor.name === 'CreateMultipartUploadCommand' ? { UploadId: 'UP1' } : {}));
  const p = new R2StorageProvider(client);
  const key = p.newUploadKey('brand1', 'clip.mp4');
  assert.equal(await p.createMultipart(key, 'video/mp4'), 'UP1');
  const signed = await p.presignPart(key, 'UP1', 2);
  assert.match(signed, /^https:\/\/oyincamedia\.acct\.r2\.cloudflarestorage\.com\/|^https:\/\/acct\.r2\.cloudflarestorage\.com\/oyincamedia\//);
  assert.match(signed, /partNumber=2/);
  assert.match(signed, /uploadId=UP1/);
  assert.match(signed, /X-Amz-Expires=3600/);
  // A browser PUT cannot supply a checksum the signature expects.
  assert.doesNotMatch(signed, /x-amz-checksum|x-amz-sdk-checksum-algorithm/i);
  await p.completeMultipart(key, 'UP1', [{ partNumber: 2, etag: '"b"' }, { partNumber: 1, etag: '"a"' }]);
  assert.deepEqual(sent.at(-1).input.MultipartUpload.Parts.map((x) => x.PartNumber), [1, 2]);
  await assert.rejects(() => p.createMultipart('../x', 'video/mp4'), /Unsafe/);
  await assert.rejects(() => p.presignPart('brand1/a/b', 'UP1', 1), /Unsafe/);
});

test('StorageService routes by URL and R2 is opt-in per brand', async () => {
  const svc = new StorageService();
  const r2Url = urls.r2FileUrl('brand1/9-aa-v.mp4');
  assert.equal(svc.owns(r2Url), true);
  assert.equal(svc.owns('https://nngbo9dlq90oakni.public.blob.vercel-storage.com/b/a.png'), true);
  assert.equal(svc.owns('https://example.com/a.png'), false);

  const old = { ...process.env };
  process.env.R2_ENDPOINT = 'https://acct.r2.cloudflarestorage.com';
  process.env.R2_ACCESS_KEY_ID = 'k'; process.env.R2_SECRET_ACCESS_KEY = 's';
  delete process.env.R2_ENABLED_BRANDS;
  assert.equal(svc.r2EnabledFor('brand1'), false, 'off by default');
  process.env.R2_ENABLED_BRANDS = 'brand2, brand1';
  assert.equal(svc.r2EnabledFor('brand1'), true);
  assert.equal(svc.r2EnabledFor('brand3'), false);
  process.env.R2_ENABLED_BRANDS = '*';
  assert.equal(svc.r2EnabledFor('anyone'), true);
  delete process.env.R2_ACCESS_KEY_ID;
  assert.equal(svc.r2EnabledFor('anyone'), false, 'needs credentials');
  Object.assign(process.env, old);
  for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENABLED_BRANDS']) if (!(k in old)) delete process.env[k];
});

function uploadService({ enabled = true, policy = { maximumSizeInBytes: 500 * 1048576, maximumVideoSizeInBytes: 64_000_000 } } = {}) {
  const calls = [];
  const r2 = {
    newUploadKey: (b, f) => `${b}/1-aa-${f}`,
    createMultipart: async (...a) => { calls.push(['create', ...a]); return 'UP'; },
    presignPart: async (k, u, n) => `https://signed/${k}?part=${n}`,
    completeMultipart: async (...a) => { calls.push(['complete', ...a]); },
    abortMultipart: async (...a) => { calls.push(['abort', ...a]); },
  };
  const storage = { r2, r2EnabledFor: () => enabled };
  return { svc: new MediaR2UploadService(storage, { getUploadPolicy: async () => policy }), calls };
}

test('start refuses when disabled, wrong type, or over the plan cap; otherwise returns signed parts', async () => {
  await assert.rejects(() => uploadService({ enabled: false }).svc.start('b1', { filename: 'a.mp4', mimeType: 'video/mp4', size: 10 }), /not available/);
  await assert.rejects(() => uploadService().svc.start('b1', { filename: 'a.exe', mimeType: 'application/x-msdownload', size: 10 }), /Unsupported file type/);
  await assert.rejects(() => uploadService().svc.start('b1', { filename: 'a.mp4', mimeType: 'video/mp4', size: 65_000_000 }), /larger than the 64 MB/);
  const { svc, calls } = uploadService();
  const res = await svc.start('b1', { filename: 'a.mp4', mimeType: 'video/mp4', size: 40 * 1048576 });
  assert.equal(res.partSize, R2_PART_BYTES);
  assert.equal(res.partCount, 3);
  assert.equal(res.urls.length, 3);
  assert.equal(res.key, 'b1/1-aa-a.mp4');
  assert.deepEqual(calls[0], ['create', 'b1/1-aa-a.mp4', 'video/mp4']);
  // An image may be larger than the video cap, up to the plan limit.
  const img = await svc.start('b1', { filename: 'a.png', mimeType: 'image/png', size: 70 * 1048576 });
  assert.equal(img.partCount, 5);
});

test('sign, complete and abort only work on the brand\'s own keys', async () => {
  const { svc, calls } = uploadService();
  await assert.rejects(() => svc.sign('b1', { key: 'b2/1-aa-a.mp4', uploadId: 'UP', partNumbers: [1] }), /does not belong/);
  await assert.rejects(() => svc.complete('b1', { key: 'b2/1-aa-a.mp4', uploadId: 'UP', parts: [{ partNumber: 1, etag: 'e' }] }), /does not belong/);
  await assert.rejects(() => svc.abort('b1', { key: '../x', uploadId: 'UP' }), /does not belong/);
  assert.deepEqual((await svc.sign('b1', { key: 'b1/1-aa-a.mp4', uploadId: 'UP', partNumbers: [2, 3] })).urls.length, 2);
  const done = await svc.complete('b1', { key: 'b1/1-aa-a.mp4', uploadId: 'UP', parts: [{ partNumber: 1, etag: 'e' }] });
  assert.equal(done.url, urls.r2FileUrl('b1/1-aa-a.mp4'));
  assert.equal(calls.at(-1)[0], 'complete');
  await svc.abort('b1', { key: 'b1/1-aa-a.mp4', uploadId: 'UP' });
  assert.equal(calls.at(-1)[0], 'abort');
  await assert.rejects(() => uploadService({ enabled: false }).svc.sign('b1', { key: 'b1/1-aa-a.mp4', uploadId: 'UP', partNumbers: [1] }), /not available/);
});

function fakeRes() {
  const r = { headers: {}, code: 0, chunks: [], on() { return r; }, destroy() {}, status(c) { r.code = c; return r; }, setHeader(k, v) { r.headers[k] = v; }, write(c) { r.chunks.push(c); return true; }, end() {}, once() { return r; }, emit() {} };
  return r;
}

test('file route serves allowed types with Range, and 404s everything else', async () => {
  let lastRange;
  const body = () => Readable.from([Buffer.from('abc')]);
  const mk = (obj) => new MediaR2FileController({ r2: { isConfigured: () => true, getStream: async (key, range) => { lastRange = range; return obj(key); } } });
  const req = (url, range) => ({ originalUrl: url, headers: range ? { range } : {} });

  const ok = mk(() => ({ status: 206, body: body(), contentType: 'video/mp4', contentLength: 3, contentRange: 'bytes 0-2/10' }));
  const res = fakeRes();
  await ok.serve(req('/api/media/r2/brand1/1-aa-v.mp4', 'bytes=0-2'), res);
  assert.equal(lastRange, 'bytes=0-2');
  assert.equal(res.code, 206);
  assert.equal(res.headers['Content-Range'], 'bytes 0-2/10');
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(res.headers['Accept-Ranges'], 'bytes');

  await ok.serve(req('/api/media/r2/brand1/1-aa-v.mp4', 'bytes=0-2,5-9'), fakeRes());
  assert.equal(lastRange, undefined, 'multi-range requests are ignored');

  await assert.rejects(() => ok.serve(req('/api/media/r2/brand1/../x.mp4'), fakeRes()), /Not Found/);
  await assert.rejects(() => ok.serve(req('/api/media/r2/a/b/c.mp4'), fakeRes()), /Not Found/);
  await assert.rejects(() => mk(() => ({ status: 200, body: body(), contentType: 'text/html', contentLength: 3 })).serve(req('/api/media/r2/brand1/x.html'), fakeRes()), /Not Found/);
  await assert.rejects(() => mk(() => ({ status: 200, body: body(), contentType: 'image/svg+xml' })).serve(req('/api/media/r2/brand1/x.svg'), fakeRes()), /Not Found/);
  await assert.rejects(() => mk(() => null).serve(req('/api/media/r2/brand1/gone.png'), fakeRes()), /Not Found/);
});

test('browser video playback is redirected to a signed R2 link; other callers still stream from our domain', async () => {
  let signedKey = null;
  let streamed = 0;
  const r2 = { isConfigured: () => true, presignGet: async (key) => { signedKey = key; return 'https://acct.r2.cloudflarestorage.com/oyincamedia/' + key + '?X-Amz-Signature=abc'; }, getStream: async () => { streamed++; return { status: 200, body: Readable.from([Buffer.from('abc')]), contentType: 'video/mp4', contentLength: 3 }; } };
  const c = new MediaR2FileController({ r2 });
  const redirects = [];
  const res = fakeRes(); res.redirect = (code, url) => redirects.push([code, url]);
  await c.serve({ originalUrl: '/api/media/r2/brand1/1-aa-v.mp4', headers: { 'sec-fetch-dest': 'video' } }, res);
  assert.equal(redirects.length, 1);
  assert.equal(redirects[0][0], 302);
  assert.match(redirects[0][1], /X-Amz-Signature/);
  assert.equal(signedKey, 'brand1/1-aa-v.mp4');
  assert.equal(streamed, 0, 'no video bytes pass through our server');

  // TikTok / AI fetchers send no Sec-Fetch-Dest: they are streamed as before.
  await c.serve({ originalUrl: '/api/media/r2/brand1/1-aa-v.mp4', headers: {} }, fakeRes());
  assert.equal(streamed, 1);
  // Images are never redirected, even if a header says video.
  const img = fakeRes(); img.redirect = () => { throw new Error('should not redirect'); };
  await c.serve({ originalUrl: '/api/media/r2/brand1/1-aa-p.png', headers: { 'sec-fetch-dest': 'video' } }, img);
  assert.equal(streamed, 2);
});

test('server-side reads of our own R2 file URLs go straight to the bucket, everything else is untouched', async () => {
  const { directReadUrl } = require(api('storage/r2-provider'));
  const saved = { ...process.env };
  Object.assign(process.env, { R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com', R2_ACCESS_KEY_ID: 'AKIDTEST', R2_SECRET_ACCESS_KEY: 'secrettest', R2_BUCKET: 'oyincamedia' });
  try {
    const own = urls.r2FileUrl('brand1/1-aa-v.mp4');
    const signed = await directReadUrl(own);
    assert.match(signed, /^https:\/\/[a-z0-9.]*r2\.cloudflarestorage\.com\/.*brand1\/1-aa-v\.mp4\?.*X-Amz-Signature=/);
    for (const other of ['https://x.public.blob.vercel-storage.com/b/a.mp4', 'https://evil.example.com/api/media/r2/brand1/a.mp4', 'not a url']) {
      assert.equal(await directReadUrl(other), other);
    }
  } finally {
    for (const k of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});

test('registration, policy, Gemini and the web uploader are wired for R2 without changing Blob behaviour', () => {
  const media = read('apps/api/src/media/media.service.ts');
  assert.match(media, /r2KeyFromUrl\(dto\.url\)/);
  assert.match(media, /r2EnabledFor\(brandId\)\) \{\s*throw new BadRequestException\('Invalid upload URL\.'\)/);
  assert.match(media, /storageProvider: r2KeyFromUrl\(dto\.url\) \? 'R2' : 'BLOB'/);
  assert.match(media, /storage: this\.storage\?\.r2EnabledFor\?\.\(brandId\) \? 'R2' : 'BLOB'/);
  assert.match(read('apps/api/src/ai-layer/providers/gemini.provider.ts'), /isBlobUrl\(url\.href\) && !isR2FileUrl\(url\.href\)/);
  const web = read('apps/web/src/components/media/UploadDropzone.tsx');
  assert.match(web, /storage\?: string \} \| null\)\?\.storage === "R2"/);
  assert.match(web, /handleUploadUrl: "\/api\/media-upload-token"/, 'Blob path is unchanged');
  assert.match(read('apps/api/src/media/media.module.ts'), /MediaR2FileController/);
});

test('the 64 MB video cap is untouched until TikTok chunked upload exists', () => {
  assert.match(read('apps/api/src/media/analysis-limits.ts'), /MAX_VIDEO_ANALYSIS_BYTES = 64_000_000/);
});

test('the S3 SDK is pinned to the version these tests run against', () => {
  const pkg = JSON.parse(read('apps/api/package.json')).dependencies;
  const lock = JSON.parse(read('package-lock.json')).packages;
  for (const name of ['@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner']) {
    assert.match(pkg[name], /^\d+\.\d+\.\d+$/, `${name} must not float`);
    assert.equal(lock[`node_modules/${name}`].version, pkg[name]);
    assert.equal(require(`${name}/package.json`).version, pkg[name], 'installed version matches');
  }
});

test('the dashboard may render R2 media and the file route is not rate limited', () => {
  assert.match(read('apps/web/next.config.ts'), /hostname: "oyinca\.com",\s*pathname: "\/api\/media\/r2\/\*\*"/);
  assert.match(read('apps/api/src/media/media-r2-file.controller.ts'), /@SkipThrottle\(\)/);
  assert.match(read('apps/api/src/storage/r2-provider.ts'), /new URL\(process\.env\.R2_ENDPOINT[^)]*\)\.origin/);
});

test('server-written files go to R2 first, fall back to Blob, and nested paths stay in Blob', async () => {
  const blobPuts = [];
  const make = (r2Handler) => {
    const svc = new StorageService();
    const { client, sent } = stubClient(r2Handler);
    svc.r2 = new R2StorageProvider(client);
    svc.provider = { isConfigured: () => true, owns: () => false, put: async (pathname) => { blobPuts.push(pathname); return { url: `https://blob.example/${pathname}` }; } };
    return { svc, sent };
  };

  // R2 is configured: the file lands there and its URL is on our own domain.
  let { svc, sent } = make(() => ({}));
  let out = await svc.uploadBuffer(Buffer.from('x'), 'optimized-tiktok.mp4', 'video/mp4', 'brand1');
  assert.match(out.url, /^https:\/\/oyinca\.com\/api\/media\/r2\/brand1\//);
  assert.equal(sent.length, 1);
  assert.equal(blobPuts.length, 0);

  // R2 refuses the write: Blob takes it, the upload still succeeds.
  ({ svc } = make(() => { throw new Error('R2 down'); }));
  out = await svc.uploadFile({ originalname: 'a.jpg', buffer: Buffer.from('x'), mimetype: 'image/jpeg', size: 1 }, 'brand1');
  assert.match(out.url, /^https:\/\/blob\.example\/brand1\//);
  assert.equal(blobPuts.length, 1);

  // Kayo screenshots use a nested path and stay in Blob.
  ({ svc, sent } = make(() => ({})));
  out = await svc.uploadBuffer(Buffer.from('x'), 'screenshot.png', 'image/png', 'support/brand1');
  assert.match(out.url, /^https:\/\/blob\.example\/support\/brand1\//);
  assert.equal(sent.length, 0);

  // The switch: R2_SERVER_WRITES=off sends everything back to Blob.
  process.env.R2_SERVER_WRITES = 'off';
  try {
    ({ svc, sent } = make(() => ({})));
    out = await svc.uploadBuffer(Buffer.from('x'), 'a.mp4', 'video/mp4', 'brand1');
    assert.match(out.url, /^https:\/\/blob\.example\//);
    assert.equal(sent.length, 0);
  } finally { delete process.env.R2_SERVER_WRITES; }
});
