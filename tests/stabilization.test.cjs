// Regression tests for the October 2026 stabilization audit. Each test pins a
// defect observed in production data (see docs/audits/2026-10-stabilization.md).
const path = require('node:path');
const fs = require('node:fs');
const root = path.join(__dirname, '..');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');

function withEnv(values, fn) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  const restore = () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  };
  try {
    const result = fn();
    if (result && typeof result.then === 'function') return result.finally(restore);
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

const { EncryptionService, isCredentialDecryptionError } = require('../apps/api/src/encryption/encryption.service');
const { deriveConnectionHealth } = require('../apps/api/src/oauth/connection-health');
const { dispatchMediaProcessing } = require('../apps/api/src/engine/media-dispatch');
const { HealthEngineService } = require('../apps/api/src/health/health-engine.service');
const { EngineJobsService } = require('../apps/api/src/engine/engine-jobs.service');
const { PublishingService } = require('../apps/api/src/queue/publishing.service');
const { MediaService } = require('../apps/api/src/media/media.service');
const { SupabaseRealtimeService } = require('../apps/api/src/engine/supabase-realtime.service');

test('credentials encrypted with a retired secret still decrypt after rotation', () => {
  const ciphertext = withEnv({ ENCRYPTION_SECRET: 'old-secret', ENCRYPTION_SECRET_PREVIOUS: undefined }, () => new EncryptionService().encrypt('token-123'));
  const rotated = withEnv({ ENCRYPTION_SECRET: 'new-secret', ENCRYPTION_SECRET_PREVIOUS: 'old-secret' }, () => new EncryptionService());
  assert.equal(rotated.decrypt(ciphertext), 'token-123');
  assert.match(rotated.encrypt('x').split(':')[0], /^[0-9a-f]{32}$/);
});

test('an unreadable credential raises a typed error instead of an OpenSSL message', () => {
  const ciphertext = withEnv({ ENCRYPTION_SECRET: 'old-secret' }, () => new EncryptionService().encrypt('token-123'));
  const service = withEnv({ ENCRYPTION_SECRET: 'new-secret', ENCRYPTION_SECRET_PREVIOUS: undefined }, () => new EncryptionService());
  assert.throws(() => service.decrypt(ciphertext), (error) => isCredentialDecryptionError(error) && !/authenticate data/.test(error.message));
  assert.equal(service.canDecrypt(ciphertext), false);
  assert.throws(() => service.decrypt('not-a-ciphertext'), (error) => isCredentialDecryptionError(error));
});

test('a lapsed TikTok access token with a refresh token is not a reconnect', () => {
  const lapsed = new Date(Date.now() - 60_000);
  const refreshable = deriveConnectionHealth({ status: 'CONNECTED', tokenExpiresAt: lapsed, refreshToken: 'enc' });
  assert.equal(refreshable.needsReauth, false);
  assert.equal(refreshable.health, 'CONNECTED');
  const dead = deriveConnectionHealth({ status: 'CONNECTED', tokenExpiresAt: lapsed, refreshToken: null });
  assert.equal(dead.health, 'REAUTH_REQUIRED');
  assert.equal(deriveConnectionHealth({ status: 'EXPIRED', tokenExpiresAt: null, refreshToken: 'enc' }).needsReauth, true);
});

test('media dispatch honors the QStash region URL and reports the rejection reason', async () => {
  await withEnv({ QSTASH_TOKEN: 't', CRON_SECRET: 's', APP_URL: 'https://app.example', QSTASH_URL: 'https://qstash-us-east-1.upstash.io/' }, async () => {
    const original = global.fetch;
    let url;
    global.fetch = async (input) => { url = String(input); return { ok: false, status: 401, text: async () => '{"error":"invalid token"}' }; };
    try {
      await assert.rejects(dispatchMediaProcessing('asset-1'), /HTTP 401: \{"error":"invalid token"\}/);
      assert.equal(url, 'https://qstash-us-east-1.upstash.io/v2/publish/https://app.example/api/cron/process-media/asset-1');
    } finally {
      global.fetch = original;
    }
  });
});

test('a scheduler run that completes with failed items is recorded as degraded', async () => {
  const rows = [];
  const service = new HealthEngineService({ healthCheckResult: { create: async ({ data }) => rows.push(data) } }, {});
  service.raiseIncident = async () => {};
  service.autoResolveIfOpen = async () => {};
  await service.recordSchedulerRun('process_media', Date.now(), { found: 4, processed: 0, failed: 4 });
  await service.recordSchedulerRun('publish_due', Date.now(), { checked: 1, failed: 0 });
  assert.equal(rows[0].status, 'DEGRADED');
  assert.match(rows[0].message, /4 failure/);
  assert.equal(rows[1].status, 'OK');
});

test('recovery sweep processes one upload inline when the queue rejects every dispatch', async () => {
  await withEnv({ QSTASH_TOKEN: 't', CRON_SECRET: 's', APP_URL: 'https://app.example', QSTASH_URL: undefined }, async () => {
    const original = global.fetch;
    global.fetch = async () => ({ ok: false, status: 401, text: async () => 'unauthorized' });
    const prisma = { mediaAsset: {
      findMany: async ({ where }) => (where.processingIntent === 'SINGLE' ? [{ id: 'a1' }, { id: 'a2' }] : []),
      updateMany: async () => ({ count: 0 }),
    } };
    const jobs = new EngineJobsService(prisma, {}, {}, {}, {}, {});
    const inline = [];
    jobs.processOneMedia = async (id) => { inline.push(id); return { status: 'READY' }; };
    try {
      const result = await jobs.processPendingMedia();
      assert.equal(result.failed, 2);
      assert.equal(result.processedInline, 1);
      assert.deepEqual(inline, ['a1']);
      assert.match(result.lastDispatchError, /HTTP 401/);
    } finally {
      global.fetch = original;
    }
  });
});

test('manual processing falls back to the inline pipeline when dispatch fails', async () => {
  await withEnv({ QSTASH_TOKEN: undefined, CRON_SECRET: undefined }, async () => {
    const asset = { id: 'a1', brandId: 'b1', linkedPostId: null, status: 'PENDING', mimeType: 'image/png', sizeBytes: 10, aiReservationOrgId: null, processingAttempts: 0 };
    const prisma = { mediaAsset: { findFirst: async () => asset, updateMany: async () => ({ count: 1 }) } };
    const ran = [];
    const service = new MediaService(prisma, {}, {}, { handleMediaUploaded: async (payload) => ran.push(payload.mediaAssetId) });
    await service.triggerProcessing('b1', 'a1');
    assert.deepEqual(ran, ['a1']);
  });
});

test('publish sweep finalizes a post whose targets all reached a terminal state', async () => {
  const finalized = [];
  // The stale-PUBLISHING query (separate from due SCHEDULED posts) returns it.
  const prisma = { post: { findMany: async (q) => (q.where.status === 'PUBLISHING' ? [{ id: 'p1', brandId: 'b1', status: 'PUBLISHING', targets: [{ id: 't1', status: 'FAILED', platform: 'TIKTOK', claimedAt: null }] }] : []) } };
  const service = new PublishingService(prisma);
  service.finalizeIfComplete = async (postId) => { finalized.push(postId); };
  const result = await service.publishDuePosts();
  assert.deepEqual(finalized, ['p1']);
  assert.equal(result.checked, 1);
});

test('an undecryptable token fails the target once and marks the connection for reconnect', async () => {
  const updates = { target: [], account: [], logs: [] };
  const target = {
    id: 't1', postId: 'p1', platform: 'TIKTOK', socialAccountId: 's1',
    socialAccount: { id: 's1', platform: 'TIKTOK', status: 'CONNECTED', accessToken: 'bad:bad:bad', refreshToken: null, tokenExpiresAt: new Date(Date.now() + 3_600_000), grantedScopes: ['video.upload', 'video.publish', 'user.info.basic'] },
    post: { brandId: 'b1', caption: 'c', hashtags: [], media: [{ order: 0, asset: { id: 'm1', blobUrl: 'https://blob/x.mp4', mimeType: 'video/mp4' } }] },
  };
  const prisma = {
    postTarget: {
      findUnique: async ({ select }) => (select ? { attemptCount: 1 } : target),
      // claim, fencing and release are all compare-and-set updates now
      updateMany: async (args) => { if (!args.data.attemptCount) updates.target.push(args.data); return { count: 1 }; },
      update: (args) => { updates.target.push(args.data); return args; },
      count: async () => 0,
    },
    post: { updateMany: async () => ({ count: 1 }) },
    engineEvent: { create: async ({ data }) => data },
    socialAccount: { update: async ({ data }) => { updates.account.push(data); } },
    publishingLog: { create: async (args) => { updates.logs.push(args.data); return args; } },
    mediaAsset: { update: async () => ({}) },
    $queryRaw: async (strings) => (strings.join('?').includes('"PostTarget"') ? [{ status: 'PENDING', submittedAt: null, providerPostId: null }] : [{ status: 'SCHEDULED' }]),
    $transaction: async (ops) => (typeof ops === 'function' ? ops(prisma) : ops),
  };
  const encryption = withEnv({ ENCRYPTION_SECRET: 'current' }, () => new EncryptionService());
  const service = new PublishingService(prisma, encryption, {}, { emit() {} });
  service.finalizeIfComplete = async () => {};
  await assert.rejects(service.publishOne('t1'));
  assert.equal(updates.target.find((u) => u.status)?.status, 'FAILED');
  assert.deepEqual(updates.account, [{ status: 'EXPIRED' }]);
  assert.match(updates.logs[0].errorMessage, /reconnected/);
  assert.doesNotMatch(updates.logs[0].errorMessage, /authenticate data/);
});

test('activity stream falls back to brand-scoped polling without a service-role key', async () => {
  await withEnv({ SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined }, async () => {
    const queries = [];
    const row = { id: 'e1', brandId: 'b1', type: 'APPROVAL_QUEUED', postId: null, mediaAssetId: null, message: 'm', createdAt: new Date() };
    const prisma = { engineEvent: { findMany: async (args) => { queries.push(args.where.brandId); return [row]; } } };
    const service = new SupabaseRealtimeService(prisma);
    const received = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no event')), 6_000);
      const sub = service.watchEngineEvents('b1').subscribe((event) => { clearTimeout(timer); sub.unsubscribe(); resolve(event); });
    });
    assert.equal(received.id, 'e1');
    assert.equal(typeof received.createdAt, 'string');
    assert.deepEqual([...new Set(queries)], ['b1']);
  });
});

test('no Supabase key is committed and the Data API lockdown migration covers every table', () => {
  const realtime = fs.readFileSync(path.join(root, 'apps/api/src/engine/supabase-realtime.service.ts'), 'utf8');
  assert.doesNotMatch(realtime, /eyJhbGciOi/);
  const migration = fs.readFileSync(path.join(root, 'apps/api/prisma/migrations/20261014100000_lock_down_supabase_data_api/migration.sql'), 'utf8');
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon/);
  assert.match(migration, /REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated/);
  const statements = migration.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
  assert.doesNotMatch(statements, /\b(DROP|TRUNCATE|DELETE)\b/i);
});

test('sessions issued before a password reset are rejected and req.user carries no credentials', async () => {
  await withEnv({ JWT_SECRET: 'test-secret' }, async () => {
    const { JwtStrategy } = require('../apps/api/src/auth/jwt.strategy');
    const user = { id: 'u1', email: 'a@b.c', passwordHash: 'hash', verificationToken: 'v', passwordResetToken: 'r', sessionVersion: 1 };
    const strategy = new JwtStrategy({ user: { findUnique: async () => user } });
    await assert.rejects(strategy.validate({ sub: 'u1', brandId: 'b1' }));
    await assert.rejects(strategy.validate({ sub: 'u1', brandId: 'b1', sv: 0 }));
    const current = await strategy.validate({ sub: 'u1', brandId: 'b1', sv: 1 });
    assert.equal(current.id, 'u1');
    assert.equal(current.brandId, 'b1');
    for (const field of ['passwordHash', 'verificationToken', 'passwordResetToken']) assert.equal(field in current, false);
  });
});

test('password reset bumps the session version and new sessions carry it', async () => {
  const { AuthService } = require('../apps/api/src/auth/auth.service');
  let update;
  const prisma = {
    user: {
      findUnique: async () => ({ id: 'u1', email: 'a@b.c', passwordResetExpiresAt: new Date(Date.now() + 60_000) }),
      update: async (args) => { update = args.data; },
    },
    organizationMember: { findFirst: async () => null },
  };
  let signed;
  const service = new AuthService(prisma, { sign: (payload) => { signed = payload; return 'jwt'; } }, {}, {});
  await service.resetPassword({ token: 't', newPassword: 'NewPassword1!' });
  assert.deepEqual(update.sessionVersion, { increment: 1 });
  await service.generateAuthResponse({ id: 'u1', email: 'a@b.c', sessionVersion: 3 });
  assert.equal(signed.sv, 3);
});

test('session tokens are not accepted from the query string', () => {
  const source = fs.readFileSync(path.join(root, 'apps/api/src/auth/jwt.strategy.ts'), 'utf8');
  assert.doesNotMatch(source, /query\?\.token/);
});

test('OAuth callbacks never attach credentials to another tenant or accept stale state', async () => {
  await withEnv({ JWT_SECRET: 'state-secret' }, async () => {
    const { OAuthService } = require('../apps/api/src/oauth/oauth.service');
    let created = false;
    const prisma = {
      brand: { findUnique: async () => null, create: async () => { created = true; return { id: 'other' }; } },
      organization: { findFirst: async () => ({ id: 'someone-elses-org' }) },
    };
    const service = new OAuthService(prisma, {}, {}, {}, {});
    await assert.rejects(service.ensureBrand('deleted-brand'), /no longer exists/);
    assert.equal(created, false);

    const fresh = service.buildState('b1');
    assert.equal(service.parseState(fresh).brandId, 'b1');
    const realNow = Date.now;
    Date.now = () => realNow() + 16 * 60 * 1000;
    try {
      assert.throws(() => service.parseState(fresh), /expired/);
    } finally {
      Date.now = realNow;
    }
  });
});

test('sharp is resolved once, kept external, and its native binary is traced', () => {
  const apiPackage = JSON.parse(fs.readFileSync(path.join(root, 'apps/api/package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  assert.equal(lock.packages['apps/api/node_modules/sharp'], undefined, 'a nested sharp copy gets bundled by webpack');
  assert.match(apiPackage.dependencies.sharp, /^\^0\.35\./);
  // Vercel builds on linux-x64: without these lockfile entries sharp installs with no native binary.
  assert.ok(lock.packages['node_modules/@img/sharp-linux-x64'], 'linux-x64 sharp binary is in the lockfile');
  assert.ok(lock.packages['node_modules/@img/sharp-libvips-linux-x64'], 'linux-x64 libvips is in the lockfile');
  const config = fs.readFileSync(path.join(root, 'apps/web/next.config.ts'), 'utf8');
  assert.match(config, /request === "sharp"/);
  assert.match(config, /outputFileTracingIncludes/);
  assert.match(config, /@img\/sharp-linux-x64/);
});

test('brain learning skips already-recorded snapshots and stops at its deadline', async () => {
  const { OyincaBrainService } = require('../apps/api/src/business-brain/oyinca-brain.service');
  const recorded = [];
  const prisma = {
    brand: { findMany: async () => [{ id: 'b1' }, { id: 'b2' }] },
    learningRun: { groupBy: async () => [{ brandId: 'b1', _max: { startedAt: new Date() } }] },
    postPerformance: { findMany: async () => [
      { id: 's1', views: 1, likes: 0, comments: 0, shares: 0, postTarget: { postId: 'p1' } },
      { id: 's2', views: 2, likes: 0, comments: 0, shares: 0, postTarget: { postId: 'p1' } },
    ] },
    brainEvent: { findMany: async () => [{ idempotencyKey: 'performance:s1' }] },
  };
  const service = Object.create(OyincaBrainService.prototype);
  service.prisma = prisma;
  service.logger = { warn() {}, log() {} };
  service.recordOutcome = async (brandId, input) => { recorded.push(`${brandId}:${input.idempotencyKey}`); };
  service.learn = async () => ({ insightsCreated: 0, insightsUpdated: 0 });
  const result = await service.learnAllBrands('test', Date.now() + 10_000);
  assert.deepEqual(recorded, ['b2:performance:s2', 'b1:performance:s2']);
  assert.equal(result.brandsProcessed, 2);
  const late = await service.learnAllBrands('test', Date.now() - 1);
  assert.equal(late.deferred, 2);
  assert.equal(late.brandsProcessed, 0);
});

test('Instagram/Google OAuth state only completes in the browser that started it', async () => {
  await withEnv({ JWT_SECRET: 'state-secret' }, async () => {
    const { OAuthService } = require('../apps/api/src/oauth/oauth.service');
    const service = new OAuthService({}, {}, {}, {}, {});
    const nonce = service.createOAuthNonce();
    const state = service.buildState('b1', nonce);
    assert.equal(service.parseState(state, nonce).brandId, 'b1');
    assert.throws(() => service.parseState(state, ''), /started in another browser/);
    assert.throws(() => service.parseState(state, service.createOAuthNonce()), /started in another browser/);
    // A state minted without a nonce cannot be used at a callback.
    assert.throws(() => service.parseState(service.buildState('b1'), ''), /CSRF/);
  });
});

test('AI usage logs keep cost data but not prompt or completion text', async () => {
  const { AiService } = require('../apps/api/src/ai/ai.service');
  let row;
  const service = new AiService({ aiUsageLog: { create: ({ data }) => { row = data; return Promise.resolve(); } } }, {});
  service.logUsage('b1', 'u1', '[vision] Describe this private product launch', 'Secret launch caption', 42);
  assert.equal(row.prompt, '[vision] 45 chars');
  assert.equal(row.completion, '21 chars');
  assert.equal(row.tokensUsed, 42);
  service.logUsage('b1', 'u1', 'Write a caption', 'ok', 1);
  assert.match(row.prompt, /^\[text\] /);
});

test('media proxy streams instead of buffering whole files', () => {
  const source = fs.readFileSync(path.join(root, 'apps/api/src/media/media-proxy.controller.ts'), 'utf8');
  assert.doesNotMatch(source, /arrayBuffer\(\)/);
  assert.match(source, /Readable\.fromWeb/);
});

test('foreign keys flagged by the advisor are indexed in schema and migration, and functions run next to the database', () => {
  const schema = fs.readFileSync(path.join(root, 'apps/api/prisma/schema.prisma'), 'utf8');
  const migration = fs.readFileSync(path.join(root, 'apps/api/prisma/migrations/20261014120000_index_foreign_keys/migration.sql'), 'utf8');
  for (const name of ['BrainDecision_contentAnalysisId_idx', 'MediaAsset_folderId_idx', 'UsageRecord_subscriptionId_idx']) {
    assert.match(schema, new RegExp(`map: "${name}"`));
    assert.match(migration, new RegExp(`CREATE INDEX IF NOT EXISTS "${name}"`));
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')).regions, ['dub1']);
});
