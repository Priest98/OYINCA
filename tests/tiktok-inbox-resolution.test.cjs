// TikTok inbox uploads (resilience audit F7): checked in the 5-minute status
// pass after Direct Posts, resolved when the creator posts, and closed as an
// unclear outcome (Retry asks "Is this already on TikTok?") after 7 days.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PublishingService } = require('../apps/api/src/queue/publishing.service');

const quiet = { log() {}, warn() {}, error() {} };
const DAY = 24 * 60 * 60 * 1000;

function withTikTokStatus(status, fn) {
  const original = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ error: { code: 'ok' }, data: { status } }) });
  return Promise.resolve(fn()).finally(() => { global.fetch = original; });
}

function publisher(sentDaysAgo) {
  const calls = { failed: [], confirmed: [] };
  const pub = Object.create(PublishingService.prototype);
  pub.logger = quiet;
  pub.prisma = { postTarget: { findUnique: async () => ({ submittedAt: new Date(Date.now() - sentDaysAgo * DAY), lastAttemptAt: null }) } };
  pub.failTikTokPublication = async (id, reason, options) => { calls.failed.push({ id, reason, options }); };
  pub.confirmTikTokPublication = async (id) => { calls.confirmed.push(id); };
  return { pub, calls };
}

test('an inbox upload still waiting is left alone for the first 7 days, measured from when it was sent', async () => {
  const { pub, calls } = publisher(6);
  // the post was created long before it was sent: creation time must not count
  const createdLongAgo = new Date(Date.now() - 30 * DAY);
  await withTikTokStatus('SEND_TO_USER_INBOX', async () => {
    assert.deepEqual(await pub.applyTikTokPublishStatus('tok', 'inbox:v_1', 't1', createdLongAgo), { outcome: 'inbox' });
  });
  assert.equal(calls.failed.length, 0);
});

test('after 7 days unfinished it closes as an unclear outcome, so Retry asks before sending again', async () => {
  const { pub, calls } = publisher(8);
  await withTikTokStatus('SEND_TO_USER_INBOX', async () => {
    assert.deepEqual(await pub.applyTikTokPublishStatus('tok', 'inbox:v_2', 't2', new Date()), { outcome: 'failed' });
  });
  assert.equal(calls.failed.length, 1);
  assert.deepEqual(calls.failed[0].options, { unresolved: true });
  assert.match(calls.failed[0].reason, /If you posted it there, it’s already live/);
});

test('when the creator posts from the inbox, it is confirmed as published', async () => {
  const { pub, calls } = publisher(2);
  await withTikTokStatus('PUBLISH_COMPLETE', async () => {
    assert.deepEqual(await pub.applyTikTokPublishStatus('tok', 'inbox:v_3', 't3', new Date()), { outcome: 'published' });
  });
  assert.deepEqual(calls.confirmed, ['t3']);
});

test('the 5-minute pass checks Direct Posts first and inbox uploads with the remaining budget', async () => {
  const queries = [];
  const pub = Object.create(PublishingService.prototype);
  pub.logger = quiet;
  const direct = Array.from({ length: 3 }, (_, i) => ({ id: `d${i}`, providerPostId: `v_d${i}`, socialAccountId: 'a', socialAccount: {}, lastAttemptAt: new Date() }));
  const inbox = [{ id: 'i0', providerPostId: 'inbox:v_i0', socialAccountId: 'a', socialAccount: {}, lastAttemptAt: new Date() }];
  pub.prisma = { postTarget: { findMany: async (q) => { queries.push(q); return q.where.providerPostId?.startsWith ? inbox : direct; } } };
  pub.ensureFreshAccessToken = async () => 'tok';
  const checked = [];
  pub.applyTikTokPublishStatus = async (_t, providerId) => { checked.push(providerId); return { outcome: 'processing' }; };
  const result = await pub.reconcileTikTokDirectPosts(Date.now() + 60_000);
  assert.deepEqual(checked, ['v_d0', 'v_d1', 'v_d2', 'inbox:v_i0']);
  assert.equal(result.checked, 4);
  assert.equal(queries[1].take, 20 - 3, 'inbox uses only what Direct Posts left');
});

test('a full Direct Post budget leaves inbox uploads for the next pass', async () => {
  const pub = Object.create(PublishingService.prototype);
  pub.logger = quiet;
  const direct = Array.from({ length: 20 }, (_, i) => ({ id: `d${i}`, providerPostId: `v_d${i}`, socialAccountId: 'a', socialAccount: {}, lastAttemptAt: new Date() }));
  let inboxQueried = false;
  pub.prisma = { postTarget: { findMany: async (q) => { if (q.where.providerPostId?.startsWith) inboxQueried = true; return direct; } } };
  pub.ensureFreshAccessToken = async () => 'tok';
  pub.applyTikTokPublishStatus = async () => ({ outcome: 'processing' });
  await pub.reconcileTikTokDirectPosts(Date.now() + 60_000);
  assert.equal(inboxQueried, false);
});
