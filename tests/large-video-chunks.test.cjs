// Chunked TikTok upload for videos above 64 MB. Offline: fetch is stubbed.
const path = require('node:path');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');

const api = (p) => path.join(__dirname, '../apps/api/src', p);
const { planTikTokChunks, SINGLE_CHUNK_MAX_BYTES, TIKTOK_CHUNK_BYTES } = require(api('queue/tiktok-chunks'));
const { PublishingService } = require(api('queue/publishing.service'));

test('chunk plan covers every byte once and respects TikTok limits', () => {
  for (const size of [64_000_001, 100_000_000, 300_000_000, 1_000_000_000, 1_234_567_891]) {
    const chunks = planTikTokChunks(size);
    assert.equal(chunks[0].start, 0);
    assert.equal(chunks.at(-1).end, size - 1);
    chunks.forEach((c, i) => { if (i) assert.equal(c.start, chunks[i - 1].end + 1); });
    chunks.slice(0, -1).forEach((c) => assert.ok(c.size >= 5_000_000 && c.size <= 64_000_000));
    assert.ok(chunks.at(-1).size >= 5_000_000 && chunks.at(-1).size <= 128_000_000);
    assert.ok(chunks.length <= 1000);
  }
});

test('videos up to 64 MB keep the original single-chunk path', async () => {
  const svc = Object.create(PublishingService.prototype);
  const real = global.fetch;
  try {
    for (const total of [1_000_000, SINGLE_CHUNK_MAX_BYTES]) {
      global.fetch = async () => new Response(new Uint8Array(1), { status: 206, headers: { 'content-range': `bytes 0-0/${total}` } });
      assert.equal(await svc.largeVideoSize('https://x/v.mp4'), null);
    }
    // A server that ignores Range (200) or errors also falls back to the old path.
    global.fetch = async () => new Response(new Uint8Array(10), { status: 200 });
    assert.equal(await svc.largeVideoSize('https://x/v.mp4'), null);
    global.fetch = async () => { throw new Error('network'); };
    assert.equal(await svc.largeVideoSize('https://x/v.mp4'), null);
    // Above 64 MB switches to the chunked path.
    global.fetch = async () => new Response(new Uint8Array(1), { status: 206, headers: { 'content-range': 'bytes 0-0/300000000' } });
    assert.equal(await svc.largeVideoSize('https://x/v.mp4'), 300_000_000);
  } finally {
    global.fetch = real;
  }
  assert.equal(TIKTOK_CHUNK_BYTES, 32_000_000);
});

test('video responses skip the edge cache so Range requests return 206', () => {
  const src = require('node:fs').readFileSync(api('media/media-r2-file.controller.ts'), 'utf8');
  assert.match(src, /startsWith\('video\/'\)\) res\.setHeader\('Vercel-CDN-Cache-Control', 'no-store'\)/);
});

test('the 1 GB video cap applies only to R2 files; Blob keeps 64 MB', () => {
  const { assertSupportedVideoSize } = require(api('media/analysis-limits'));
  assert.throws(() => assertSupportedVideoSize('video/mp4', 124_000_000), /64 MB/);
  assert.doesNotThrow(() => assertSupportedVideoSize('video/mp4', 124_000_000, true));
  assert.doesNotThrow(() => assertSupportedVideoSize('video/mp4', 1_000_000_000, true));
  assert.throws(() => assertSupportedVideoSize('video/mp4', 1_000_000_001, true), /1 GB/);
  assert.doesNotThrow(() => assertSupportedVideoSize('image/png', 400_000_000));
});
