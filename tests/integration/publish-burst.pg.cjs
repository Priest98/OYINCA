// Real-Postgres burst check (resilience audit F11): 120 posts due at once.
// Each pass takes at most one batch; it reports moreWork while a backlog
// remains (so the scheduler starts the next pass immediately via QStash),
// and stops reporting it once drained. Every post is sent exactly once.
// Usage: TEST_DATABASE_URL=postgresql://... node tests/integration/publish-burst.pg.cjs
const assert = require('node:assert/strict');
const h = require('./phase1/harness.cjs');

(async () => {
  await h.reset();
  const t = await h.seedTenant('burst');
  const posts = [];
  for (let i = 0; i < 120; i++) posts.push(await h.seedPost(t, { kind: 'video', scheduledAt: new Date(Date.now() - 60e3 - i) }));
  const pub = h.makePublisher();

  const passes = [];
  const started = Date.now();
  for (let i = 0; i < 10; i++) {
    const r = await pub.publishDuePosts();
    passes.push({ checked: r.checked, sent: r.published, moreWork: r.moreWork });
    if (!r.moreWork) break;
  }
  const ms = Date.now() - started;
  const inits = h.mock.calls.filter((c) => /publish\/(video|content)\/init/.test(c.url)).length;
  console.log(JSON.stringify({ passes, inits, ms }));

  assert.deepEqual(passes.map((p) => p.moreWork), [true, true, false], 'continues while a backlog remains, then stops');
  assert.equal(inits, 120, 'every post sent exactly once');
  const left = await h.prisma.post.count({ where: { brandId: t.brand.id, status: 'SCHEDULED' } });
  assert.equal(left, 0);
  // Nothing due: no continuation.
  const idle = await pub.publishDuePosts();
  assert.equal(idle.moreWork, false);
  console.log(`PASS 120 due posts drained in ${passes.length} back-to-back passes (${ms} ms locally), each sent once; idle pass does not continue`);
  await h.prisma.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
