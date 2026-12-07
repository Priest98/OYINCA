// Browser check for Settings > API keys: create a key (shown once), copy, revoke; no overflow at 360-1440 in both themes.
// Usage: BASE=http://localhost:3000 node tests/e2e/api-keys-check.cjs
const BASE = process.env.BASE || 'http://localhost:3000';
const { chromium, expect } = require('@playwright/test');
const { responseFor } = require('./dashboard-mocks.cjs');

(async () => {
  const browser = await chromium.launch();
  try {
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
      await ctx.addInitScript((t) => {
        localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01' }));
        localStorage.setItem('marketing_os_theme', t);
      }, theme);
      const future = new Date(Date.now() + 365 * 864e5).toISOString();
      let keys = [
        { id: 'vs', partner: 'video-studio', label: 'Video Studio', scopes: [], expiresAt: future, revokedAt: null, lastUsedAt: null },
      ];
      let issueBody = null;
      await ctx.route('**/api/**', async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        if (u.pathname.endsWith('/integrations/partner-tokens')) {
          if (req.method() === 'POST') {
            issueBody = JSON.parse(req.postData() || '{}');
            keys = [{ id: 'k1', partner: 'personal', label: issueBody.label, scopes: issueBody.scopes, expiresAt: future, revokedAt: null, lastUsedAt: null }, ...keys];
            return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'k1', token: 'ptk_TESTKEY_abcdefghijklmnopqrstuvwxyz0123456789', scopes: issueBody.scopes, expiresAt: future }) });
          }
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify(keys) });
        }
        if (/\/integrations\/partner-tokens\/k1$/.test(u.pathname) && req.method() === 'DELETE') {
          keys = keys.map((k) => (k.id === 'k1' ? { ...k, revokedAt: new Date().toISOString() } : k));
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ revoked: true }) });
        }
        const data = responseFor(req.url(), req.method());
        return route.fulfill({ status: data === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(data ?? {}) });
      });

      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${BASE}/dashboard/settings?tab=profile`, { timeout: 180000 });
      const card = page.locator('.exec-card', { has: page.getByRole('heading', { name: 'API keys' }) });
      await expect(card).toBeVisible({ timeout: 60000 });

      // The registered app stays under Connected apps, not in the keys list.
      await expect(card.getByText('Video Studio')).toHaveCount(0);

      await card.getByLabel('Key name').fill('n8n');
      await card.getByRole('button', { name: 'Create key' }).click();
      await expect(card.getByLabel('New API key')).toHaveValue(/^ptk_TESTKEY_/);
      await expect(card.getByText('Copy this key now. You won’t see it again.')).toBeVisible();
      if (issueBody.label !== 'n8n' || issueBody.scopes.join() !== 'accounts:read,submissions:create') throw new Error('unexpected issue body ' + JSON.stringify(issueBody));
      await card.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect(card.getByRole('button', { name: 'Copied' })).toBeVisible();
      await expect(card.getByRole('listitem').filter({ hasText: 'n8n' })).toBeVisible();

      for (const width of [1440, 1024, 768, 430, 390, 360]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (overflow > 1) throw new Error(`horizontal overflow ${overflow}px at ${width}px (${theme})`);
        if (width === 1440 || width === 360) {
          await card.scrollIntoViewIfNeeded();
          await card.screenshot({ path: `/tmp/api-keys-${theme}-${width}.png` });
        }
      }

      await card.getByRole('button', { name: 'Revoke' }).click();
      await expect(card.getByRole('listitem')).toHaveCount(0);
      await expect(card.getByLabel('New API key')).toHaveCount(0);
      if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
      await ctx.close();
      console.log(`PASS api keys (${theme})`);
    }
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
