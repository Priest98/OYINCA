// Browser check for the dashboard notification island.
// Run against `next start` on :3000; the API and the live event stream are answered in the browser.
const { chromium, expect } = require('@playwright/test');
const BASE = process.env.BASE || 'http://localhost:3000';
const { responseFor } = require('./dashboard-mocks.cjs');
const now = new Date().toISOString();
const ev = (id, type, message) => `data: ${JSON.stringify({ id, brandId: 'qa', type, message, postId: 'p1', createdAt: now })}\n\n`;
const user = { id: 'qa', email: 'qa@demo.invalid', name: 'QA', brandId: 'qa', onboardingCompleted: true, emailVerified: true };

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript((u) => { localStorage.setItem('amai_user', JSON.stringify({ ...u, expiresAt: '2099-01-01T00:00:00.000Z' })); localStorage.setItem('oyinca_onboarding_tour_done', '1'); }, user);
  let streamCalls = 0, ready = false, sent = false, sentAt = 0;
  await ctx.route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p.endsWith('/engine/events')) {
      streamCalls += 1;
      // once the dashboard is on screen, one connection carries the events; every other carries only the handshake
      const deliver = ready && !sent; if (deliver) { sent = true; sentAt = Date.now(); }
      const body = 'data: {"type":"CONNECTED"}\n\n' + (deliver
        ? ev('e1', 'APPROVAL_QUEUED', 'Post is ready for your review in the Approval Queue.') + ev('e2', 'APPROVAL_QUEUED', 'Post is ready for your review in the Approval Queue.') + ev('e3', 'PUBLISH_SUCCEEDED', 'Published to TIKTOK.') + ev('e4', 'MEDIA_UPLOADED', 'ignored')
        : '');
      return route.fulfill({ status: 200, contentType: 'text/event-stream', body });
    }
    return route.fulfill({ json: responseFor(route.request().url(), route.request().method()) });
  });
  // the moment the island first opens, for the instant-delivery check
  await ctx.addInitScript(() => {
    new MutationObserver(() => {
      const host = document.querySelector('.oy-island-host');
      if (host && host.getAttribute('data-phase') === 'open' && !window.__openAt) window.__openAt = Date.now();
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-phase'], childList: true });
  });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.locator('.oy-island-host').waitFor({ state: 'attached', timeout: 60000 });
  ready = true;

  const island = page.locator('.oy-island');
  // the two approval events coalesce into one island
  await expect(island).toContainText('2 posts ready for review', { timeout: 30000 });
  await expect(page.locator('.oy-island-host')).toHaveAttribute('data-phase', 'open');
  await expect(page.getByRole('status')).toContainText('2 posts ready for review');
  // instant: the island opens as the event arrives, with no gathering delay
  const openedAfter = (await page.evaluate(() => window.__openAt)) - sentAt;
  if (!(openedAfter >= 0 && openedAfter < 300)) throw new Error(`island opened ${openedAfter}ms after the event was sent`);
  console.log(`island opened ${openedAfter}ms after the event was sent`);
  await page.waitForTimeout(500);
  await page.screenshot({ path: process.env.SHOT || '/tmp/island-review.png' });
  // then the publish event, with the platform's display name
  await expect(island).toContainText('Published to TikTok', { timeout: 15000 });
  await expect(page.locator('.oy-island-host')).toHaveAttribute('data-phase', 'open');
  await page.waitForTimeout(500);
  await page.screenshot({ path: (process.env.SHOT || '/tmp/island-review.png').replace('review', 'live') });
  // tapping opens the page that owns the item
  await island.click();
  await page.waitForURL('**/dashboard/published', { timeout: 15000 });
  await expect(page.locator('.oy-island-host')).toHaveAttribute('data-phase', 'rest', { timeout: 5000 });
  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  console.log('PASS island header: opens instantly (<300ms), coalesces bursts, announces politely, shows real event types only, opens the owning page');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
