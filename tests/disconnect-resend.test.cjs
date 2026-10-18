const path = require('node:path');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PublishingService } = require('../apps/api/src/queue/publishing.service');

// Production, 15 Oct 2026: a TikTok account was disconnected (which deletes
// its PostTargets) and reconnected a minute later; the publish pass then
// re-sent two already-delivered inbox drafts to TikTok.
function service({ priorEvent = null, connected = [{ id: 'acc', platform: 'TIKTOK' }], approvedAt = new Date('2026-10-15T09:00:00Z') } = {}) {
  const calls = { created: [], updated: [], events: [] };
  const svc = Object.create(PublishingService.prototype);
  svc.logger = { warn() {}, log() {} };
  svc.events = { emit() {} };
  svc.entitlementsService = { releasePostSlot: async () => { calls.released = (calls.released || 0) + 1; } };
  svc.prisma = {
    engineEvent: {
      findFirst: async ({ where }) => {
        calls.lookup = where;
        return priorEvent;
      },
      create: async ({ data }) => { calls.events.push(data); return data; },
    },
    socialAccount: { findMany: async () => connected },
    postTarget: {
      create: async ({ data }) => { calls.created.push(data); return { id: 't1', ...data }; },
      createMany: async ({ data }) => { calls.created.push(...data); return { count: data.length }; },
      findMany: async () => calls.created.map((d, i) => ({ id: `t${i + 1}`, ...d })),
    },
    post: {
      update: async (args) => { calls.updated.push(args); return {}; },
      updateMany: async (args) => { calls.queued = args; return { count: 1 }; },
      findUnique: async () => ({ approvedAt }),
    },
    postMedia: { findMany: async () => [{ assetId: 'a1' }, { assetId: 'a2' }] },
    mediaAsset: { updateMany: async (args) => { calls.media = args; return { count: 2 }; } },
  };
  return { svc, calls };
}

test('a post that was in flight when its account was disconnected is never re-sent', async () => {
  const { svc, calls } = service();
  const targets = await svc.healTargetlessPost('p1', 'b1', 'PUBLISHING');
  assert.deepEqual(targets, []);
  assert.equal(calls.created.length, 0, 'no new target for the reconnected account');
  assert.equal(calls.updated[0].data.status, 'FAILED');
  assert.match(calls.events[0].message, /already sent to TikTok/);
  assert.match(calls.events[0].message, /will not send it again/);
  // its uploads stop saying "scheduled" (15 Oct: 9 assets left SCHEDULED behind FAILED posts)
  assert.deepEqual(calls.media.where, { id: { in: ['a1', 'a2'] }, status: 'SCHEDULED' });
  assert.equal(calls.media.data.status, 'FAILED');
});

test('a retried post that TikTok had already accepted is not re-sent either', async () => {
  const { svc, calls } = service({ priorEvent: { id: 'e1' } });
  const targets = await svc.healTargetlessPost('p1', 'b1', 'SCHEDULED');
  assert.deepEqual(targets, []);
  assert.equal(calls.created.length, 0);
  const kinds = calls.lookup.OR.map((c) => `${c.type}:${c.message?.startsWith ?? ''}`);
  assert.ok(kinds.includes('PUBLISH_STARTED:TikTok accepted the post'));
  assert.ok(kinds.includes('PUBLISH_STARTED:Sent to TikTok'));
  assert.ok(kinds.includes('PUBLISH_SUCCEEDED:'));
});

test('an approved post scheduled before any account existed still gets the connected account (unchanged)', async () => {
  const { svc, calls } = service();
  const targets = await svc.healTargetlessPost('p1', 'b1', 'SCHEDULED');
  assert.equal(targets.length, 1);
  assert.equal(calls.created[0].socialAccountId, 'acc');
  assert.equal(calls.updated.length, 0);
});

test('a never-approved (autopilot) post with no targets goes to the Approval Queue instead of picking up accounts', async () => {
  const { svc, calls } = service({ approvedAt: null });
  const targets = await svc.healTargetlessPost('p1', 'b1', 'SCHEDULED');
  assert.equal(targets.length, 0);
  assert.equal(calls.created.length, 0, 'no account is attached');
  assert.deepEqual(calls.queued.data, { status: 'NEEDS_APPROVAL' });
  assert.equal(calls.queued.where.approvedAt, null);
  assert.equal(calls.released, 1, 'the autopilot post credit is given back');
});
