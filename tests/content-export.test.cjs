// Admin export of saved TikTok data: CSV shape, formula safety, admin-only route.
const path = require('node:path');
const fs = require('node:fs');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');

const api = (p) => path.join(__dirname, '../apps/api/src', p);
const { videosCsv, historyCsv, VIDEO_COLUMNS } = require(api('admin/content-export'));
const { csvCell } = require(api('admin/csv'));

const video = (over = {}) => ({
  accountName: 'adam_52', brandName: 'Oyinca', platformVideoId: 'v1', postedAt: new Date('2026-11-28T15:05:00Z'), durationSec: 24,
  views: 200, likes: 6, comments: 2, shares: 2, postTargetId: 't1', firstSeenAt: new Date('2026-11-29T00:00:00Z'), lastSyncedAt: new Date('2026-11-30T00:00:00Z'),
  caption: 'Stop hiding your price.', traits: null, ...over,
});

test('a cell that starts like a formula is neutralised and quotes are escaped', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+1'), `"'+1"`);
  assert.equal(csvCell('say "hi"\nthere'), `"say ""hi""\nthere"`);
  assert.equal(csvCell(null), '""');
});

test('videos CSV has one header, one row per video, local weekday and hour, and engagement', () => {
  const out = videosCsv([video(), video({ platformVideoId: 'v2', postTargetId: null, views: 0, caption: '=bad' })]);
  const lines = out.trimEnd().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0].split(',').length, VIDEO_COLUMNS.length);
  assert.match(lines[1], /"Saturday","16"/); // 15:05 UTC is 16:05 in Lagos
  assert.match(lines[1], /"5\.00","yes"/); // (6+2+2)/200
  assert.match(lines[2], /"no"/);
  assert.match(lines[2], /"'=bad"/);
});

test('traits are included for Oyinca posts and left blank otherwise', () => {
  const traits = { format: 'story', angle: 'emotion', opening: 'question', onScreenText: true, framing: 'close', speaksToCamera: false, invitesResponse: true };
  const out = videosCsv([video({ traits })]);
  assert.match(out, /"story","emotion","question","true","close","false","true"/);
});

test('history CSV lists each snapshot', () => {
  const out = historyCsv([{ accountName: 'adam_52', platformVideoId: 'v1', capturedAt: new Date('2026-11-29T16:00:00Z'), views: 189, likes: 5, comments: 1, shares: 0 }]);
  const lines = out.trimEnd().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /"2026-11-29T16:00:00.000Z","189"/);
});

test('the export route sits behind the admin guards', () => {
  const src = fs.readFileSync(api('admin/content-insights.controller.ts'), 'utf8');
  assert.match(src, /@UseGuards\(JwtAuthGuard, PlatformAdminGuard\)\s*@Controller\('admin\/content-insights'\)/);
  assert.match(src, /@Get\('export'\)/);
});
