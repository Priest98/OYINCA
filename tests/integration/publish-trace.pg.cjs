// Real-Postgres: 10 concurrent deliveries of one target produce exactly one
// attempt id in the logs (the one claim), all under the same pass id.
// Usage: TEST_DATABASE_URL=postgresql://... node tests/integration/publish-trace.pg.cjs
const assert = require('node:assert/strict');
const h = require('./phase1/harness.cjs');
const { publishTrace } = require('../../apps/api/src/common/publish-trace');

(async () => {
  await h.reset();
  const t = await h.seedTenant('trace');
  const { target } = await h.seedPost(t, { kind: 'video' });
  const pub = h.makePublisher();
  const lines = [];
  const rec = (m) => lines.push(`${publishTrace.label()}${m}`);
  pub.logger = { log: rec, warn: rec, error: rec, debug() {} };
  await publishTrace.run({ pass: 'pass_test' }, () => Promise.all(Array.from({ length: 10 }, () => pub.publishOne(target.id))));
  if (process.env.DEBUG_TRACE) console.log(lines.join('\n'));
  const attempts = new Set(lines.map((l) => /attempt=([^\s\]]+)/.exec(l)?.[1]).filter(Boolean));
  assert.equal(h.mock.calls.filter((c) => /publish\/(video|content)\/init/.test(c.url)).length, 1, 'sent once');
  assert.equal(attempts.size, 1, `one attempt id, got ${[...attempts]}`);
  assert.ok(lines.filter((l) => l.includes('attempt=')).every((l) => l.startsWith('[pass=pass_test')));
  console.log(`PASS 10 concurrent deliveries -> 1 send, 1 attempt id (${[...attempts][0]}), ${lines.length} log lines all under pass_test`);
  await h.prisma.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
