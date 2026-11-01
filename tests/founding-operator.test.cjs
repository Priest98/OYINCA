// Founding operator applications: freelance social media managers and small
// agencies. Stored in the founding application table as OPERATOR, never
// auto-accepted, with the WhatsApp number we need to reach them, and both
// consents required.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plainToInstance } = require('class-transformer');
const { validateSync } = require('class-validator');
const { MarketingService } = require('../apps/api/src/marketing/marketing.service');
const { OperatorApplicationDto } = require('../apps/api/src/marketing/dto/operator-application.dto');

const valid = () => ({
  fullName: 'Amaka Okafor', email: 'Amaka@Example.com', whatsappNumber: '+234 801 234 5678', country: 'Nigeria', city: 'Lagos',
  role: 'Freelance social media manager', clientsManaged: '4–6', platforms: ['TikTok', 'Instagram'],
  clientIndustries: 'fashion, restaurants', feePerClient: '₦50,000–₦100,000', timeSinks: ['Getting clients to approve posts'],
  approvalMethod: 'WhatsApp', reportingMethod: 'Screenshots on WhatsApp', biggestHeadache: 'Clients take days to approve posts.',
  willConnectThree: 'Yes', willJoinFeedbackCalls: 'Yes', priceResponse: 'Yes, that works', consentAuthorised: true, consentData: true,
});

const errorsFor = (body) => validateSync(plainToInstance(OperatorApplicationDto, body)).map((e) => e.property);

test('validation: a complete application passes; consent, WhatsApp and option values are enforced', () => {
  assert.deepEqual(errorsFor(valid()), []);
  assert.deepEqual(errorsFor({ ...valid(), consentData: false }), ['consentData']);
  assert.deepEqual(errorsFor({ ...valid(), consentAuthorised: undefined }), ['consentAuthorised']);
  assert.deepEqual(errorsFor({ ...valid(), whatsappNumber: 'call me' }), ['whatsappNumber']);
  assert.deepEqual(errorsFor({ ...valid(), platforms: [] }), ['platforms']);
  assert.deepEqual(errorsFor({ ...valid(), platforms: ['MySpace'] }), ['platforms']);
  assert.deepEqual(errorsFor({ ...valid(), clientsManaged: '500' }), ['clientsManaged']);
});

test('apply stores an OPERATOR application for review with WhatsApp, profile and score', async () => {
  let created; const notes = [];
  const prisma = { foundingCreatorApplication: {
    findUnique: async () => null,
    create: async ({ data }) => { created = data; return { id: 'app-1', ...data }; },
  } };
  const service = new MarketingService(prisma, { notify: async (n) => { notes.push(n); } });
  const result = await service.applyFoundingOperator({ ...valid(), email: ' Amaka@Example.com ' });
  assert.deepEqual(result.application, { id: 'app-1', status: 'CREATOR_REVIEW', preferredContact: 'WhatsApp' });
  assert.equal(created.applicantType, 'OPERATOR');
  assert.equal(created.status, 'CREATOR_REVIEW'); // never auto-accepted
  assert.equal(created.email, 'amaka@example.com');
  assert.equal(created.whatsappNumber, '+2348012345678');
  assert.equal(created.country, 'Lagos, Nigeria');
  assert.equal(created.internalScore, 25 + 15 + 10 + 15 + 10 + 20);
  assert.equal(created.operatorProfile.feePerClient, '₦50,000–₦100,000');
  assert.equal(created.operatorProfile.consentData, true);
  assert.match(notes[0].body, /WhatsApp: \+2348012345678/);
  // Internal scoring never reaches the applicant.
  assert.equal(result.internalScore, undefined);
});

test('a repeat email does not create a second application', async () => {
  let creates = 0;
  const prisma = { foundingCreatorApplication: { findUnique: async () => ({ id: 'old' }), create: async () => { creates++; } } };
  const result = await new MarketingService(prisma, { notify: async () => {} }).applyFoundingOperator(valid());
  assert.equal(result.isExisting, true);
  assert.equal(creates, 0);
});

test('score rewards running client accounts as a business and commitment', () => {
  const service = new MarketingService({}, {});
  const low = service.calculateOperatorScore({ ...valid(), clientsManaged: '1', role: 'Creator', platforms: ['Instagram'], willConnectThree: 'No', willJoinFeedbackCalls: 'No', priceResponse: 'No' });
  const high = service.calculateOperatorScore({ ...valid(), clientsManaged: '11+' });
  assert.equal(low.score, 5 + 4);
  assert.equal(high.score, 100);
});
