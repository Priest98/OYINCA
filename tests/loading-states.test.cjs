// Loading states (20 Oct 2026): honest processing stages, skeletons instead of
// false empty states, a visible publishing status that never invites a
// duplicate, and the once-per-tab brand entrance.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const code = ts.transpileModule(read('apps/web/src/lib/processing-stages.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const ctx = { exports: {} };
vm.runInNewContext(code, ctx);
const s = ctx.exports;

test('the four stages are the ones creators see, in order', () => {
  assert.deepEqual(Array.from(s.PROCESSING_STEPS, (x) => x.label), ['Processing media', 'Understanding the content', 'Writing the caption', 'Preparing the post']);
});

test('each stage is confirmed by the server: events mark completion, not a guess', () => {
  assert.equal(s.stageFromEvent('ANALYSIS_STARTED'), 'understanding');
  // the caption event arrives after the caption is written, so that step is done
  assert.equal(s.stageFromEvent('CAPTION_GENERATED'), 'preparing');
  assert.deepEqual(Array.from(s.stepStates('preparing')), ['done', 'done', 'done', 'current']);
  assert.equal(s.stageFromEvent('APPROVAL_QUEUED'), 'done');
  assert.equal(s.stageFromEvent('PUBLISH_STARTED'), null);
  assert.equal(s.stageFromAsset({ status: 'PROCESSING', processingStage: 'GENERATING' }), 'caption');
  assert.equal(s.stageFromAsset({ status: 'PENDING', processingStage: 'QUEUED' }), 'queued');
  assert.equal(s.stageFromAsset({ status: 'READY', processingStage: 'PREPARING_POST' }), 'done');
});

test('a late or stale source never moves a stage backwards', () => {
  assert.equal(s.laterStage('preparing', 'caption'), 'preparing');
  assert.equal(s.laterStage('understanding', 'caption'), 'caption');
  assert.deepEqual(Array.from(s.stepStates('queued')), ['current', 'upcoming', 'upcoming', 'upcoming']);
  assert.deepEqual(Array.from(s.stepStates('done')), ['done', 'done', 'done', 'done']);
});

test('no invented percentages or timers in the processing UI', () => {
  const ui = read('apps/web/src/components/media/ProcessingStages.tsx') + read('apps/web/src/lib/processing-stages.ts');
  assert.doesNotMatch(ui, /setInterval|setTimeout|%\}/);
  const dropzone = read('apps/web/src/components/media/UploadDropzone.tsx');
  assert.match(dropzone, /laterStage\(i\.stage, confirmed\)/);
  assert.match(dropzone, /laterStage\(item\.stage, stageFromAsset\(asset\)\)/);
  assert.match(read('apps/web/src/app/dashboard/media/page.tsx'), /currentStepLabel\(stageFromAsset\(asset\)\)/);
});

test('home shows placeholders, not "nothing to review" or "not connected", before data arrives', () => {
  const home = read('apps/web/src/app/dashboard/page.tsx');
  assert.match(home, /const firstLoad = bootstrapLoading && !bootstrap;/);
  // The review list shows placeholders while loading and is hidden (not an empty claim) when there is nothing to review.
  assert.match(home, /\{\(firstLoad \|\| pendingCount > 0\) && \(/);
  assert.match(home, /firstLoad \? \(\s*<SkeletonListRows count=\{3\} \/>\s*\) : \(/);
  assert.doesNotMatch(home, /Not connected|Nothing to review/);
  for (const page of ['approval-queue/page.tsx', 'calendar/page.tsx']) {
    assert.doesNotMatch(read(`apps/web/src/app/dashboard/${page}`), /animate-spin mr-2" \/> Loading…/, page);
  }
});

test('Share shows its progress above the queue and checks an unclear result before allowing another send', () => {
  const q = read('apps/web/src/app/dashboard/approval-queue/page.tsx');
  assert.match(q, /Publishing to \$\{publishing\.platform\}…/);
  assert.match(q, /Checking whether it was sent…/);
  // a clear 4xx refusal restores the card; anything else asks the server first
  assert.match(q, /const status = errorStatus\(e\);\s*if \(status !== undefined && status < 500\) \{\s*\/\/ A clear refusal[^\n]*\n\s*setPosts\(snapshot\)/);
  assert.match(q, /await settleUncertainPublish\(id, snapshot\)/);
  // when the server can't be reached, the post is not offered for Share again
  assert.match(q, /setPosts\(snapshot\.filter\(\(p\) => p\.id !== id\)\)/);
  assert.match(q, /'Sharing…'/);
});

test('the entrance plays once per tab, between 500 and 700ms, and resets on sign-out', () => {
  const e = read('apps/web/src/components/BrandEntrance.tsx');
  assert.match(e, /const MIN_MS = 500;/);
  assert.match(e, /const MAX_MS = 700;/);
  assert.match(e, /sessionStorage\.getItem\(ENTRANCE_SEEN_KEY\)\) return false/);
  assert.match(read('apps/web/src/app/dashboard/DashboardShell.tsx'), /setShowEntrance\(shouldPlayEntrance\(\)\);\s*setIsAuthChecked\(true\);/);
  assert.match(read('apps/web/src/lib/api.ts'), /sessionStorage\.removeItem\('oyinca_entrance_seen'\)/);
  // reduced motion: the global rule ends every animation at its final, drawn state
  const css = read('apps/web/src/app/globals.css');
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{\s*animation-duration: 0\.001ms !important;/);
  assert.match(css, /\.oy-entrance-ring \{[^}]*forwards/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{[^@]*\.oy-entrance-ring \{ stroke-dashoffset: 0; \}/);
});

test('first-run setup: each task follows a real request, failures offer a retry, no AI work', () => {
  const v = read('apps/web/src/app/verify-email/page.tsx');
  // task 1 is the verify-email request; task 2 starts only after it succeeds
  assert.match(v, /setSetup\(\{ account: 'current', workspace: 'upcoming', error: null \}\);\s*try \{\s*const res = await fetch\(`\$\{API_BASE\}\/auth\/verify-email`/);
  assert.match(v, /markEntranceSeen\(\);\s*void prepareWorkspace\(\);/);
  // task 2 is light reads only
  const prep = v.slice(v.indexOf('const prepareWorkspace'), v.indexOf('// All tasks done'));
  assert.match(prep, /apiFetch[^(]*\('\/auth\/me'\)/);
  assert.match(prep, /brandFetch\('\/dashboard\/bootstrap'\)/);
  assert.doesNotMatch(prep, /method: '(POST|PATCH|PUT|DELETE)'|\bai\b|generat|\/process/i);
  assert.match(prep, /workspace: 'failed', error:/);
  // a refused activation goes back to the form, not a stuck screen
  assert.match(v, /\/\/ Back to the form[^\n]*\n\s*setSetup\(null\);/);
  // straight into the dashboard (or Billing for a chosen plan), with a hard-navigation safety net
  assert.match(v, /const next = planDestination\(\);\s*router\.prefetch\(next\);/);
  assert.match(v, /window\.location\.assign\(destination\)/);
  assert.doesNotMatch(v, /'\/welcome'/);
  const ui = read('apps/web/src/components/onboarding/WorkspaceSetup.tsx');
  assert.doesNotMatch(ui, /setTimeout|setInterval/, 'the screen never advances on a timer');
  assert.match(ui, /Try again/);
  assert.match(read('apps/web/src/components/BrandEntrance.tsx'), /export function markEntranceSeen/);
});

test('Home shows the current approval queue after acting elsewhere, without a manual refresh', () => {
  const home = read('apps/web/src/app/dashboard/page.tsx');
  assert.match(home, /if \(hadDataOnMount\.current\) void refreshStats\(\);/);
  assert.match(home, /visibilitychange/);
  const q = read('apps/web/src/app/dashboard/approval-queue/page.tsx');
  // refreshed after the server answers, never on the optimistic removal
  assert.equal((q.match(/syncHome\(\);/g) || []).length, 6, 'approve, reject, save, schedule, share, approve-selected');
  assert.match(q, /finally \{\s*setBusyId\(null\); setBusyAction\(null\);\s*syncHome\(\);/);
});
