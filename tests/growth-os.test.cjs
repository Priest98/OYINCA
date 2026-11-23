// Growth OS: Oyinca's internal acquisition workspace. Offline: the database and the AI gateway are fakes.
const path = require('node:path');
const fs = require('node:fs');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const api = (p) => path.join(__dirname, '../apps/api/src', p);
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const P = require(api('growth-os/growth-os.pure'));
const { GrowthOsService } = require(api('growth-os/growth-os.service'));
const { AGENTS, AGENT_KEYS } = require(api('growth-os/growth-os.agents'));

// ---- a small in-memory database -------------------------------------------
let seq = 0;
function table(name, unique = [], defaults = {}) {
  const rows = [];
  const match = (r, w = {}) => Object.entries(w).every(([k, v]) => {
    if (k === 'OR') return v.some((x) => match(r, x));
    const val = r[k];
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v) return v.in.includes(val);
      if ('notIn' in v) return !v.notIn.includes(val);
      if ('gte' in v) return val != null && val >= v.gte;
      if ('lt' in v) return val != null && val < v.lt;
      if ('not' in v) return v.not === null ? val != null : val !== v.not;
      if ('contains' in v) return String(val ?? '').toLowerCase().includes(String(v.contains).toLowerCase());
    }
    return v === null ? val == null : val === v;
  });
  const apply = (r, data) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && ('increment' in v || 'decrement' in v)) r[k] = (r[k] ?? 0) + (v.increment ?? 0) - (v.decrement ?? 0);
      else r[k] = v;
    }
    r.updatedAt = new Date();
  };
  const sort = (list, orderBy) => {
    const o = [].concat(orderBy || []);
    return [...list].sort((a, b) => { for (const x of o) { const [k, d] = Object.entries(x)[0]; if (a[k] === b[k]) continue; return (a[k] > b[k] ? 1 : -1) * (d === 'desc' ? -1 : 1); } return 0; });
  };
  const t = {
    rows,
    create: async ({ data }) => {
      for (const u of unique) if (data[u] != null && rows.some((r) => r[u] === data[u])) { const e = new Error('unique'); e.code = 'P2002'; throw e; }
      const r = { id: `${name}${++seq}`, createdAt: new Date(), updatedAt: new Date(), ...defaults, ...data };
      apply(r, {}); rows.push(r); return r;
    },
    findUnique: async ({ where }) => rows.find((r) => match(r, where)) ?? null,
    findUniqueOrThrow: async ({ where }) => { const r = rows.find((x) => match(x, where)); if (!r) throw new Error('missing'); return r; },
    findMany: async ({ where, orderBy, take } = {}) => { let l = sort(rows.filter((r) => match(r, where)), orderBy); if (take) l = l.slice(0, take); return l; },
    count: async ({ where } = {}) => rows.filter((r) => match(r, where)).length,
    update: async ({ where, data }) => { const r = rows.find((x) => match(x, where)); if (!r) throw new Error('missing'); apply(r, data); return r; },
    updateMany: async ({ where, data }) => { const l = rows.filter((r) => match(r, where)); l.forEach((r) => apply(r, data)); return { count: l.length }; },
    upsert: async ({ where, update, create }) => { const r = rows.find((x) => match(x, where)); if (r) { apply(r, update); return r; } return t.create({ data: create }); },
    aggregate: async ({ where, _sum }) => { const l = rows.filter((r) => match(r, where)); const out = {}; for (const k of Object.keys(_sum || {})) out[k] = l.reduce((n, r) => n + (r[k] ?? 0), 0); return { _sum: out }; },
    groupBy: async ({ by, _count, _sum }) => {
      const g = new Map();
      rows.forEach((r) => { const key = by.map((k) => r[k]).join('|'); (g.get(key) ?? g.set(key, []).get(key)).push(r); });
      return [...g.values()].map((l) => { const o = Object.fromEntries(by.map((k) => [k, l[0][k]])); if (_count) o._count = { _all: l.length }; if (_sum) o._sum = Object.fromEntries(Object.keys(_sum).map((k) => [k, l.reduce((n, r) => n + (r[k] ?? 0), 0)])); return o; });
    },
  };
  return t;
}
function fakeDb() {
  const db = {
    // the same column defaults the migration sets
    growthOsSettings: table('set', [], { paused: false, dailyTokenBudget: null, monthlyTokenBudget: null, dailyUsdBudget: null, monthlyUsdBudget: null, maxTokensPerTask: 4000, maxSubtasks: 6, maxDepth: 2, taskTimeoutSeconds: 300, contactCooldownDays: 30 }),
    growthOsAgent: table('ag', [], { enabled: true, dailyTokenBudget: null }), growthOsCampaign: table('cmp', [], { markets: [], niches: [], status: 'ACTIVE' }),
    growthOsTask: table('task', ['idempotencyKey'], { status: 'PENDING', priority: 50, attempts: 0, maxAttempts: 2, depth: 0, requiresApproval: false, parentId: null, dependsOnId: null, campaignId: null, idempotencyKey: null }),
    growthOsTaskEvent: table('ev'),
    growthOsLead: table('lead', ['dedupeKey'], { outreachStatus: 'NEW', suppressed: false, score: 0, platform: 'TIKTOK', responseStatus: null, followUpAt: null, publicContact: null, campaignId: null }),
    growthOsDraft: table('dr', [], { status: 'DRAFT' }), growthOsSuppression: table('sup', ['value']), growthOsUsage: table('use', [], { totalTokens: 0, success: true }),
    user: { count: async () => 7 },
  };
  const origLeads = db.growthOsLead.findMany;
  // drafts are included under each lead, newest first
  db.growthOsLead.findMany = async (args) => (await origLeads(args)).map((l) => ({ ...l, drafts: db.growthOsDraft.rows.filter((d) => d.leadId === l.id).map((d) => ({ createdAt: d.createdAt })) }));
  const origDrafts = db.growthOsDraft.findMany;
  db.growthOsDraft.findMany = async (args) => (await origDrafts(args)).map((d) => ({ ...d, lead: db.growthOsLead.rows.find((l) => l.id === d.leadId) }));
  const origDraftOne = db.growthOsDraft.findUnique;
  db.growthOsDraft.findUnique = async (args) => { const d = await origDraftOne(args); return d ? { ...d, lead: db.growthOsLead.rows.find((l) => l.id === d.leadId) } : null; };
  return db;
}
function fakeGateway(responder) {
  const calls = [];
  return {
    calls,
    generate: async (req) => {
      calls.push(req);
      const out = responder(req.messages[0].content, req.messages[1].content, req.label);
      if (out === null) return null;
      return { text: typeof out === 'string' ? out : JSON.stringify(out), provider: 'fake', tokensUsed: 100, model: 'fake-model' };
    },
  };
}
const happy = (system, user, label) => {
  if (label.includes('growth_manager')) return { summary: 'Go', steps: [
    { agent: 'outreach', objective: 'Draft messages', expectedOutput: 'drafts' }, { agent: 'market_intel', objective: 'Research the niche', expectedOutput: 'findings' },
    { agent: 'lead_gen', objective: 'Qualify prospects', expectedOutput: 'leads' }, { agent: 'someone_else', objective: 'x' }] };
  if (label.includes('market_intel')) return { findings: [{ claim: 'Sourced claim', sourceId: 's1', confidence: 'high' }, { claim: 'From memory', sourceId: 'nope', confidence: 'high' }], recommendedNiches: ['education'], caveats: 'few sources' };
  if (label.includes('lead_gen')) return { leads: [0, 1, 2, 3].map((i) => ({ index: i, fit: 80, reason: 'fits', postingActivity: 'daily', email: 'ai-made-up@example.com', followers: 99999999 })) };
  if (label.includes('outreach')) return { subject: 'Quick idea for your TikTok', body: 'Hi, I watched your last few videos on study tips and liked how consistent you are. Oyinca writes the caption, picks a time and posts to TikTok once you approve. Want a quick look?', reason: 'consistent poster' };
  return null;
};
async function drain(svc, max = 20) { const out = []; for (let i = 0; i < max; i++) { const r = await svc.tick(); out.push(r); if (!r.ran) break; } return out; }
const PROSPECTS = [
  'https://www.tiktok.com/@studywithsam | Sam | Nigeria | education | sam@example.com | Posts study tips daily, 12k followers',
  'https://tiktok.com/@coachlola?lang=en | Lola | UK | education | | Business coach, posts 3 times a week, contact lola@coach.co.uk in bio',
  'https://tiktok.com/@plainpage | Plain | US | lifestyle | | No contact listed',
  'javascript:alert(1) | Bad',
  'https://tiktok.com/@studywithsam | Duplicate of the first',
].join('\n');

// ---- pure rules --------------------------------------------------------------
test('profile links: only https/http, no credentials, one key per person', () => {
  assert.equal(P.normalizeProfileUrl('javascript:alert(1)'), null);
  assert.equal(P.normalizeProfileUrl('file:///etc/passwd'), null);
  assert.equal(P.normalizeProfileUrl('https://user:pw@tiktok.com/@a'), null);
  assert.equal(P.normalizeProfileUrl('http://localhost/@a'), null);
  assert.equal(P.normalizeProfileUrl('https://WWW.TikTok.com/@Sam/?lang=en#x'), 'https://tiktok.com/@Sam');
  assert.equal(P.leadDedupeKey('https://tiktok.com/@Sam'), P.leadDedupeKey('https://www.tiktok.com/@sam/?x=1'));
  assert.notEqual(P.leadDedupeKey('https://tiktok.com/@sam'), P.leadDedupeKey('https://instagram.com/sam'));
});

test('a contact comes from a person or the pasted public text, never from the model', () => {
  assert.equal(P.pickPublicContact('sam@example.com', ''), 'sam@example.com');
  assert.equal(P.pickPublicContact('', 'write to Lola@Coach.co.uk for bookings'), 'lola@coach.co.uk');
  assert.equal(P.pickPublicContact('', 'no email here'), null);
  assert.equal(P.pickPublicContact('not a contact', ''), null);
});

test('lead scores add up from stated parts and cap at 100', () => {
  const s = P.scoreLead({ aiFit: 80, hasContact: true, audienceSize: 12_000, nicheMatch: true });
  assert.equal(s.score, 90);
  assert.match(s.reason, /fit 40\/50/);
  assert.equal(P.scoreLead({ aiFit: 100, hasContact: true, audienceSize: 5_000, nicheMatch: true }).score, 100);
  assert.equal(P.scoreLead({ aiFit: 0, hasContact: false, audienceSize: null, nicheMatch: false }).score, 0);
  assert.equal(P.scoreLead({ aiFit: 80, hasContact: false, audienceSize: 9_000_000, nicheMatch: false }).score, 40);
});

test('a plan keeps only real worker agents, in order, within the limit, else falls back', () => {
  const plan = P.validatePlan({ steps: [{ agent: 'outreach', objective: 'c' }, { agent: 'market_intel', objective: 'a' }, { agent: 'lead_gen', objective: 'b' }, { agent: 'growth_manager', objective: 'loop' }] }, 'goal', 6);
  assert.deepEqual(plan.steps.map((s) => s.agent), ['market_intel', 'lead_gen', 'outreach']);
  assert.equal(P.validatePlan({ steps: plan.steps }, 'goal', 2).steps.length, 2);
  const fb = P.validatePlan({ steps: [{ agent: 'hacker', objective: 'x' }] }, 'goal', 6);
  assert.equal(fb.usedFallback, true);
  assert.equal(P.validatePlan('garbage', 'goal', 6).usedFallback, true);
});

test('research claims count as sourced only when the source was supplied', () => {
  const out = P.validateFindings({ findings: [{ claim: 'a', sourceId: 's1', confidence: 'high' }, { claim: 'b', sourceId: 'zzz', confidence: 'high' }, { claim: 'c', sourceId: null, confidence: 'medium' }] }, ['s1']);
  assert.deepEqual(out.findings.map((f) => [f.verified, f.confidence]), [[true, 'high'], [false, 'low'], [false, 'low']]);
});

test('drafts: no video-making claims, no guarantees, length checked, opt-out line always added', () => {
  const ok = P.validateDraft({ body: 'Hi Sam, I liked your study tips. Oyinca writes the caption and posts to TikTok once you approve. Fancy a look?' }, 'TIKTOK_DM');
  assert.ok(ok.body.endsWith(P.OPT_OUT_LINE));
  assert.equal(P.validateDraft({ body: 'Hi! Oyinca generates videos for you and we guarantee more views, honestly, every single time you post.' }, 'TIKTOK_DM'), null);
  assert.equal(P.validateDraft({ body: 'Oyinca creates your videos automatically so you never have to film again, which is really handy.' }, 'TIKTOK_DM'), null);
  assert.equal(P.validateDraft({ body: 'Too short' }, 'TIKTOK_DM'), null);
  assert.equal(P.validateDraft({ body: 'x'.repeat(100) }, 'EMAIL'), null, 'an email needs a subject');
});

test('opt-out replies are recognised', () => {
  for (const t of ['stop', 'Please unsubscribe me', 'not interested, thanks', "don't contact me again", 'Remove me from your list']) assert.equal(P.isOptOut(t), true, t);
  for (const t of ['Sounds interesting, tell me more', 'Can we talk Thursday?']) assert.equal(P.isOptOut(t), false, t);
});

test('contact limits: opted out, already contacted, cooling down, no email for an email draft', () => {
  const base = { channel: 'EMAIL', outreachStatus: 'NEW', suppressed: false, publicContact: 'a@b.co', profileUrl: 'https://tiktok.com/@a', lastDraftAt: null };
  assert.equal(P.canDraftFor(base, 30).ok, true);
  assert.equal(P.canDraftFor({ ...base, suppressed: true }, 30).ok, false);
  assert.equal(P.canDraftFor({ ...base, outreachStatus: 'SENT' }, 30).ok, false);
  assert.equal(P.canDraftFor({ ...base, publicContact: null }, 30).ok, false);
  assert.equal(P.canDraftFor({ ...base, channel: 'TIKTOK_DM', publicContact: null }, 30).ok, true);
  assert.equal(P.canDraftFor({ ...base, lastDraftAt: new Date(Date.now() - 5 * 86_400_000) }, 30).ok, false);
});

test('spending limits stop a run when any configured limit is spent', () => {
  const none = { paused: false, dailyTokenBudget: null, monthlyTokenBudget: null, dailyUsdBudget: null, monthlyUsdBudget: null };
  const spend = { dayTokens: 500, monthTokens: 5000, dayUsd: 1, monthUsd: 10, agentDayTokens: 300 };
  assert.equal(P.budgetGate(none, spend, null).allowed, true);
  assert.equal(P.budgetGate({ ...none, paused: true }, spend, null).allowed, false);
  assert.equal(P.budgetGate({ ...none, dailyTokenBudget: 500 }, spend, null).allowed, false);
  assert.equal(P.budgetGate({ ...none, monthlyUsdBudget: 10 }, spend, null).allowed, false);
  assert.equal(P.budgetGate(none, spend, 300).allowed, false);
  assert.equal(P.budgetGate({ ...none, dailyTokenBudget: 501 }, spend, 301).allowed, true);
});

test('pasted prospects: bad links reported, duplicates dropped, follower counts read from the text', () => {
  const { candidates, rejected } = P.parseProspectLines(PROSPECTS);
  assert.equal(candidates.length, 3);
  assert.equal(candidates[0].audienceSize, 12000);
  assert.equal(candidates[1].audienceSize, null);
  assert.deepEqual(rejected.map((r) => r.line), [4, 5]);
});

// ---- the engine ------------------------------------------------------------
test('a goal becomes a bounded plan; outreach waits for approval; nothing runs out of order', async () => {
  const db = fakeDb(); const gw = fakeGateway(happy); const svc = new GrowthOsService(db, gw);
  const { campaign, task } = await svc.instruct({ objective: 'Find education creators in Nigeria and the UK', niches: ['education'] }, 'admin1');
  assert.equal(task.agentKey, 'growth_manager');
  const first = await svc.tick();
  assert.equal(first.status, 'COMPLETED');
  const subs = db.growthOsTask.rows.filter((t) => t.parentId === task.id);
  assert.deepEqual(subs.map((t) => t.agentKey), ['market_intel', 'lead_gen', 'outreach']);
  assert.equal(subs[2].status, 'WAITING_FOR_APPROVAL');
  assert.equal(subs[1].dependsOnId, subs[0].id);
  const rest = await drain(svc);
  assert.equal(db.growthOsTask.rows.find((t) => t.id === subs[0].id).status, 'COMPLETED');
  assert.equal(db.growthOsTask.rows.find((t) => t.id === subs[1].id).status, 'NEEDS_INPUT', 'no prospects were supplied, so it asks for them');
  assert.equal(db.growthOsTask.rows.find((t) => t.id === subs[2].id).status, 'WAITING_FOR_APPROVAL');
  assert.equal(db.growthOsLead.rows.length, 0, 'it never made up prospects');
  assert.ok(campaign.id);
  assert.ok(rest.length >= 1);
});

test('a task runs once even when two runs start together', async () => {
  const db = fakeDb(); const gw = fakeGateway(happy); const svc = new GrowthOsService(db, gw);
  await svc.instruct({ objective: 'Find education creators in Nigeria' }, 'a');
  const [x, y] = await Promise.all([svc.tick(), svc.tick()]);
  assert.equal([x, y].filter((r) => r.ran && r.taskId).length >= 1, true);
  const plans = db.growthOsTask.rows.filter((t) => t.agentKey === 'growth_manager');
  assert.equal(plans[0].attempts, 1, 'claimed exactly once');
  assert.equal(db.growthOsTask.rows.filter((t) => t.agentKey === 'market_intel').length, 1, 'no duplicate sub-tasks');
});

test('market research marks unsupported claims as unverified', async () => {
  const db = fakeDb(); const svc = new GrowthOsService(db, fakeGateway(happy));
  const t = await db.growthOsTask.create({ data: { agentKey: 'market_intel', assignedBy: 'admin', objective: 'Which niche?', status: 'PENDING', priority: 50, attempts: 0, maxAttempts: 2, input: { sources: [{ id: 's1', title: 'Article', text: 'Education creators post daily.' }] } } });
  await svc.tick();
  const done = db.growthOsTask.rows.find((x) => x.id === t.id);
  assert.equal(done.status, 'COMPLETED');
  assert.deepEqual(done.output.findings.map((f) => f.verified), [true, false]);
});

test('spend limits and the pause switch stop work without using a task attempt', async () => {
  const db = fakeDb(); const gw = fakeGateway(happy); const svc = new GrowthOsService(db, gw);
  await svc.instruct({ objective: 'Find education creators in Nigeria' }, 'a');
  await svc.updateSettings({ dailyTokenBudget: 50 });
  await db.growthOsUsage.create({ data: { agentKey: 'growth_manager', totalTokens: 100 } });
  const blocked = await svc.tick();
  assert.equal(blocked.ran, false);
  assert.match(blocked.blocked, /budget/i);
  assert.equal(gw.calls.length, 0, 'no model call was made');
  assert.equal(db.growthOsTask.rows[0].status, 'PENDING');
  assert.equal(db.growthOsTask.rows[0].attempts, 0);
  await svc.updateSettings({ dailyTokenBudget: null, paused: true });
  assert.match((await svc.tick()).blocked, /paused/i);
  assert.equal(gw.calls.length, 0);
  await svc.updateSettings({ paused: false });
  assert.equal((await svc.tick()).ran, true);
});

test('a disabled agent is skipped', async () => {
  const db = fakeDb(); const gw = fakeGateway(happy); const svc = new GrowthOsService(db, gw);
  await svc.instruct({ objective: 'Find education creators in Nigeria' }, 'a');
  await svc.setAgent('growth_manager', { enabled: false });
  assert.equal((await svc.tick()).ran, false);
  assert.equal(gw.calls.length, 0);
});

test('failures retry, then fail, and work that depended on them is cancelled', async () => {
  const db = fakeDb(); const svc = new GrowthOsService(db, fakeGateway(() => null));
  const a = await db.growthOsTask.create({ data: { agentKey: 'market_intel', assignedBy: 'admin', objective: 'r', status: 'PENDING', priority: 60, attempts: 0, maxAttempts: 2 } });
  const b = await db.growthOsTask.create({ data: { agentKey: 'lead_gen', assignedBy: 'admin', objective: 'l', status: 'PENDING', dependsOnId: a.id, priority: 50, attempts: 0, maxAttempts: 2 } });
  assert.equal((await svc.tick()).status, 'PENDING');
  assert.equal((await svc.tick()).status, 'FAILED');
  await svc.tick();
  assert.equal(db.growthOsTask.rows.find((t) => t.id === b.id).status, 'CANCELLED');
  assert.ok(db.growthOsTask.rows.find((t) => t.id === a.id).error);
});

test('prospects: imported, de-duplicated, scored by rules; contacts and audiences never come from the model', async () => {
  const db = fakeDb(); const svc = new GrowthOsService(db, fakeGateway(happy));
  const { campaign } = await svc.instruct({ objective: 'Find education creators', niches: ['education'] }, 'a');
  const r = await svc.importProspects({ text: PROSPECTS, campaignId: campaign.id }, 'a');
  assert.equal(r.prospects, 3);
  assert.equal(r.rejected.length, 2);
  await drain(svc);
  const leads = db.growthOsLead.rows;
  assert.equal(leads.length, 3);
  const sam = leads.find((l) => l.handle === 'studywithsam');
  assert.equal(sam.publicContact, 'sam@example.com');
  assert.equal(sam.audienceSize, 12000);
  assert.equal(leads.find((l) => l.handle === 'coachlola').publicContact, 'lola@coach.co.uk', 'read from the pasted public text');
  const plain = leads.find((l) => l.handle === 'plainpage');
  assert.equal(plain.publicContact, null, 'the model suggested an email; it was ignored');
  assert.equal(plain.audienceSize, null, 'the model suggested a follower count; it was ignored');
  assert.ok(plain.scoreReason.includes('no public contact'));
  assert.equal(sam.score, 90, 'fit 40 + contact 15 + audience 15 + niche 20');
  const again = await svc.importProspects({ text: PROSPECTS, campaignId: campaign.id }, 'a');
  await drain(svc);
  assert.equal(db.growthOsLead.rows.length, 3, 'nothing was added twice');
  assert.ok(again.tasksQueued >= 1);
});

test('outreach: drafts only, behind an approval, with the opt-out line; nothing is sent', async () => {
  const db = fakeDb(); const gw = fakeGateway(happy); const svc = new GrowthOsService(db, gw);
  const { campaign, task } = await svc.instruct({ objective: 'Find education creators', niches: ['education'] }, 'a');
  await drain(svc); // the plan runs and the lead step asks for prospects
  await svc.importProspects({ text: PROSPECTS, campaignId: campaign.id }, 'a');
  await drain(svc);
  const outreach = db.growthOsTask.rows.find((t) => t.agentKey === 'outreach');
  assert.equal(outreach.status, 'WAITING_FOR_APPROVAL');
  assert.equal(db.growthOsDraft.rows.length, 0, 'nothing is drafted before approval');
  await svc.approveTask(outreach.id, 'admin1');
  await drain(svc);
  assert.equal(db.growthOsTask.rows.find((t) => t.id === outreach.id).status, 'COMPLETED');
  const drafts = db.growthOsDraft.rows;
  assert.ok(drafts.length >= 2);
  assert.ok(drafts.every((d) => d.status === 'DRAFT' && d.body.endsWith(P.OPT_OUT_LINE)));
  assert.ok(drafts.every((d) => !P.violatesClaims(d.body)));
  assert.equal(db.growthOsDraft.rows.some((d) => d.status === 'SENT'), false);
  assert.ok(task);
});

test('outreach: a draft that claims Oyinca makes videos is rejected and the lead goes to review', async () => {
  const db = fakeDb();
  const bad = (s, u, l) => (l.includes('outreach') ? { subject: 'Hi there', body: 'Hi, Oyinca generates videos for you automatically so you never have to film anything again. Want to see it?' } : happy(s, u, l));
  const svc = new GrowthOsService(db, fakeGateway(bad));
  const { campaign } = await svc.instruct({ objective: 'Find education creators', niches: ['education'] }, 'a');
  await drain(svc); // the plan runs and the lead step asks for prospects
  await svc.importProspects({ text: PROSPECTS, campaignId: campaign.id }, 'a');
  await drain(svc);
  const outreach = db.growthOsTask.rows.find((t) => t.agentKey === 'outreach');
  await svc.approveTask(outreach.id, 'a');
  await drain(svc);
  assert.equal(db.growthOsDraft.rows.length, 0);
  assert.ok(db.growthOsLead.rows.some((l) => l.outreachStatus === 'NEEDS_REVIEW'));
});

test('a draft must be approved before it can be recorded as sent; a person sends it, not Oyinca', async () => {
  const db = fakeDb(); const svc = new GrowthOsService(db, fakeGateway(happy));
  const { campaign } = await svc.instruct({ objective: 'Find education creators', niches: ['education'] }, 'a');
  await drain(svc); // the plan runs and the lead step asks for prospects
  await svc.importProspects({ text: PROSPECTS, campaignId: campaign.id }, 'a');
  await drain(svc);
  await svc.approveTask(db.growthOsTask.rows.find((t) => t.agentKey === 'outreach').id, 'a');
  await drain(svc);
  const draft = db.growthOsDraft.rows[0];
  await assert.rejects(() => svc.markSent(draft.id, 'a'), /Approve the draft/);
  await svc.reviewDraft(draft.id, 'approve', 'a');
  await assert.rejects(() => svc.reviewDraft(draft.id, 'approve', 'a'), /already been reviewed/);
  const sent = await svc.markSent(draft.id, 'a');
  assert.equal(sent.status, 'SENT');
  const lead = db.growthOsLead.rows.find((l) => l.id === draft.leadId);
  assert.equal(lead.outreachStatus, 'SENT');
  assert.ok(lead.followUpAt > new Date());
  await assert.rejects(() => svc.updateDraft(draft.id, { body: 'x'.repeat(80) }), /not been approved|Only a draft/);
});

test('an opt-out reply stops all contact, blocks pending drafts, and blocks a re-import', async () => {
  const db = fakeDb(); const svc = new GrowthOsService(db, fakeGateway(happy));
  const { campaign } = await svc.instruct({ objective: 'Find education creators', niches: ['education'] }, 'a');
  await drain(svc); // the plan runs and the lead step asks for prospects
  await svc.importProspects({ text: PROSPECTS, campaignId: campaign.id }, 'a');
  await drain(svc);
  await svc.approveTask(db.growthOsTask.rows.find((t) => t.agentKey === 'outreach').id, 'a');
  await drain(svc);
  const draft = db.growthOsDraft.rows.find((d) => d.leadId === db.growthOsLead.rows.find((l) => l.handle === 'studywithsam').id);
  const res = await svc.recordReply(draft.leadId, { text: 'Please stop messaging me' });
  assert.equal(res.outcome, 'OPTED_OUT');
  const lead = db.growthOsLead.rows.find((l) => l.id === draft.leadId);
  assert.equal(lead.suppressed, true);
  assert.equal(db.growthOsDraft.rows.find((d) => d.id === draft.id).status, 'REJECTED');
  await assert.rejects(() => svc.reviewDraft(draft.id, 'approve', 'a'), /already been reviewed/);
  assert.ok(db.growthOsSuppression.rows.some((s) => s.value === 'sam@example.com'));
  const interested = await svc.recordReply(db.growthOsLead.rows.find((l) => l.handle === 'coachlola').id, { text: 'Sounds good, tell me more', interested: true });
  assert.equal(interested.outcome, 'INTERESTED');
});

test('the same person is never contacted again inside the cooldown', async () => {
  const db = fakeDb(); const svc = new GrowthOsService(db, fakeGateway(happy));
  const { campaign } = await svc.instruct({ objective: 'Find education creators', niches: ['education'] }, 'a');
  await drain(svc); // the plan runs and the lead step asks for prospects
  await svc.importProspects({ text: PROSPECTS, campaignId: campaign.id }, 'a');
  await drain(svc);
  const outreach = db.growthOsTask.rows.find((t) => t.agentKey === 'outreach');
  await svc.approveTask(outreach.id, 'a'); await drain(svc);
  const first = db.growthOsDraft.rows.length;
  const lead = db.growthOsDraft.rows[0];
  await svc.reviewDraft(lead.id, 'reject', 'a'); // sends the lead back to NEW
  const t2 = await db.growthOsTask.create({ data: { campaignId: campaign.id, agentKey: 'outreach', assignedBy: 'admin', objective: 'again', status: 'PENDING', priority: 50, attempts: 0, maxAttempts: 2, input: { campaignId: campaign.id, minScore: 50 } } });
  await drain(svc);
  assert.equal(db.growthOsDraft.rows.filter((d) => d.leadId === lead.leadId).length, 1, 'cooldown held');
  assert.equal(db.growthOsDraft.rows.length, first);
  assert.ok(t2);
});

test('settings reject out-of-range limits', async () => {
  const svc = new GrowthOsService(fakeDb(), fakeGateway(happy));
  await assert.rejects(() => svc.updateSettings({ maxSubtasks: 50 }), /out of range/);
  await assert.rejects(() => svc.updateSettings({ dailyTokenBudget: -5 }), /out of range/);
  assert.equal((await svc.updateSettings({ maxSubtasks: 3 })).maxSubtasks, 3);
});

test('the command centre reports measured counts and says what it does not track yet', async () => {
  const db = fakeDb(); const svc = new GrowthOsService(db, fakeGateway(happy));
  const o = await svc.overview();
  assert.equal(o.registeredUsers, 7);
  assert.ok(o.notTrackedYet.includes('Paying customers'));
  assert.equal(o.prospects, 0);
  const csv = await svc.exportLeadsCsv();
  assert.equal(csv.count, 0);
});

test('CSV export never lets a cell run as a spreadsheet formula', async () => {
  const db = fakeDb(); const svc = new GrowthOsService(db, fakeGateway(happy));
  await db.growthOsLead.create({ data: { name: '=HYPERLINK("http://evil")', platform: 'TIKTOK', profileUrl: 'https://tiktok.com/@a', score: 1, source: 'ADMIN_IMPORT', dedupeKey: 'k', discoveredAt: new Date(), outreachStatus: 'NEW' } });
  const { csv } = await svc.exportLeadsCsv();
  assert.match(csv, /"'=HYPERLINK/);
});

// ---- wiring and safety (static) --------------------------------------------
test('the agents list: four ship, six are planned, and none can send', () => {
  assert.deepEqual([...AGENT_KEYS], ['growth_manager', 'market_intel', 'lead_gen', 'outreach']);
  for (const key of AGENT_KEYS) {
    assert.match(AGENTS[key].instructions, /does NOT create or generate videos/);
    assert.ok(AGENTS[key].cannot.length >= 2);
  }
  assert.ok(AGENTS.outreach.cannot.some((c) => /Send/.test(c)));
});

test('admin routes sit behind sign-in and the platform admin guard; the scheduler route needs the cron secret', () => {
  const src = read('apps/api/src/growth-os/growth-os.controller.ts');
  assert.match(src, /@UseGuards\(JwtAuthGuard, PlatformAdminGuard\)\s*@Controller\('admin\/growth-os'\)/);
  assert.match(src, /timingSafeEqual/);
  assert.match(src, /@Get\('growth-os-tick'\)/);
  assert.match(src, /@Post\('growth-os-tick'\)/);
  assert.match(src, /this\.audit\.record/);
  assert.match(read('apps/api/src/app.module.ts'), /GrowthOsModule/);
});

test('Growth OS has no way to send a message or publish: no email, publishing or TikTok code is imported', () => {
  const dir = path.join(__dirname, '../apps/api/src/growth-os');
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(src, /from '\.\.\/(email|queue|oauth|posts|webhooks)/, f);
    assert.doesNotMatch(src, /nodemailer|resend|sendMail|fetch\(|axios|https?\.request/i, f);
  }
  assert.doesNotMatch(read('apps/api/src/growth-os/growth-os.controller.ts'), /@(Post|Get)\('(send|publish)/);
});

test('the migration is additive, turns on row security for every table, and the schema names match', () => {
  const sql = read('apps/api/prisma/migrations/20261123180000_growth_os/migration.sql');
  const body = sql.replace(/--.*$/gm, '');
  assert.doesNotMatch(body, /DROP\s+(TABLE|COLUMN)|DELETE\s+FROM|TRUNCATE|ALTER\s+TABLE\s+"(?!GrowthOs)/i);
  const tables = [...body.matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)].map((m) => m[1]);
  assert.equal(tables.length, 9);
  for (const t of tables) assert.match(body, new RegExp(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY`));
  const schema = read('apps/api/prisma/schema.prisma');
  for (const t of tables) assert.match(schema, new RegExp(`model ${t} \\{`));
  assert.match(sql, /GrowthOsLead_dedupeKey_key/);
  assert.match(sql, /GrowthOsTask_idempotencyKey_key/);
});

test('the admin pages and sidebar link exist', () => {
  assert.match(read('apps/web/src/app/dashboard/admin/AdminShell.tsx'), /\/dashboard\/admin\/growth/);
  for (const p of ['page.tsx', 'tasks/page.tsx', 'crm/page.tsx', 'approvals/page.tsx', 'settings/page.tsx']) {
    assert.ok(fs.existsSync(path.join(__dirname, '../apps/web/src/app/dashboard/admin/growth', p)), p);
  }
});
