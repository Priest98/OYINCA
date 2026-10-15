const path = require('node:path');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decideAutopilot } = require('../apps/api/src/engine/autopilot-policy');

const on = { engineActive: true, approvalModeAuto: true, advancedAutopilot: true, brainAccepted: true };

test('Autopilot never schedules a TikTok post without the creator approving it', () => {
  assert.deepEqual(decideAutopilot({ ...on, platforms: ['TIKTOK'] }), { autoPublish: false, reason: 'needs_creator_consent' });
  assert.deepEqual(decideAutopilot({ ...on, platforms: ['INSTAGRAM', 'TIKTOK'] }), { autoPublish: false, reason: 'needs_creator_consent' });
});

test('Autopilot stays fully automatic for platforms without a per-post consent rule', () => {
  assert.deepEqual(decideAutopilot({ ...on, platforms: ['INSTAGRAM'] }), { autoPublish: true });
});

test('plan, mode, pause and Brain confidence can only reduce autonomy', () => {
  for (const off of ['engineActive', 'approvalModeAuto', 'advancedAutopilot']) {
    assert.deepEqual(decideAutopilot({ ...on, [off]: false, platforms: ['INSTAGRAM'] }), { autoPublish: false, reason: 'not_enabled' });
  }
  assert.deepEqual(decideAutopilot({ ...on, brainAccepted: false, platforms: ['INSTAGRAM'] }), { autoPublish: false, reason: 'brain_declined' });
});
