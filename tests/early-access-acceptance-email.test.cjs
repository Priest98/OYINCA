// Accepting an early access application sends one congratulations email with
// the sign-up link and what the member agrees to, and never sends it twice.
const path = require('node:path');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.APP_URL = 'https://oyinca.com';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const api = (p) => path.join(__dirname, '../apps/api/src', p);
const { MarketingService } = require(api('marketing/marketing.service'));
const { earlyAccessAcceptedEmail, EARLY_ACCESS_ASKS } = require(api('email/email.templates'));

function harness({ profile = {}, mailFails = false } = {}) {
  const row = { id: 'a1', email: 'ada@example.com', fullName: 'Ada Obi', status: 'CREATOR_REVIEW', cohortRole: null, adminNotes: null, operatorProfile: profile };
  const sent = [];
  const prisma = {
    foundingCreatorApplication: {
      findUnique: async () => ({ ...row }),
      update: async ({ data }) => { Object.assign(row, data); return { ...row }; },
    },
    user: { findUnique: async () => null },
    subscription: { findUnique: async () => null, update: async () => ({}) },
  };
  const email = { sendEmail: async (to, subject, html, text) => { if (mailFails) { const e = new Error('x'); e.code = 'EMAIL_REJECTED'; throw e; } sent.push({ to, subject, html, text }); return true; } };
  return { svc: new MarketingService(prisma, { notify: async () => {} }, email), sent, row };
}

test('email has the sign-up link, the Pro offer and all three asks', () => {
  const m = earlyAccessAcceptedEmail('Ada Obi');
  assert.match(m.subject, /early access/i);
  for (const body of [m.html, m.text]) {
    assert.match(body, /https:\/\/oyinca\.com\/register/);
    assert.match(body, /Hi Ada/);
    assert.match(body, /free for two months/);
    for (const ask of EARLY_ACCESS_ASKS) assert.ok(body.includes(ask.replace(/'/g, '&#39;')) || body.includes(ask), ask);
  }
  assert.equal(EARLY_ACCESS_ASKS.length, 3);
});

test('a name with markup cannot inject HTML into the email', () => {
  const m = earlyAccessAcceptedEmail('<script>alert(1)</script> Eve');
  assert.ok(!m.html.includes('<script>'));
});

test('accepting sends exactly one email and stamps it', async () => {
  const h = harness();
  const r = await h.svc.updateCreatorStatus('a1', 'ACCEPTED');
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].to, 'ada@example.com');
  assert.equal(r.acceptanceEmail.sent, true);
  assert.ok(h.row.operatorProfile.acceptanceEmailSentAt);
});

test('accepting again does not email again', async () => {
  const h = harness();
  await h.svc.updateCreatorStatus('a1', 'ACCEPTED');
  const r = await h.svc.updateCreatorStatus('a1', 'ACCEPTED');
  assert.equal(h.sent.length, 1);
  assert.equal(r.acceptanceEmail.reason, 'already-sent');
});

test('an already-accepted member without the stamp gets the email when accepted again', async () => {
  const h = harness();
  h.row.status = 'ACCEPTED';
  await h.svc.updateCreatorStatus('a1', 'ACCEPTED');
  assert.equal(h.sent.length, 1);
});

test('a failed send does not undo the acceptance, is not stamped, and can be retried', async () => {
  const h = harness({ mailFails: true });
  const r = await h.svc.updateCreatorStatus('a1', 'ACCEPTED');
  assert.equal(h.row.status, 'ACCEPTED');
  assert.equal(r.acceptanceEmail.sent, false);
  assert.equal(r.acceptanceEmail.reason, 'EMAIL_REJECTED');
  assert.ok(!h.row.operatorProfile.acceptanceEmailSentAt);
});

test('other statuses never send the email', async () => {
  const h = harness();
  const r = await h.svc.updateCreatorStatus('a1', 'WAITLISTED');
  assert.equal(h.sent.length, 0);
  assert.equal(r.acceptanceEmail, null);
});
