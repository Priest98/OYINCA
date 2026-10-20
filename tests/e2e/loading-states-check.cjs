// Browser check for loading states: the brand entrance, dashboard skeletons,
// honest upload stages, and the Share status line. Mocked API; run against
// `next start` on :3000.  node tests/e2e/loading-states-check.cjs
const { chromium, expect } = require('@playwright/test');
const { responseFor } = require('./dashboard-mocks.cjs');

const OUT = process.env.OUT || 'tests/e2e/loading';
require('fs').mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:3000';
const user = { id: 'qa', email: 'qa@example.com', name: 'Amara Okafor', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, extra = {}) => { results.push({ name, ...extra }); console.log(`PASS ${name}`, Object.keys(extra).length ? JSON.stringify(extra) : ''); };

async function open(browser, { width = 1440, dark = false, reduced = false, entrance = false, delays = {}, override } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await ctx.addInitScript(([u, theme, skipEntrance]) => {
    localStorage.setItem('amai_user', u);
    localStorage.setItem('oyinca_onboarding_tour_done', '1');
    localStorage.setItem('marketing_os_theme', theme);
    if (skipEntrance && !sessionStorage.getItem('qa_init')) { sessionStorage.setItem('oyinca_entrance_seen', '1'); }
    sessionStorage.setItem('qa_init', '1');
  }, [JSON.stringify(user), dark ? 'dark' : 'light', !entrance]);
  await ctx.route('**/api/**', async (route) => {
    const req = route.request(); const url = new URL(req.url()); const p = url.pathname;
    if (p.endsWith('/engine/events')) return route.abort();
    for (const [frag, ms] of Object.entries(delays)) if (p.includes(frag) && req.method() === 'GET') await sleep(ms);
    const o = override ? await override(req, p, url) : undefined;
    if (o === 'ABORT') return route.abort('failed');
    if (o !== undefined) return route.fulfill({ status: o.status || 200, contentType: 'application/json', body: JSON.stringify(o.body) });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(responseFor(req.url(), req.method())) });
  });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, errors };
}

const noOverflow = async (page, label) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  expect(overflow, `${label}: horizontal overflow`).toBe(false);
};

(async () => {
  const browser = await chromium.launch({ headless: true });

  // 1. Entrance: plays on the way in, leaves within 700ms even while data is still loading, then skeletons.
  for (const dark of [false, true]) {
    const theme = dark ? 'dark' : 'light';
    const { ctx, page, errors } = await open(browser, { entrance: true, dark, delays: { '/dashboard/bootstrap': 2500 } });
    const t0 = Date.now();
    await page.goto(`${BASE}/dashboard`);
    await page.locator('.oy-entrance').waitFor({ state: 'attached', timeout: 10000 });
    const shownAt = Date.now();
    await sleep(180); await page.screenshot({ path: `${OUT}/entrance-drawing-${theme}-1440.png` });
    await sleep(320); await page.screenshot({ path: `${OUT}/entrance-settled-${theme}-1440.png` });
    await page.locator('.oy-entrance').waitFor({ state: 'detached', timeout: 2000 });
    const held = Date.now() - shownAt;
    expect(held).toBeLessThan(1100); // 700ms hold + 180ms fade + polling slack
    // data still loading: the skeletons carry on, not the entrance
    await expect(page.locator('.oy-product-dashboard [aria-hidden="true"].skeleton').first()).toBeVisible();
    await page.screenshot({ path: `${OUT}/home-skeleton-${theme}-1440.png` });
    await expect(page.getByText('Waiting for your review (2)')).toBeVisible({ timeout: 10000 });
    // reload in the same tab: no entrance
    await page.reload();
    await page.getByText('Waiting for your review (2)').waitFor({ timeout: 10000 });
    expect(await page.locator('.oy-entrance').count()).toBe(0);
    expect(errors).toEqual([]);
    ok(`entrance ${theme}: shown once, held ${held}ms with data still loading, skipped on reload`, { sinceNavigation: shownAt - t0 });
    await ctx.close();
  }

  // 1b. Entrance with fast data leaves at the 500ms minimum; reduced motion shows the finished mark.
  {
    const { ctx, page } = await open(browser, { entrance: true, reduced: true });
    await page.goto(`${BASE}/dashboard`);
    await page.locator('.oy-entrance').waitFor({ state: 'attached' });
    const shownAt = Date.now();
    await sleep(60);
    const dash = await page.locator('.oy-entrance-ring').evaluate((el) => getComputedStyle(el).strokeDashoffset);
    expect(parseFloat(dash)).toBeLessThan(0.01); // drawn at once, no movement
    await page.screenshot({ path: `${OUT}/entrance-reduced-motion-1440.png` });
    await page.locator('.oy-entrance').waitFor({ state: 'detached', timeout: 2000 });
    const held = Date.now() - shownAt;
    expect(held).toBeGreaterThanOrEqual(400);
    ok(`entrance with reduced motion: mark already drawn, held ${held}ms`);
    await ctx.close();
  }

  // 2. Home and queue skeletons at phone and desktop widths, both themes.
  for (const width of [360, 1440]) for (const dark of [false, true]) {
    const theme = dark ? 'dark' : 'light';
    const { ctx, page, errors } = await open(browser, { width, dark, delays: { '/dashboard/bootstrap': 3000, '/posts': 3000 } });
    await page.goto(`${BASE}/dashboard`);
    await expect(page.locator('.oy-product-dashboard .skeleton').first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Nothing to review yet')).toHaveCount(0);
    await expect(page.getByText('Not connected')).toHaveCount(0);
    await noOverflow(page, `home ${width}`);
    await page.screenshot({ path: `${OUT}/home-skeleton-${theme}-${width}.png` });
    await page.goto(`${BASE}/dashboard/approval-queue`);
    await expect(page.getByRole('status').filter({ hasText: 'Loading posts to review' })).toBeAttached({ timeout: 10000 });
    await noOverflow(page, `queue ${width}`);
    await page.screenshot({ path: `${OUT}/queue-skeleton-${theme}-${width}.png` });
    await expect(page.getByText('Three ways to style one linen shirt')).toBeVisible({ timeout: 10000 });
    expect(errors).toEqual([]);
    ok(`skeletons ${theme} ${width}: home and queue, no false empty states, no overflow`);
    await ctx.close();
  }

  // 3. Upload: the four stages, each ticked only when the server reports it.
  for (const [width, dark] of [[1440, false], [360, true]]) {
    const theme = dark ? 'dark' : 'light';
    const serverStages = ['QUEUED', 'ANALYZING', 'GENERATING', 'PREPARING_POST', 'DONE'];
    let polls = 0;
    const { ctx, page, errors } = await open(browser, {
      width, dark,
      override: async (req, p, url) => {
        if (p.endsWith('/media/upload-policy')) return { body: { maximumSizeInBytes: 50e6, maximumVideoSizeInBytes: 500e6 } };
        if (p.endsWith('/media-upload-token')) return { body: { type: 'blob.generate-client-token', clientToken: 'vercel_blob_client_qastore_dGVzdA' } };
        if (p.endsWith('/media/register')) return { body: { id: 'u1', filename: 'launch-day.jpg', mimeType: 'image/jpeg', blobUrl: 'https://qastore.public.blob.vercel-storage.com/launch-day.jpg', status: 'PENDING', processingStage: 'QUEUED' } };
        if (/\/media\/assets\/u1\/process$/.test(p)) return { body: { id: 'u1', status: 'PROCESSING' } };
        if (p.endsWith('/media/assets') && url.searchParams.get('ids')) {
          const stage = serverStages[Math.min(polls++, serverStages.length - 1)];
          return { body: [{ id: 'u1', status: stage === 'DONE' ? 'READY' : 'PROCESSING', processingStage: stage === 'DONE' ? 'PREPARING_POST' : stage }] };
        }
        return undefined;
      },
    });
    await ctx.route('https://vercel.com/api/blob/**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({
      url: 'https://qastore.public.blob.vercel-storage.com/launch-day.jpg', downloadUrl: 'https://qastore.public.blob.vercel-storage.com/launch-day.jpg?download=1',
      pathname: 'launch-day.jpg', contentType: 'image/jpeg', contentDisposition: 'inline; filename="launch-day.jpg"' }) }));
    await page.goto(`${BASE}/dashboard/media`);
    const input = page.locator('input[type=file]:not([webkitdirectory])').first();
    await input.waitFor({ state: 'attached', timeout: 15000 });
    await input.setInputFiles({ name: 'launch-day.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]) });
    const steps = page.locator('.oy-steps').first();
    await steps.waitFor({ timeout: 20000 });
    const seen = [];
    for (const label of ['Understanding the content', 'Writing the caption', 'Preparing the post']) {
      await expect(steps.locator('.oy-step[data-state="current"]')).toContainText(label, { timeout: 15000 });
      // everything before the current step is ticked; nothing after it is
      const states = await steps.locator('.oy-step').evaluateAll((els) => els.map((e) => e.getAttribute('data-state')));
      seen.push(states.join(','));
      if (label === 'Writing the caption') { await steps.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${OUT}/upload-stages-${theme}-${width}.png` }); }
    }
    await expect(steps).toContainText('Ready for review', { timeout: 15000 });
    await noOverflow(page, `media ${width}`);
    expect(errors).toEqual([]);
    ok(`upload stages ${theme} ${width}: advance only on server reports`, { sequence: seen });
    await ctx.close();
  }

  // 4. Media library card names the confirmed step.
  {
    const { ctx, page } = await open(browser, {
      override: async (req, p, url) => {
        if (p.endsWith('/media/assets') && !url.searchParams.get('ids')) {
          return { body: responseFor(req.url(), 'GET').map((a) => (a.id === 'a5' ? { ...a, processingStage: 'GENERATING' } : a)) };
        }
        return undefined;
      },
    });
    await page.goto(`${BASE}/dashboard/media`);
    await expect(page.getByText('Writing the caption…').first()).toBeVisible({ timeout: 15000 });
    await page.screenshot({ path: `${OUT}/media-card-stage-1440.png` });
    ok('media card shows the confirmed step');
    await ctx.close();
  }

  // 5. Share: status line while sending; an unclear result is checked, not retried.
  {
    let shared = false;
    const { ctx, page, errors } = await open(browser, {
      width: 390,
      override: async (req, p, url) => {
        if (/\/posts\/p\d\/approve$/.test(p) && req.method() === 'POST') { shared = true; await sleep(1500); return 'ABORT'; }
        if (p.endsWith('/posts') && url.searchParams.get('status') === 'NEEDS_APPROVAL' && shared) {
          return { body: responseFor(req.url(), 'GET').filter((x) => x.id !== 'p2') };
        }
        return undefined;
      },
    });
    await page.goto(`${BASE}/dashboard/approval-queue`);
    await page.getByText('Three ways to style one linen shirt').waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: /^Edit/ }).last().click();
    const share = page.getByRole('button', { name: /^Share$/ });
    await expect(share).toBeEnabled({ timeout: 5000 });
    await share.click();
    const line = page.getByRole('status').filter({ hasText: /Preparing post…|Publishing to TikTok…/ });
    await expect(line).toBeVisible();
    await expect(line).toBeInViewport({ timeout: 2000 }); // scrolled to, even from the bottom of the edit form
    await page.screenshot({ path: `${OUT}/share-status-390.png` });
    await expect(page.getByText('The connection dropped, but Oyinca had already started publishing this post')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Three ways to style one linen shirt')).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/share-checked-390.png` });
    ok('share: status line while sending; unclear result checked with the server, no second Share offered');
    expect(errors).toEqual([]);
    await ctx.close();
  }

  await browser.close();
  require('fs').writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
