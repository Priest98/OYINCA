// Browser check: after approving on the Review page, Home shows the
// current queue when you go back, with no manual refresh. Mocked API whose
// state really changes on approve; run against `next start` on :3000.
//   node tests/e2e/dashboard-sync-check.cjs
const { chromium, expect } = require('@playwright/test');
const { responseFor, posts } = require('./dashboard-mocks.cjs');

const BASE = process.env.BASE || 'http://localhost:3000';
const ok = (name, extra) => console.log(`PASS ${name}`, extra ? JSON.stringify(extra) : '');

(async () => {
  const browser = await chromium.launch({ headless: true });
  for (const width of [1440, 390]) {
    const approved = new Set();
    const pending = () => posts.filter((p) => p.status === 'NEEDS_APPROVAL' && !approved.has(p.id));
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    await ctx.addInitScript(() => {
      localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
      localStorage.setItem('oyinca_onboarding_tour_done', '1');
      sessionStorage.setItem('oyinca_entrance_seen', '1');
    });
    await ctx.route('**/api/**', (route) => {
      const req = route.request(); const url = new URL(req.url()); const p = url.pathname;
      if (p.endsWith('/engine/events')) return route.abort(); // no live events: the fix must not depend on them
      const m = p.match(/\/posts\/(p\d)\/approve$/);
      if (m && req.method() === 'POST') { approved.add(m[1]); return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ status: 'SCHEDULED' }) }); }
      const body = responseFor(req.url(), req.method());
      if (p.endsWith('/posts/stats')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...body, needsApprovalCount: pending().length, pendingPreview: pending() }) });
      if (p.endsWith('/dashboard/bootstrap')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...body, stats: { ...body.stats, needsApprovalCount: pending().length, pendingPreview: pending() } }) });
      if (p.endsWith('/posts') && url.searchParams.get('status') === 'NEEDS_APPROVAL') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(pending()) });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}/dashboard`);
    await expect(page.locator('.oy-briefing').getByRole('link', { name: /To review\s*2/ })).toBeVisible({ timeout: 15000 });

    // Go to the queue the way a person does (in-app link), approve one post.
    await page.goto(`${BASE}/dashboard`); // fresh shell, then client-side navigation below
    await expect(page.locator('.oy-briefing').getByRole('link', { name: /To review\s*2/ })).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => window.next.router.push('/dashboard/approval-queue'));
    await expect(page.getByText('Morning routine with the new matcha set')).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: /^Approve$/ }).first().click();
    await expect.poll(() => approved.size, { timeout: 5000 }).toBe(1);

    // Back to Home in-app: no reload.
    await page.evaluate(() => window.next.router.push('/dashboard'));
    await expect(page.locator('.oy-briefing').getByRole('link', { name: /To review\s*1/ })).toBeVisible({ timeout: 5000 });
    const approvedCaption = posts.find((p) => p.id === [...approved][0]).caption;
    await expect(page.locator('.oy-product-dashboard').getByText(approvedCaption)).toHaveCount(0);
    expect(errors).toEqual([]);
    ok(`home is current after approving in the queue (${width}px, no reload, no live events)`);
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
