const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const code = ts.transpileModule(read('apps/web/src/lib/results-motion.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const ctx = { exports: {} };
vm.runInNewContext(code, ctx);
const { milestoneReached, newMilestone, milestoneLabel, shareOfTop, sparkGeometry, describeTrend, MILESTONES } = ctx.exports;

test('milestones: the highest one reached, none below the first', () => {
  assert.equal(milestoneReached(0), null);
  assert.equal(milestoneReached(49), null);
  assert.equal(milestoneReached(50), 50);
  assert.equal(milestoneReached(189), 100);
  assert.equal(milestoneReached(203), 200);
  assert.equal(milestoneReached(2_000_000), 1_000_000);
  assert.deepEqual([...MILESTONES], [...MILESTONES].sort((a, b) => a - b), 'ascending');
});

test('a pop only happens when views really passed a milestone since last seen', () => {
  assert.equal(newMilestone(189, 203), 200, 'the 189 to 200+ case');
  assert.equal(newMilestone(80, 520), 500, 'the highest one passed, not every one');
  assert.equal(newMilestone(203, 210), null, 'no milestone in between');
  assert.equal(newMilestone(200, 200), null, 'no growth');
  assert.equal(newMilestone(300, 120), null, 'a dip is not a milestone');
  assert.equal(newMilestone(null, 5000), null, 'first visit: nothing just happened');
  assert.equal(newMilestone(undefined, 5000), null);
  assert.equal(newMilestone(Number('abc'), 5000), null, 'unreadable storage');
});

test('milestone labels are short', () => {
  assert.equal(milestoneLabel(200), '200');
  assert.equal(milestoneLabel(25_000), '25K');
  assert.equal(milestoneLabel(1_000_000), '1M');
});

test('bar share is relative to the best post and never leaves 0 to 1', () => {
  assert.equal(shareOfTop(50, 100), 0.5);
  assert.equal(shareOfTop(200, 100), 1);
  assert.equal(shareOfTop(10, 0), 0);
  assert.equal(shareOfTop(0, 100), 0);
});

test('trend line: real points only, level when flat, nothing to draw below two points', () => {
  assert.deepEqual({ ...sparkGeometry([], 100, 30) }, { d: '', last: null, rising: false });
  const one = sparkGeometry([5], 100, 30);
  assert.equal(one.d, '');
  assert.ok(one.last);
  const up = sparkGeometry([1, 2, 4], 100, 30, 0);
  assert.equal(up.rising, true);
  assert.match(up.d, /^M0\.0 30\.0 L50\.0 20\.0 L100\.0 0\.0$/, 'lowest at the bottom, highest at the top');
  const flat = sparkGeometry([7, 7, 7], 100, 30, 0);
  assert.equal(flat.rising, false);
  assert.match(flat.d, /^M0\.0 15\.0 L50\.0 15\.0 L100\.0 15\.0$/);
  assert.equal(sparkGeometry([1, NaN, 3], 100, 30, 0).d.split('L').length, 2, 'non-numbers are dropped');
});

test('screen readers get the numbers behind the line', () => {
  assert.equal(describeTrend([1]), '');
  assert.match(describeTrend([189, 203]), /from 189 to 203 over 2 checks/);
});

test('the Results visuals follow the motion rules', () => {
  const spark = read('apps/web/src/components/charts/Sparkline.tsx');
  assert.match(spark, /useReducedMotion/, 'reduced motion is honoured');
  assert.match(spark, /role="img"/);
  assert.match(spark, /values\.length < 2/, 'no trend line from fewer than two real points');
  const badge = read('apps/web/src/components/results/MilestoneBadge.tsx');
  assert.match(badge, /newMilestone\(previous, views\)/, 'pop comes from real change');
  assert.match(badge, /try \{[\s\S]*localStorage[\s\S]*\} catch/, 'storage is optional');
  assert.match(badge, /useReducedMotion/);
  const spot = read('apps/web/src/components/results/TopPostSpotlight.tsx');
  assert.match(spot, /shareOfTop/, 'bars compare real views');
  assert.doesNotMatch(spot, /Math\.random/, 'nothing invented');
  const page = read('apps/web/src/app/dashboard/published/page.tsx');
  assert.match(page, /\/posts\/performance-trend/);
  assert.match(page, /\.catch\(\(\) => \(\{\} as TrendMap\)\)/, 'a failed trend load never hides the posts');
});

test('the trend endpoint is tenant-scoped, bounded and ungated like per-post numbers', () => {
  const svc = read('apps/api/src/posts/posts.service.ts');
  const fn = svc.slice(svc.indexOf('async getPerformanceTrend'), svc.indexOf('async getContentIntelligence'));
  assert.match(fn, /post: \{ brandId,/, 'brand scoped');
  assert.match(fn, /take: POSTS_CAP/);
  assert.match(fn, /take: POINTS_PER_POST/);
  const ctl = read('apps/api/src/posts/posts.controller.ts');
  assert.match(ctl, /@Get\('performance-trend'\)/);
  const dynamic = ctl.indexOf("@Get(':");
  assert.ok(dynamic === -1 || ctl.indexOf("@Get('performance-trend')") < dynamic, 'static route is not shadowed');
});
