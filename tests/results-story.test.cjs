const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const code = ts.transpileModule(read('apps/web/src/lib/results-story.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const ctx = { exports: {} };
vm.runInNewContext(code, ctx);
const { compareMonths } = ctx.exports;
const m = (month, videos, medianViews) => ({ month, videos, medianViews });

test('better, worse and steady come from the last two finished months', () => {
  const up = compareMonths([m('2026-09', 5, 100), m('2026-10', 6, 124)], '2026-11');
  assert.equal(up.direction, 'up');
  assert.equal(Math.round(up.change * 100), 24);
  assert.equal(compareMonths([m('2026-09', 5, 200), m('2026-10', 6, 150)], '2026-11').direction, 'down');
  assert.equal(compareMonths([m('2026-09', 5, 100), m('2026-10', 6, 105)], '2026-11').direction, 'steady');
});

test('the month in progress is never compared', () => {
  const r = compareMonths([m('2026-09', 5, 100), m('2026-10', 6, 150), m('2026-11', 9, 20)], '2026-11');
  assert.equal(r.latest.month, '2026-10');
  assert.equal(r.direction, 'up');
});

test('too little data gives no verdict instead of a guess', () => {
  assert.equal(compareMonths([], '2026-11'), null);
  assert.equal(compareMonths([m('2026-10', 9, 150)], '2026-11'), null, 'one month');
  assert.equal(compareMonths([m('2026-09', 2, 100), m('2026-10', 6, 150)], '2026-11'), null, 'a thin month');
  assert.equal(compareMonths([m('2026-09', 5, 0), m('2026-10', 6, 150)], '2026-11'), null, 'nothing to divide by');
  assert.equal(compareMonths([m('2026-10', 5, 100), m('2026-11', 6, 150)], '2026-11'), null, 'only one finished month');
});

test('the Results summary shows nothing it cannot support', () => {
  const story = read('apps/web/src/components/intelligence/ResultsStory.tsx');
  assert.match(story, /brandFetch<History>\('\/insights\/history'\)/, 'real account data');
  assert.match(story, /state === 'failed' \|\| !data \|\| data\.locked \|\| data\.sync\.connectedAccounts === 0\) return null/);
  assert.match(story, /Oyinca is still learning/);
  assert.doesNotMatch(story, /Math\.random|placeholder data|sample data/i);
});
