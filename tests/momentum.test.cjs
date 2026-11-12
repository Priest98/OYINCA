// Momentum: posting streak with one forgiven day a week, milestones from real
// numbers, and how full the next week is. Pure functions, no database.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { computeStreak, buildMomentum, phraseInsight, pickLearned } = require('../apps/api/src/engine/momentum');

const at = (day, hour = 12) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);
const NOW = at('2026-11-12', 15).getTime(); // Thursday
const TZ = 'UTC';

test('no posts: no streak, freeze available', () => {
  const s = computeStreak([], TZ, NOW);
  assert.equal(s.current, 0);
  assert.equal(s.atRisk, false);
  assert.equal(s.freezeAvailable, true);
});

test('consecutive days count; today open does not break the run and flags risk', () => {
  const s = computeStreak([at('2026-11-09'), at('2026-11-10'), at('2026-11-11')], TZ, NOW);
  assert.equal(s.current, 3);
  assert.equal(s.postedToday, false);
  assert.equal(s.atRisk, true);
  const t = computeStreak([at('2026-11-10'), at('2026-11-11'), at('2026-11-12', 9)], TZ, NOW);
  assert.equal(t.current, 3);
  assert.equal(t.atRisk, false);
});

test('one missed day in a week is forgiven and adds nothing; a second miss resets', () => {
  // Mon 9, Tue 10 posted, Wed 11 missed (forgiven), Thu 12 posted.
  const one = computeStreak([at('2026-11-09'), at('2026-11-10'), at('2026-11-12', 9)], TZ, NOW);
  assert.equal(one.current, 3);
  assert.equal(one.freezeAvailable, false);
  // Mon 9 posted, Tue 10 and Wed 11 missed: second miss in the week resets, Thu posted starts again.
  const two = computeStreak([at('2026-11-09'), at('2026-11-12', 9)], TZ, NOW);
  assert.equal(two.current, 1);
  assert.equal(two.best, 1);
});

test('best streak survives a later reset; several posts on one day count once', () => {
  const days = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29'].map((d) => at(d));
  const s = computeStreak([...days, at('2026-10-29', 18), at('2026-11-12', 9)], TZ, NOW);
  assert.equal(s.best, 4);
  assert.equal(s.current, 1);
});

test('days follow the brand time zone, not UTC', () => {
  // 23:30 UTC on the 11th is already the 12th in Lagos (UTC+1).
  const s = computeStreak([new Date('2026-11-11T23:30:00Z')], 'Africa/Lagos', NOW);
  assert.equal(s.postedToday, true);
});

test('milestones come only from real numbers; next is the closest unfinished one', () => {
  const m = buildMomentum({
    publishedAt: [at('2026-11-10'), at('2026-11-11')],
    scheduledNext7Days: 9, scheduledTotal: 40, postsPerDay: 2, totalViews: 90, totalComments: 0, timeZone: TZ, now: NOW,
  });
  const by = Object.fromEntries(m.milestones.map((x) => [x.key, x]));
  assert.equal(by.first_post.achieved, true);
  assert.equal(by.first_comment.achieved, false);
  assert.equal(by.views_100.achieved, false);
  assert.equal(by.ahead_10.achieved, true);
  assert.equal(m.nextMilestone.key, 'views_100'); // 90/100 is the closest
  assert.deepEqual(m.calendarFill, { filled: 9, capacity: 14, scheduled: 9 });
});

test('calendar fill never exceeds capacity', () => {
  const m = buildMomentum({ publishedAt: [], scheduledNext7Days: 30, scheduledTotal: 30, postsPerDay: 2, totalViews: 0, totalComments: 0, timeZone: TZ, now: NOW });
  assert.equal(m.calendarFill.filled, 14);
  assert.equal(m.calendarFill.scheduled, 30);
});

test('a post already scheduled for later today keeps the streak safe', () => {
  const posted = [at('2026-11-10'), at('2026-11-11')];
  const noneQueued = computeStreak(posted, TZ, NOW, []);
  assert.equal(noneQueued.atRisk, true);
  const queued = computeStreak(posted, TZ, NOW, [at('2026-11-12', 19), at('2026-11-13', 9)]);
  assert.equal(queued.atRisk, false);
  assert.equal(queued.scheduledToday, true);
  assert.equal(queued.nextTodayAt, at('2026-11-12', 19).toISOString());
  // Tomorrow's post does not help today; neither does a time that has already passed.
  assert.equal(computeStreak(posted, TZ, NOW, [at('2026-11-13', 9), at('2026-11-12', 9)]).atRisk, true);
});

test('a miss with no streak to protect does not use the weekly pass', () => {
  // Nothing Monday or Tuesday, first post Wednesday: the week's pass is still available.
  const s = computeStreak([at('2026-11-11')], TZ, NOW);
  assert.equal(s.freezeAvailable, true);
  const lone = computeStreak([at('2026-11-03')], TZ, NOW);
  assert.equal(lone.current, 0);
  assert.equal(lone.freezeAvailable, true);
});

test('learned preferences are spoken to the person they describe, only in the known shape', () => {
  assert.equal(phraseInsight('The user consistently prefers shorter, more concise captions.'), 'You consistently prefer shorter, more concise captions.');
  assert.equal(phraseInsight('The user prefers captions without emojis.'), 'You prefer captions without emojis.');
  // Anything unfamiliar is shown as stored rather than guessed at.
  assert.equal(phraseInsight('Friday videos get fewer views.'), 'Friday videos get fewer views.');
  assert.equal(phraseInsight('The user is a night owl.'), 'The user is a night owl.');
});

test('only a recent, solid, active insight is surfaced; the newest wins', () => {
  const row = (insight, o = {}) => ({ insight, confidence: 0.8, evidenceCount: 10, lastObservedAt: at('2026-11-10'), status: 'ACTIVE', expiresAt: null, ...o });
  assert.equal(pickLearned([], NOW), null);
  assert.equal(pickLearned([row('x', { evidenceCount: 2 })], NOW), null);
  assert.equal(pickLearned([row('x', { confidence: 0.3 })], NOW), null);
  assert.equal(pickLearned([row('x', { status: 'SUPERSEDED' })], NOW), null);
  assert.equal(pickLearned([row('x', { lastObservedAt: at('2026-10-01') })], NOW), null);
  assert.equal(pickLearned([row('x', { expiresAt: at('2026-11-01') })], NOW), null);
  const got = pickLearned([row('older', { lastObservedAt: at('2026-11-05') }), row('The user prefers short captions.', { lastObservedAt: at('2026-11-11') })], NOW);
  assert.equal(got.text, 'You prefer short captions.');
  assert.equal(got.seenTimes, 10);
});

test('momentum carries the learned line', () => {
  const m = buildMomentum({ publishedAt: [], scheduledNext7Days: 0, scheduledTotal: 0, postsPerDay: 1, totalViews: 0, totalComments: 0, timeZone: TZ, now: NOW,
    learnedRows: [{ insight: 'The user prefers captions without emojis.', confidence: 0.9, evidenceCount: 11, lastObservedAt: at('2026-11-08'), status: 'ACTIVE', expiresAt: null }] });
  assert.equal(m.learned.text, 'You prefer captions without emojis.');
});

test('the welcome sample clip is recognised by its exact filename and refused at approval', () => {
  const { isSampleClip, SAMPLE_CLIP_FILENAME } = require('../apps/api/src/engine/sample-media');
  assert.equal(isSampleClip(SAMPLE_CLIP_FILENAME), true);
  assert.equal(isSampleClip(' Oyinca-Sample.MP4 '), true);
  assert.equal(isSampleClip('my-oyinca-sample.mp4'), false);
  assert.equal(isSampleClip(null), false);
  const src = require('node:fs').readFileSync(path.join(__dirname, '../apps/api/src/engine/engine.service.ts'), 'utf8');
  const approve = src.slice(src.indexOf('async approvePost('), src.indexOf('async approvePost(') + 6000);
  assert.match(approve, /isSampleClip\(m\.asset\?\.filename\)/);
  assert.ok(approve.indexOf('isSampleClip') < approve.indexOf('reservePostSlot'), 'refuse before taking a monthly credit');
});
