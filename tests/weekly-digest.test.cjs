const path = require('node:path');
const fs = require('node:fs');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const api = (p) => path.join(__dirname, '../apps/api/src', p);
const D = require(api('digest/weekly-digest'));
const { WeeklyDigestService } = require(api('digest/weekly-digest.service'));
const { DigestController } = require(api('digest/digest.controller'));

const prevEnabled = process.env.WEEKLY_DIGEST_ENABLED;
beforeEach(() => { process.env.APP_URL = 'https://app.test'; });
afterEach(() => { if (prevEnabled === undefined) delete process.env.WEEKLY_DIGEST_ENABLED; else process.env.WEEKLY_DIGEST_ENABLED = prevEnabled; });

test('unsubscribe links are signed per person and cannot be forged', () => {
  const t = D.unsubscribeToken('u1', 'k');
  assert.equal(D.verifyUnsubscribe('u1', t, 'k'), true);
  assert.equal(D.verifyUnsubscribe('u2', t, 'k'), false);
  assert.equal(D.verifyUnsubscribe('u1', t, 'other-key'), false);
  assert.equal(D.verifyUnsubscribe('u1', '', 'k'), false);
  assert.equal(D.verifyUnsubscribe('u1', t, ''), false);
});

test('only roles that can act on posts receive it', () => {
  for (const r of ['OWNER', 'ADMIN', 'MANAGER']) assert.equal(D.canReceiveDigest(r), true);
  for (const r of ['CREATOR', 'EDITOR', 'CLIENT', 'VIEWER', null, undefined]) assert.equal(D.canReceiveDigest(r), false);
});

test('the email escapes user text, skips quiet brands and links to unsubscribe', () => {
  const m = D.buildDigestEmail({
    name: 'Ada <b>', dashboardUrl: 'https://app.test/dashboard', unsubscribeUrl: 'https://app.test/u?x=1&y=2',
    brands: [
      { name: '<script>alert(1)</script>', published: 2, top: { caption: '"><img src=x>', views: 12345 }, waiting: 1, failed: 0, scheduled: 0 },
      { name: 'Quiet brand', published: 0, top: null, waiting: 0, failed: 0, scheduled: 0 },
    ],
  });
  assert.doesNotMatch(m.html, /<script>|<img src=x>/);
  assert.doesNotMatch(m.html + m.text, /Quiet brand/);
  assert.match(m.html, /Unsubscribe/);
  assert.match(m.text, /Unsubscribe: https:\/\/app\.test\/u/);
  assert.match(m.text, /12,345 views/);
});

function harness({ users, memberships = {}, send = async () => true }) {
  const state = new Map(users.map((u) => [u.id, { weeklyDigestSentAt: null, weeklyDigestOptOut: false, emailVerified: true, ...u }]));
  const sent = [];
  const brandQueries = [];
  const prisma = {
    user: {
      findMany: async () => [...state.values()].filter((u) => u.emailVerified && !u.weeklyDigestOptOut && !u.weeklyDigestSentAt),
      updateMany: async ({ where, data }) => {
        const u = state.get(where.id);
        if (!u) return { count: 0 };
        const stillDue = where.OR === undefined || (u.emailVerified && !u.weeklyDigestOptOut && !u.weeklyDigestSentAt);
        if (!stillDue) return { count: 0 };
        Object.assign(u, data);
        return { count: 1 };
      },
    },
    organizationMember: { findMany: async ({ where }) => memberships[where.userId] || [] },
    post: {
      count: async ({ where }) => { brandQueries.push(where.brandId); return where.status === 'NEEDS_APPROVAL' ? 1 : 0; },
      findMany: async ({ where }) => { brandQueries.push(where.brandId); return []; },
    },
    learnedInsight: { findMany: async ({ where }) => { brandQueries.push(where.brandId); return []; } },
    brand: { findUnique: async ({ where }) => { brandQueries.push(where.id); return { timezone: 'UTC' }; } },
    platformVideo: { findFirst: async ({ where }) => { brandQueries.push(where.brandId); return null; } },
  };
  const email = { sendEmail: async (...a) => { await send(...a); sent.push(a); return true; } };
  return { svc: new WeeklyDigestService(prisma, email), sent, state, brandQueries };
}
const owner = (brands) => [{ role: 'OWNER', organization: { brands } }];

test('off by default: nothing is sent unless WEEKLY_DIGEST_ENABLED=1', async () => {
  delete process.env.WEEKLY_DIGEST_ENABLED;
  const h = harness({ users: [{ id: 'u1', email: 'a@x.co' }], memberships: { u1: owner([{ id: 'b1', name: 'B1' }]) } });
  assert.equal((await h.svc.run()).enabled, false);
  assert.equal(h.sent.length, 0);
});

test('sends once, to the right person, with only their brands, then not again', async () => {
  process.env.WEEKLY_DIGEST_ENABLED = '1';
  const h = harness({
    users: [{ id: 'u1', email: 'a@x.co', fullName: 'Ada' }, { id: 'u2', email: 'v@x.co' }, { id: 'u3', email: 'o@x.co', weeklyDigestOptOut: true }],
    memberships: { u1: owner([{ id: 'b1', name: 'Shoes' }]), u2: [{ role: 'VIEWER', organization: { brands: [{ id: 'b9', name: 'Hidden' }] } }], u3: owner([{ id: 'b3', name: 'X' }]) },
  });
  const r = await h.svc.run();
  assert.equal(r.sent, 1);
  assert.equal(h.sent[0][0], 'a@x.co');
  assert.match(h.sent[0][2], /Shoes/);
  assert.doesNotMatch(h.sent[0][2] + h.sent[0][3], /Hidden/);
  assert.equal(h.brandQueries.every((b) => b === 'b1'), true);
  assert.equal((await h.svc.run()).sent, 0);
  assert.equal(h.sent.length, 1);
});

test('a failed send hands the slot back so the next run retries', async () => {
  process.env.WEEKLY_DIGEST_ENABLED = '1';
  let fail = true;
  const h = harness({ users: [{ id: 'u1', email: 'a@x.co' }], memberships: { u1: owner([{ id: 'b1', name: 'B' }]) }, send: async () => { if (fail) throw new Error('smtp down'); } });
  assert.equal((await h.svc.run()).failed, 1);
  assert.equal(h.state.get('u1').weeklyDigestSentAt, null);
  fail = false;
  assert.equal((await h.svc.run()).sent, 1);
});

test('the unsubscribe link only shows a button; the POST with a valid token opts out', async () => {
  const flagged = [];
  const ctrl = new DigestController({ unsubscribe: async (id) => flagged.push(id) });
  const res = () => { const r = { code: 200, body: '', setHeader() {}, status(c) { r.code = c; return r; }, send(b) { r.body = b; return r; } }; return r; };
  const { digestSecret } = require(api('digest/weekly-digest.service'));
  const t = D.unsubscribeToken('u1', digestSecret());
  const page = res(); ctrl.confirmPage('u1', t, page);
  assert.match(page.body, /<form method="post"/);
  assert.deepEqual(flagged, []);
  const bad = res(); await ctrl.unsubscribe({ u: 'u1', t: 'nope' }, {}, bad);
  assert.equal(bad.code, 400); assert.deepEqual(flagged, []);
  const ok = res(); await ctrl.unsubscribe({ u: 'u1', t }, {}, ok);
  assert.deepEqual(flagged, ['u1']);
  // Mail clients' one-click POST sends no form fields; the signed link is in the query string.
  const oneClick = res(); await ctrl.unsubscribe({}, { u: 'u2', t: D.unsubscribeToken('u2', digestSecret()) }, oneClick);
  assert.deepEqual(flagged, ['u1', 'u2']);
  const forged = res(); await ctrl.unsubscribe({}, { u: 'u3', t: D.unsubscribeToken('u2', digestSecret()) }, forged);
  assert.equal(forged.code, 400); assert.deepEqual(flagged, ['u1', 'u2']);
});

test('every digest email carries a one-click List-Unsubscribe header with the signed link', async () => {
  process.env.WEEKLY_DIGEST_ENABLED = '1';
  const h = harness({ users: [{ id: 'u1', email: 'a@x.co' }], memberships: { u1: owner([{ id: 'b1', name: 'B' }]) } });
  await h.svc.run();
  const headers = h.sent[0][4];
  assert.match(headers['List-Unsubscribe'], /^<https?:\/\/.+\/api\/digest\/unsubscribe\?u=u1&t=[\w-]+>$/);
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
});

test('the Settings toggle is a signed-in, same-origin PATCH that changes only the caller\'s own row', () => {
  const ctrl = fs.readFileSync(api('auth/auth.controller.ts'), 'utf8');
  assert.match(ctrl, /@UseGuards\(JwtAuthGuard, SameOriginJsonGuard\)\s*@Patch\('weekly-digest'\)/);
  assert.match(ctrl, /setWeeklyDigestOptOut\(req\.user\.id, body\.optOut\)/);
  assert.match(ctrl, /typeof body\?\.optOut !== 'boolean'/);
});

test('the cron route needs the cron secret', () => {
  process.env.CRON_SECRET = 's3cret';
  const ctrl = new DigestController({ run: async () => ({}) });
  assert.throws(() => ctrl.cronGet(undefined), /cron secret/);
  assert.throws(() => ctrl.cronGet('Bearer wrong'), /cron secret/);
  assert.doesNotThrow(() => ctrl.cronGet('Bearer s3cret'));
});

test('a send that returns false counts as failed and the slot is handed back', async () => {
  process.env.WEEKLY_DIGEST_ENABLED = '1';
  const h = harness({ users: [{ id: 'u1', email: 'a@x.co' }], memberships: { u1: owner([{ id: 'b1', name: 'B' }]) } });
  h.svc.email.sendEmail = async () => false;
  assert.equal((await h.svc.run()).failed, 1);
  assert.equal(h.state.get('u1').weeklyDigestSentAt, null);
});

test('placeholder TikTok-login addresses are never emailed', () => {
  const src = require('node:fs').readFileSync(api('digest/weekly-digest.service.ts'), 'utf8');
  assert.match(src, /emailVerified: true/);
  assert.match(src, /endsWith: '\.invalid'/);
});

test('the Next.js proxy streams any non-GET body through unchanged, so the unsubscribe form post survives', () => {
  const fs = require('node:fs');
  const route = fs.readFileSync(path.join(__dirname, '../apps/web/src/app/api/[...path]/route.ts'), 'utf8');
  assert.match(route, /body: hasBody \? req\.body : undefined/);
  assert.doesNotMatch(route, /req\.json\(\)|req\.formData\(\)/);
  assert.doesNotMatch(route, /content-type/i.test(route) ? /HOP_BY_HOP_HEADERS = new Set\([^)]*content-type/ : /$^/);
});

test('the site lets the page use the microphone, or the voice button could never work', () => {
  const cfg = require('node:fs').readFileSync(path.join(__dirname, '../apps/web/next.config.ts'), 'utf8');
  assert.match(cfg, /microphone=\(self\)/);
});

test('the email carries a streak and one learned line, only when there is something real', () => {
  const m = D.buildDigestEmail({ name: 'Ada', brands: [{ name: 'Shop', published: 4, top: null, waiting: 0, failed: 0, scheduled: 2, streak: 5, learned: 'You prefer captions without emojis.' }], dashboardUrl: 'https://oyinca.com/dashboard', unsubscribeUrl: 'https://oyinca.com/u' });
  assert.match(m.text, /5-day posting streak/);
  assert.match(m.text, /Oyinca learned: You prefer captions without emojis\./);
  const quiet = D.buildDigestEmail({ name: 'Ada', brands: [{ name: 'Shop', published: 1, top: null, waiting: 0, failed: 0, scheduled: 0, streak: 2, learned: null }], dashboardUrl: 'https://oyinca.com/dashboard', unsubscribeUrl: 'https://oyinca.com/u' });
  assert.doesNotMatch(quiet.text, /streak|learned/i);
});
