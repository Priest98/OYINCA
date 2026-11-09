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

function serviceWith({ asset, createThrows = false, preview }) {
  const rows = [];
  const dispatched = [];
  const prisma = {
    mediaAsset: { findUnique: async () => asset },
    optimizedMediaAsset: {
      create: async ({ data }) => { if (createThrows) throw new Error('unique'); rows.push({ ...data }); },
      update: async ({ data }) => { Object.assign(rows[0], data); },
      updateMany: async ({ data }) => { Object.assign(rows[0], data); },
    },
  };
  const storage = { r2: { isConfigured: () => false }, uploadBuffer: async () => ({ url: 'https://blob/preview.mp4', size: 123 }) };
  const svc = new MediaOptimizationService(prisma, storage, {}, {}, {});
  return { svc, rows };
}
const asset = { id: 'a1', brandId: 'b1', blobUrl: 'https://x/v.mp4', mimeType: 'video/mp4', storageProvider: 'BLOB', storageKey: null };

test('a failed preview is recorded as failed, so captions fall back instead of waiting forever', async () => {
  const { svc, rows } = serviceWith({ asset });
  process.env.QSTASH_TOKEN = ''; // dispatch is best effort and must not throw
  const res = await svc.makeAiPreview('a1');
  assert.equal(res.status, 'failed'); // no ffmpeg binary in the test environment path
  assert.equal(rows[0].platform, AI_PREVIEW_PLATFORM);
  assert.equal(rows[0].format, 'failed');
});

test('a second delivery for the same asset does nothing', async () => {
  const { svc, rows } = serviceWith({ asset, createThrows: true });
  assert.deepEqual(await svc.makeAiPreview('a1'), { status: 'skipped', reason: 'already started' });
  assert.equal(rows.length, 0);
});

test('captioning waits for the preview, never claims or spends credit while waiting; small videos unchanged', () => {
  const src = fs.readFileSync(api('engine/engine.service.ts'), 'utf8');
  const gate = src.indexOf("dispatchMediaProcessing(asset.id, 'make-video-preview')");
  const claim = src.indexOf('const claim = await this.prisma.mediaAsset.updateMany', gate);
  assert.ok(gate > 0 && claim > gate, 'the preview gate runs before the atomic claim');
  assert.match(src, /asset\.sizeBytes > MAX_VIDEO_ANALYSIS_BYTES && !asset\.visionTopic && isAiPreviewEnabled\(\)/);
  assert.match(src, /aiPreview\.state === 'ready'/);
});

test('the job has its own 300 s function with ffmpeg, and its own flow control', () => {
  const route = fs.readFileSync(path.join(__dirname, '../apps/web/src/app/api/cron/make-video-preview/[assetId]/route.ts'), 'utf8');
  assert.match(route, /maxDuration = 300/);
  assert.match(fs.readFileSync(path.join(__dirname, '../apps/web/next.config.ts'), 'utf8'), /make-video-preview\/\*\*\/\*"/);
  assert.match(fs.readFileSync(api('engine/media-dispatch.ts'), 'utf8'), /'make-video-preview': 'parallelism=1/);
});
