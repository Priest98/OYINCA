// First-run check, phone size. Setup lives on the guided /welcome page and
// the dashboard checklist (the old dashboard dialog is gone):
//  - a failed save keeps the answer on screen and says so; a retry saves it,
//  - the next step is Connect TikTok,
//  - a new account's dashboard shows the checklist, and the main button is
//    the checklist's next step (they never disagree),
//  - nothing overflows at phone and desktop widths.
// Run:  BASE=http://localhost:3100 node tests/e2e/onboarding-check.cjs
const { chromium, expect } = require('@playwright/test');
const { responseFor } = require('./dashboard-mocks.cjs');
const BASE = process.env.BASE || 'http://localhost:3000';
(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await context.addInitScript(() => {
      localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
      sessionStorage.setItem('oyinca_entrance_seen', '1');
      localStorage.setItem('oyinca_onboarding_tour_done', '1');
    });
    let failSave = true; let described = false; const writes = [];
    const stats = { needsApprovalCount: 0, scheduledCount: 0, publishedCount: 0, failedCount: 0, mediaCount: 0, pendingPreview: [] };
    await context.route('**/api/**', async (route) => {
      const req = route.request(); const path = new URL(req.url()).pathname;
      const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      if (path.endsWith('/engine/events')) return route.abort();
      if (path.endsWith('/auth/me')) return reply({ id: 'qa', name: 'QA', onboardingCompleted: false, emailVerified: true });
      if (path.endsWith('/dashboard/bootstrap')) return reply({ engine: { state: 'PAUSED', approvalMode: 'MANUAL' }, stats, accounts: { socialAccounts: [], googleDrive: null }, billing: responseFor(req.url(), 'GET').billing });
      if (path.endsWith('/business-brain') && req.method() === 'PATCH') {
        writes.push(req.postDataJSON());
        if (failSave) return reply({ message: 'Test save failure' }, 503);
        described = true; return reply({ success: true });
      }
      if (path.endsWith('/business-brain')) return reply(described ? { businessDescription: writes.at(-1).businessDescription } : {});
      if (path.endsWith('/posts/stats')) return reply(stats);
      if (path.endsWith('/oauth/accounts')) return reply({ socialAccounts: [], googleDrive: null });
      if (path.endsWith('/posts') || path.endsWith('/media/assets') || path.includes('/notifications') || path.endsWith('/engine/activity')) return reply([]);
      if (path.endsWith('/billing') || path.includes('/engine/')) return reply(responseFor(req.url(), req.method()));
      return reply(responseFor(req.url(), req.method()));
    });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${BASE}/welcome`, { timeout: 120000 });
    await page.getByRole('button', { name: 'Get started', exact: true }).click({ timeout: 60000 });
    await expect(page.getByRole('heading', { name: 'What do you post about?' })).toBeVisible();
    const submit = page.getByRole('button', { name: 'Continue', exact: true });
    await expect(submit).toBeDisabled(); // nothing picked yet
    await page.locator('.welcome-chip').first().click();
    await page.locator('#setup-detail').fill('We make durable bags.');
    await submit.click();
    await expect(page.locator('p.welcome-error')).toContainText("didn't save");
    await expect(page.locator('#setup-detail')).toHaveValue('We make durable bags.');
    console.log('PASS failed save keeps the answer and says so');

    failSave = false;
    await submit.click();
    await expect(page.getByRole('heading', { name: 'Connect your TikTok.' })).toBeVisible();
    if (!/We make durable bags\./.test(writes.at(-1).businessDescription)) throw new Error('saved description lost the typed sentence');
    console.log('PASS retry saves, next step is Connect TikTok');
    for (const width of [430, 390, 360]) { await page.setViewportSize({ width, height: 800 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); }

    // The dashboard for the same new account: business described, TikTok not connected.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/dashboard`, { timeout: 120000 });
    await expect(page.getByRole('heading', { name: 'Get your first post out' })).toBeVisible({ timeout: 60000 }).catch(async (e) => { await page.screenshot({ path: '/tmp/onb-fail.png' }); console.log(page.url(), (await page.locator('body').innerText()).slice(0, 400)); throw e; });
    const main = page.locator('header a.btn-primary-gradient');
    await expect(main).toHaveText('Connect TikTok');
    await expect(main).toHaveAttribute('href', '/dashboard/integrations');
    await expect(page.getByText('Published', { exact: true })).toHaveCount(0); // no row of zeros
    console.log('PASS dashboard main button is the checklist next step; no zero tiles');
    for (const width of [1440, 1024, 768, 430, 390, 360]) { await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); }
    expect(errors).toEqual([]);
    console.log('PASS first run: guided setup, failed-save recovery, dashboard next step, no overflow');
    await context.close();
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
