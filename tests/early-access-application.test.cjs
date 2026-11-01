// Early access applications: business owners running their own pages and
// people running pages for clients. Stored in the application table
// (BUSINESS or OPERATOR), never auto-accepted, with the WhatsApp number we
// need to reach them, content readiness for selection, and both consents.
// Accepted applicants get Pro for 60 days (grantEarlyAccessPro), which lapses
// to Free on its own (EntitlementsService.effectivePlan).
const path = require('node:path');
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
  fullName: 'Amaka Okafor', email: 'Amaka@Example.com', whatsappNumber: '+234 801 234 5678', country: 'Nigeria', city: 'Lagos',
  managesFor: 'Clients', clientsManaged: '4–6', platforms: ['TikTok', 'Instagram'], clientIndustries: 'fashion, food',
  feePerClient: '₦50k–₦100k', approvalMethod: 'WhatsApp', timeSinks: ['Client approvals'], biggestHeadache: 'Clients take days to approve.',
  contentReadiness: '30+ days ready', contentLocation: 'On my phone or computer',
  willConnectThree: 'Yes', willJoinFeedbackCalls: 'Yes', priceResponse: 'Yes', consentAuthorised: true, consentData: true,
});
const business = () => ({
  fullName: 'Tunde Bello', email: 'tunde@example.com', whatsappNumber: '08012345678', country: 'Nigeria',
  managesFor: 'My business', clientsManaged: '1', platforms: ['TikTok'], clientIndustries: 'bakery',
  timeSinks: ['Content ideas'], biggestHeadache: 'I never know what to post.', contentReadiness: 'Under 14 days, but I can create more', contentLocation: 'Only in TikTok drafts',
  willConnectThree: 'Yes', willJoinFeedbackCalls: 'Maybe', priceResponse: 'Only if cheaper', priceComment: '₦10k', consentAuthorised: true, consentData: true,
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
  assert.deepEqual(errorsFor({ ...operator(), platforms: [] }), ['platforms']);
  assert.deepEqual(errorsFor({ ...operator(), managesFor: 'Everyone' }), ['managesFor']);
  assert.deepEqual(errorsFor({ ...operator(), contentReadiness: undefined }), ['contentReadiness']);
  assert.deepEqual(errorsFor({ ...operator(), contentLocation: 'Somewhere' }), ['contentLocation']);
});

test('a client manager is stored as OPERATOR for review, with WhatsApp, profile and score', async () => {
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
  assert.equal(c.country, 'Lagos, Nigeria');
  assert.equal(c.internalScore, 17 + 10 + 10 + 25 + 5 + 10 + 5 + 15);
  assert.equal(c.operatorProfile.contentReadiness, '30+ days ready');
  assert.equal(c.operatorProfile.feePerClient, '₦50k–₦100k');
  assert.equal(c.operatorProfile.priceAsked, '₦12,000 a month per client account (min. 3)');
  assert.match(calls.notes[0].body, /WhatsApp: \+2348012345678/);
  assert.equal(result.internalScore, undefined);
});

test('a business owner is stored as BUSINESS, asked the business price, with no client fields', async () => {
  const { service, calls } = serviceWith();
  await service.applyEarlyAccess(business());
  const c = calls.created;
  assert.equal(c.applicantType, 'BUSINESS');
  assert.equal(c.operatorProfile.priceAsked, '₦20,000 a month');
  assert.equal(c.operatorProfile.feePerClient, null);
  assert.equal(c.operatorProfile.approvalMethod, null);
  assert.equal(c.internalScore, 5 + 6 + 10 + 10 + 1 + 10 + 2 + 7);
  assert.match(calls.notes[0].body, /Content: Under 14 days, but I can create more · Only in TikTok drafts/);
  assert.doesNotMatch(calls.notes[0].body, /Fee per client/);
});

test('a client manager must give a fee; a repeat email creates nothing', async () => {
  const { service } = serviceWith();
  await assert.rejects(service.applyEarlyAccess({ ...operator(), feePerClient: undefined }), /charge per client/);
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

test('early access closes at 15 places: the 15th gets in, the 16th is turned away', async () => {
  const fourteen = serviceWith(null, 14);
  const r = await fourteen.service.applyEarlyAccess(operator());
  assert.equal(r.placeNumber, 15);
  assert.match(fourteen.calls.notes[0].body, /#15 of 15/);
  const full = serviceWith(null, 15);
  await assert.rejects(full.service.applyEarlyAccess(operator()), /Early access is full/);
  assert.equal(full.calls.created, null);
  assert.deepEqual(await full.service.getEarlyAccessAvailability(), { places: 15, taken: 15, remaining: 0, open: false });
  assert.deepEqual(await serviceWith(null, 4).service.getEarlyAccessAvailability(), { places: 15, taken: 4, remaining: 11, open: true });
});
