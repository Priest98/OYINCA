// What has worked on an account, from its own video history. Evidence-gated:
// nothing is concluded below MIN_VIDEOS settled videos, buckets need 3 videos,
// and a bucket is only called better/worse at a 20% difference from the median.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { analyzeVideoHistory, hookStyle, median } = require('../apps/api/src/metrics/video-insights');

const NOW = Date.parse('2026-11-01T12:00:00Z');
const day = 86_400_000;
const video = (i, over = {}) => ({
  platformVideoId: `v${i}`,
  caption: 'A plain statement about bread #bakery',
  postedAt: new Date(NOW - (3 + i) * day), // all settled (older than 48h)
  durationSec: 20,
  views: 1000, likes: 50, comments: 5, shares: 5,
  ...over,
});

test('median and hook style', () => {
  assert.equal(median([]), 0);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 10]), 2.5);
  assert.equal(hookStyle('Why is nobody buying?').key, 'question');
  assert.equal(hookStyle('3 mistakes bakers make').key, 'number');
  assert.equal(hookStyle('You are pricing wrong').key, 'you');
  assert.equal(hookStyle('Fresh bread today').key, 'statement');
  assert.equal(hookStyle('').key, 'none');
});

test('too few settled videos: counts only, no conclusions', () => {
  const rows = [...Array(7)].map((_, i) => video(i));
  rows.push(video(99, { postedAt: new Date(NOW - 3_600_000) })); // 1 hour old: not settled
  const r = analyzeVideoHistory(rows, 'Africa/Lagos', NOW);
  assert.equal(r.videoCount, 8);
  assert.equal(r.analysedCount, 7);
  assert.equal(r.hasEnoughData, false);
  assert.deepEqual(r.factors, []);
  assert.deepEqual(r.findings, []);
});

test('finds the length and opening that drive views, and the weak ones', () => {
  const rows = [];
  // 4 short question videos do well, 4 long statement videos do badly, 4 middling.
  for (let i = 0; i < 4; i++) rows.push(video(i, { durationSec: 12, caption: 'Why does this work? #bakery', views: 5000 }));
  for (let i = 4; i < 8; i++) rows.push(video(i, { durationSec: 200, caption: 'Our long story', views: 200 }));
  for (let i = 8; i < 12; i++) rows.push(video(i, { durationSec: 40, caption: 'Fresh bread', views: 1000 }));
  const r = analyzeVideoHistory(rows, 'Africa/Lagos', NOW);
  assert.equal(r.hasEnoughData, true);
  assert.equal(r.medianViews, 1000);
  const length = r.factors.find((f) => f.key === 'length');
  assert.equal(length.best.key, 'lt15');
  assert.equal(length.worst.key, 'gt3m');
  assert.equal(r.factors.find((f) => f.key === 'hook').best.key, 'question');
  assert.ok(r.findings.some((t) => /under 15 s long got 400% more views/.test(t)), r.findings.join('\n'));
  assert.ok(r.findings.some((t) => /fewer views/.test(t)));
  assert.equal(r.top[0].views, 5000);
  assert.equal(r.bottom[0].views, 200);
  assert.ok(r.trend.length >= 1);
});

test('an even spread produces no findings (no lift past 20%)', () => {
  const rows = [...Array(12)].map((_, i) => video(i, { views: 1000 + (i % 3) * 50, durationSec: i % 2 ? 12 : 45 }));
  const r = analyzeVideoHistory(rows, 'UTC', NOW);
  assert.equal(r.hasEnoughData, true);
  assert.deepEqual(r.findings, []);
  assert.ok(r.factors.every((f) => f.best === null && f.worst === null));
});

test('posting time uses the brand time zone; a bad zone falls back to UTC', () => {
  const rows = [...Array(8)].map((_, i) => video(i, { postedAt: new Date(Date.UTC(2026, 9, 1 + i, 18, 30)) })); // 18:30 UTC = 19:30 Lagos
  const lagos = analyzeVideoHistory(rows, 'Africa/Lagos', NOW);
  assert.equal(lagos.factors.find((f) => f.key === 'time').buckets[0].key, 'evening');
  const bad = analyzeVideoHistory(rows, 'Not/AZone', NOW);
  assert.equal(bad.timeZone, 'UTC');
});

// Admin view across all users: patterns use each account's own typical views,
// so one big account can't decide every finding.
const { buildAdminContentInsights, accountHandle } = require('../apps/api/src/admin/content-insights');
test('admin insights: per-account table, indexed patterns, Oyinca vs other', () => {
  const rows = [];
  for (let i = 0; i < 6; i++) rows.push({ ...video(i, { views: i < 3 ? 200000 : 100000, durationSec: i < 3 ? 10 : 90 }), platformVideoId: 'big' + i, socialAccountId: 'big', postTargetId: i === 0 ? 't1' : null, connectedAt: null, brandName: 'Big Co', accountName: 'bigco' });
  for (let i = 0; i < 6; i++) rows.push({ ...video(i, { views: i < 3 ? 200 : 100, durationSec: i < 3 ? 10 : 90 }), platformVideoId: 'small' + i, socialAccountId: 'small', postTargetId: null, connectedAt: null, brandName: 'Small Co', accountName: null });
  const r = buildAdminContentInsights(rows, 'UTC', NOW);
  assert.equal(r.totals.accounts, 2);
  assert.equal(r.totals.videos, 12);
  assert.equal(r.totals.viaOyinca, 1);
  assert.equal(r.accounts[0].account, 'bigco');
  assert.equal(r.accounts[1].account, 'Small Co');
  assert.equal(r.accounts[0].medianViews, 150000);
  // Both accounts show short videos doing better; indexed, the pattern holds for both.
  const length = r.patterns.factors.find((f) => f.key === 'length');
  assert.equal(length.best.key, 'lt15');
  assert.ok(r.patterns.findings.some((t) => /account’s usual/.test(t)));
  assert.equal(r.topVideos[0].account, 'bigco');
  assert.equal(r.oyincaVsOther.viaOyinca.videos, 1);
  assert.equal(accountHandle('{"username":"amaka"}'), 'amaka');
  assert.equal(accountHandle('not json'), null);
});

const { scopeVideos, beforeAfter } = require('../apps/api/src/metrics/video-insights');
test('before / since Oyinca: split at the connection date, Oyinca posts always count as since', () => {
  const connectedAt = new Date(NOW - 20 * day);
  const rows = [];
  for (let i = 0; i < 4; i++) rows.push({ ...video(i, { postedAt: new Date(NOW - (30 + i) * day), views: 1000 }), connectedAt, postTargetId: null, socialAccountId: 'a', brandName: 'A', accountName: 'a' });
  for (let i = 0; i < 4; i++) rows.push({ ...video(10 + i, { postedAt: new Date(NOW - (5 + i) * day), views: 1500 }), connectedAt, postTargetId: i === 0 ? 't' : null, socialAccountId: 'a', brandName: 'A', accountName: 'a' });
  // A video dated before connecting but published through Oyinca still counts as since.
  rows.push({ ...video(20, { postedAt: new Date(NOW - 25 * day), views: 1500 }), connectedAt, postTargetId: 't2', socialAccountId: 'a', brandName: 'A', accountName: 'a' });
  assert.equal(scopeVideos(rows, 'before').length, 4);
  assert.equal(scopeVideos(rows, 'since').length, 5);
  assert.equal(scopeVideos(rows, 'all').length, 9);
  const ba = beforeAfter(rows, NOW);
  assert.equal(ba.before.medianViews, 1000);
  assert.equal(ba.since.medianViews, 1500);
  assert.equal(Math.round(ba.change * 100), 50);
  const admin = buildAdminContentInsights(rows, 'UTC', NOW, 'since');
  assert.equal(admin.totals.videos, 5);
  assert.equal(admin.oyincaEffect.accountsCompared, 1);
  assert.equal(Math.round(admin.oyincaEffect.medianChange * 100), 50);
  assert.equal(admin.accounts[0].beforeAfter.before.videos, 4);
});
