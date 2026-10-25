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
    socialAccount: { findUnique: async () => ({ id: 'acct-1', platform: 'TIKTOK' }) },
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
    assert.deepEqual(result, { accountsChecked: 1, snapshotsCreated: 1, accountErrors: 0 });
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
