// Mobile app (/app): Apple-guideline polish, the status island and motion.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/web/tsconfig.json'), transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node', jsx: 'react-jsx' } });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const { activityFromEngineEvent, pickActivity } = require('../apps/web/src/lib/island.ts');

test('island: engine events become one activity per post, and a failure says why', () => {
  const start = activityFromEngineEvent({ type: 'PUBLISH_STARTED', postId: 'p1' });
  const ok = activityFromEngineEvent({ type: 'PUBLISH_SUCCEEDED', postId: 'p1' });
  assert.equal(start.id, ok.id, 'success replaces the in-progress pill for the same post');
  assert.equal(start.kind, 'progress'); assert.equal(ok.kind, 'success');
  const bad = activityFromEngineEvent({ type: 'PUBLISH_FAILED', postId: 'p1', message: 'TikTok publishing failed: Export it again at 30 fps.' });
  assert.equal(bad.detail, 'Export it again at 30 fps.');
  assert.equal(bad.href, '/app/calendar?view=failed');
  assert.equal(activityFromEngineEvent({ type: 'APPROVAL_QUEUED', postId: 'p 2', mediaAssetId: 'm' }).href, '/app/review?id=p%202');
  assert.equal(activityFromEngineEvent({ type: 'ENGINE_STATE_CHANGED' }), null);
});

test('island: failures outrank work in progress, which outranks finished notes', () => {
  const list = [{ id: 'a', kind: 'success', at: 3 }, { id: 'b', kind: 'progress', at: 1 }, { id: 'c', kind: 'error', at: 0 }];
  assert.equal(pickActivity(list).id, 'c');
  assert.equal(pickActivity(list.slice(0, 2)).id, 'b');
  assert.equal(pickActivity([]), null);
});

test('Apple pass: readable muted text and badges, visible tab labels, reduced motion', () => {
  const css = read('apps/web/src/app/app/mobile.css');
  assert.match(css, /--m-muted: #57645E;/);
  assert.match(css, /\.m-nav \.m-badge \{[^}]*background: var\(--m-terra-deep\)/);
  assert.match(css, /\.m-chip \.m-count \{[^}]*background: var\(--m-terra-deep\)/);
  assert.doesNotMatch(css, /\.m-nav-label \{[^}]*clip:/, 'tab names are visible, not screen-reader only');
  const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
  for (const sel of ['.m-stagger > *', '.m-bar', '.m-route', '.m-island-check']) assert.ok(reduced.includes(sel), `${sel} stops under Reduce Motion`);
  assert.doesNotMatch(css, /\.m-route \{[^}]*transform/, 'screen fade is opacity only (fixed bars stay anchored)');
});

test('Apple pass: appearance follows the phone, removal asks first, island is mounted', () => {
  assert.doesNotMatch(read('apps/web/src/app/app/profile/page.tsx'), /Dark mode/);
  assert.match(read('apps/web/src/lib/useTheme.ts'), /prefers-color-scheme: dark/);
  const review = read('apps/web/src/app/app/review/page.tsx');
  assert.match(review, /onClick=\{\(\) => setConfirmRemove\(true\)\}/);
  assert.match(review, /role="dialog" aria-modal="true"/);
  assert.match(read('apps/web/src/components/mobile/MobileShell.tsx'), /<StatusIsland \/>/);
  assert.match(read('apps/web/src/components/media/UploadDropzone.tsx'), /\{!touch && !coarse && <button/);
});

test('the app has its own fonts; the website keeps Playfair Display and Inter', () => {
  const layout = read('apps/web/src/app/app/layout.tsx');
  assert.match(layout, /bricolage-grotesque/); assert.match(layout, /plus-jakarta-sans/);
  const root = read('apps/web/src/app/layout.tsx');
  assert.match(root, /playfair-display/); assert.match(root, /fontsource-variable\/inter/);
});

test('cards: media-first post cards; glass only on floating controls, solid under Reduce Transparency', () => {
  const css = read('apps/web/src/app/app/mobile.css');
  const parts = read('apps/web/src/components/mobile/parts.tsx');
  assert.match(read('apps/web/src/app/app/queue/page.tsx'), /<PostCard /);
  assert.match(read('apps/web/src/app/app/calendar/page.tsx'), /<MiniCard /);
  // .m-glass is used for the chip floating on media, never for the card itself.
  assert.match(parts, /className="m-glass m-card-chip"/);
  assert.doesNotMatch(parts, /className="m-card m-glass|className="m-glass m-card"/);
  const rt = css.slice(css.indexOf('@media (prefers-reduced-transparency: reduce)'));
  for (const sel of ['.m-nav', '.m-glass', '.m-card-panel']) assert.ok(rt.slice(0, 600).includes(sel), `${sel} turns solid`);
  assert.match(css, /\.m-card-go \{[^}]*width: 44px; height: 44px/, 'round action keeps a 44px target');
});

test('pull to refresh and live events bypass the 15-second read cache', () => {
  assert.match(read('apps/web/src/lib/api.ts'), /export function invalidateApiCache\(\)/);
  const ptr = read('apps/web/src/components/mobile/PullToRefresh.tsx');
  assert.ok(ptr.indexOf('invalidateApiCache();') < ptr.indexOf('cb.current()'), 'cache dropped before reloading');
  const island = read('apps/web/src/components/mobile/StatusIsland.tsx');
  assert.match(island, /if \(terminal\) invalidateApiCache\(\);/);
});

test('dark mode: hashtags and Sign out use the lighter tones (contrast ≥ 4.5:1)', () => {
  const css = read('apps/web/src/app/app/mobile.css');
  assert.match(css, /\.dark \.m-tags \{ color: var\(--m-terra\); \}/);
  assert.match(css, /\.dark \.m-setting\[data-tone="danger"\] \{ color: #F2A29A; \}/);
});

test('failure messages reach the screen without the support reference', () => {
  const errors = read('apps/web/src/lib/errors.ts');
  const strip = new Function('message', `return (message || '').replace(${errors.match(/\.replace\((\/.*?\/), ''\)/)[1]}, '').trim();`);
  assert.equal(strip('Oyinca is busy right now. (ref: gemini/gemini-flash-latest 503 UNAVAILABLE)'), 'Oyinca is busy right now.');
  assert.equal(strip('Plain message.'), 'Plain message.');
  assert.equal(strip(null), '');
  assert.match(read('apps/web/src/app/dashboard/media/page.tsx'), /plainFailure\(asset\.lastErrorMessage\)/);
});
