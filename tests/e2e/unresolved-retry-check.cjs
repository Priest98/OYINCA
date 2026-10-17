// Browser check: a post whose last attempt may already be live offers
// "Check, then retry", asks the creator to check TikTok first, and only then
// calls retry with confirmNotPublished. Run against `next start` on :3000.
const { chromium, expect } = require('@playwright/test');
const { responseFor } = require('./dashboard-mocks.cjs');
(async () => {
  const browser = await chromium.launch();
  try {
    for (const [theme, width] of [['light', 1440], ['dark', 390]]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      await context.addInitScript((t) => {
        localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
        localStorage.setItem('marketing_os_theme', t); localStorage.setItem('oyinca_onboarding_tour_done', '1');
      }, theme);
      const retries = [];
      const failed = [{ id: 'pf', caption: 'Weekend restock is live.', status: 'FAILED', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        targets: [{ platform: 'TIKTOK', status: 'FAILED', unresolvedAt: new Date().toISOString(), publishingLogs: [{ errorMessage: 'The last attempt to publish to TikTok was interrupted before Oyinca heard back, so it may already be live.' }] }], media: [] }];
      await context.route('**/api/**', (route) => {
        const req = route.request(); const u = new URL(req.url());
        if (u.pathname.endsWith('/engine/events')) return route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'data: {"type":"CONNECTED"}\n\n' });
        if (u.pathname.endsWith('/posts') && u.searchParams.get('status') === 'FAILED') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(failed) });
        if (u.pathname.endsWith('/posts/pf/retry')) {
          const body = JSON.parse(req.postData() || '{}'); retries.push(body);
          if (!body.confirmNotPublished) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'PUBLISH_OUTCOME_UNRESOLVED', message: 'check first' }) });
          return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ status: 'PUBLISHING', publishErrors: [] }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(responseFor(req.url(), req.method())) });
      });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('http://localhost:3000/dashboard', { timeout: 120000 });
      const btn = page.getByRole('button', { name: 'Check, then retry' });
      await expect(btn).toBeVisible({ timeout: 30000 });
      await btn.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText('Is this post already on TikTok?')).toBeVisible();
      if (retries.length) throw new Error('retry was called before the creator confirmed');
      await page.screenshot({ path: `tests/e2e/unresolved-retry-${theme}-${width}.png` });
      await dialog.getByRole('button', { name: /not on TikTok, send again/ }).click();
      await expect(page.getByText('Sent again. Oyinca will confirm when it is live.')).toBeVisible({ timeout: 10000 });
      if (retries.length !== 1 || retries[0].confirmNotPublished !== true) throw new Error(`unexpected retry calls ${JSON.stringify(retries)}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (overflow) throw new Error(`horizontal overflow at ${width}`);
      if (errors.length) throw new Error(`page errors: ${errors.join(' | ')}`);
      console.log(`${theme} ${width}: check-first dialog shown, retry sent once with confirmation`);
      await context.close();
    }
    console.log('PASS');
  } finally { await browser.close(); }
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
