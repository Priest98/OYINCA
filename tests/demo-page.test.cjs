const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('demo page ships its video, poster and is listed for search', () => {
  assert.ok(fs.statSync('apps/web/public/demo/oyinca-demo.mp4').size < 5 * 1024 * 1024, 'keep the demo video small');
  assert.ok(fs.statSync('apps/web/public/demo/oyinca-demo-wide.mp4').size < 5 * 1024 * 1024, 'keep the laptop video small');
  assert.ok(fs.existsSync('apps/web/public/demo/oyinca-demo-poster.jpg'));
  assert.ok(fs.existsSync('apps/web/public/demo/oyinca-demo-wide-poster.jpg'));
  assert.match(fs.readFileSync('apps/web/src/app/sitemap.ts', 'utf8'), /"\/demo"/);
  const page = fs.readFileSync('apps/web/src/app/demo/page.tsx', 'utf8');
  assert.match(page, /VideoObject/);
  assert.match(page, /<video[\s\S]*controls/);
  assert.match(page, /aria-label=/);
  assert.match(page, /oyinca-demo-wide\.mp4/);
  assert.match(page, /min-width:900px/);
});
