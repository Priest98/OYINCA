const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = (p) => fs.readFileSync(p, 'utf8');

test('partner API exposes no publish, schedule or approve-post route', () => {
  const c = read('apps/api/src/partner/partner.controller.ts');
  const routes = [...c.matchAll(/@(Get|Post|Put|Patch|Delete)\('([^']*)'\)/g)].map((m) => m[2]);
  assert.ok(routes.length >= 5);
  for (const r of routes) assert.doesNotMatch(r, /publish|schedule/i);
});

test('submissions are created awaiting approval with no schedule', () => {
  const s = read('apps/api/src/partner/partner.service.ts');
  assert.match(s, /status: 'NEEDS_APPROVAL'/);
  assert.doesNotMatch(s, /scheduledAt|scheduledFor/);
});

test('connect approval is JWT-protected, same-origin and the token exchange is single-use', () => {
  const c = read('apps/api/src/partner/partner.controller.ts');
  assert.match(c, /@Controller\('integrations\/partner-connect'\)\s*@UseGuards\(JwtAuthGuard\)/);
  assert.match(c, /@UseGuards\(SameOriginJsonGuard\)/);
  const s = read('apps/api/src/partner/partner.service.ts');
  assert.match(s, /updateMany\(\{\s*where: \{ codeHash, usedAt: null/);
});

test('only /connect/<app> pages can be resumed after sign-in', () => {
  const p = read('apps/web/src/lib/plan-intent.ts');
  assert.match(p, /isSafeConnectPath/);
  assert.match(read('apps/web/src/app/robots.ts'), /"\/connect\/"/);
});
