const path = require('node:path');
const fs = require('node:fs');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const settingsLib = require('../apps/api/src/oauth/tiktok-post-settings');
const { PublishingService } = require('../apps/api/src/queue/publishing.service');
const { EngineService } = require('../apps/api/src/engine/engine.service');
const { isSafeProxyPath } = require('../apps/api/src/media/media-proxy.controller');

const creator = (over = {}) => ({
  creatorNickname: 'Ada', creatorUsername: 'ada', creatorAvatarUrl: null,
  privacyLevelOptions: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
  commentDisabled: false, duetDisabled: false, stitchDisabled: false,
  maxVideoPostDurationSec: 60, canPost: true, cannotPostReason: null, ...over,
});
const valid = (over = {}) => ({ privacyLevel: 'PUBLIC_TO_EVERYONE', consentAcknowledged: true, ...over });
const ctx = (over = {}) => ({ caption: 'Hello', contentAudited: true, ...over });
const errorsOf = (r) => (r.ok ? [] : r.errors).join(' ');

test('privacy has no default and must come from the creator options', () => {
  const v = settingsLib.validateTikTokPostSettings;
  assert.match(errorsOf(v({ consentAcknowledged: true }, creator(), 'VIDEO', ctx())), /Choose who can view/);
  assert.match(errorsOf(v(valid({ privacyLevel: 'FOLLOWER_OF_CREATOR' }), creator(), 'VIDEO', ctx())), /not available/);
  assert.match(errorsOf(v(null, creator(), 'VIDEO', ctx())), /Choose your TikTok post settings/);
  // Unaudited clients may only post privately.
  assert.match(errorsOf(v(valid(), creator(), 'VIDEO', ctx({ contentAudited: false }))), /Only me/);
  assert.equal(v(valid({ privacyLevel: 'SELF_ONLY' }), creator(), 'VIDEO', ctx({ contentAudited: false })).ok, true);
});

test('interactions default off and cannot be enabled when the creator disabled them', () => {
  const v = settingsLib.validateTikTokPostSettings;
  const ok = v(valid(), creator(), 'VIDEO', ctx());
  assert.equal(ok.ok, true);
  assert.equal(ok.settings.allowComment, false);
  assert.equal(ok.settings.allowDuet, false);
  assert.equal(ok.settings.allowStitch, false);
  assert.match(errorsOf(v(valid({ allowComment: true }), creator({ commentDisabled: true }), 'VIDEO', ctx())), /Comments are turned off/);
  assert.match(errorsOf(v(valid({ allowDuet: true }), creator({ duetDisabled: true }), 'VIDEO', ctx())), /Duet is turned off/);
  assert.match(errorsOf(v(valid({ allowStitch: true }), creator({ stitchDisabled: true }), 'VIDEO', ctx())), /Stitch is turned off/);
  // Photos only support comments; duet/stitch are dropped, never sent.
  const photo = v(valid({ allowDuet: true, allowStitch: true }), creator(), 'PHOTO', ctx());
  assert.equal(photo.settings.allowDuet, false);
  assert.equal(photo.settings.allowStitch, false);
});

test('commercial disclosure requires a selection and branded content cannot be private', () => {
  const v = settingsLib.validateTikTokPostSettings;
  assert.match(errorsOf(v(valid({ commercialContent: true }), creator(), 'VIDEO', ctx())), /promotes yourself, a third party, or both/);
  assert.match(
    errorsOf(v(valid({ privacyLevel: 'SELF_ONLY', commercialContent: true, brandedContent: true }), creator(), 'VIDEO', ctx())),
    /Branded content visibility cannot be set to private/,
  );
  const branded = v(valid({ commercialContent: true, brandedContent: true, yourBrand: true }), creator(), 'VIDEO', ctx());
  assert.equal(branded.ok, true);
  assert.equal(branded.settings.brandedContent, true);
  assert.equal(branded.settings.yourBrand, true);
  // Brand flags are ignored unless disclosure is switched on.
  const off = v(valid({ brandedContent: true, yourBrand: true }), creator(), 'VIDEO', ctx());
  assert.equal(off.settings.brandedContent, false);
  assert.equal(off.settings.yourBrand, false);
});

test('declaration consent, duration, and posting eligibility are enforced', () => {
  const v = settingsLib.validateTikTokPostSettings;
  assert.match(errorsOf(v(valid({ consentAcknowledged: false }), creator(), 'VIDEO', ctx())), /Music Usage Confirmation/);
  assert.match(
    errorsOf(v(valid({ consentAcknowledged: false, commercialContent: true, brandedContent: true }), creator(), 'VIDEO', ctx())),
    /Branded Content Policy and Music Usage Confirmation/,
  );
  assert.match(errorsOf(v(valid({ videoDurationSec: 75 }), creator(), 'VIDEO', ctx())), /up to 60s/);
  assert.equal(v(valid({ videoDurationSec: 59 }), creator(), 'VIDEO', ctx()).ok, true);
  const banned = settingsLib.parseTikTokCreatorInfo({ error: { code: 'spam_risk_too_many_posts' }, data: {} });
  assert.equal(banned.canPost, false);
  assert.match(errorsOf(v(valid(), banned, 'VIDEO', ctx())), /temporarily limited/);
  assert.match(settingsLib.parseTikTokCreatorInfo({ error: { code: 'reached_active_user_cap' } }).cannotPostReason, /daily posting limit/);
});

test('post_info is built only from the stored creator choices', () => {
  const stored = settingsLib.validateTikTokPostSettings(
    valid({ privacyLevel: 'MUTUAL_FOLLOW_FRIENDS', allowComment: true, allowStitch: true, isAigc: true, commercialContent: true, yourBrand: true }),
    creator(), 'VIDEO', ctx(),
  ).settings;
  assert.deepEqual(settingsLib.buildTikTokPostInfo(stored, 'Hi #x'), {
    title: 'Hi #x', privacy_level: 'MUTUAL_FOLLOW_FRIENDS', disable_comment: false, disable_duet: true,
    disable_stitch: false, brand_content_toggle: false, brand_organic_toggle: true, is_aigc: true,
  });
  // An interaction the creator later disabled in TikTok is forced off.
  assert.equal(settingsLib.buildTikTokPostInfo(stored, 'Hi', { commentDisabled: true }).disable_comment, true);
  const photo = settingsLib.validateTikTokPostSettings(valid({ autoAddMusic: true }), creator(), 'PHOTO', ctx()).settings;
  const photoInfo = settingsLib.buildTikTokPostInfo(photo, 'x'.repeat(120));
  assert.equal(photoInfo.title.length, 90);
  assert.equal(photoInfo.auto_add_music, true);
  assert.equal('disable_duet' in photoInfo, false);
  // Stored settings round-trip through PostTarget.platformSpecificMetadata.
  const json = settingsLib.writeStoredTikTokSettings('{"other":1}', stored);
  assert.deepEqual(settingsLib.readStoredTikTokSettings(json), stored);
  assert.equal(JSON.parse(settingsLib.writeStoredTikTokSettings(json, null)).other, 1);
  assert.equal(settingsLib.readStoredTikTokSettings('not json'), null);
});

test('publishing never hardcodes TikTok privacy, interactions, or disclosure', () => {
  const source = read('apps/api/src/queue/publishing.service.ts');
  assert.doesNotMatch(source, /resolveTikTokPrivacyLevel/);
  assert.doesNotMatch(source, /privacy_level:/);
  assert.doesNotMatch(source, /disable_(comment|duet|stitch): false/);
  assert.doesNotMatch(source, /brand_(content|organic)_toggle: false/);
});

function makePublisher(calls) {
  const service = Object.create(PublishingService.prototype);
  service.logger = { warn() {}, log() {}, error() {} };
  service.fetchTikTokCreatorInfo = async () => { calls.push(['creator_info']); return creator(); };
  return service;
}

test('Direct Post sends the confirmed choices; no choices means the inbox flow', async (t) => {
  const previous = process.env.TIKTOK_DIRECT_POST_ENABLED;
  process.env.TIKTOK_DIRECT_POST_ENABLED = 'true';
  t.after(() => { process.env.TIKTOK_DIRECT_POST_ENABLED = previous; });
  const calls = [];
  t.mock.method(global, 'fetch', async (url, init = {}) => {
    calls.push([String(url), init.method || 'GET', init.body ? String(init.body) : '']);
    if (String(url).includes('blob')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(4), headers: new Map([['content-type', 'video/mp4']]) };
    if (init.method === 'PUT') return { ok: true };
    return { ok: true, json: async () => ({ error: { code: 'ok' }, data: { publish_id: 'v_pub_1', upload_url: 'https://upload.example/put' } }) };
  });
  const stored = settingsLib.validateTikTokPostSettings(valid({ privacyLevel: 'SELF_ONLY' }), creator(), 'VIDEO', ctx()).settings;
  const service = makePublisher(calls);
  const initiated = [];
  const id = await service.publishToTikTok('token', 'Hi', ['https://store.blob/v.mp4'], 'video/mp4', {
    settings: stored,
    onInitiated: async (providerId) => { initiated.push([providerId, calls.length]); },
  });
  assert.equal(id, 'v_pub_1');
  const init = calls.find((c) => String(c[0]).endsWith('/v2/post/publish/video/init/'));
  assert.ok(init, 'direct post init endpoint used');
  assert.equal(JSON.parse(init[2]).post_info.privacy_level, 'SELF_ONLY');
  // The publish id is persisted before the upload PUT starts.
  const putIndex = calls.findIndex((c) => c[1] === 'PUT');
  assert.equal(initiated[0][0], 'v_pub_1');
  assert.ok(initiated[0][1] <= putIndex, 'publish id persisted before upload');

  calls.length = 0;
  const inboxId = await service.publishToTikTok('token', 'Hi', ['https://store.blob/v.mp4'], 'video/mp4', { settings: null });
  assert.equal(inboxId, 'inbox:v_pub_1');
  const inboxInit = calls.find((c) => String(c[0]).includes('/inbox/video/init/'));
  assert.ok(inboxInit);
  assert.equal('post_info' in JSON.parse(inboxInit[2]), false);
  assert.equal(calls.some((c) => c[0] === 'creator_info'), false);
});

test('a privacy option withdrawn since approval fails clearly instead of changing it', async (t) => {
  const previous = process.env.TIKTOK_DIRECT_POST_ENABLED;
  process.env.TIKTOK_DIRECT_POST_ENABLED = 'true';
  t.after(() => { process.env.TIKTOK_DIRECT_POST_ENABLED = previous; });
  const fetchMock = t.mock.method(global, 'fetch', async () => { throw new Error('must not reach TikTok'); });
  const stored = settingsLib.validateTikTokPostSettings(valid(), creator(), 'VIDEO', ctx()).settings;
  const service = makePublisher([]);
  service.fetchTikTokCreatorInfo = async () => creator({ privacyLevelOptions: ['SELF_ONLY'] });
  await assert.rejects(
    service.publishToTikTok('token', 'Hi', ['https://store.blob/v.mp4'], 'video/mp4', { settings: stored }),
    (e) => e.name === 'TikTokTerminalPublishError' && /no longer available/.test(e.message),
  );
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('approval validates TikTok choices against live creator info and stores them per target', async (t) => {
  const previous = process.env.TIKTOK_DIRECT_POST_ENABLED;
  process.env.TIKTOK_DIRECT_POST_ENABLED = 'true';
  t.after(() => { process.env.TIKTOK_DIRECT_POST_ENABLED = previous; });
  const writes = [];
  const fake = {
    prisma: {
      postTarget: {
        findMany: async ({ where }) => {
          assert.equal(where.post.brandId, 'brand-1', 'tenant scoped');
          return [{ id: 'tt-1', socialAccountId: 'acc-1', platformSpecificMetadata: null }];
        },
        update: (args) => { writes.push(args); return args; },
      },
      postMedia: { findMany: async () => [{ asset: { mimeType: 'video/mp4' } }] },
      $transaction: async (ops) => ops,
    },
    publishingService: { getTikTokCreatorInfoForAccount: async (accountId, brandId) => {
      assert.equal(accountId, 'acc-1'); assert.equal(brandId, 'brand-1');
      return creator();
    } },
  };
  const apply = EngineService.prototype.applyTikTokPostSettings;
  await assert.rejects(apply.call(fake, 'brand-1', 'post-1', 'Hi', { consentAcknowledged: true }), /Choose who can view/);
  assert.equal(writes.length, 0, 'refused approval stores nothing');
  await apply.call(fake, 'brand-1', 'post-1', 'Hi', valid({ privacyLevel: 'SELF_ONLY', allowComment: true }));
  const stored = settingsLib.readStoredTikTokSettings(writes[0].data.platformSpecificMetadata);
  assert.equal(stored.privacyLevel, 'SELF_ONLY');
  assert.equal(stored.allowComment, true);
  assert.equal(stored.confirmedCaption, 'Hi');
});

test('AutoPilot and edited captions never Direct Post without fresh creator confirmation', () => {
  const publishing = read('apps/api/src/queue/publishing.service.ts');
  assert.match(publishing, /isTikTokDirectPostEnabled\(\) && !!tiktokSettings/);
  const engine = read('apps/api/src/engine/engine.service.ts');
  assert.match(engine, /The caption changed after TikTok settings were confirmed/);
  // Auto-created targets carry no TikTok settings, so they use the inbox flow.
  assert.doesNotMatch(engine.slice(engine.indexOf('targets: {\n              create: connectedAccounts')).slice(0, 300), /platformSpecificMetadata/);
});

test('reclaimed TikTok targets with a publish id are reconciled, not re-posted', () => {
  const source = read('apps/api/src/queue/publishing.service.ts');
  assert.match(source, /already has a TikTok publish id; reconciling status instead of publishing again/);
  // the publish id is saved, then ownership re-checked, before the upload that makes the video live
  assert.match(source, /await hooks\.onInitiated\(initData\.data\.publish_id\);\n    await hooks\.beforeUpload\(\);\n\n    const uploadRes/);
  assert.match(source, /reconcileTikTokDirectPosts\(passStart \+ PUBLISH_PASS_DEADLINE_MS\)/);
  assert.match(source, /NOT: \{ providerPostId: \{ startsWith: 'inbox:' \} \}/);
});

test('Direct Post status polling confirms, fails, and times out jobs', async (t) => {
  const outcomes = [];
  const service = Object.create(PublishingService.prototype);
  service.confirmTikTokPublication = async (id, videoId) => outcomes.push(['published', id, videoId]);
  service.failTikTokPublication = async (id, reason) => outcomes.push(['failed', id, reason]);
  let data = { status: 'PROCESSING_UPLOAD' };
  t.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => ({ error: { code: 'ok' }, data }) }));
  assert.deepEqual(await service.applyTikTokPublishStatus('t', 'pub1', 'target', new Date()), { outcome: 'processing' });
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
  assert.equal((await service.applyTikTokPublishStatus('t', 'pub1', 'target', old)).outcome, 'failed');
  data = { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [7123] };
  assert.deepEqual(await service.applyTikTokPublishStatus('t', 'pub1', 'target', new Date()), { outcome: 'published', videoId: '7123' });
  data = { status: 'SEND_TO_USER_INBOX' };
  // Inbox uploads are timed from when they were sent (stored on the target),
  // not the caller's start time: sent yesterday, it is still waiting.
  service.prisma = { postTarget: { findUnique: async () => ({ submittedAt: new Date(Date.now() - 24 * 60 * 60 * 1000), lastAttemptAt: null }) } };
  assert.equal((await service.applyTikTokPublishStatus('t', 'inbox:pub2', 'target', old)).outcome, 'inbox');
  assert.equal(outcomes[0][0], 'failed');
  assert.deepEqual(outcomes[1], ['published', 'target', '7123']);
});

test('the media proxy only serves plain blob paths', () => {
  assert.equal(isSafeProxyPath('brand/123-photo-abc.jpg'), true);
  assert.equal(isSafeProxyPath('../secret'), false);
  assert.equal(isSafeProxyPath('brand/%2e%2e/x'), false);
  assert.equal(isSafeProxyPath('brand/x.jpg?download=1'), false);
  assert.equal(isSafeProxyPath(''), false);
  assert.match(read('apps/api/src/media/media-proxy.controller.ts'), /PROXYABLE_CONTENT_TYPE\.test\(contentType\)/);
});

test('the TikTok panel follows the Direct Post UX requirements', () => {
  const ui = read('apps/web/src/components/tiktok/TikTokPostSettings.tsx');
  // Every post (and every batch) starts from EMPTY: no privacy, everything off.
  const empty = /const EMPTY: Choices = \{([^}]*)\}/.exec(ui);
  assert.ok(empty, 'choices start from a single EMPTY value');
  assert.match(empty[1], /privacy: ''/, 'privacy has no default');
  for (const flag of ['allowComment', 'allowDuet', 'allowStitch', 'commercial', 'yourBrand', 'brandedContent', 'isAigc', 'autoAddMusic']) {
    assert.match(empty[1], new RegExp(`${flag}: false`), `${flag} defaults off`);
  }
  assert.match(ui, /useState<Choices>\(EMPTY\)/);
  // "Same as last time" is applied only by the creator's tap, and never carries disclosure or the AI label.
  assert.match(ui, /onClick=\{onSameAsLast\}/);
  const remembered = /interface LastChoices \{([^}]*)\}/.exec(ui)[1];
  assert.doesNotMatch(remembered, /commercial|yourBrand|brandedContent|isAigc/);
  assert.match(ui, /You need to indicate if your content promotes yourself, a third party, or both\./);
  assert.match(ui, /Branded content visibility cannot be set to private\./);
  assert.match(ui, /Music Usage Confirmation/);
  assert.match(ui, /Branded Content Policy/);
  assert.match(ui, /Paid partnership/);
  assert.match(ui, /Promotional content/);
  assert.match(ui, /creator-info/);
  assert.match(ui, /maxVideoPostDurationSec/);
  assert.match(ui, /may take a few minutes to process/);
  const page = read('apps/web/src/app/dashboard/approval-queue/page.tsx');
  assert.match(page, /tiktokSettings: state\.settings/);
  assert.match(page, /disabled=\{isBusy \|\| !!blockedReason\}/);
  // Approve all: the dialog previews every post and stays blocked until the choices are valid.
  assert.match(page, /<TikTokBatchSettings/);
  assert.match(page, /disabled=\{!!batchBlock \|\| selectedPosts\.length === 0\}/);
  assert.match(page, /tiktokSettings: settings/);
});

test('TikTok connect failures show actionable reasons but never provider internals', async () => {
  const { OAuthController } = require('../apps/api/src/oauth/oauth.controller');
  const { UserFacingOAuthError } = require('../apps/api/src/oauth/oauth.service');
  const redirects = [];
  const res = { redirect: (url) => redirects.push(url), cookie() {}, clearCookie() {} };
  const req = { headers: { cookie: 'oy_oauth_nonce=n' } };
  const controller = Object.create(OAuthController.prototype);
  controller.appUrl = 'https://app.example';
  controller.logger = { error() {}, warn() {}, log() {} };
  controller.oauthService = { handleTikTokCallback: async () => { throw new UserFacingOAuthError('TikTok @creator is already linked to a different Oyinca account. Sign in to that account to use it, or disconnect it there first, then connect it here.', 'account_owned_elsewhere'); } };
  await controller.handleTikTokCallback(req, 'code', 'state', undefined, undefined, res);
  assert.match(decodeURIComponent(redirects[0]), /already linked to a different Oyinca account/);

  controller.oauthService = { handleTikTokCallback: async () => { throw new Error('TikTok token exchange failed: {"error":"invalid_client","log_id":"secret-ish"}'); } };
  await controller.handleTikTokCallback(req, 'code', 'state', undefined, undefined, res);
  const shown = decodeURIComponent(redirects[1]);
  assert.match(shown, /We could not connect your TikTok account/);
  assert.doesNotMatch(shown, /invalid_client|log_id|token exchange/);
});

test('approving a post prepared before any platform was connected attaches the connected accounts', async () => {
  const created = [];
  const fake = { prisma: {
    postTarget: {
      count: async ({ where }) => { assert.equal(where.post.brandId, 'brand-1', 'tenant scoped'); return created.length; },
      createMany: async ({ data }) => { created.push(...data); return { count: data.length }; },
    },
    socialAccount: { findMany: async ({ where }) => { assert.equal(where.brandId, 'brand-1'); assert.equal(where.status, 'CONNECTED'); return [{ id: 'acc-1', platform: 'TIKTOK' }]; } },
  } };
  const attach = EngineService.prototype.attachConnectedTargetsIfNone;
  await attach.call(fake, 'brand-1', 'post-1');
  assert.deepEqual(created, [{ postId: 'post-1', socialAccountId: 'acc-1', platform: 'TIKTOK', status: 'PENDING' }]);
  await attach.call(fake, 'brand-1', 'post-1');
  assert.equal(created.length, 1, 'existing targets are left alone');
});
