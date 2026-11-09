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
