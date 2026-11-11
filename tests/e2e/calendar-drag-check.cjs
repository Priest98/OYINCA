// Calendar check: a post is moved by dragging with a mouse and with touch
// (pointer events), in the week view (to a day) and the day view (to an hour).
// The move only counts once the mocked scheduling API answers: while waiting
// the card reads "Saving…", and a refusal leaves it where it was.
// Run against a dev or production server:  BASE=http://localhost:3100 node tests/e2e/calendar-drag-check.cjs
const { chromium, expect } = require('@playwright/test');
const { responseFor, posts } = require('./dashboard-mocks.cjs');

const BASE = process.env.BASE || 'http://localhost:3000';
const TZ = 'Africa/Lagos';
const ok = (name) => console.log(`PASS ${name}`);
const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const hhmm = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const plusDays = (iso, n) => new Date(new Date(iso).getTime() + n * 86400e3);

async function open(browser, viewport, extra = {}) {
  const state = { mode: 'ok', patches: [] };
  const ctx = await browser.newContext({ viewport, timezoneId: TZ, reducedMotion: 'reduce', ...extra });
  await ctx.addInitScript(() => {
    localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
    localStorage.setItem('oyinca_onboarding_tour_done', '1');
    sessionStorage.setItem('oyinca_entrance_seen', '1');
  });
  await ctx.route('**/api/**', async (route) => {
    const req = route.request(); const p = new URL(req.url()).pathname;
    if (p.endsWith('/engine/events')) return route.abort();
    if (req.method() === 'PATCH' && /\/posts\/p\d$/.test(p)) {
      state.patches.push({ id: p.split('/').pop(), body: req.postDataJSON() });
      await new Promise((r) => setTimeout(r, 700)); // long enough to see the waiting state
      if (state.mode === 'refuse') return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'That time is not available.' }) });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    }
    if (p.endsWith('/engine/state')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...responseFor(req.url(), req.method()), timeZone: TZ, postsPerDay: 1 }) });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(responseFor(req.url(), req.method())) });
  });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/dashboard/calendar`, { waitUntil: 'networkidle', timeout: 120000 });
  return { ctx, page, state, errors };
}

const center = async (locator) => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

(async () => {
  const browser = await chromium.launch();
  const p3 = posts.find((p) => p.id === 'p3'); // scheduled, a few hours from now
  const p1 = posts.find((p) => p.id === 'p1'); // waiting for approval

  // ── Desktop, mouse ──
  {
    const { ctx, page, state, errors } = await open(browser, { width: 1440, height: 1000 });
    const card = page.getByRole('button', { name: /Behind the scenes/ });
    await expect(card).toBeVisible({ timeout: 30000 });

    // a plain click still opens the post
    await card.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(state.patches.length).toBe(0);
    ok('click opens the post, nothing is moved');

    // drag to the column three days later: waits for the server, then reports
    const targetKey = dayKey(plusDays(p3.scheduledAt, 3));
    const target = page.locator(`[data-drop="day:${targetKey}"]`);
    const from = await center(card); const to = await center(target);
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(from.x + 10, from.y + 10, { steps: 3 });
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await expect(page.locator('[aria-hidden="true"].fixed', { hasText: 'Behind the scenes' })).toBeVisible();
    await page.mouse.up();
    await expect(target.getByText('Saving…')).toBeVisible({ timeout: 2000 });
    await expect(page.getByText(/^Moved to /)).toHaveCount(0); // not claimed before the server answers
    await expect(page.getByText(/^Moved to /)).toBeVisible({ timeout: 5000 });
    await expect(target.getByRole('button', { name: /Behind the scenes/ })).toBeVisible();
    expect(state.patches.length).toBe(1);
    const sent = new Date(state.patches[0].body.scheduledAt);
    expect(dayKey(sent)).toBe(targetKey);
    expect(hhmm(sent)).toBe(hhmm(new Date(p3.scheduledAt))); // a day move keeps the time
    await expect(page.getByRole('dialog')).toBeHidden(); // the drop did not count as a click
    ok('mouse drag to another day: Saving, then Moved, same time of day');

    // a refusal: the card does not stay in the refused slot
    state.mode = 'refuse';
    const refusedKey = dayKey(plusDays(p3.scheduledAt, 5));
    const refused = page.locator(`[data-drop="day:${refusedKey}"]`);
    const again = page.getByRole('button', { name: /Behind the scenes/ });
    const a = await center(again); const b = await center(refused);
    await page.mouse.move(a.x, a.y); await page.mouse.down();
    await page.mouse.move(a.x + 10, a.y + 10, { steps: 3 }); await page.mouse.move(b.x, b.y, { steps: 12 });
    await page.mouse.up();
    await expect(page.locator('main [role="alert"]')).toContainText('That time is not available.', { timeout: 5000 });
    await expect(refused.getByRole('button', { name: /Behind the scenes/ })).toHaveCount(0);
    ok('refused move: error shown, card not left in the new slot');
    state.mode = 'ok';

    // day view: drop on an hour
    const p1Key = dayKey(new Date(p1.scheduledAt));
    await page.locator(`[data-drop="day:${p1Key}"]`).getByRole('button', { name: /^Open / }).click();
    const slot = page.locator(`[data-drop="slot:${p1Key}:22"]`);
    await expect(slot).toBeVisible();
    const matcha = page.getByRole('button', { name: /Morning routine/ });
    // a tall window so the card and the evening slot are on screen together (edge auto-scroll covers this for people)
    await page.setViewportSize({ width: 1440, height: 1800 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const m = await center(matcha); const s = await center(slot);
    const before = state.patches.length;
    await page.mouse.move(m.x, m.y); await page.mouse.down();
    await page.mouse.move(m.x + 10, m.y + 10, { steps: 3 }); await page.mouse.move(s.x, s.y, { steps: 12 });
    await page.mouse.up();
    await expect(page.getByText(/^Moved to /)).toBeVisible({ timeout: 5000 });
    expect(state.patches.length).toBe(before + 1);
    const timed = new Date(state.patches.at(-1).body.scheduledAt);
    expect(dayKey(timed)).toBe(p1Key); expect(hhmm(timed)).toBe('22:00');
    await expect(slot.getByRole('button', { name: /Morning routine/ })).toBeVisible();
    ok('day view: dropped on 10 PM, sent as 22:00 on the brand clock');

    for (const width of [1440, 1024, 768]) { await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); }
    expect(errors).toEqual([]);
    await ctx.close();
  }

  // ── Phone, touch pointers ──
  {
    const { ctx, page, state, errors } = await open(browser, { width: 390, height: 844 }, { hasTouch: true, isMobile: true });
    const card = page.getByRole('button', { name: /Behind the scenes/ });
    await expect(card).toBeVisible({ timeout: 30000 });
    const targetKey = dayKey(plusDays(p3.scheduledAt, 1));

    const touchDrag = (fromGrip) => page.evaluate(async ({ targetKey, fromGrip }) => {
      const cardEl = [...document.querySelectorAll('main button')].find((b) => /Behind the scenes/.test(b.textContent));
      const start = fromGrip ? cardEl.querySelector('span[style*="touch-action"]') : cardEl.querySelector('p');
      const r = start.getBoundingClientRect();
      const fire = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, isPrimary: true, button: 0, clientX: x, clientY: y }));
      fire(start, 'pointerdown', r.x + r.width / 2, r.y + r.height / 2);
      const target = document.querySelector(`[data-drop="day:${targetKey}"]`);
      target.scrollIntoView({ block: 'center' });
      const t = target.getBoundingClientRect();
      for (let i = 1; i <= 6; i++) { fire(window, 'pointermove', t.x + t.width / 2, t.y + (t.height / 2) * (i / 6)); await new Promise((res) => requestAnimationFrame(res)); }
      await new Promise((res) => setTimeout(res, 80));
      fire(window, 'pointerup', t.x + t.width / 2, t.y + t.height / 2);
    }, { targetKey, fromGrip });

    // touching the card body is for scrolling: it must not pick the post up
    await touchDrag(false);
    await page.waitForTimeout(900);
    expect(state.patches.length).toBe(0);
    ok('touch on the card body does not start a drag');

    await touchDrag(true);
    await expect(page.getByText(/^Moved to /)).toBeVisible({ timeout: 5000 });
    expect(state.patches.length).toBe(1);
    expect(dayKey(new Date(state.patches[0].body.scheduledAt))).toBe(targetKey);
    ok('touch drag from the grip moves the post');

    for (const width of [390, 360]) { await page.setViewportSize({ width, height: 800 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); }
    await page.getByRole('button', { name: 'Day', exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    const grip = await page.locator('main span[style*="touch-action"]').first().boundingBox().catch(() => null);
    if (grip && (grip.width < 36 || grip.height < 36)) throw new Error(`grip is ${grip.width}x${grip.height}, under 36px`);
    expect(errors).toEqual([]);
    await ctx.close();
  }

  await browser.close();
  console.log('PASS calendar drag: mouse and touch, day and hour, server-confirmed, refusal handled, no overflow');
})().catch((e) => { console.error(e); process.exit(1); });
