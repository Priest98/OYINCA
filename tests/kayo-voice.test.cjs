const path = require('node:path');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node' } });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const V = require(path.join(__dirname, '../apps/web/src/lib/kayoVoice.ts'));

test('without a browser there is no voice and no crash', () => {
  assert.equal(V.canListen(), false);
  assert.equal(V.canSpeak(), false);
  V.stopSpeaking();
  let ended = false; let err = '';
  const stop = V.listen({ onText() {}, onEnd: () => { ended = true; }, onError: (m) => { err = m; } });
  assert.equal(ended, true); assert.match(err, /type instead/); stop();
  let spoken = false; V.speak('hi', () => { spoken = true; }); assert.equal(spoken, true);
});

test('errors are plain language', () => {
  assert.match(V.friendlyVoiceError('not-allowed'), /Microphone access is blocked/);
  assert.match(V.friendlyVoiceError('no-speech'), /didn’t hear/);
  assert.match(V.friendlyVoiceError('whatever'), /type instead/);
});

test('speech only fills the message box: the panel never sends on its own', () => {
  const src = require('node:fs').readFileSync(path.join(__dirname, '../apps/web/src/components/kayo/KayoHelp.tsx'), 'utf8');
  const block = src.slice(src.indexOf('const toggleListen'), src.indexOf('const toggleSpeak'));
  assert.doesNotMatch(block, /send\(/);
});
