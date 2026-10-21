// Real-Postgres check for TikTok inbox uploads (resilience audit F7): an inbox
// upload unfinished after 7 days closes as an unclear outcome, the post leaves
// "publishing", and a plain Retry is refused until the creator confirms it
// isn't already on TikTok. One sent 6 days ago is left alone.
// Usage: TEST_DATABASE_URL=postgresql://... node tests/integration/inbox-expiry.pg.cjs
const assert = require('node:assert/strict');
const h = require('./phase1/harness.cjs');

const DAY = 864e5;
const statusFetch = (status) => async (url) => {
  if (String(url).includes('/post/publish/status/fetch/')) return new Response(JSON.stringify({ error: { code: 'ok' }, data: { status } }), { status: 200 });
  throw new Error(`unexpected network call ${url}`);
};

(async () => {
  await h.reset();
  const t = await h.seedTenant('inbox');
  const pub = h.makePublisher();
  const engine = h.makeEngine(pub);
  const seed = async (daysAgo) => {
    const { post, target } = await h.seedPost(t, { kind: 'video', status: 'PUBLISHING' });
    await h.prisma.postTarget.update({ where: { id: target.id }, data: { status: 'PUBLISHING', providerPostId: `inbox:v_${target.id}`, submittedAt: new Date(Date.now() - daysAgo * DAY), lastAttemptAt: new Date(Date.now() - daysAgo * DAY) } });
    return { post, target };
  };
  const old = await seed(8);
  const recent = await seed(6);

  global.fetch = statusFetch('SEND_TO_USER_INBOX');
  const result = await pub.reconcileTikTokDirectPosts(Date.now() + 30_000);
  assert.equal(result.checked, 2, 'inbox uploads are checked in the 5-minute pass');

  const oldState = await h.state(old.post.id);
  assert.equal(oldState.post, 'FAILED');
  assert.equal(oldState.targets[0].status, 'FAILED');
  assert.equal(oldState.targets[0].unresolved, true, 'closed as an unclear outcome');
  const recentState = await h.state(recent.post.id);
  assert.equal(recentState.targets[0].status, 'PUBLISHING', 'six days in: still waiting');

  await assert.rejects(engine.retryPost(t.brand.id, old.post.id), (e) => e?.response?.code === 'PUBLISH_OUTCOME_UNRESOLVED');
  console.log('PASS 8-day inbox upload closes as unclear; 6-day one keeps waiting; plain Retry refused until confirmed');

  // The creator posts the recent one from the inbox: next pass marks it published.
  global.fetch = statusFetch('PUBLISH_COMPLETE');
  await pub.reconcileTikTokDirectPosts(Date.now() + 30_000);
  const posted = await h.state(recent.post.id);
  assert.equal(posted.targets[0].status, 'PUBLISHED');
  console.log('PASS inbox upload finished in TikTok is marked published on the next pass');

  global.fetch = h.realFetch;
  await h.prisma.$disconnect();
})().catch(async (e) => { console.error(e); process.exit(1); });
