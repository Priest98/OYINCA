// Browser check for the first-run workspace setup on /verify-email: each task
// changes only when its real request settles, a failure offers a retry, a
// rejected activation goes back to the form, and the dashboard entrance does
// not replay afterwards. Mocked API; run against `next start` on :3000.
//   node tests/e2e/workspace-setup-check.cjs
const { chromium, expect } = require('@playwright/test');
const { responseFor } = require('./dashboard-mocks.cjs');

const OUT = process.env.OUT || 'tests/e2e/setup';
require('fs').mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const user = { id: 'new', email: 'new@example.com', name: 'Ada Bello', brandId: 'qa-brand' };
const ok = (name, extra) => console.log(`PASS ${name}`, extra ? JSON.stringify(extra) : '');

async function open(browser, { width = 390, dark = false, verify, bootstrap, me = { onboardingCompleted: false } }) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 } });
  await ctx.addInitScript((theme) => localStorage.setItem('marketing_os_theme', theme), dark ? 'dark' : 'light');
  await ctx.route('**/api/**', async (route) => {
    const req = route.request(); const p = new URL(req.url()).pathname;
    if (p.endsWith('/engine/events')) return route.abort();
    if (p.endsWith('/auth/verify-email')) return verify(route);
    if (p.endsWith('/dashboard/bootstrap') && bootstrap) return bootstrap(route);
    if (p.endsWith('/auth/me')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 'new', email: user.email, ...me }) });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(responseFor(req.url(), req.method())) });
  });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/verify-email?token=tok123&email=new%40example.com`);
  await page.getByLabel('Password', { exact: true }).fill('a-strong-password');
  return { ctx, page, errors };
}
const states = (page) => page.locator('.oy-setup-tasks .oy-step').evaluateAll((els) => els.map((e) => `${e.querySelector('.oy-step-label').textContent}=${e.getAttribute('data-state')}`));
const success = (delay) => async (route) => { await sleep(delay); route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, user, expiresAt: '2099-01-01T00:00:00.000Z' }) }); };

(async () => {
  const browser = await chromium.launch({ headless: true });

  // 1. Happy path: states follow the requests; ends on first-run setup (/welcome); no entrance afterwards.
  for (const [width, dark] of [[390, false], [1440, true]]) {
    const theme = dark ? 'dark' : 'light';
    let bootstrapStarted = 0;
    const { ctx, page, errors } = await open(browser, {
      width, dark,
      verify: success(1200),
      bootstrap: async (route) => { bootstrapStarted = Date.now(); await sleep(1200); route.fulfill({ contentType: 'application/json', body: JSON.stringify(responseFor(route.request().url(), 'GET')) }); },
    });
    await page.locator('form button[type=submit]').click();
    await expect(page.locator('.oy-setup')).toBeVisible();
    const seq = [await states(page)];
    expect(seq[0]).toEqual(['Creating your account=current', 'Preparing your dashboard=upcoming']);
    await page.screenshot({ path: `${OUT}/setup-account-${theme}-${width}.png` });
    await expect(page.locator('.oy-setup-tasks .oy-step').nth(1)).toHaveAttribute('data-state', 'current', { timeout: 5000 });
    seq.push(await states(page));
    expect(seq[1]).toEqual(['Creating your account=done', 'Preparing your dashboard=current']);
    expect(bootstrapStarted).toBeGreaterThan(0); // the step is current because its request is really running
    await page.screenshot({ path: `${OUT}/setup-workspace-${theme}-${width}.png` });
    await expect(page.getByRole('heading', { name: 'You’re all set' })).toBeVisible({ timeout: 5000 });
    await page.screenshot({ path: `${OUT}/setup-done-${theme}-${width}.png` });
    await page.waitForURL('**/dashboard', { timeout: 5000 });
    await sleep(1500);
    expect(new URL(page.url()).pathname).toBe('/dashboard'); // a brand-new account is not bounced to another setup page
    await expect(page.locator('.oy-product-dashboard')).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('oyinca_entrance_seen'))).toBe('1');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    expect(overflow).toBe(false);
    expect(errors).toEqual([]);
    ok(`setup ${theme} ${width}: states follow real requests, lands on the dashboard, entrance suppressed`, { seq });
    await ctx.close();
  }

  // 2. Returning account (setup already done) goes straight to the dashboard, which shows no entrance.
  {
    const { ctx, page } = await open(browser, { verify: success(300), me: { onboardingCompleted: true } });
    await page.locator('form button[type=submit]').click();
    await page.waitForURL('**/dashboard', { timeout: 8000 });
    await sleep(400);
    expect(await page.locator('.oy-entrance').count()).toBe(0);
    ok('setup already finished: straight to the dashboard, no second intro');
    await ctx.close();
  }

  // 3. Workspace fails to load: retry offered, not an endless animation; retry succeeds.
  {
    let calls = 0;
    const { ctx, page } = await open(browser, {
      verify: success(200),
      bootstrap: async (route) => { calls++; if (calls === 1) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"busy"}' }); route.fulfill({ contentType: 'application/json', body: JSON.stringify(responseFor(route.request().url(), 'GET')) }); },
    });
    await page.locator('form button[type=submit]').click();
    await expect(page.locator('.oy-setup-tasks .oy-step').nth(1)).toHaveAttribute('data-state', 'failed', { timeout: 5000 });
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
    await expect(page.locator('.oy-setup')).not.toHaveAttribute('aria-busy', 'true');
    await page.screenshot({ path: `${OUT}/setup-failed-390.png` });
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.waitForURL('**/dashboard', { timeout: 5000 });
    ok('workspace load failure: retry shown, retry completes setup and lands on the dashboard', { bootstrapCalls: calls });
    await ctx.close();
  }

  // 4. Activation refused (wrong password): back to the form with the reason; nothing marked done.
  {
    const { ctx, page } = await open(browser, {
      verify: async (route) => { await sleep(300); route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'That password doesn’t match this sign-up.', code: 'PASSWORD_MISMATCH' }) }); },
    });
    await page.locator('form button[type=submit]').click();
    await expect(page.getByText('That password doesn’t match this sign-up.')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('.oy-setup')).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('oyinca_entrance_seen'))).toBe(null);
    ok('activation refused: back to the form with the reason');
    await ctx.close();
  }

  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
