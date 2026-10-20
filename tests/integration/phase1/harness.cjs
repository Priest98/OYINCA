// Phase 1 publishing-pipeline harness: real PublishingService/EngineService
// against a disposable Postgres, with a deterministic TikTok mock that
// records every side-effecting call and can inject failures at exact points.
// Not part of `npm test`: needs TEST_DATABASE_URL pointing at a throwaway DB.
const path = require('node:path');
process.env.ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || 'phase1-test-encryption-secret-0123456789abcdef';
process.env.TIKTOK_DIRECT_POST_ENABLED = 'true';
process.env.TIKTOK_CLIENT_KEY = 'test-client-key';
process.env.TIKTOK_CLIENT_SECRET = 'test-client-secret';
process.env.APP_URL = process.env.APP_URL || 'https://app.test';
require('ts-node').register({ project: path.join(__dirname, '../../../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { PrismaClient } = require('@prisma/client');
const { PublishingService } = require('../../../apps/api/src/queue/publishing.service');
const { EngineService } = require('../../../apps/api/src/engine/engine.service');
const { EncryptionService } = require('../../../apps/api/src/encryption/encryption.service');
const { writeStoredTikTokSettings } = require('../../../apps/api/src/oauth/tiktok-post-settings');

const url = process.env.TEST_DATABASE_URL;
if (!url) { console.log('TEST_DATABASE_URL not set; skipping.'); process.exit(0); }
const prisma = new PrismaClient({ datasources: { db: { url } } });
const encryption = new EncryptionService();
const quiet = { log() {}, warn() {}, error() {}, debug() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- TikTok mock
class TikTokMock {
  constructor() { this.reset(); }
  reset() {
    this.calls = [];            // every request, in order
    this.published = new Map(); // marker -> number of times content went live
    this.jobs = new Map();      // publish_id -> { marker, kind, uploaded, live }
    this.plan = {};             // kind -> array of faults consumed in order
    this.gates = {};            // kind -> { promise, release } pause points
    this.seq = 0;
  }
  /** Queue a fault for the next call of `kind` (videoInit, upload, photoInit, status, token, creator). */
  fault(kind, mode) { (this.plan[kind] ||= []).push(mode); }
  /** Pause the next call of `kind` until release() is called. */
  gate(kind) { let release; const promise = new Promise((r) => { release = r; }); const entered = {}; entered.promise = new Promise((r) => { entered.resolve = r; }); this.gates[kind] = { promise, release, entered }; return { release, entered: entered.promise }; }
  count(marker) { return this.published.get(marker) || 0; }
  live(marker) { this.published.set(marker, this.count(marker) + 1); }
  async handle(url, init = {}) {
    const u = String(url); const body = init.body && typeof init.body === 'string' ? safeJson(init.body) : null;
    const kind = u.includes('/oauth/token/') ? 'token' : u.includes('creator_info') ? 'creator' : u.includes('/video/init/') ? 'videoInit'
      : u.includes('/content/init/') ? 'photoInit' : u.includes('/status/fetch/') ? 'status' : u.startsWith('https://upload.tiktok.test/') ? 'upload'
      : u.startsWith('https://blob.test/') ? 'blob' : 'other';
    this.calls.push({ kind, url: u, at: Date.now() });
    const gate = this.gates[kind]; if (gate) { delete this.gates[kind]; gate.entered.resolve(); await gate.promise; }
    const mode = (this.plan[kind] || []).shift() || 'ok';
    const reply = (status, json) => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
    const afterAccept = (accepted) => {
      if (mode === 'timeoutAfterAccept') { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; }
      if (mode === 'dropAfterAccept') throw new TypeError('fetch failed');
      if (mode === '5xxAfterAccept') return reply(502, { error: { code: 'internal_error', message: 'upstream', log_id: 'log-2026101714401-abc' } });
      if (mode === 'htmlAfterAccept') return new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
      if (mode === 'auth401LogIdAfterAccept') return reply(500, { error: { code: 'internal_error', message: 'Something went wrong', log_id: '20261017144012401' } });
      return accepted();
    };
    switch (kind) {
      case 'blob': if (mode === 'rejectBeforeAccept') return new Response('', { status: 503 }); return new Response(Buffer.alloc(2048, 1), { status: 200, headers: { 'content-type': u.endsWith('.mp4') ? 'video/mp4' : 'image/png' } });
      case 'status': if (mode === 'rejectBeforeAccept') return reply(500, { error: { code: 'internal_error' } }); break;
      default: break;
    }
    switch (kind) {
      case 'token': return reply(200, { access_token: 'tok-refreshed', refresh_token: 'rt-new', expires_in: 86400, refresh_expires_in: 31536000 });
      case 'creator': if (mode === 'rejectBeforeAccept') return reply(500, { error: { code: 'internal_error' } }); return reply(200, { error: { code: 'ok' }, data: { creator_nickname: 'Test', privacy_level_options: ['SELF_ONLY'], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 } });
      case 'videoInit': {
        if (mode === 'rejectBeforeAccept') return reply(500, { error: { code: 'internal_error', message: 'x' } });
        const id = `v_pub_file~v2-1.${++this.seq}`; const marker = body?.post_info?.title || body?.marker || 'inbox';
        this.jobs.set(id, { marker, kind: 'video', uploaded: false, live: false });
        return afterAccept(() => reply(200, { error: { code: 'ok' }, data: { publish_id: id, upload_url: `https://upload.tiktok.test/${encodeURIComponent(id)}` } }));
      }
      case 'upload': {
        const id = decodeURIComponent(u.split('/').pop());
        const job = this.jobs.get(id);
        if (mode === 'rejectBeforeAccept') return new Response('', { status: 500 });
        if (job && !job.uploaded) { job.uploaded = true; job.live = true; this.live(job.marker); }
        return afterAccept(() => new Response('', { status: 201 }));
      }
      case 'photoInit': {
        if (mode === 'rejectBeforeAccept') return reply(500, { error: { code: 'internal_error', message: 'x' } });
        if (mode === 'dropBeforeAccept') throw new TypeError('fetch failed');
        const id = `p_pub_url~v2-1.${++this.seq}`; const marker = body?.post_info?.title || body?.post_info?.description || 'photo';
        this.jobs.set(id, { marker, kind: 'photo', uploaded: true, live: true }); this.live(marker);
        return afterAccept(() => reply(200, { error: { code: 'ok' }, data: { publish_id: id } }));
      }
      case 'status': {
        const job = this.jobs.get(body?.publish_id);
        if (!job) return reply(400, { error: { code: 'invalid_publish_id' } });
        return reply(200, { error: { code: 'ok' }, data: { status: job.live ? 'PUBLISH_COMPLETE' : 'PROCESSING_UPLOAD' } });
      }
      default: return reply(404, {});
    }
  }
}
function safeJson(s) { try { return JSON.parse(s); } catch { return null; } }

const mock = new TikTokMock();
const realFetch = global.fetch;
global.fetch = (url, init) => mock.handle(url, init);

// ---------------------------------------------------------------- services
/** Like MediaOptimizationService: no copy until optimizeForPlatforms makes one (a JPEG for TikTok). */
function optimizerStub() {
  const made = new Set();
  return {
    calls: 0,
    async optimizeForPlatforms(id, _brand, platforms) { this.calls++; for (const p of platforms) made.add(`${id}:${p}`); return []; },
    async getOptimizedUrl(id, platform) { return made.has(`${id}:${String(platform).toUpperCase()}`) ? `https://blob.test/opt-${id}.jpg` : null; },
  };
}
function makePublisher(prismaOverride) {
  const pub = new PublishingService(prismaOverride || prisma, encryption, { deleteFile: async () => {} }, { emit() {} },
    optimizerStub(), { reservePostSlot: async () => {}, releasePostSlot: async () => {} });
  pub.logger = quiet;
  return pub;
}
function makeEngine(pub) {
  const engine = Object.create(EngineService.prototype);
  engine.prisma = prisma; engine.publishingService = pub; engine.logger = quiet; engine.events = { emit() {} };
  engine.logEvent = async () => {};
  engine.oyincaBrain = { recordFeedback: async () => {} }; engine.businessBrainService = { recordMemory: async () => {} };
  engine.entitlementsService = { reservePostSlot: async () => {}, releasePostSlot: async () => {} };
  return engine;
}

/** Prisma proxy that throws once on a matching model.method call, to simulate a crash at that write. */
function crashOnce(model, method, match = () => true) {
  // crashOnce.fired lets a scenario assert that its fault was really injected.
  let armed = true; let calls = 0;
  const wrapModel = (m) => new Proxy(prisma[m], { get(t, k) {
    const v = t[k];
    if (typeof v !== 'function') return v;
    return (...args) => {
      if (armed && m === model && k === method && match(args[0])) { armed = false; crashOnce.fired++; return Promise.reject(new Error(`injected crash at ${model}.${method}`)); }
      return v.apply(t, args);
    };
  } });
  return new Proxy(prisma, { get(t, k) {
    // $transaction first: it is a function, not a model, so the model branch
    // would wrap it in a get-only Proxy and the injection would never fire.
    if (k === '$transaction' && model === '$transaction') {
      return (...args) => { calls++; if (armed && match(args[0], calls)) { armed = false; crashOnce.fired++; return Promise.reject(new Error('injected crash at $transaction')); } return t.$transaction(...args); };
    }
    if (k === model) return wrapModel(k);
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
}
crashOnce.fired = 0;

// ---------------------------------------------------------------- seeding
let n = 0;
async function seedTenant(label = 'a') {
  const tag = `${label}-${Date.now()}-${++n}`;
  const user = await prisma.user.create({ data: { email: `${tag}@example.test` } });
  const org = await prisma.organization.create({ data: { name: tag, slug: tag, ownerId: user.id } });
  await prisma.organizationMember.create({ data: { userId: user.id, organizationId: org.id } });
  const brand = await prisma.brand.create({ data: { name: tag, organizationId: org.id } });
  const account = await prisma.socialAccount.create({ data: {
    brandId: brand.id, platform: 'TIKTOK', platformAccountId: `tt-${tag}`,
    accessToken: encryption.encrypt('tok-live'), refreshToken: encryption.encrypt('rt-live'),
    tokenExpiresAt: new Date(Date.now() + 864e5), grantedScopes: ['user.info.basic', 'video.publish', 'video.upload'], status: 'CONNECTED',
  } });
  return { user, org, brand, account, tag };
}

/** A due, approved TikTok Direct Post (SELF_ONLY), video or photo carousel. */
async function seedPost(t, { kind = 'video', status = 'SCHEDULED', images = 2, scheduledAt = new Date(Date.now() - 60e3), settings = true } = {}) {
  const marker = `post-${t.tag}-${++n}`;
  const assets = kind === 'video'
    ? [await prisma.mediaAsset.create({ data: { brandId: t.brand.id, filename: `${marker}.mp4`, mimeType: 'video/mp4', blobUrl: `https://blob.test/${marker}.mp4`, sizeBytes: 2048, status: 'SCHEDULED' } })]
    : await Promise.all(Array.from({ length: images }, (_, i) => prisma.mediaAsset.create({ data: { brandId: t.brand.id, filename: `${marker}-${i}.png`, mimeType: 'image/png', blobUrl: `https://blob.test/${marker}-${i}.png`, sizeBytes: 2048, status: 'SCHEDULED' } })));
  const post = await prisma.post.create({ data: { brandId: t.brand.id, caption: marker, hashtags: [], status, scheduledAt, approvedAt: new Date(), postType: assets.length > 1 ? 'CAROUSEL' : 'SINGLE' } });
  await prisma.postMedia.createMany({ data: assets.map((a, i) => ({ postId: post.id, assetId: a.id, order: i })) });
  await prisma.mediaAsset.updateMany({ where: { id: assets[0].id }, data: { linkedPostId: post.id } });
  const stored = settings ? writeStoredTikTokSettings(null, {
    version: 1, mediaKind: kind === 'video' ? 'VIDEO' : 'PHOTO', privacyLevel: 'SELF_ONLY', allowComment: false, allowDuet: false, allowStitch: false,
    yourBrand: false, brandedContent: false, isAigc: false, autoAddMusic: false, creatorNickname: 'Test', confirmedCaption: marker, confirmedAt: new Date().toISOString(),
  }) : null;
  const target = await prisma.postTarget.create({ data: { postId: post.id, socialAccountId: t.account.id, platform: 'TIKTOK', status: 'PENDING', platformSpecificMetadata: stored } });
  return { post, target, marker, assets };
}

async function state(postId) {
  const post = await prisma.post.findUnique({ where: { id: postId }, include: { targets: true } });
  return { post: post?.status, targets: post?.targets.map((x) => ({ status: x.status, claimed: !!x.claimedAt, provider: x.providerPostId, attempts: x.attemptCount, ...(x.unresolvedAt !== undefined ? { unresolved: !!x.unresolvedAt } : {}) })) };
}
/** Simulates the passage of the stale-claim window for one target (claim taken 11 minutes ago). */
async function ageClaim(targetId, minutes = 11) {
  await prisma.postTarget.update({ where: { id: targetId }, data: { claimedAt: new Date(Date.now() - minutes * 60e3) } });
  await prisma.post.updateMany({ where: { targets: { some: { id: targetId } } }, data: { updatedAt: new Date(Date.now() - minutes * 60e3) } });
}
async function reset() {
  mock.reset();
  await prisma.$executeRawUnsafe('TRUNCATE "PublishingLog","PostTarget","PostMedia","EngineEvent","Post","MediaAsset","SocialAccount","Brand","OrganizationMember","Organization","User" CASCADE');
}

module.exports = { prisma, mock, encryption, makePublisher, makeEngine, crashOnce, seedTenant, seedPost, state, ageClaim, reset, sleep, quiet, realFetch };
