// Publish backlog continuation (resilience audit F11).
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { dispatchPublishContinuation } = require('../apps/api/src/engine/media-dispatch');

test('the continuation is one QStash message to publish-due, one pass at a time, no retries', async () => {
  const saved = { ...process.env }; const original = global.fetch; let call;
  Object.assign(process.env, { QSTASH_TOKEN: 'qs-test', CRON_SECRET: 'cron-test', APP_URL: 'https://oyinca.test', QSTASH_URL: 'https://qstash.test' });
  global.fetch = async (url, init) => { call = { url, init }; return { ok: true, text: async () => '' }; };
  try { await dispatchPublishContinuation(); } finally { global.fetch = original; process.env = saved; }
  assert.equal(call.url, 'https://qstash.test/v2/publish/https://oyinca.test/api/cron/publish-due');
  assert.equal(call.init.headers['Upstash-Forward-Authorization'], 'Bearer cron-test');
  assert.equal(call.init.headers['Upstash-Retries'], '0');
  assert.equal(call.init.headers['Upstash-Flow-Control-Value'], 'parallelism=1');
});

test('only the scheduled pass continues, only after something published (failures are not progress), and a failed dispatch never fails the run', () => {
  const pub = fs.readFileSync(path.join(__dirname, '../apps/api/src/queue/publishing.service.ts'), 'utf8');
  assert.match(pub, /const moreWork = \(deadlineHit \|\| dueScheduled\.length >= DUE_BATCH_SIZE \|\| stalePublishing\.length >= DUE_BATCH_SIZE\)\s*&& published > 0;/);
  // Just-failed targets wait out the retry gap before a pass tries them again.
  assert.match(pub, /t\.status === TargetStatus\.PENDING &&\s*!\(t\.lastAttemptAt && t\.lastAttemptAt\.getTime\(\) > Date\.now\(\) - RETRY_GAP_MS\)/);
  const cron = fs.readFileSync(path.join(__dirname, '../apps/api/src/cron/cron.controller.ts'), 'utf8');
  assert.match(cron, /if \(\(result as \{ moreWork\?: boolean \}\)\?\.moreWork\) \{/);
  assert.match(cron, /dispatchPublishContinuation\(\)\.then\(\(\) => true\)\.catch\(/);
  // dashboard-triggered passes (getPosts) never dispatch
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../apps/api/src/posts/posts.service.ts'), 'utf8'), /dispatchPublishContinuation/);
});
