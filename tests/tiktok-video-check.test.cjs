// TikTok rejects some videos only after upload (frame_rate_check_failed on a
// 16 fps phone export, 26 Oct 2026). Oyinca now reads the container itself,
// without ffmpeg, and stops such a video at approval and before sending, with
// a reason the creator can act on. TikTok's own fail codes become plain text.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { probeVideo, probeRemoteVideo, tiktokVideoProblems, describeTikTokFailReason } = require('../apps/api/src/media-optimization/video-probe');
const fixture = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n));
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('reads frame rate, size, length and codec from a real MP4 (moov at the end or the start)', () => {
  const slow = probeVideo(fixture('video-16fps.mp4'));
  assert.deepEqual([slow.container, slow.codec, slow.width, slow.height, slow.frameRate], ['mp4', 'avc1', 360, 640, 16]);
  assert.ok(Math.abs(slow.durationSeconds - 1) < 0.1);
  const ok = probeVideo(fixture('video-30fps.mp4'));
  assert.equal(ok.frameRate, 30);
});

test('a 16 fps video gets a plain reason with what to do; a 30 fps one passes', () => {
  const [reason] = tiktokVideoProblems(probeVideo(fixture('video-16fps.mp4')));
  assert.match(reason, /16 frames per second\. TikTok needs at least 23\. Export it again at 30 fps/);
  assert.deepEqual(tiktokVideoProblems(probeVideo(fixture('video-30fps.mp4'))), []);
  assert.match(tiktokVideoProblems(probeVideo(fixture('video-small.mp4')))[0], /240×426\. TikTok needs each side to be at least 360/);
});

test('unknown or unreadable files never block', () => {
  assert.deepEqual(tiktokVideoProblems(probeVideo(Buffer.from('not a video'))), []);
  assert.deepEqual(tiktokVideoProblems(probeVideo(fixture('video-30fps.mp4').subarray(0, 200))), []);
});

test('TikTok fail codes are explained, unknown codes pass through', () => {
  assert.match(describeTikTokFailReason('frame_rate_check_failed'), /between 23 and 60 frames per second/);
  assert.match(describeTikTokFailReason('spam_risk_too_many_posts'), /24 hours/);
  assert.equal(describeTikTokFailReason('something_new'), 'something_new');
});

test('wired in: before sending to TikTok (nothing sent), at approval, and in the failure message', () => {
  const pub = read('apps/api/src/queue/publishing.service.ts');
  const send = pub.slice(pub.indexOf('private async publishTikTokVideo('));
  assert.ok(send.indexOf('tiktokVideoProblems(probeVideo(videoBuffer))') < send.indexOf('await hooks.beforeSubmit(false)'), 'checked before TikTok is contacted');
  assert.match(send, /throw new TikTokTerminalPublishError\(problems\.join\(' '\)\)/);
  assert.match(pub, /TikTok publishing failed: \$\{describeTikTokFailReason\(reason\)\}/);
  const eng = read('apps/api/src/engine/engine.service.ts');
  const apply = eng.slice(eng.indexOf('private async applyTikTokPostSettings('));
  const at = apply.indexOf('tiktokVideoProblemsForPost(this.prisma, postId)');
  assert.ok(at > 0 && at < apply.indexOf('if (!isTikTokDirectPostEnabled() || !input)'), 'applies to Direct Post and inbox uploads');
});

// Approval must not download the whole video: only the header boxes, by Range.
function rangeServer(buf, { honourRange = true } = {}) {
  const http = require('node:http');
  const hits = [];
  const server = http.createServer((req, res) => {
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '');
    if (!honourRange || !m) { hits.push('full'); res.writeHead(200, { 'content-length': buf.length }); return res.end(buf); }
    const start = Number(m[1]); const end = Math.min(Number(m[2]), buf.length - 1);
    hits.push(end - start + 1);
    res.writeHead(206, { 'content-range': `bytes ${start}-${end}/${buf.length}`, 'content-length': end - start + 1 });
    res.end(buf.subarray(start, end + 1));
  });
  return new Promise((r) => server.listen(0, () => r({ url: `http://127.0.0.1:${server.address().port}/v.mp4`, hits, close: () => server.close() })));
}

test('remote probe walks to a moov stored after the media data, reading only small ranges', async () => {
  const buf = fixture('video-16fps.mp4');
  const s = await rangeServer(buf);
  try {
    const facts = await probeRemoteVideo(s.url, { firstChunk: 48 });
    assert.equal(Math.round(facts.frameRate), 16);
    assert.equal(facts.container, 'mp4');
    assert.ok(!s.hits.includes('full'));
    assert.ok(s.hits.every((n) => n <= 1012), `never more than the moov box: ${s.hits}`);
  } finally { s.close(); }
});

test('remote probe: fast-start files in one read; a server that ignores Range gives unknown, not a download', async () => {
  const fast = await rangeServer(fixture('video-30fps.mp4'));
  try { const f = await probeRemoteVideo(fast.url); assert.equal(Math.round(f.frameRate), 30); assert.equal(fast.hits.length, 1); } finally { fast.close(); }
  const noRange = await rangeServer(fixture('video-16fps.mp4'), { honourRange: false });
  try { assert.equal(await probeRemoteVideo(noRange.url), null); } finally { noRange.close(); }
  const engine = read('apps/api/src/engine/engine.service.ts');
  assert.match(engine, /await probeRemoteVideo\(video\.blobUrl\)/);
  assert.doesNotMatch(engine.slice(engine.indexOf('async function tiktokVideoProblemsForPost'), engine.indexOf('export interface MediaUploadedEvent')), /arrayBuffer\(\)/);
});
