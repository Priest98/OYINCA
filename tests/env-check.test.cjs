const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkConfiguration } = require('../apps/api/src/common/env-check.util');

const full = { DATABASE_URL: 'x', JWT_SECRET: 'x', ENCRYPTION_SECRET: 'x', CRON_SECRET: 'x', TIKTOK_CLIENT_KEY: 'x', TIKTOK_CLIENT_SECRET: 'x',
  BLOB_READ_WRITE_TOKEN: 'x', QSTASH_TOKEN: 'x', GROQ_API_KEY_2: 'x', RESEND_API_KEY: 'x' };

test('a complete deployment reports nothing missing', () => {
  assert.deepEqual(checkConfiguration(full), { missingCritical: [], missingFeatures: [] });
});

test('missing secrets are named, never valued; placeholders count as missing', () => {
  const r = checkConfiguration({ ...full, CRON_SECRET: '', QSTASH_TOKEN: 'placeholder', GROQ_API_KEY_2: undefined });
  assert.deepEqual(r.missingCritical, ['CRON_SECRET']);
  assert.ok(r.missingFeatures.includes('Background processing: QSTASH_TOKEN'));
  assert.ok(r.missingFeatures.some((f) => f.startsWith('AI:')));
  assert.ok(!JSON.stringify(r).includes('"x"'));
});
