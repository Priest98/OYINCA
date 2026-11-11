const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const code = ts.transpileModule(read('apps/web/src/lib/brain-groups.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const ctx = { exports: {} };
vm.runInNewContext(code, ctx);
const { groupBrain, sureness } = ctx.exports;
const byId = (groups) => Object.fromEntries(groups.map((g) => [g.id, g]));
const mem = (id, type, key, value, confidence = 0.7) => ({ id, type, key, value, confidence });

test('an empty workspace shows four groups that admit they know nothing', () => {
  const g = byId(groupBrain(null, []));
  assert.deepEqual(Object.keys(g), ['brand', 'audience', 'content', 'performance']);
  for (const group of Object.values(g)) { assert.equal(group.facts.length, 0); assert.ok(group.empty.length > 10); }
  assert.match(g.audience.empty, /does not work this out by itself/);
  assert.match(g.performance.empty, /Still learning/);
});

test('what the owner typed lands in Brand and Audience, labelled as theirs', () => {
  const g = byId(groupBrain({ businessDescription: ' We make leather bags. ', brandVoice: 'Warm', brandPersonality: ['Witty', ' '], avoidTopics: [], targetAudience: 'Lagos professionals', audienceAgeRange: '25-34' }, []));
  assert.equal(g.brand.facts.map((f) => f.label).join('|'), 'What you do|Voice|Personality');
  assert.equal(g.brand.facts[0].text, 'We make leather bags.');
  assert.equal(g.brand.facts[2].text, 'Witty');
  assert.equal(g.audience.facts.map((f) => f.label).join('|'), 'Who|Age');
  for (const f of [...g.brand.facts, ...g.audience.facts]) { assert.equal(f.from, 'You told Oyinca'); assert.equal(f.memoryId, undefined); assert.equal(f.sure, undefined); }
});

test('learned memory is sorted by what it is about, and repeats are counted, not listed', () => {
  const g = byId(groupBrain({}, [
    mem('a', 'CORRECTION', 'rejected_generation_1', 'The user rejected this generated post.'),
    mem('b', 'CORRECTION', 'rejected_generation_2', 'The user rejected this generated post.'),
    mem('c', 'CORRECTION', 'approval_edit_9', 'The user rewrote the caption.', 0.9),
    mem('d', 'PREFERENCE', 'emoji', 'Always end with a question.', 0.95),
    mem('e', 'PERFORMANCE_INSIGHT', 'history_hook', 'On this TikTok account: Videos that open with a question got 30% more views than usual.'),
    mem('f', 'PERFORMANCE_INSIGHT', 'history_best_day', 'Past TikTok videos posted on Friday did best.'),
    mem('g', 'PERFORMANCE_INSIGHT', 'history_baseline', 'A typical video gets 238 views.', 0.5),
  ]));
  const content = g.content.facts.map((f) => f.text);
  assert.ok(content.includes('You turned down 2 drafts. Oyinca avoids repeating their approach.'));
  assert.ok(content.includes('You rewrote 1 caption before approving. Oyinca follows your wording.'));
  assert.ok(content.includes('Always end with a question.'));
  assert.ok(content.includes('Videos that open with a question got 30% more views than usual.'), 'the account prefix is dropped');
  assert.ok(!content.some((t) => /The user rejected/.test(t)), 'model-facing wording is never shown');
  assert.equal(g.performance.facts.map((f) => f.memoryId).join('|'), 'f|g');
  assert.equal(g.performance.facts[1].sure, 'Early sign');
  assert.equal(g.content.facts.find((f) => f.memoryId === 'd').sure, 'Sure');
});

test('sureness is three plain words', () => {
  assert.equal(sureness(0.9), 'Sure');
  assert.equal(sureness(0.7), 'Fairly sure');
  assert.equal(sureness(0.4), 'Early sign');
});

test('the page reads real endpoints and removes a fact only after the server confirms', () => {
  const page = read('apps/web/src/app/dashboard/brain/page.tsx');
  assert.match(page, /brandFetch<BrainProfile>\('\/business-brain'\)/);
  assert.match(page, /brandFetch<BrainMemory\[\]>\('\/business-brain\/memory'\)/);
  const remove = page.slice(page.indexOf('const remove = async'), page.indexOf('if (loading || loadError)'));
  assert.ok(remove.indexOf('/dismiss') < remove.indexOf('setMemory((entries)'), 'the list changes after the call');
  assert.match(read('apps/web/src/app/dashboard/DashboardShell.tsx'), /label: 'Oyinca Brain', href: '\/dashboard\/brain'/);
});
