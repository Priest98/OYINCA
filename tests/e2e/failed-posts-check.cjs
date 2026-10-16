// Browser check: a failed post on the dashboard can be retried or deleted.
// Delete asks first; Cancel deletes nothing; the row leaves only after the
// server confirms. Run against `next start` on :3000 with the API mocked.
const { chromium, expect } = require('@playwright/test');
const { responseFor } = require('./dashboard-mocks.cjs');

(async () => {
  const browser = await chromium.launch();
  try {
    for (const [theme, width] of [['light', 1440], ['dark', 360]]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      await context.addInitScript((t) => {
        localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
        localStorage.setItem('marketing_os_theme', t);
      }, theme);
      const deletes = [];
      let failNext = true;
      await context.route('**/api/**', (route) => {
        const req = route.request();
        const u = new URL(req.url());
        if (req.method() === 'DELETE' && /\/posts\/p5$/.test(u.pathname)) {
          deletes.push(u.pathname);
          if (failNext) { failNext = false; return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'This post changed while deleting. Refresh and try again.' }) }); }
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ deleted: true, id: 'p5' }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(responseFor(req.url(), req.method())) });
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('http://localhost:3000/dashboard', { timeout: 120000 });
      const section = page.getByRole('region', { name: /didn't publish/ }).or(page.locator('section[aria-labelledby="failed-posts-title"]')).first();
      await expect(section).toBeVisible({ timeout: 30000 });
      await expect(section.getByRole('button', { name: 'Retry' })).toBeVisible();
      const del = section.getByRole('button', { name: /Delete post: Packing orders/ });
      await expect(del).toBeVisible();
      const box = await del.boundingBox();
      if (box.height < 44) throw new Error('Delete tap target under 44px');

      // Cancel: nothing is deleted
      await del.click();
      const dialog = page.getByRole('dialog', { name: 'Delete this post?' });
      await expect(dialog).toContainText('Its media stays in your library');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toHaveCount(0);
      if (deletes.length) throw new Error('Cancel sent a delete');

      // A server refusal keeps the row and shows the reason
      await del.click();
      await page.getByRole('dialog', { name: 'Delete this post?' }).getByRole('button', { name: 'Delete post' }).click();
      await expect(section).toContainText('This post changed while deleting');
      await expect(section.getByText('Packing orders on a Sunday.')).toBeVisible();

      // Confirmed delete: the row leaves after the server says so
      await del.click();
      await page.getByRole('dialog', { name: 'Delete this post?' }).getByRole('button', { name: 'Delete post' }).click();
      await expect(page.getByText('Packing orders on a Sunday.')).toHaveCount(0);
      if (deletes.length !== 2) throw new Error(`Expected 2 delete calls, saw ${deletes.length}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      if (errors.length) throw new Error(`Page errors: ${errors.join(' | ')}`);
      await context.close();
    }
    console.log('PASS failed posts: Retry and Delete side by side, delete asks first, cancel is safe, server refusal shown, row leaves after confirmation, 1440 light / 360 dark');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
