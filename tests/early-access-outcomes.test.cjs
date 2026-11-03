// Accepted members' first 30 days, from their own posts and TikTok videos only.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildMemberOutcome } = require('../apps/api/src/marketing/early-access-outcomes');

const NOW = Date.parse('2026-11-30T12:00:00Z');
const day = 86_400_000;
const join = new Date(NOW - 21 * day);
const at = (daysFromJoin) => new Date(join.getTime() + daysFromJoin * day);

test('more posts and better views since joining reads as on track', () => {
  const videos = [];
  for (let i = 1; i <= 4; i++) videos.push({ postedAt: at(-i * 7), views: 100, postTargetId: null }); // ~1/week before
  for (let i = 0; i < 12; i++) videos.push({ postedAt: at(i * 1.5), views: 180, postTargetId: 't' + i }); // ~4/week since
  const posts = videos.filter((v) => v.postTargetId).map((v) => ({ status: 'PUBLISHED', publishedAt: v.postedAt, scheduledAt: v.postedAt }));
  posts.push({ status: 'SCHEDULED', publishedAt: null, scheduledAt: new Date(NOW + day) });
  const o = buildMemberOutcome(join, posts, videos, NOW);
  assert.equal(o.daysIn, 21);
  assert.equal(o.publishedViaOyinca, 12);
  assert.equal(o.upcoming, 1);
  assert.equal(o.postsPerWeekBefore, 0.9);
  assert.equal(o.postsPerWeekSince, 4);
  assert.deepEqual(o.consistency, { activeWeeks: 3, weeks: 3 });
  assert.equal(o.views.before, 100);
  assert.equal(o.views.since, 180);
  assert.equal(Math.round(o.views.change * 100), 80);
  assert.equal(o.status, 'on_track');
});

test('nothing posted since joining is "not started"; a long silence is "quiet"', () => {
  assert.equal(buildMemberOutcome(join, [], [], NOW).status, 'not_started');
  const old = [{ postedAt: at(1), views: 50, postTargetId: 't' }];
  const o = buildMemberOutcome(join, [{ status: 'PUBLISHED', publishedAt: at(1), scheduledAt: at(1) }], old, NOW);
  assert.equal(o.status, 'quiet');
  assert.equal(o.postsPerWeekBefore, null); // no history before joining
  assert.equal(o.views.change, null); // fewer than 3 videos each side
});
