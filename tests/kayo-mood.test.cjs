const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const code = ts.transpileModule(read('apps/web/src/lib/kayo-mood.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const ctx = { exports: {} };
vm.runInNewContext(code, ctx);
const { moodForEvent, MOOD_MS } = ctx.exports;

test('Kayo reacts to real outcomes', () => {
  assert.equal(moodForEvent('PUBLISH_SUCCEEDED', 'idle'), 'success');
  assert.equal(moodForEvent('POST_APPROVED', 'working'), 'success');
  assert.equal(moodForEvent('PUBLISH_FAILED', 'idle'), 'concern');
});

test('he looks busy only while an upload is being prepared', () => {
  assert.equal(moodForEvent('MEDIA_UPLOADED', 'idle'), 'working');
  assert.equal(moodForEvent('APPROVAL_QUEUED', 'working'), 'idle');
  assert.equal(moodForEvent('AUTO_SCHEDULED', 'working'), 'idle');
  assert.equal(moodForEvent('APPROVAL_QUEUED', 'idle'), null);
  assert.equal(moodForEvent('ANALYSIS_STARTED', 'success'), null, 'a reaction is not cut short by routine progress');
});

test('everything else leaves him still, and every mood ends', () => {
  for (const type of ['CAPTION_GENERATED', 'POST_EDITED', 'ACCOUNT_CONNECTED', 'SOMETHING_NEW']) assert.equal(moodForEvent(type, 'idle'), null);
  for (const ms of Object.values(MOOD_MS)) assert.ok(ms > 0 && ms <= 30000);
});

test('motion is one-shot, transform-only and off under reduced motion; idle does not move', () => {
  const css = read('apps/web/src/styles/kayo.css');
  const moods = css.slice(css.indexOf("/* ---- Kayo's moods"));
  assert.match(moods, /@media \(prefers-reduced-motion: no-preference\) \{/);
  assert.doesNotMatch(moods, /data-kayo-mood="idle"\]\s*\{\s*animation/);
  for (const mood of ['welcome', 'success', 'concern']) assert.match(moods, new RegExp(`data-kayo-mood="${mood}"\\] \\{ animation: [^;]+ 1; \\}`), `${mood} plays once`);
  assert.doesNotMatch(moods, /(left|top|width|height|margin)\s*:/);
  const home = read('apps/web/src/styles/home.css');
  assert.match(home, /\.oy-motion-live \.ls-kayo-figure \{[^}]*animation: ls-kayo-breathe/);
  assert.match(read('apps/web/src/components/kayo/KayoHelp.tsx'), /<KayoAvatar size=\{44\} mood=\{mood\} \/>/);
});
