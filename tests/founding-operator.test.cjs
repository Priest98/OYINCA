// Founding member applications: business owners running their own pages and
// people running pages for clients. Stored in the founding application table
// (BUSINESS or OPERATOR), never auto-accepted, with the WhatsApp number we
// need to reach them, and both consents required.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plainToInstance } = require('class-transformer');
const { validateSync } = require('class-validator');
const { MarketingService } = require('../apps/api/src/marketing/marketing.service');
const { OperatorApplicationDto } = require('../apps/api/src/marketing/dto/operator-application.dto');

const operator = () => ({
  fullName: 'Amaka Okafor', email: 'Amaka@Example.com', whatsappNumber: '+234 801 234 5678', country: 'Nigeria', city: 'Lagos',
  managesFor: 'Clients', clientsManaged: '4–6', platforms: ['TikTok', 'Instagram'], clientIndustries: 'fashion, food',
  feePerClient: '₦50k–₦100k', approvalMethod: 'WhatsApp', timeSinks: ['Client approvals'], biggestHeadache: 'Clients take days to approve.',
  willConnectThree: 'Yes', willJoinFeedbackCalls: 'Yes', priceResponse: 'Yes', consentAuthorised: true, consentData: true,
});
const business = () => ({
  fullName: 'Tunde Bello', email: 'tunde@example.com', whatsappNumber: '08012345678', country: 'Nigeria',
  managesFor: 'My business', clientsManaged: '1', platforms: ['TikTok'], clientIndustries: 'bakery',
  timeSinks: ['Content ideas'], biggestHeadache: 'I never know what to post.',
  willConnectThree: 'Yes', willJoinFeedbackCalls: 'Maybe', priceResponse: 'Only if cheaper', priceComment: '₦10k', consentAuthorised: true, consentData: true,
});

const errorsFor = (body) => validateSync(plainToInstance(OperatorApplicationDto, body)).map((e) => e.property);

function serviceWith(existing = null) {
  const calls = { created: null, notes: [] };
  const prisma = { foundingCreatorApplication: {
    findUnique: async () => existing,
    create: async ({ data }) => { calls.created = data; return { id: 'app-1', ...data }; },
  } };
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
});

test('a client manager is stored as OPERATOR for review, with WhatsApp, profile and score', async () => {
  const { service, calls } = serviceWith();
  const result = await service.applyFoundingOperator({ ...operator(), email: ' Amaka@Example.com ' });
  assert.deepEqual(result.application, { id: 'app-1', status: 'CREATOR_REVIEW', preferredContact: 'WhatsApp' });
  const c = calls.created;
  assert.equal(c.applicantType, 'OPERATOR');
  assert.equal(c.status, 'CREATOR_REVIEW'); // never auto-accepted
  assert.equal(c.email, 'amaka@example.com');
  assert.equal(c.whatsappNumber, '+2348012345678');
  assert.equal(c.country, 'Lagos, Nigeria');
  assert.equal(c.internalScore, 25 + 15 + 10 + 15 + 10 + 20);
  assert.equal(c.operatorProfile.feePerClient, '₦50k–₦100k');
  assert.equal(c.operatorProfile.priceAsked, '₦12,000 a month per client account (min. 3)');
  assert.match(calls.notes[0].body, /WhatsApp: \+2348012345678/);
  assert.equal(result.internalScore, undefined);
});

test('a business owner is stored as BUSINESS, asked the business price, with no client fields', async () => {
  const { service, calls } = serviceWith();
  await service.applyFoundingOperator(business());
  const c = calls.created;
  assert.equal(c.applicantType, 'BUSINESS');
  assert.equal(c.operatorProfile.priceAsked, '₦20,000 a month');
  assert.equal(c.operatorProfile.feePerClient, null);
  assert.equal(c.operatorProfile.approvalMethod, null);
  assert.equal(c.internalScore, 5 + 8 + 10 + 15 + 5 + 10);
  assert.doesNotMatch(calls.notes[0].body, /Fee per client/);
});

test('a client manager must give a fee; a repeat email creates nothing', async () => {
  const { service } = serviceWith();
  await assert.rejects(service.applyFoundingOperator({ ...operator(), feePerClient: undefined }), /charge per client/);
  const repeat = serviceWith({ id: 'old' });
  const result = await repeat.service.applyFoundingOperator(operator());
  assert.equal(result.isExisting, true);
  assert.equal(repeat.calls.created, null);
});
