// Phase 1 publishing-pipeline regressions (fast, no database). The full
// failure-injection suite against real Postgres is tests/integration/phase1/attack.pg.cjs.
const path = require('node:path');
const fs = require('node:fs');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PublishingService, PublishOutcomeUnknownError, TikTokApiError, ClaimLostError } = require('../apps/api/src/queue/publishing.service');
const { EngineService } = require('../apps/api/src/engine/engine.service');

const quiet = { log() {}, warn() {}, error() {} };
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body, headers: { get: () => null } });

// ---- Defect 1 (FP-21): Retry re-sent posts whose outcome was unknown.
function engineWith({ unresolved }) {
  const calls = { reset: [], published: 0 };
  const svc = Object.create(EngineService.prototype);
  svc.logger = quiet;
  svc.getBrandPostOrThrow = async () => ({ id: 'p1', brandId: 'b1', status: 'FAILED', caption: 'c' });
  svc.runPublishPreflight = async () => {};
  svc.logEvent = async () => {};
  svc.prisma = {
    postTarget: {
      count: async ({ where }) => (where.unresolvedAt ? unresolved : 0),
      updateMany: async (a) => { calls.reset.push(a); return { count: 1 }; },
      findMany: async () => [{ id: 't1', platform: 'TIKTOK' }],
    },
    post: { update: async (a) => ({ id: 'p1', ...a.data }), updateMany: async () => ({ count: 1 }), findUnique: async () => ({ id: 'p1', status: 'PUBLISHED' }) },
    postMedia: { findMany: async () => [] },
    mediaAsset: { updateMany: async () => ({}) },
  };
  svc.publishingService = { publishOne: async () => { calls.published++; } };
  return { svc, calls };
}

test('Retry refuses to re-send an unresolved post until the creator confirms it is not live', async () => {
  const { svc, calls } = engineWith({ unresolved: 1 });
  await assert.rejects(svc.retryPost('b1', 'p1'), (e) => e.getStatus?.() === 409 && /PUBLISH_OUTCOME_UNRESOLVED/.test(JSON.stringify(e.getResponse())));
  assert.equal(calls.published, 0);
  assert.equal(calls.reset.length, 0, 'nothing reset to PENDING');
});

test('with the creator confirmation, Retry clears the unresolved mark and sends once', async () => {
  const { svc, calls } = engineWith({ unresolved: 1 });
  await svc.retryPost('b1', 'p1', { confirmNotPublished: true });
  assert.equal(calls.published, 1);
  assert.deepEqual(calls.reset[0].data, { status: 'PENDING', unresolvedAt: null, submittedAt: null });
});

test('an ordinary failed post still retries without any confirmation', async () => {
  const { svc, calls } = engineWith({ unresolved: 0 });
  await svc.retryPost('b1', 'p1');
  assert.equal(calls.published, 1);
});

test('the API passes the confirmation through and the dashboard asks the creator to check TikTok first', () => {
  assert.match(read('apps/api/src/posts/posts.controller.ts'), /confirmNotPublished: body\?\.confirmNotPublished === true/);
  const ui = read('apps/web/src/components/dashboard/FailedPosts.tsx');
  assert.match(ui, /It&rsquo;s not on {checkingPlatform}, send again/);
  assert.match(ui, /status === 409/);
});

// ---- Defect 3 (FP-14/FP-16): ambiguous answers to the publishing call were retried.
function photoService() { const s = Object.create(PublishingService.prototype); s.logger = quiet; return s; }
const photoHooks = { onInitiated: async () => {}, beforeSubmit: async () => {} };

test('a server error, unreadable body or dropped connection on the photo publish is an unknown outcome', async (t) => {
  const svc = photoService();
  for (const reply of [async () => json(502, {}), async () => ({ status: 200, ok: true, json: async () => { throw new SyntaxError('bad'); } }), async () => { throw new TypeError('fetch failed'); }]) {
    t.mock.method(global, 'fetch', reply);
    await assert.rejects(svc.publishTikTokPhoto('tok', ['https://x/a.png'], { privacy_level: 'SELF_ONLY' }, 'cap', photoHooks), (e) => e instanceof PublishOutcomeUnknownError);
    t.mock.restoreAll();
  }
});

test('a definite TikTok refusal of the photo publish stays an ordinary, typed error', async (t) => {
  const svc = photoService();
  t.mock.method(global, 'fetch', async () => json(403, { error: { code: 'spam_risk_too_many_posts', message: 'limit', log_id: 'x' } }));
  await assert.rejects(svc.publishTikTokPhoto('tok', ['https://x/a.png'], { privacy_level: 'SELF_ONLY' }, 'cap', photoHooks), (e) => e instanceof TikTokApiError && e.code === 'spam_risk_too_many_posts');
});

test('a server error on the video upload is an unknown outcome (the saved publish id lets status decide)', async (t) => {
  const svc = photoService();
  const saved = [];
  t.mock.method(global, 'fetch', async (url, init) => {
    if (String(url).includes('blob')) return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8), headers: { get: () => 'video/mp4' } };
    if (String(url).includes('/video/init/')) return json(200, { error: { code: 'ok' }, data: { publish_id: 'v1', upload_url: 'https://upload.test/v1' } });
    return { ok: false, status: 503 };
  });
  await assert.rejects(svc.publishTikTokVideo('tok', 'https://blob.test/v.mp4', { privacy_level: 'SELF_ONLY' }, { onInitiated: async (id) => saved.push(id), beforeSubmit: async () => {}, beforeUpload: async () => {} }), (e) => e instanceof PublishOutcomeUnknownError);
  assert.deepEqual(saved, ['v1'], 'publish id saved before the upload');
});

// ---- Defect 4 (FP-17): "401" inside a log_id triggered an immediate second publish.
test('only a definite token refusal counts as an auth error', () => {
  const svc = photoService();
  assert.equal(svc.isTikTokAuthError(new TikTokApiError('x', 401, 'access_token_invalid')), true);
  assert.equal(svc.isTikTokAuthError(new TikTokApiError('x', 400, 'token_expired')), true);
  assert.equal(svc.isTikTokAuthError(new Error('Something went wrong | code: internal_error | log_id: 20261017144012401')), false);
  assert.equal(svc.isTikTokAuthError(new PublishOutcomeUnknownError('TIKTOK')), false);
});

// ---- Defect 2 (FP-23/FP-25): a resumed run published after losing its claim.
test('a run that lost its claim before sending calls nothing and writes no outcome', async () => {
  const calls = { platform: 0, writes: [] };
  const svc = Object.create(PublishingService.prototype);
  svc.logger = quiet; svc.events = { emit() {} };
  const target = { id: 't1', postId: 'p1', platform: 'TIKTOK', status: 'PENDING', providerPostId: null, socialAccountId: 'acc', platformSpecificMetadata: null,
    socialAccount: { id: 'acc', status: 'CONNECTED', grantedScopes: ['video.upload', 'video.publish'], refreshToken: 'r' },
    post: { brandId: 'b1', caption: 'c', hashtags: [], media: [{ order: 0, asset: { id: 'a1', blobUrl: 'https://blob/x.mp4', mimeType: 'video/mp4' } }] } };
  svc.prisma = {
    $queryRaw: async (s) => (s.join('?').includes('"PostTarget"') ? [{ status: 'PENDING', submittedAt: null, providerPostId: null }] : [{ status: 'SCHEDULED' }]),
    $transaction: async (fn) => fn(svc.prisma),
    postTarget: {
      findUnique: async () => target,
      // the claim succeeds; every later ownership check (fence) finds another owner
      updateMany: async ({ data }) => { calls.writes.push(data); return { count: data.attemptCount ? 1 : 0 }; },
      update: async (a) => { calls.writes.push(a.data); return a; },
    },
    post: { updateMany: async () => ({}) },
    engineEvent: { create: async ({ data }) => data },
  };
  svc.ensureFreshAccessToken = async () => 'tok';
  svc.mediaOptimization = { getOptimizedUrl: async () => null };
  svc.publishToTikTok = async (_t, _c, _u, _m, options) => { await options.beforeSubmit(false); calls.platform++; return 'id'; };
  await svc.publishOne('t1');
  assert.equal(calls.platform, 0);
  assert.ok(!calls.writes.some((d) => d.status === 'FAILED' || d.status === 'PUBLISHED'), 'no outcome written by the run that lost ownership');
  assert.ok(new ClaimLostError() instanceof Error);
});

// ---- Defect 5 (FP-01): waiting inbox posts could starve due posts.
test('due posts are selected by their own ordered query, apart from posts waiting on TikTok', async () => {
  const queries = [];
  const svc = Object.create(PublishingService.prototype);
  svc.logger = quiet;
  svc.prisma = { post: { findMany: async (q) => { queries.push(q); return []; } } };
  svc.reconcileTikTokDirectPosts = async () => ({ checked: 0, resolved: 0 });
  await svc.publishDuePosts();
  const scheduled = queries.find((q) => q.where.status === 'SCHEDULED');
  const stale = queries.find((q) => q.where.status === 'PUBLISHING');
  assert.deepEqual(scheduled.orderBy, { scheduledAt: 'asc' });
  assert.ok(stale.where.OR.length >= 3, 'stale PUBLISHING posts only when they have work to do');
  assert.ok(!JSON.stringify(stale.where).includes('"claimedAt":null'), 'posts waiting on TikTok (no claim) are not re-selected');
});

// ---- Defect 6 (FP-27): concurrent confirmations recorded success twice.
test('a second confirmation of the same job records nothing', async () => {
  let logs = 0;
  const svc = Object.create(PublishingService.prototype);
  svc.events = { emit() {} };
  svc.prisma = {
    postTarget: { findUnique: async () => ({ id: 't1', platform: 'TIKTOK', status: 'PUBLISHING', postId: 'p1', post: { brandId: 'b1' } }), updateMany: async () => ({ count: 0 }) },
    publishingLog: { create: async () => { logs++; } },
    engineEvent: { create: async () => { throw new Error('no event expected'); } },
    $transaction: async (fn) => fn(svc.prisma),
  };
  svc.finalizeIfComplete = async () => { throw new Error('no finalize expected'); };
  await svc.confirmTikTokPublication('t1');
  assert.equal(logs, 0);
});

// ---- Defect 7 (FP-10): a TikTok outage on creator_info failed the post permanently.
test('a TikTok outage on creator info is retryable, not a changed setting', async (t) => {
  const svc = photoService();
  t.mock.method(global, 'fetch', async () => json(503, {}));
  await assert.rejects(svc.fetchTikTokCreatorInfo('tok'), (e) => !(e.name === 'TikTokTerminalPublishError') && /retry/i.test(e.message));
});

// ---- Defect 8 (FP-02): concurrent healing aborted the whole publish pass.
test('healing a target-less post tolerates a concurrent pass', () => {
  const src = read('apps/api/src/queue/publishing.service.ts');
  assert.match(src, /createMany\(\{\n\s+data: connected\.map[\s\S]*?skipDuplicates: true/);
  assert.match(src, /Skipping post \$\{post\.id\} this pass/);
});

test('the submission and unresolved markers are an additive migration', () => {
  const sql = read('apps/api/prisma/migrations/20261017150000_publish_submission_state/migration.sql');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "submittedAt"/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "unresolvedAt"/);
  // The only data change is the guarded backfill of submittedAt on claimed rows.
  const updates = sql.match(/UPDATE[\s\S]*?;/g) || [];
  assert.doesNotMatch(sql.replace(/UPDATE[\s\S]*?;/g, ''), /DROP|DELETE|NOT NULL/);
  assert.equal(updates.length, 1);
  assert.match(updates[0], /SET "submittedAt" = COALESCE\("claimedAt", now\(\)\)\s+WHERE "status" = 'PUBLISHING' AND "claimedAt" IS NOT NULL AND "submittedAt" IS NULL/);
});

// ---- Review finding 2 (FP-18): a failed success write after the platform accepted released the target for a re-send.
test('once the platform accepted, a failed success write never releases the target for another send', () => {
  const src = read('apps/api/src/queue/publishing.service.ts');
  const set = src.indexOf('sentProviderPostId = providerPostId;');
  const guard = src.indexOf('if (sentProviderPostId) {');
  const release = src.indexOf('status: isTerminal ? TargetStatus.FAILED : TargetStatus.PENDING');
  assert.ok(set > 0 && guard > 0 && release > 0);
  assert.ok(guard < release, 'the sent guard must run before the release write');
  assert.match(src.slice(guard, release), /return;/);
});

// ---- Review finding 4: Instagram media_publish ambiguity was retried automatically.
test('a server error, unreadable body or id-less success on Instagram media_publish is an unknown outcome', async (t) => {
  const svc = photoService();
  svc.waitForInstagramContainerReady = async () => {};
  const replies = [async () => json(502, { error: {} }), async () => ({ status: 200, ok: true, json: async () => { throw new SyntaxError('bad'); } }), async () => json(200, {})];
  for (const publishReply of replies) {
    let call = 0;
    t.mock.method(global, 'fetch', async (...a) => (++call === 1 ? json(200, { id: 'c1' }) : publishReply(...a)));
    await assert.rejects(svc.publishToInstagram('ig1', 'tok', 'cap', ['https://x/a.jpg'], 'image/jpeg', 'b1', true, ['image/jpeg']), (e) => e instanceof PublishOutcomeUnknownError);
    t.mock.restoreAll();
  }
  let call = 0;
  t.mock.method(global, 'fetch', async () => (++call === 1 ? json(200, { id: 'c1' }) : json(400, { error: { message: 'Invalid parameter', code: 100 } })));
  await assert.rejects(svc.publishToInstagram('ig1', 'tok', 'cap', ['https://x/a.jpg'], 'image/jpeg', 'b1', true, ['image/jpeg']), (e) => !(e instanceof PublishOutcomeUnknownError));
  t.mock.restoreAll();
});

// ---- Review finding 5: the dashboard never learned a post was unresolved.
test('the failed-posts list exposes unresolvedAt so the dashboard can ask before Retry', () => {
  assert.match(read('apps/api/src/posts/posts.service.ts'), /unresolvedAt: true/);
  assert.match(read('apps/web/src/components/dashboard/FailedPosts.tsx'), /Is this post already on \$\{checkingPlatform\}\?/);
});

// ---- Defect 9 (approval path): a legacy organization's first approval returned 500.
test('concurrent FREE-plan backfills for one organization both succeed', async () => {
  const { EntitlementsService } = require('../apps/api/src/billing/entitlements.service');
  const svc = Object.create(EntitlementsService.prototype);
  svc.logger = quiet;
  let rows = 0;
  svc.prisma = { subscription: {
    findUnique: async () => null,
    create: async () => { if (rows++) { const e = new Error('Unique constraint failed'); e.code = 'P2002'; throw e; } return { id: 's1' }; },
    upsert: async () => ({ id: 's1', plan: 'FREE', status: 'ACTIVE' }),
  } };
  const [a, b] = await Promise.all([svc.getSubscription('o1'), svc.getSubscription('o1')]);
  assert.equal(a.id, 's1'); assert.equal(b.id, 's1');
});
