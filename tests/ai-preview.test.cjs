// Small AI preview copy for videos above the 64 MB AI limit. Offline.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const api = (p) => path.join(__dirname, '../apps/api/src', p);
const { aiPreviewState, previewArgs, makeAiPreview, AI_PREVIEW_PLATFORM, PREVIEW_PENDING_MS } = require(api('media-optimization/video-preview'));
const { MediaOptimizationService } = require(api('media-optimization/media-optimization.service'));

const prismaWith = (row) => ({ optimizedMediaAsset: { findUnique: async () => row } });
const row = (o) => ({ blobUrl: '', sizeBytes: 0, format: 'pending', passthrough: true, createdAt: new Date(), ...o });

test('preview state: none, pending, ready, failed, abandoned', async () => {
  assert.equal((await aiPreviewState(prismaWith(null), 'a')).state, 'none');
  assert.equal((await aiPreviewState(prismaWith(row({})), 'a')).state, 'pending');
  assert.equal((await aiPreviewState(prismaWith(row({ createdAt: new Date(Date.now() - PREVIEW_PENDING_MS - 1000) })), 'a')).state, 'failed');
  assert.equal((await aiPreviewState(prismaWith(row({ format: 'failed' })), 'a')).state, 'failed');
  const ready = await aiPreviewState(prismaWith(row({ blobUrl: 'https://x/p.mp4', sizeBytes: 7_000_000, format: 'video/mp4', passthrough: false })), 'a');
  assert.deepEqual(ready, { state: 'ready', url: 'https://x/p.mp4', sizeBytes: 7_000_000, mimeType: 'video/mp4' });
});

test('ffmpeg reads the source by URL and writes a tiny 1 fps 360p mono copy', () => {
  const args = previewArgs('https://signed/src.mp4', '/tmp/out.mp4');
  assert.equal(args[args.indexOf('-i') + 1], 'https://signed/src.mp4');
  const joined = args.join(' ');
  assert.match(joined, /fps=1,scale=-2:360/);
  assert.match(joined, /-ac 1/);
  assert.match(joined, /-movflags \+faststart/);
});

test('makeAiPreview returns null without ffmpeg and never throws', async () => {
  assert.equal(await makeAiPreview('http://127.0.0.1:1/none.mp4', { ffmpegPath: '/nonexistent/ffmpeg' }), null);
});

const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0 ? 'ffmpeg' : null;
test('makeAiPreview shrinks a real video', { skip: !ffmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prev-'));
  const src = path.join(dir, 'src.mp4');
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '4', '-pix_fmt', 'yuv420p', src]);
  assert.equal(r.status, 0);
  const out = await makeAiPreview(src, { ffmpegPath: ffmpeg });
  assert.ok(out && out.length > 1000 && out.length < fs.statSync(src).size);
});

function serviceWith({ asset, existing = null }) {
  const rows = existing ? [{ platform: AI_PREVIEW_PLATFORM, ...existing }] : [];
  const prisma = {
    mediaAsset: { findUnique: async () => asset },
    optimizedMediaAsset: {
      create: async ({ data }) => { if (rows.length) throw new Error('unique'); rows.push({ createdAt: new Date(), sizeBytes: 0, ...data }); },
      findUnique: async () => rows[0] || null,
      update: async ({ data }) => { Object.assign(rows[0], data); },
      // The only updateMany filters used: format failed marker (no createdAt) and the stale-pending takeover.
      updateMany: async ({ where, data }) => {
        const r = rows[0];
        if (!r) return { count: 0 };
        if (where.createdAt && !(r.format === where.format && r.createdAt < where.createdAt.lt)) return { count: 0 };
        Object.assign(r, data);
        return { count: 1 };
      },
    },
  };
  const storage = { r2: { isConfigured: () => false }, uploadBuffer: async () => ({ url: 'https://blob/preview.mp4', size: 123 }) };
  return { svc: new MediaOptimizationService(prisma, storage, {}, {}, {}), rows };
}
const asset = { id: 'a1', brandId: 'b1', blobUrl: 'http://127.0.0.1:1/v.mp4', mimeType: 'video/mp4', storageProvider: 'BLOB', storageKey: null };

let dispatches = [];
const realFetch = global.fetch;
function trackDispatch() {
  dispatches = [];
  process.env.QSTASH_TOKEN = 't'; process.env.CRON_SECRET = 's'; process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
  global.fetch = async (url) => { dispatches.push(String(url)); return new Response('{}', { status: 200 }); };
}

test('a failed preview is recorded as failed and captioning is resumed', async () => {
  trackDispatch();
  try {
    const { svc, rows } = serviceWith({ asset });
    const res = await svc.makeAiPreview('a1');
    assert.equal(res.status, 'failed');
    assert.equal(rows[0].platform, AI_PREVIEW_PLATFORM);
    assert.equal(rows[0].format, 'failed');
    assert.ok(dispatches.some((u) => u.includes('/api/cron/process-media/a1')));
  } finally { global.fetch = realFetch; }
});

test('a fresh pending row means another run owns it: ask the queue to retry later', async () => {
  const { svc } = serviceWith({ asset, existing: { format: 'pending', passthrough: true, blobUrl: '', createdAt: new Date() } });
  await assert.rejects(() => svc.makeAiPreview('a1'), /still being made/);
});

test('a stale pending row (killed run) is taken over, not left waiting', async () => {
  trackDispatch();
  try {
    const { svc, rows } = serviceWith({ asset, existing: { format: 'pending', passthrough: true, blobUrl: '', createdAt: new Date(Date.now() - PREVIEW_PENDING_MS - 5000) } });
    const res = await svc.makeAiPreview('a1');
    assert.equal(res.status, 'failed'); // unreachable source: the point is it ran and resumed captioning
    assert.equal(rows[0].format, 'failed');
    assert.ok(dispatches.some((u) => u.includes('/api/cron/process-media/a1')));
  } finally { global.fetch = realFetch; }
});

test('a finished row whose captioning was never resumed gets captioning queued', async () => {
  trackDispatch();
  try {
    const { svc } = serviceWith({ asset, existing: { format: 'video/mp4', passthrough: false, blobUrl: 'https://blob/p.mp4', createdAt: new Date() } });
    assert.deepEqual(await svc.makeAiPreview('a1'), { status: 'skipped', reason: 'already made' });
    assert.ok(dispatches.some((u) => u.includes('/api/cron/process-media/a1')));
  } finally { global.fetch = realFetch; }
});

test('captioning waits for the preview, never claims or spends credit while waiting; small videos unchanged', () => {
  const src = fs.readFileSync(api('engine/engine.service.ts'), 'utf8');
  const gate = src.indexOf("dispatchMediaProcessing(asset.id, 'make-video-preview')");
  const claim = src.indexOf('const claim = await this.prisma.mediaAsset.updateMany', gate);
  assert.ok(gate > 0 && claim > gate, 'the preview gate runs before the atomic claim');
  assert.match(src, /claimable && asset\.mimeType\?\.startsWith\('video\/'\) && asset\.sizeBytes > MAX_VIDEO_ANALYSIS_BYTES && !asset\.visionTopic && isAiPreviewEnabled\(\)/);
  assert.match(src, /const claimable = asset\.processingIntent === 'SINGLE' && !asset\.linkedPostId/);
  assert.match(src, /aiPreview\.state === 'ready'/);
});

test('the job has its own 300 s function with ffmpeg, and its own flow control', () => {
  const route = fs.readFileSync(path.join(__dirname, '../apps/web/src/app/api/cron/make-video-preview/[assetId]/route.ts'), 'utf8');
  assert.match(route, /maxDuration = 300/);
  assert.match(fs.readFileSync(path.join(__dirname, '../apps/web/next.config.ts'), 'utf8'), /make-video-preview\/\*\*\/\*"/);
  assert.match(fs.readFileSync(api('engine/media-dispatch.ts'), 'utf8'), /'make-video-preview': 'parallelism=1/);
});

test('loopback source serves Range like a file server, and counts upstream bytes', async () => {
  const { serveSource } = require(api('media-optimization/video-preview'));
  const { Readable } = require('node:stream');
  const data = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
  const stats = { requests: 0, upstreamBytes: 0 };
  const srv = await serveSource({ size: data.length, open: async (s, e) => Readable.from([data.subarray(s, e + 1)]) }, stats);
  try {
    const mid = await fetch(srv.url, { headers: { Range: 'bytes=10-19' } });
    assert.equal(mid.status, 206);
    assert.equal(mid.headers.get('content-range'), 'bytes 10-19/1000');
    assert.deepEqual(Buffer.from(await mid.arrayBuffer()), data.subarray(10, 20));
    const tail = await fetch(srv.url, { headers: { Range: 'bytes=-5' } });
    assert.equal(tail.headers.get('content-range'), 'bytes 995-999/1000');
    const all = await fetch(srv.url);
    assert.equal(all.status, 200);
    assert.equal((await all.arrayBuffer()).byteLength, 1000);
    assert.equal(stats.requests, 3);
  } finally { await srv.close(); }
});

test('makeAiPreview reads through the loopback source and reports why it failed', { skip: !ffmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prev2-'));
  const src = path.join(dir, 'src.mp4');
  assert.equal(spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '4', '-pix_fmt', 'yuv420p', src]).status, 0);
  const logs = [];
  const out = await makeAiPreview({ size: fs.statSync(src).size, open: async (s, e) => fs.createReadStream(src, { start: s, end: e }) }, { ffmpegPath: ffmpeg, onLog: (l) => logs.push(l) });
  assert.ok(out && out.length > 1000);
  assert.match(logs.join('\n'), /ok in \d+ ms; requests=\d+ upstreamBytes=\d+/);
  // A source that never delivers a byte is abandoned after the stall window, with a reason.
  const stalled = [];
  // Above the local-copy limit the loopback server is used; a source that never delivers is abandoned.
  const { LOCAL_COPY_MAX_BYTES } = require(api('media-optimization/video-preview'));
  const none = await makeAiPreview({ size: LOCAL_COPY_MAX_BYTES + 1, open: () => new Promise(() => {}) }, { ffmpegPath: ffmpeg, stallMs: 1500, timeoutMs: 20_000, onLog: (l) => stalled.push(l) });
  assert.equal(none, null);
  assert.match(stalled.join('\n'), /no data read/);
});

test('a manual retry clears a failed preview row', () => {
  const src = fs.readFileSync(api('media/media.service.ts'), 'utf8');
  assert.match(src, /platform: 'AI_PREVIEW', format: 'failed'/);
});

test('a small source is copied to a temp file first, and the copy is removed afterwards', { skip: !ffmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prev3-'));
  const src = path.join(dir, 'src.mp4');
  assert.equal(spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '3', '-pix_fmt', 'yuv420p', src]).status, 0);
  const before = fs.readdirSync(os.tmpdir()).filter((f) => f.endsWith('-source')).length;
  const logs = [];
  const out = await makeAiPreview({ size: fs.statSync(src).size, open: async (s, e) => fs.createReadStream(src, { start: s, end: e }) }, { ffmpegPath: ffmpeg, onLog: (l) => logs.push(l) });
  assert.ok(out && out.length > 300);
  assert.match(logs.join(' '), /requests=1 /); // one sequential range, no seeking against storage
  assert.equal(fs.readdirSync(os.tmpdir()).filter((f) => f.endsWith('-source')).length, before);
  // A copy that stalls gives up with a reason instead of hanging.
  const lines = [];
  const stalled = await makeAiPreview({ size: 1000, open: () => new Promise(() => {}) }, { ffmpegPath: ffmpeg, onLog: (l) => lines.push(l), copyDeadlineMs: 800 });
  assert.equal(stalled, null);
  assert.match(lines.join(' '), /copy to temp file failed/);
});

test('block cache: random seeking costs at most one fetch per block', async () => {
  const { serveSource, BLOCK_BYTES } = require(api('media-optimization/video-preview'));
  const { Readable } = require('node:stream');
  const size = BLOCK_BYTES * 5 + 123;
  const data = Buffer.alloc(size, 7);
  let opens = 0;
  const stats = { requests: 0, upstreamBytes: 0 };
  const srv = await serveSource({ size, open: async (s, e) => { opens++; return Readable.from([data.subarray(s, e + 1)]); } }, stats);
  try {
    for (let n = 0; n < 200; n++) {
      const start = (n * 7919 * 13) % (size - 1000);
      const r = await fetch(srv.url, { headers: { Range: `bytes=${start}-${start + 999}` } });
      assert.equal((await r.arrayBuffer()).byteLength, 1000);
    }
    assert.ok(opens <= 6, `fetched ${opens} blocks for 200 seeks`);
  } finally { await srv.close(); }
});
