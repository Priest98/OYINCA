// Scheduling and the Brain learn from measured results. The scheduler prefers
// the account's own best posting window when it clearly wins, otherwise the
// pattern across Oyinca accounts, otherwise the general table. The reason is
// stored on the post. The Brain re-learns daily and passes length, opening
// and hashtag findings to the caption writer.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { accountPreference, oyincaPreference, applyPreference, windowTime, preferenceReason } = require('../apps/api/src/engine/time-preference');

const NOW = Date.parse('2026-11-02T12:00:00Z');
// UTC hour h is h+1 in Lagos.
const vid = (i, hourUtc, views, acct = 'a') => ({ postedAt: new Date(Date.UTC(2026, 9, 1 + (i % 28), hourUtc, 0)), views, socialAccountId: acct });

test('account preference: an evening window that clearly wins is preferred, with a reason', () => {
  const rows = [];
  for (let i = 0; i < 6; i++) rows.push(vid(i, 18, 300)); // 19:00 Lagos
  for (let i = 6; i < 18; i++) rows.push(vid(i, 9, 100)); // 10:00 Lagos
  const p = accountPreference(rows, 'Africa/Lagos', NOW);
  assert.equal(p.source, 'account');
  assert.equal(p.windowKey, 'evening');
  assert.deepEqual(windowTime(p), { hour: 19, minute: 30 });
  assert.match(preferenceReason(p), /Your best window: videos posted 18:00–21:00 get \d+% more views/);
});

test('no preference without clear evidence, and never a night window', () => {
  const even = [...Array(16)].map((_, i) => vid(i, i % 2 ? 18 : 9, 100));
  assert.equal(accountPreference(even, 'Africa/Lagos', NOW), null);
  const night = [];
  for (let i = 0; i < 6; i++) night.push(vid(i, 2, 500)); // 03:00 Lagos
  for (let i = 6; i < 18; i++) night.push(vid(i, 9, 100));
  assert.equal(accountPreference(night, 'Africa/Lagos', NOW), null);
});

test('across accounts, each account is indexed to its own typical views', () => {
  const rows = [];
  // A big account (10k typical) and a small one (100 typical); both do 2x in the evening.
  for (const [acct, base] of [['big', 10000], ['small', 100]]) {
    for (let i = 0; i < 4; i++) rows.push(vid(i, 18, base * 2, acct));
    for (let i = 4; i < 12; i++) rows.push(vid(i, 9, base, acct));
  }
  const p = oyincaPreference(rows, 'Africa/Lagos', NOW);
  assert.equal(p.source, 'oyinca');
  assert.equal(p.windowKey, 'evening');
  assert.match(preferenceReason(p), /Across Oyinca accounts/);
});

test('candidate times inside the window go first; the window middle is added when none fall inside', () => {
  const p = { source: 'account', windowKey: 'evening', from: 18, to: 21, label: '18:00–21:00', lift: 1.4, videos: 6 };
  const table = [{ hour: 9, minute: 0, priority: 1 }, { hour: 19, minute: 0, priority: 2 }];
  assert.deepEqual(applyPreference(table, p).map((c) => c.hour), [19, 9]);
  const morningOnly = [{ hour: 9, minute: 0, priority: 1 }];
  assert.deepEqual(applyPreference(morningOnly, p)[0], { hour: 19, minute: 30, priority: 1 });
  assert.equal(applyPreference(table, null), table);
});

test('wiring: scheduler uses the preference for TikTok and stores the reason; Brain learns daily', () => {
  const sched = fs.readFileSync(path.join(__dirname, '../apps/api/src/engine/scheduling.service.ts'), 'utf8');
  assert.match(sched, /applyPreference\(this\.buildCandidateTimesForDay/);
  assert.match(sched, /platform === Platform\.TIKTOK \? this\.timePreference/);
  const engine = fs.readFileSync(path.join(__dirname, '../apps/api/src/engine/engine.service.ts'), 'utf8');
  assert.equal((engine.match(/scheduleReason,/g) || []).length >= 2, true);
  const learning = fs.readFileSync(path.join(__dirname, '../apps/api/src/metrics/learning.service.ts'), 'utf8');
  assert.match(learning, /LEARNING_INTERVAL_DAYS = 20 \/ 24/);
  assert.match(learning, /'history_hook', asGuidance\('hook'\)/);
  assert.match(learning, /if \(current\?\.value === value\) return;/);
  const brain = fs.readFileSync(path.join(__dirname, '../apps/api/src/business-brain/business-brain.service.ts'), 'utf8');
  assert.match(brain, /follow it when writing the caption's opening line/);
});
