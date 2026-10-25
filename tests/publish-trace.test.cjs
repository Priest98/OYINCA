// Publish correlation (resilience audit F13): one pass id, one attempt id per
// claim, carried by every PublishingService log line and the failure alert.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { publishTrace, attemptId, newPassId } = require('../apps/api/src/common/publish-trace');
const { PublishFailureAlertsListener } = require('../apps/api/src/health/publish-failure-alerts.listener');

test('attempts inside one pass share its id and never see each other\'s attempt', async () => {
  const seen = [];
  await publishTrace.run({ pass: 'pass_x' }, async () => {
    await Promise.all(['t1aaaaaa-1', 't2bbbbbb-2'].map((id, i) => publishTrace.run({}, async () => {
      await new Promise((r) => setTimeout(r, 5 * (2 - i)));
      publishTrace.set({ post: `p${i}`, attempt: attemptId(id, new Date(1_700_000_000_000 + i)) });
      await new Promise((r) => setTimeout(r, 5));
      seen.push(publishTrace.label());
    })));
    assert.equal(publishTrace.current().attempt, undefined, 'an attempt never leaks into the pass scope');
  });
  assert.equal(seen.length, 2);
  assert.ok(seen.every((l) => l.startsWith('[pass=pass_x post=p')));
  assert.notEqual(seen[0], seen[1]);
  assert.equal(publishTrace.label(), '', 'nothing outside a scope');
  assert.match(newPassId(), /^pass_[a-z0-9]+$/);
});

test('the failure alert carries the trace of the attempt that failed', async () => {
  const sent = [];
  const listener = new PublishFailureAlertsListener({ send: async (t) => { sent.push(t); return true; } });
  listener.logger = { warn() {} };
  await publishTrace.run({ pass: 'pass_y', attempt: 'abcd1234.k9' }, () =>
    listener.onActivity({ type: 'PUBLISH_FAILED', brandId: 'b1', postId: 'p9', message: 'boom' }));
  assert.match(sent[0], /Trace: <code>pass_y abcd1234\.k9<\/code>/);
});

test('PublishingService logs through the traced logger and scopes passes and attempts', () => {
  const src = require('node:fs').readFileSync(path.join(__dirname, '../apps/api/src/queue/publishing.service.ts'), 'utf8');
  assert.match(src, /private readonly logger: Logger = new TracedLogger\(PublishingService\.name\)/);
  assert.match(src, /publishTrace\.run\(\{ pass: newPassId\(\) \}/);
  assert.match(src, /attempt: attemptId\(target\.id, myClaim\)/);
});
