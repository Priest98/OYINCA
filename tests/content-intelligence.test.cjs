// Oyinca Brain step 1: content traits recorded per upload, learned per creator.
const path = require('node:path');
const fs = require('node:fs');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');

const api = (p) => path.join(__dirname, '../apps/api/src', p);
const { splitDescriptionAndTraits, normalizeTraits, TRAITS_INSTRUCTION } = require(api('business-brain/content-traits'));
const { analyzeVideoHistory } = require(api('metrics/video-insights'));
const { loadTraitsByPostTarget } = require(api('metrics/traits-loader'));
const { OyincaBrainService } = require(api('business-brain/oyinca-brain.service'));

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-04T12:00:00Z');

test('the vision answer splits into a clean description and validated traits', () => {
  const text = 'A woman in a kitchen shows three ways to fold a dumpling, speaking to camera. Text overlay reads "3 folds".\nTRAITS: {"format":"tutorial","angle":"value","opening":"demonstration","onScreenText":true,"framing":"close","speaksToCamera":true,"invitesResponse":false}';
  const { description, traits } = splitDescriptionAndTraits(text);
  assert.equal(description, 'A woman in a kitchen shows three ways to fold a dumpling, speaking to camera. Text overlay reads "3 folds".');
  assert.deepEqual(traits, { format: 'tutorial', angle: 'value', opening: 'demonstration', onScreenText: true, framing: 'close', speaksToCamera: true, invitesResponse: false });
});

test('bad or missing traits never leak into the description and never fail the upload', () => {
  const fenced = splitDescriptionAndTraits('A dog runs on a beach.\n```json\n{"format":"other","angle":"entertainment"}\n```');
  assert.equal(fenced.description, 'A dog runs on a beach.');
  assert.equal(fenced.traits.angle, 'entertainment');
  const plain = splitDescriptionAndTraits('A dog runs on a beach.');
  assert.equal(plain.description, 'A dog runs on a beach.');
  assert.equal(plain.traits, null);
  const broken = splitDescriptionAndTraits('A dog.\nTRAITS: {not json');
  assert.equal(broken.description, 'A dog.');
  assert.equal(broken.traits, null);
  // Unknown values are dropped, not trusted.
  assert.deepEqual(normalizeTraits({ format: 'viral_hack', angle: 'VALUE', onScreenText: 'true', framing: 7 }), { format: null, angle: 'value', opening: null, onScreenText: true, framing: null, speaksToCamera: null, invitesResponse: null });
  assert.equal(normalizeTraits({ nonsense: 1 }), null);
});

test('traits come from the same AI call that already describes the video (no extra call)', () => {
  const src = fs.readFileSync(api('business-brain/oyinca-brain.service.ts'), 'utf8');
  assert.match(src, /Return a concise factual description for preparing a social caption\. \$\{TRAITS_INSTRUCTION\}/);
  assert.match(src, /contentTraitsSource: 'vision'/);
  assert.match(TRAITS_INSTRUCTION, /onScreenText/);
});

const video = (i, views, traits, extra = {}) => ({
  platformVideoId: `v${i}`, caption: 'caption', postedAt: new Date(NOW - (10 + i) * DAY), durationSec: 30,
  views, likes: Math.round(views * 0.05), comments: extra.comments ?? Math.round(views * 0.005), shares: extra.shares ?? Math.round(views * 0.002), traits,
});
const T = (format, angle, onScreenText) => ({ format, angle, opening: 'question', onScreenText, framing: 'medium', speaksToCamera: true, invitesResponse: false });

test('content patterns: one approach can win views while another gets shared and another gets comments', () => {
  const rows = [];
  // Baseline history without traits (posted before Oyinca).
  for (let i = 0; i < 6; i++) rows.push(video(i, 1000, null));
  // Demonstrations: lots of views, ordinary shares/comments.
  for (let i = 6; i < 9; i++) rows.push(video(i, 3000, T('demonstration', 'entertainment', true), { shares: 6, comments: 15 }));
  // Tutorials: usual views, shared a lot.
  for (let i = 9; i < 12; i++) rows.push(video(i, 1000, T('tutorial', 'value', true), { shares: 20, comments: 5 }));
  // Stories: usual views, many comments.
  for (let i = 12; i < 15; i++) rows.push(video(i, 1000, T('story', 'emotion', false), { shares: 2, comments: 40 }));
  const a = analyzeVideoHistory(rows, 'Africa/Lagos', NOW);
  assert.equal(a.contentCoverage.withTraits, 9);
  const format = a.factors.find((f) => f.key === 'format');
  assert.equal(format.kind, 'content');
  assert.equal(format.best.key, 'demonstration');
  assert.equal(format.bestForShares.key, 'tutorial');
  assert.equal(format.bestForComments.key, 'story');
  assert.ok(a.findingsByFactor.format.some((t) => /“Demonstration” format got \d+% more views/.test(t)));
  assert.ok(a.findingsByFactor.format.some((t) => /“Tutorial \/ how-to” format were shared .* more than usual per view/.test(t)));
  assert.ok(a.findingsByFactor.format.some((t) => /“Story \/ experience” format got .* more comments than usual per view/.test(t)));
  // Packaging factors keep working and are marked as such.
  assert.equal(a.factors.find((f) => f.key === 'time').kind, 'packaging');
});

test('content patterns need evidence: fewer than 3 videos in a group, or one lucky video, decide nothing', () => {
  const rows = [];
  for (let i = 0; i < 8; i++) rows.push(video(i, 1000, null));
  rows.push(video(8, 50_000, T('demonstration', 'entertainment', true))); // one viral video
  rows.push(video(9, 1000, T('tutorial', 'value', true)));
  const a = analyzeVideoHistory(rows, 'UTC', NOW);
  const format = a.factors.find((f) => f.key === 'format');
  assert.equal(format.best, null);
  assert.equal(format.bestForShares, null);
  assert.equal(a.findingsByFactor.format, undefined);
});

test('traits load for Oyinca-published videos only, from the post’s first media item', async () => {
  const prisma = {
    postTarget: { findMany: async () => [{ id: 't1', postId: 'p1' }, { id: 't2', postId: 'p2' }] },
    postMedia: { findMany: async () => [{ postId: 'p1', assetId: 'a2', order: 1 }, { postId: 'p1', assetId: 'a1', order: 0 }, { postId: 'p2', assetId: 'a3', order: 0 }] },
    mediaAsset: { findMany: async () => [{ id: 'a1', contentTraits: { format: 'tutorial' } }, { id: 'a2', contentTraits: { format: 'story' } }, { id: 'a3', contentTraits: null }] },
  };
  const map = await loadTraitsByPostTarget(prisma, ['t1', 't2', null, undefined]);
  assert.equal(map.get('t1').format, 'tutorial');
  assert.equal(map.has('t2'), false);
  assert.equal((await loadTraitsByPostTarget(prisma, [null])).size, 0);
});

test('backfill infers traits from stored descriptions, bounded, and marks dead ends so they are not retried daily', async () => {
  const updates = [];
  const prisma = {
    mediaAsset: {
      findMany: async (a) => { assert.equal(a.take, 5); assert.equal(a.where.contentTraitsSource, null); return [{ id: 'a1', visionTopic: 'A chef demonstrates knife skills, talking to camera.' }, { id: 'a2', visionTopic: 'Blurry.' }]; },
      updateMany: async (a) => { updates.push(a); return { count: 1 }; },
    },
  };
  const answers = { a1: '{"format":"demonstration","angle":"value","opening":"demonstration","onScreenText":null,"framing":null,"speaksToCamera":true,"invitesResponse":false}', a2: 'I cannot tell.' };
  let call = 0;
  const gateway = { generate: async (req) => { assert.equal(req.label, 'content-traits-backfill'); const id = call++ === 0 ? 'a1' : 'a2'; return { text: answers[id] }; } };
  const svc = new OyincaBrainService(prisma, gateway, {});
  const filled = await svc.backfillTraits('b1');
  assert.equal(filled, 1);
  assert.equal(updates[0].data.contentTraitsSource, 'description');
  assert.equal(updates[0].data.contentTraits.format, 'demonstration');
  assert.deepEqual(updates[1].data, { contentTraitsSource: 'unavailable' });
});

test('the daily learning hands content findings to the caption writer', () => {
  const src = fs.readFileSync(api('metrics/learning.service.ts'), 'utf8');
  assert.match(src, /history_content_\$\{t\.key\}/);
  assert.match(src, /analyzeVideoHistory\(videosWithTraits, tz\)/);
  const sql = fs.readFileSync(path.join(__dirname, '../apps/api/prisma/migrations/20261104100000_content_traits/migration.sql'), 'utf8');
  assert.match(sql, /ADD COLUMN "contentTraits" JSONB/);
});

// ── Step 2: the experiment engine ──
const { evaluateExperiments, noteForUpload, experimentGuidance, statusFor, forgetExperimentState, experimentCache } = require(api('business-brain/experiments'));

test('approach status is adaptive: testing until 3 posts, scaled early when clearly ahead, retired only after 6', () => {
  assert.equal(statusFor(2, 3.0), 'testing');
  assert.equal(statusFor(3, 1.25), 'scale');
  assert.equal(statusFor(4, 0.5), 'improve'); // clearly behind, but too few posts to drop
  assert.equal(statusFor(6, 0.7), 'retire');
  assert.equal(statusFor(8, 1.0), 'steady');
  assert.equal(statusFor(8, null), 'testing');
});

function experimentRows() {
  const rows = [];
  for (let i = 0; i < 6; i++) rows.push(video(i, 1000, null, { shares: 2, comments: 5 }));
  for (let i = 6; i < 10; i++) rows.push(video(i, 2500, T('demonstration', 'entertainment', true), { shares: 3, comments: 6 }));
  for (let i = 10; i < 17; i++) rows.push(video(i, 600, { ...T('talking_head', 'value', false), opening: 'slow_intro' }, { shares: 20, comments: 4 }));
  rows.push(video(17, 900, T('story', 'emotion', false)));
  return rows;
}

test('the goal decides what "better" means: views for reach, shares per view for followers', () => {
  const reach = evaluateExperiments(experimentRows(), 'reach', NOW);
  const byKey = (s, f, k) => s.approaches.find((a) => a.factor === f && a.key === k);
  assert.equal(byKey(reach, 'format', 'demonstration').status, 'scale');
  assert.equal(byKey(reach, 'format', 'talking_head').status, 'retire');
  assert.equal(byKey(reach, 'opening', 'slow_intro').status, 'retire');
  assert.equal(byKey(reach, 'format', 'story').status, 'testing');
  const followers = evaluateExperiments(experimentRows(), 'followers', NOW);
  assert.equal(byKey(followers, 'format', 'talking_head').status, 'scale'); // shared far more per view
  assert.match(followers.proxy, /doesn’t report follows/);
  assert.equal(reach.approaches[0].status, 'scale'); // most useful first
});

test('each new upload gets one honest line for the approval queue', () => {
  const state = evaluateExperiments(experimentRows(), 'reach', NOW);
  assert.match(noteForUpload(state, T('demonstration', 'entertainment', true)), /Demonstration: \d+% above your usual views over 4 posts/);
  assert.match(noteForUpload(state, { ...T('talking_head', 'value', false), opening: 'slow_intro' }), /below your usual views over 7 posts\. Worth trying a different approach\./);
  assert.match(noteForUpload(state, { ...T('story', 'emotion', false), opening: 'story' }), /^Testing story \/ experience: post 2 of 6/);
  // A retiring angle outranks everything, then scaling; a first-time format comes last.
  assert.match(noteForUpload(state, T('tutorial', 'value', true)), /^Teaches something: \d+% below your usual views over 7 posts/);
  assert.match(noteForUpload(state, T('tutorial', 'entertainment', true)), /^Entertains: \d+% above/);
  assert.match(noteForUpload(state, { ...T('tutorial', 'promotion', true), opening: 'other' }), /^First tutorial \/ how-to post/);
  assert.equal(noteForUpload(null, T('story', 'emotion', false)), null);
  assert.equal(noteForUpload(state, null), null);
});

test('the caption writer is told what is working, what is not, and what is still being tested', () => {
  const g = experimentGuidance(evaluateExperiments(experimentRows(), 'reach', NOW));
  assert.match(g, /Creator goal: reach more people \(judged on views\)/);
  assert.match(g, /Working: .*demonstration/);
  assert.match(g, /Not working: .*talking to camera/);
  assert.match(g, /Still testing: .*story/);
  assert.equal(experimentGuidance(evaluateExperiments([], 'reach', NOW)), null);
});

test('the scheduler spreads video formats instead of stacking one kind back to back', () => {
  const src = fs.readFileSync(api('engine/scheduling.service.ts'), 'utf8');
  assert.match(src, /content\.contentFormat && predecessor\?\.contentFormat && predecessor\.contentFormat === content\.contentFormat/);
  const engine = fs.readFileSync(api('engine/engine.service.ts'), 'utf8');
  assert.match(engine, /contentFormat,\s*\n\s*experimentNote,/);
  assert.match(engine, /Experiment note skipped/); // best-effort, never blocks a post
});

test('the goal is validated, only editable Brain fields can be written, and a goal change takes effect at once', () => {
  const { pickEditableBrainFields } = require(api('business-brain/business-brain.service'));
  assert.deepEqual(pickEditableBrainFields({ primaryGoal: 'sales', brandVoice: 'Calm', brandId: 'someone-else', learnedInsights: { x: 1 } }), { primaryGoal: 'sales', brandVoice: 'Calm' });
  assert.throws(() => pickEditableBrainFields({ primaryGoal: 'go viral' }), /primaryGoal must be one of/);
  assert.deepEqual(pickEditableBrainFields({ primaryGoal: null }), { primaryGoal: null });
  experimentCache.set('b1', { at: Date.now(), state: null });
  forgetExperimentState('b1');
  assert.equal(experimentCache.has('b1'), false);
});
