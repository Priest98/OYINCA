// TikTok stats for posts published privately (or made public later in the
// TikTok app): status fetch returns no public video id, so the sync matches
// the post to the account's video list by caption and time, stores the video
// id, and records a stats snapshot that the Brain and the website read.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MetricsService, matchListedVideo } = require('../apps/api/src/metrics/metrics.service');

const sec = (iso) => Math.floor(new Date(iso).getTime() / 1000);
const video = (id, title, iso, views) => ({ id, title, create_time: sec(iso), view_count: views, like_count: 1, comment_count: 0, share_count: 0 });

test('matches by caption start and time; rejects other captions and far-off times', () => {
  const t = { sentAt: new Date('2026-10-25T11:00:01.923Z'), caption: "Managing content shouldn't feel like trying to find a needle in a haystack. 🕵️‍♀️ We've been there" };
  const right = video('7001', "Managing content shouldn't feel like trying to find a needle in a haystack. 🕵️‍♀️ We've b #Oyinca", '2026-10-25T11:00:02Z', 66);
  const otherCaption = video('7002', 'Be honest how many drafts are on your phone right now?', '2026-10-25T11:00:05Z', 18);
  const tooLate = video('7003', t.caption, '2026-10-28T11:00:02Z', 9);
  assert.equal(matchListedVideo(t, [otherCaption, tooLate, right])?.id, '7001');
  assert.equal(matchListedVideo(t, [otherCaption, tooLate]), null);
  // Curly vs straight apostrophes, emoji and line breaks don't block a match.
  const curly = { sentAt: new Date('2026-10-25T08:00:05Z'), caption: 'We’ve all been there.\n\nIt’s not about whether you created the final cut, but' };
  assert.equal(matchListedVideo(curly, [video('7004', 'We’ve all been there. It’s not about whether you created the final cut, but rather', '2026-10-25T08:00:05Z', 89)])?.id, '7004');
  // Too little caption to match safely, or no send time: no guess.
  assert.equal(matchListedVideo({ sentAt: t.sentAt, caption: '#oyinca' }, [right]), null);
  assert.equal(matchListedVideo({ sentAt: null, caption: t.caption }, [right]), null);
});

test('sync stores the public video id and a stats snapshot for a privately published post', async () => {
  const target = {
    id: 'target-1', providerPostId: 'v_pub_file~v2-1.123', socialAccountId: 'acct-1',
    lastAttemptAt: new Date('2026-10-24T15:00:06Z'), submittedAt: new Date('2026-10-24T15:00:06Z'),
    post: { caption: 'Running a small business means wearing a lot of hats, and managing social media is one heavy hat' },
  };
  const updates = []; const snapshots = [];
  const prisma = {
    postTarget: {
      findMany: async () => [target],
      updateMany: async (args) => { updates.push(args); return { count: 1 }; },
    },
    socialAccount: {
      findMany: async () => [],
      findUnique: async () => ({ id: 'acct-1', platform: 'TIKTOK', brandId: 'brand-1', historyImportedAt: new Date('2026-10-01T00:00:00Z'), historyCursor: null, brand: { organizationId: 'org-1' } }),
      update: async () => ({}),
    },
    platformVideo: { upsert: async () => ({}) },
    businessBrain: { updateMany: async () => ({ count: 0 }) },
    postPerformance: { createMany: async ({ data }) => { snapshots.push(...data); return { count: data.length }; } },
  };
  const statusCalls = [];
  const publishing = {
    ensureFreshAccessToken: async () => 'token',
    // Private Direct Post: PUBLISH_COMPLETE without publicaly_available_post_id.
    applyTikTokPublishStatus: async (_t, id) => { statusCalls.push(id); return { outcome: 'published' }; },
  };
  const realFetch = global.fetch;
  global.fetch = async (url) => {
    assert.match(String(url), /video\/list\/\?fields=id,title,create_time,view_count/);
    return new Response(JSON.stringify({ error: { code: 'ok' }, data: { has_more: false, cursor: 0, videos: [
      video('7300000000000000001', 'Your content workflow, rethought. ✨', '2026-10-24T14:00:05Z', 135),
      video('7300000000000000002', 'Running a small business means wearing a lot of hats, and managing social media is one hea', '2026-10-24T15:00:06Z', 142),
    ] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const service = new MetricsService(prisma, {}, publishing);
    const result = await service.syncTikTokMetrics();
    assert.deepEqual(result, { accountsChecked: 1, snapshotsCreated: 1, accountErrors: 0, videosStored: 2, idsRepaired: 0, historyImportsCompleted: 0 });
  } finally {
    global.fetch = realFetch;
  }
  assert.deepEqual(statusCalls, ['v_pub_file~v2-1.123']);
  // The id swap is guarded on the old publish id, so a concurrent change wins.
  assert.deepEqual(updates, [{ where: { id: 'target-1', providerPostId: 'v_pub_file~v2-1.123' }, data: { providerPostId: '7300000000000000002' } }]);
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].postTargetId, 'target-1');
  assert.equal(snapshots[0].views, 142);
});

// --- Rounded video ids and history import --------------------------------
// TikTok's publish status returns the public video id as a 19-digit JSON
// number. response.json() rounded it (every stored id ended in 000), so no
// post ever matched the video list and PostPerformance stayed empty.
const { parseJsonPreservingLongIntegers } = require('../apps/api/src/common/json-bigint.util');
const { matchRoundedVideoId } = require('../apps/api/src/metrics/metrics.service');
const { summarizeVideoHistory } = require('../apps/api/src/metrics/learning.service');

test('long integer ids survive parsing exactly; short numbers stay numbers', () => {
  const body = '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7432108765432101234],"uploaded_bytes":1048576},"error":{"code":"ok"}}';
  assert.equal(String(JSON.parse(body).data.publicaly_available_post_id[0]), '7432108765432101000'); // the old bug
  const parsed = parseJsonPreservingLongIntegers(body);
  assert.equal(parsed.data.publicaly_available_post_id[0], '7432108765432101234');
  assert.equal(parsed.data.uploaded_bytes, 1048576);
});

test('a float-rounded stored id is matched to its real video, and only to a near one', () => {
  const videos = [video('7432108765432101234', 'a', '2026-10-20T10:00:00Z', 50), video('7432108999999999999', 'b', '2026-10-21T10:00:00Z', 60)];
  assert.equal(matchRoundedVideoId('7432108765432101000', videos)?.id, '7432108765432101234');
  assert.equal(matchRoundedVideoId('7432100000000000000', videos), null);
  assert.equal(matchRoundedVideoId('v_pub_x', videos), null);
});

function historyPrisma({ account, targets = [], connected = [] }) {
  const calls = { updates: [], snapshots: [], upserts: [], accountUpdates: [], brainResets: [] };
  const prisma = {
    postTarget: {
      findMany: async () => targets,
      updateMany: async (args) => { calls.updates.push(args); return { count: 1 }; },
    },
    socialAccount: {
      findMany: async () => connected,
      findUnique: async () => account,
      update: async (args) => { calls.accountUpdates.push(args); return {}; },
    },
    platformVideo: { upsert: async (args) => { calls.upserts.push(args); return {}; } },
    businessBrain: { updateMany: async (args) => { calls.brainResets.push(args); return { count: 1 }; } },
    postPerformance: { createMany: async ({ data }) => { calls.snapshots.push(...data); return { count: data.length }; } },
  };
  return { prisma, calls };
}

test('sync repairs a rounded id, records its stats, and imports videos posted outside Oyinca', async () => {
  const account = { id: 'acct-1', platform: 'TIKTOK', brandId: 'brand-1', historyImportedAt: null, historyCursor: null, brand: { organizationId: 'org-1' } };
  const target = { id: 'target-1', providerPostId: '7432108765432101000', socialAccountId: 'acct-1', lastAttemptAt: new Date('2026-10-20T10:00:00Z'), submittedAt: new Date('2026-10-20T10:00:00Z'), post: { caption: 'Our new jollof recipe is here' } };
  const { prisma, calls } = historyPrisma({ account, targets: [target], connected: [{ id: 'acct-1' }] });
  const publishing = { ensureFreshAccessToken: async () => 'token', applyTikTokPublishStatus: async () => { throw new Error('not called for numeric ids'); } };
  const realFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ error: { code: 'ok' }, data: { has_more: false, cursor: 1700000000000, videos: [
    video('7432108765432101234', 'Our new jollof recipe is here', '2026-10-20T10:00:05Z', 420),
    { ...video('7100000000000000001', '', '2025-12-01T19:30:00Z', 9000), video_description: 'Posted long before Oyinca' },
  ] } }), { status: 200 });
  try {
    const result = await new MetricsService(prisma, {}, publishing).syncTikTokMetrics();
    assert.deepEqual(result, { accountsChecked: 1, snapshotsCreated: 1, accountErrors: 0, videosStored: 2, idsRepaired: 1, historyImportsCompleted: 1 });
  } finally { global.fetch = realFetch; }
  assert.deepEqual(calls.updates, [{ where: { id: 'target-1', providerPostId: '7432108765432101000' }, data: { providerPostId: '7432108765432101234' } }]);
  assert.equal(calls.snapshots[0].postTargetId, 'target-1');
  assert.equal(calls.snapshots[0].views, 420);
  // Both videos are stored; only the Oyinca one links to its post.
  const byId = Object.fromEntries(calls.upserts.map((u) => [u.create.platformVideoId, u.create]));
  assert.equal(byId['7432108765432101234'].postTargetId, 'target-1');
  assert.equal(byId['7100000000000000001'].postTargetId, undefined);
  assert.equal(byId['7100000000000000001'].caption, 'Posted long before Oyinca');
  assert.equal(byId['7100000000000000001'].views, 9000);
  assert.equal(byId['7100000000000000001'].organizationId, 'org-1');
  // Whole history fit in one page: import marked complete, learner told to re-read.
  assert.equal(calls.accountUpdates[0].data.historyCursor, null);
  assert.ok(calls.accountUpdates[0].data.historyImportedAt instanceof Date);
  assert.deepEqual(calls.brainResets, [{ where: { brandId: 'brand-1' }, data: { lastLearnedAt: null } }]);
});

test('an account with no Oyinca posts still has its history imported, resuming from the saved cursor', async () => {
  const account = { id: 'acct-2', platform: 'TIKTOK', brandId: 'brand-2', historyImportedAt: null, historyCursor: '1690000000000', brand: { organizationId: 'org-2' } };
  const { prisma, calls } = historyPrisma({ account, connected: [{ id: 'acct-2' }] });
  const publishing = { ensureFreshAccessToken: async () => 'token', applyTikTokPublishStatus: async () => ({ outcome: 'processing' }) };
  const cursorsAsked = [];
  let n = 0;
  const realFetch = global.fetch;
  global.fetch = async (_url, init) => {
    cursorsAsked.push(JSON.parse(init.body).cursor ?? null);
    n++;
    return new Response(JSON.stringify({ error: { code: 'ok' }, data: { has_more: true, cursor: 1680000000000 - n, videos: [video(`71000000000000${String(n).padStart(5, '0')}`, `old video ${n}`, '2025-06-01T12:00:00Z', 100 + n)] } }), { status: 200 });
  };
  try {
    const result = await new MetricsService(prisma, {}, publishing).syncTikTokMetrics();
    assert.equal(result.accountsChecked, 1);
    assert.equal(result.historyImportsCompleted, 0);
    assert.equal(result.snapshotsCreated, 0);
  } finally { global.fetch = realFetch; }
  // 2 newest pages, then 10 history pages starting from the saved cursor.
  assert.equal(cursorsAsked.length, 12);
  assert.equal(cursorsAsked[0], null);
  assert.equal(cursorsAsked[2], 1690000000000);
  // Not finished: the next cursor is saved for tomorrow's run.
  assert.equal(calls.accountUpdates[0].data.historyCursor, String(1680000000000 - 12));
  assert.equal(calls.accountUpdates[0].data.historyImportedAt, undefined);
  assert.equal(calls.upserts.length, 12);
});

test('history summary: baseline, best window and weekday only with enough evidence', () => {
  const now = Date.parse('2026-11-01T12:00:00Z');
  const v = (iso, views) => ({ postedAt: new Date(iso), views, likes: Math.round(views / 10), comments: 0, shares: 0 });
  // Lagos is UTC+1. Evening (19:00-21:59 local) videos do much better.
  const rows = [];
  for (let d = 1; d <= 6; d++) rows.push(v(`2026-10-${String(d).padStart(2, '0')}T19:00:00Z`, 2000)); // 20:00 Lagos
  for (let d = 7; d <= 18; d++) rows.push(v(`2026-10-${String(d).padStart(2, '0')}T08:00:00Z`, 500)); // 09:00 Lagos
  const s = summarizeVideoHistory(rows, 'Africa/Lagos', now);
  assert.match(s.baseline, /Across 18 past TikTok videos, a typical video gets 500 views, with 10\.0% engagement/);
  assert.match(s.bestWindow, /between 18:00 and 21:00 \(Africa\/Lagos\) did best: a median of 2,000 views against 500 overall \(6 of 18 videos\)/);
  // Videos younger than 48 hours are left out; too few videos gives no claims.
  assert.deepEqual(summarizeVideoHistory([v('2026-10-31T20:00:00Z', 99999)], 'Africa/Lagos', now), {});
  const few = summarizeVideoHistory(rows.slice(0, 8), 'Africa/Lagos', now);
  assert.ok(few.baseline && !few.bestWindow && !few.bestDay);
  // An unknown time zone falls back to UTC instead of throwing.
  assert.ok(summarizeVideoHistory(rows, 'Not/AZone', now).baseline);
});
