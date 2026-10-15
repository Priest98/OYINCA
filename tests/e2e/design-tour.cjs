// Design tour: renders every product route with realistic mocked API data
// and saves screenshots for review (1440 and 390, light and dark), plus a
// horizontal-overflow and console-error check per page.
// Usage: BASE=http://localhost:3100 node tests/e2e/design-tour.cjs [routeFilter]
const { chromium } = require('@playwright/test');
const fs = require('fs');

const BASE = process.env.BASE || 'http://localhost:3100';
const OUT = process.env.OUT || 'tests/e2e/tour';
const ONLY = process.argv[2] || '';
const THEMES = (process.env.THEMES || 'light,dark').split(',');
fs.mkdirSync(OUT, { recursive: true });

const { responseFor } = require('./dashboard-mocks.cjs');

const ROUTES = [
  '/dashboard', '/dashboard/approval-queue', '/dashboard/calendar', '/dashboard/media', '/dashboard/scheduled',
  '/dashboard/published', '/dashboard/analytics', '/dashboard/engine', '/dashboard/integrations', '/dashboard/intelligence',
  '/dashboard/settings', '/login', '/register', '/forgot-password', '/verify-email',
].filter((r) => r.includes(ONLY));

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const report = [];
  for (const theme of THEMES) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    await ctx.addInitScript((t) => {
      if (!location.pathname.startsWith('/dashboard')) return;
      localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'amara@studio.example', name: 'Amara Okafor', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
      localStorage.setItem('marketing_os_theme', t);
    }, theme);
    await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(responseFor(r.request().url(), r.request().method())) }));
    const page = await ctx.newPage();
    for (const route of ROUTES) {
      const errors = [];
      page.removeAllListeners('pageerror');
      page.on('pageerror', (e) => errors.push(e.message));
      const name = route.replace(/^\//, '').replace(/\//g, '_') || 'home';
      for (const [w, h] of [[1440, 1000], [390, 844]]) {
        await page.setViewportSize({ width: w, height: h });
        if (!route.startsWith('/dashboard')) {
          // auth pages: render logged out
          await page.goto(BASE + '/robots.txt').catch(() => {});
          await page.evaluate(() => localStorage.removeItem('amai_user')).catch(() => {});
        }
        await page.goto(BASE + route, { waitUntil: 'networkidle', timeout: 120000 }).catch(() => {});
        await page.waitForTimeout(700);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        await page.screenshot({ path: `${OUT}/${name}-${theme}-${w}.png`, fullPage: true });
        report.push({ route, theme, w, overflow, errors: [...errors] });
      }
    }
    await ctx.close();
  }
  await browser.close();
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
  for (const r of report) if (r.overflow > 1 || r.errors.length) console.log('ISSUE', JSON.stringify(r));
  console.log('done', report.length);
})();
