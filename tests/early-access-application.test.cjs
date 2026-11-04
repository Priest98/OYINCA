// Early access applications: business owners running their own pages and
// people running pages for clients. Stored in the application table
// (BUSINESS or OPERATOR), never auto-accepted, with the WhatsApp number we
// need to reach them, content readiness for selection, and both consents.
// Accepted applicants get Pro for 60 days (grantEarlyAccessPro), which lapses
// to Free on its own (EntitlementsService.effectivePlan).
const path = require('node:path');
const fs = require('node:fs');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plainToInstance } = require('class-transformer');
const { validateSync } = require('class-validator');
const { MarketingService } = require('../apps/api/src/marketing/marketing.service');
const { OperatorApplicationDto } = require('../apps/api/src/marketing/dto/operator-application.dto');
const { grantEarlyAccessPro } = require('../apps/api/src/billing/early-access-grant');
const { EntitlementsService } = require('../apps/api/src/billing/entitlements.service');

const operator = () => ({
  fullName: 'Amaka Okafor', email: 'Amaka@Example.com', whatsappNumber: '+234 801 234 5678',
  describesYou: 'Social media manager or agency', accountsManaged: '4–6', tiktokUsername: '@amaka.social',
  niches: ['Fashion and beauty', 'Food'], brandDescription: 'I run TikTok for fashion and food brands in Lagos.', targetAudience: 'Young women in Lagos',
  contentTypes: ['Educational', 'Behind the scenes'], tone: 'Conversational',
  contentReadiness: 'Enough for 30+ days', videosReady: '21–30', postsPerWeek: '6–10',
  challenges: ['Writing captions and hashtags'], goal: 'Drive sales', successIn30Days: 'Posting daily for every client.',
  willConnectTikTok: 'Yes', willUse30Days: 'Yes', willGiveFeedback: 'Yes', consentAuthorised: true, consentData: true,
});
const business = () => ({
  fullName: 'Tunde Bello', email: 'tunde@example.com', whatsappNumber: '08012345678',
  describesYou: 'Business owner', tiktokUsername: 'tundebakes',
  niches: ['Food'], brandDescription: 'A small bakery in Abuja.', targetAudience: 'Families nearby',
  contentTypes: ['Promotional'], tone: 'Casual',
  contentReadiness: 'Nothing ready, but I create regularly', videosReady: 'None yet', postsPerWeek: '1–2',
  challenges: ['Finding time to post', 'Staying consistent'], goal: 'Drive sales',
  willConnectTikTok: 'Maybe', willUse30Days: 'Yes', willGiveFeedback: 'Maybe',
  consentAuthorised: true, consentData: true,
});

const errorsFor = (body) => validateSync(plainToInstance(OperatorApplicationDto, body)).map((e) => e.property);

function serviceWith(existing = null, taken = 0) {
  const calls = { created: null, notes: [], locked: false };
  const prisma = {
    foundingCreatorApplication: {
      findUnique: async () => existing,
      count: async () => taken,
      create: async ({ data }) => { calls.created = data; return { id: 'app-1', ...data }; },
    },
    $executeRaw: async () => { calls.locked = true; return 1; },
  };
  prisma.$transaction = async (fn) => fn(prisma);
  return { service: new MarketingService(prisma, { notify: async (n) => { calls.notes.push(n); } }), calls };
}

test('validation: both audiences pass; consent, WhatsApp and option values are enforced', () => {
  assert.deepEqual(errorsFor(operator()), []);
  assert.deepEqual(errorsFor(business()), []);
  assert.deepEqual(errorsFor({ ...operator(), consentData: false }), ['consentData']);
  assert.deepEqual(errorsFor({ ...operator(), consentAuthorised: undefined }), ['consentAuthorised']);
  assert.deepEqual(errorsFor({ ...operator(), whatsappNumber: 'call me' }), ['whatsappNumber']);
  assert.deepEqual(errorsFor({ ...operator(), niches: [] }), ['niches']);
  assert.deepEqual(errorsFor({ ...operator(), niches: ['Food', 'Travel', 'Comedy', 'Lifestyle', 'Technology'] }), ['niches']);
  assert.deepEqual(errorsFor({ ...operator(), describesYou: 'Everyone' }), ['describesYou']);
  assert.deepEqual(errorsFor({ ...operator(), contentReadiness: undefined }), ['contentReadiness']);
  assert.deepEqual(errorsFor({ ...operator(), tiktokUsername: 'not a handle!' }), ['tiktokUsername']);
});

test('a social media manager is stored as OPERATOR for review, with WhatsApp, profile and score', async () => {
  const { service, calls } = serviceWith();
  const result = await service.applyEarlyAccess({ ...operator(), email: ' Amaka@Example.com ' });
  assert.deepEqual(result.application, { id: 'app-1', status: 'CREATOR_REVIEW', preferredContact: 'WhatsApp' });
  assert.equal(result.placeNumber, 1);
  assert.equal(calls.locked, true);
  const c = calls.created;
  assert.equal(c.applicantType, 'OPERATOR');
  assert.equal(c.status, 'CREATOR_REVIEW'); // never auto-accepted
  assert.equal(c.email, 'amaka@example.com');
  assert.equal(c.whatsappNumber, '+2348012345678');
  assert.equal(c.tiktokUsername, 'amaka.social');
  // readiness 30, videos 9, habit 10, connect 20, 30 days 15, feedback 5, TikTok 5, reach 4
  assert.equal(c.internalScore, 30 + 9 + 10 + 20 + 15 + 5 + 5 + 4);
  assert.equal(c.operatorProfile.contentReadiness, 'Enough for 30+ days');
  assert.equal(c.operatorProfile.tone, 'Conversational');
  // The price question was removed from the form (3 Nov 2026).
  assert.equal(c.operatorProfile.priceAsked, undefined);
  assert.equal(c.operatorProfile.priceResponse, undefined);
  assert.equal(c.scoreBreakdown.price, undefined);
  assert.doesNotMatch(calls.notes[0].body, /₦|would pay/i);
  assert.match(calls.notes[0].body, /WhatsApp: \+2348012345678/);
  assert.equal(result.internalScore, undefined);
});

test('a business owner is stored as BUSINESS', async () => {
  const { service, calls } = serviceWith();
  await service.applyEarlyAccess(business());
  const c = calls.created;
  assert.equal(c.applicantType, 'BUSINESS');
  assert.equal(c.operatorProfile.accountsManaged, null);
  assert.equal(c.internalScore, 6 + 0 + 5 + 8 + 15 + 2 + 5 + 3);
  assert.match(calls.notes[0].body, /Content ready: Nothing ready, but I create regularly · None yet videos · posts 1–2 a week/);
  assert.match(calls.notes[0].body, /TikTok: @tundebakes · Business owner/);
});

test('a manager must say how many accounts; a repeat email creates nothing', async () => {
  const { service } = serviceWith();
  await assert.rejects(service.applyEarlyAccess({ ...operator(), accountsManaged: undefined }), /how many accounts/);
  const repeat = serviceWith({ id: 'old' });
  const result = await repeat.service.applyEarlyAccess(operator());
  assert.equal(result.isExisting, true);
  assert.equal(repeat.calls.created, null);
});

function grantPrisma({ application, user, subscription }) {
  const calls = { sub: null, app: null };
  return {
    calls,
    prisma: {
      foundingCreatorApplication: { findUnique: async () => application, update: async (a) => { calls.app = a.data; } },
      user: { findUnique: async () => user },
      subscription: { findUnique: async () => subscription, update: async (a) => { calls.sub = a.data; } },
    },
  };
}
const accepted = { email: 'a@x.com', status: 'ACCEPTED', applicantType: 'OPERATOR', operatorProfile: { managesFor: 'Clients' } };
const owner = { id: 'u1', memberships: [{ organizationId: 'org1' }] };

test('an accepted applicant with an account on Free gets Pro for 60 days, once', async () => {
  const now = new Date('2026-11-02T00:00:00Z');
  const { prisma, calls } = grantPrisma({ application: accepted, user: owner, subscription: { plan: 'FREE', provider: null } });
  const r = await grantEarlyAccessPro(prisma, ' A@X.com ', now);
  assert.equal(r.granted, true);
  assert.equal(calls.sub.plan, 'PRO');
  assert.equal(calls.sub.status, 'TRIALING');
  assert.equal(calls.sub.currentPeriodEnd.toISOString(), '2027-01-01T00:00:00.000Z');
  assert.equal(calls.app.operatorProfile.managesFor, 'Clients'); // profile kept
  assert.equal(calls.app.operatorProfile.proGrantedAt, now.toISOString());
  const again = grantPrisma({ application: { ...accepted, operatorProfile: calls.app.operatorProfile }, user: owner, subscription: { plan: 'PRO' } });
  assert.equal((await grantEarlyAccessPro(again.prisma, 'a@x.com')).reason, 'already-granted');
});

test('no grant when not accepted, no account yet, or already paying', async () => {
  const cases = [
    [{ application: { ...accepted, status: 'CREATOR_REVIEW' }, user: owner, subscription: { plan: 'FREE' } }, 'not-accepted'],
    [{ application: accepted, user: null, subscription: null }, 'no-account-yet'],
    [{ application: accepted, user: owner, subscription: { plan: 'PRO', provider: 'stripe' } }, 'not-on-free'],
    [{ application: accepted, user: owner, subscription: { plan: 'FREE', provider: 'paystack' } }, 'not-on-free'],
  ];
  for (const [state, reason] of cases) {
    const { prisma, calls } = grantPrisma(state);
    assert.equal((await grantEarlyAccessPro(prisma, 'a@x.com')).reason, reason);
    assert.equal(calls.sub, null);
  }
});

test('a complimentary trial lapses to Free at its end; paid trials and plans are untouched', () => {
  const svc = new EntitlementsService({});
  const now = new Date('2026-12-01T00:00:00Z');
  const past = new Date('2026-11-30T00:00:00Z');
  const future = new Date('2027-01-01T00:00:00Z');
  assert.equal(svc.effectivePlan({ plan: 'PRO', status: 'TRIALING', provider: null, currentPeriodEnd: future }, now), 'PRO');
  assert.equal(svc.effectivePlan({ plan: 'PRO', status: 'TRIALING', provider: null, currentPeriodEnd: past }, now), 'FREE');
  assert.equal(svc.effectivePlan({ plan: 'PRO', status: 'TRIALING', provider: 'stripe', currentPeriodEnd: past }, now), 'PRO');
  assert.equal(svc.effectivePlan({ plan: 'PRO', status: 'ACTIVE', provider: null, currentPeriodEnd: past }, now), 'PRO');
});

test('early access closes at 100 places: the 100th gets in, the 101st is turned away', async () => {
  const almost = serviceWith(null, 99);
  const r = await almost.service.applyEarlyAccess(operator());
  assert.equal(r.placeNumber, 100);
  assert.match(almost.calls.notes[0].body, /#100 of 100/);
  const full = serviceWith(null, 100);
  await assert.rejects(full.service.applyEarlyAccess(operator()), /Early access is full/);
  assert.equal(full.calls.created, null);
  assert.deepEqual(await full.service.getEarlyAccessAvailability(), { places: 100, taken: 100, remaining: 0, open: false });
  assert.deepEqual(await serviceWith(null, 4).service.getEarlyAccessAvailability(), { places: 100, taken: 4, remaining: 96, open: true });
});

const { seedBrainFromApplication } = require('../apps/api/src/billing/early-access-grant');
test('Brand DNA: accepted answers fill only the empty Brain fields', async () => {
  let upserted = null;
  const prisma = {
    brand: { findFirst: async () => ({ id: 'b1' }) },
    businessBrain: { findUnique: async () => ({ businessDescription: 'Set by the owner', contentPillars: [], goals: [] }), upsert: async (a) => { upserted = a; } },
  };
  const filled = await seedBrainFromApplication(prisma, 'org1', {
    brandDescription: 'A bakery', targetAudience: 'Families', tone: 'Casual', niches: ['Food', 'Other'], contentTypes: ['Promotional'], goal: 'Drive sales',
  });
  assert.deepEqual(filled.sort(), ['brandVoice', 'contentPillars', 'goals', 'targetAudience']);
  assert.equal(upserted.update.businessDescription, undefined); // owner's text kept
  assert.deepEqual(upserted.update.contentPillars, ['Food', 'Promotional']);
  assert.equal(upserted.create.brandId, 'b1');
});

test('the price question is gone from the form; an old cached page that still sends it is accepted and ignored', () => {
  const form = fs.readFileSync(path.join(__dirname, '../apps/web/src/components/marketing/EarlyAccessApplication.tsx'), 'utf8');
  assert.doesNotMatch(form, /priceResponse|would you pay/i);
  assert.deepEqual(errorsFor(operator()), []);
  assert.deepEqual(errorsFor({ ...operator(), priceResponse: 'Yes' }), []);
});
