// Browser check: with Google Drive import paused, the Media page has no Drive
// card, no Connect/Sync/Change Folder controls, still offers direct upload,
// clears a stale "connected" marker, and shows the API's paused message when
// sent back from an old connect link. Also checks Home and the landing pricing.
// Run against `next start` on :3000 with the API mocked.
const { chromium, expect } = require('@playwright/test');
const { responseFor } = require('./dashboard-mocks.cjs');

const PAUSED = 'Google Drive import is paused for now. Upload photos and videos from your phone or computer instead.';

(async () => {
  const browser = await chromium.launch();
  try {
    for (const [theme, width] of [['light', 1440], ['dark', 390]]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      await context.addInitScript((t) => {
        localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
        localStorage.setItem('marketing_os_theme', t);
        localStorage.setItem('oyinca_onboarding_tour_done', '1');
        // a marker an earlier session could have left behind
        localStorage.setItem('amai_connected_google', JSON.stringify({ email: 'old@example.com' }));
      }, theme);
      const driveCalls = [];
      await context.route('**/api/**', (route) => {
        const req = route.request();
        const u = new URL(req.url());
        if (/sync-drive|oauth\/google/.test(u.pathname)) driveCalls.push(u.pathname);
        if (u.pathname.endsWith('/engine/events')) return route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'data: {"type":"CONNECTED"}\n\n' });
        if (u.pathname.endsWith('/oauth/accounts')) {
          // even a stored connection must not surface while paused
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ socialAccounts: [], googleDrive: { status: 'CONNECTED', accountEmail: 'old@example.com', driveFolderId: 'root', folderName: 'My Drive' } }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(responseFor(req.url(), req.method())) });
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

      await page.goto(`http://localhost:3000/dashboard/media?error=${encodeURIComponent(PAUSED)}`, { timeout: 120000 });
      await expect(page.getByRole('heading', { name: 'Your media' })).toBeVisible({ timeout: 30000 });
      await expect(page.getByRole('status').filter({ hasText: PAUSED })).toBeVisible();
      for (const label of ['Import automatically', 'Google Drive', 'Sync Now', 'Change Folder']) {
        await expect(page.getByText(label, { exact: true })).toHaveCount(0);
      }
      await expect(page.getByRole('button', { name: 'Connect' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Choose Files/ })).toBeVisible();
      const marker = await page.evaluate(() => localStorage.getItem('amai_connected_google'));
      if (marker !== null) throw new Error('stale Drive marker not cleared');
      if (await page.evaluate(() => location.search) !== '') throw new Error('error param not cleared from the URL');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (overflow) throw new Error(`horizontal overflow at ${width}`);
      await page.screenshot({ path: `tests/e2e/drive-paused-${theme}-${width}.png`, fullPage: false });

      await page.goto('http://localhost:3000/dashboard', { timeout: 120000 });
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30000 });
      await expect(page.getByText('Google Drive: Connected')).toHaveCount(0);

      if (driveCalls.length) throw new Error(`Drive endpoints were called: ${driveCalls.join(', ')}`);
      if (errors.length) throw new Error(`console errors: ${errors.join(' | ')}`);
      console.log(`${theme} ${width}: no Drive UI, upload present, notice shown, marker cleared, no Drive calls, no errors`);
      await context.close();
    }

    const landing = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await landing.route('**/api/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(responseFor(route.request().url(), route.request().method())) }));
    await landing.goto('http://localhost:3000/', { timeout: 120000 });
    const html = await landing.content();
    if (/Google Drive folder sync|connect a Google Drive folder/i.test(html)) throw new Error('landing still promises Drive import');
    console.log('landing: no Drive import claims in pricing or FAQ');
    console.log('PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
