// Real-Postgres check (audit 25 Oct, retry burn): a 50-post backlog during a
// TikTok outage must not chain passes or use up posts' attempts in seconds.
// Failures are not progress (no continuation), and a just-failed target waits
// RETRY_GAP_MS before a pass tries it again; after the gap it is retried.
// Usage: TEST_DATABASE_URL=postgresql://... node tests/integration/publish-retry-gap.pg.cjs
const assert = require('node:assert/strict');
const h = require('./phase1/harness.cjs');

(async () => {
  await h.reset();
  const y = await h.seedTenant('y');
  const yPost = await h.seedPost(y, { scheduledAt: new Date(Date.now() - 300e3) });
  const x = await h.seedTenant('x');
  for (let i = 0; i < 50; i++) await h.seedPost(x, { scheduledAt: new Date(Date.now() - 30e3) });
  for (let i = 0; i < 200; i++) h.mock.fault('videoInit', 'rejectBeforeAccept');
  const pub = h.makePublisher();

  const first = await pub.publishDuePosts();
  assert.equal(first.published, 0);
  assert.equal(first.moreWork, false, 'an all-failed pass does not continue');
  // Even if something triggers passes back to back, just-failed targets are skipped.
  const again = await pub.publishDuePosts();
  assert.equal(again.failed, 0, 'no target retried inside the gap');
  let s = await h.state(yPost.post.id);
  assert.equal(s.targets[0].attempts, 1);
  assert.equal(s.targets[0].status, 'PENDING');
  assert.equal(await h.prisma.engineEvent.count({ where: { type: 'PUBLISH_FAILED' } }), 0, 'nothing permanently failed');

  // After the gap TikTok has recovered: the post is retried and published.
  h.mock.calls.length = 0;
  await h.prisma.postTarget.updateMany({ data: { lastAttemptAt: new Date(Date.now() - 5 * 60e3) } });
  h.mock.plan = {};
  const later = await pub.publishDuePosts();
  assert.equal(later.published, 50, 'a full batch retried and published after the gap');
  assert.equal(later.moreWork, true, 'real progress with work left continues');
  const last = await pub.publishDuePosts();
  assert.equal(last.published, 1);
  assert.equal(last.moreWork, false);
  console.log(`PASS outage: 1 attempt per post, no continuation, 0 permanent failures; retried after the gap (published=${later.published}, failed=${later.failed})`);
  await h.prisma.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
