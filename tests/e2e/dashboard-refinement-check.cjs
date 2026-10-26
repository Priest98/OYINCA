// Browser check for the dashboard UI refinements across widths and themes.
const { chromium, expect } = require('@playwright/test');

const entitlements = {
  tier: 'PRO', displayName: 'Pro', tagline: '', maxBrands: 1, maxSocialAccountsPerBrand: 3, maxTeamMembers: 1,
  maxMonthlyPosts: 100, maxMonthlyAiGenerations: 100, maxStorageBytes: 10737418240, autopilotLevel: 'advanced',
  analyticsLevel: 'advanced', businessBrainLevel: 'advanced', aiRecommendations: true, contentRepurposing: true,
  clientManagement: false, whiteLabel: false, prioritySupport: false,
};
const billing = {
  plan: 'PRO', subscribedPlan: 'PRO', status: 'ACTIVE', entitlements, currency: 'USD', billingInterval: 'MONTHLY',
  cancelAtPeriodEnd: false, hasBillingAccount: false, currentPeriodEnd: null, showProActivation: false,
  usage: { aiGenerations: { used: 1, limit: 100 }, posts: { used: 1, limit: 100 }, storage: { used: 1, limit: 10 }, socialAccounts: { used: 1, limit: 3 }, clients: { used: 0, limit: 0 }, periodStart: new Date().toISOString(), periodEnd: new Date(Date.now() + 2592000000).toISOString() },
};
const bootstrap = {
  engine: { state: 'ACTIVE', approvalMode: 'MANUAL' },
  stats: { needsApprovalCount: 0, scheduledCount: 0, publishedCount: 0, failedCount: 0, mediaCount: 5, pendingPreview: [] },
  accounts: { socialAccounts: [{ platform: 'TIKTOK', handle: '@adam.olayinka0', status: 'CONNECTED' }], googleDrive: null },
  billing,
};
let engineState = 'ACTIVE';
function responseFor(url, method) {
  const { pathname } = new URL(url);
  if (pathname.endsWith('/auth/me')) return { onboardingCompleted: true };
  if (pathname.endsWith('/dashboard/bootstrap')) return bootstrap;
  if (pathname.endsWith('/billing')) return billing;
  if (pathname.endsWith('/portfolio')) return { clients: [] };
  if (pathname.endsWith('/engine/state')) {
    if (method === 'PATCH') { engineState = engineState === 'ACTIVE' ? 'PAUSED' : 'ACTIVE'; }
    return { id: 'engine', brandId: 'qa-brand', state: engineState, approvalMode: 'MANUAL', defaultTone: 'Professional', postsPerDay: 1, scheduleStartFrom: 'TODAY', customStartDate: null, timeZone: 'Africa/Lagos', schedulingPlatform: 'TIKTOK' };
  }
  if (pathname.endsWith('/engine/activity')) return [];
  if (pathname.endsWith('/engine/control-center')) return { state: engineState, approvalMode: 'MANUAL', pipeline: { prepared: 0, scheduled: 0, awaitingApproval: 0, failed: 0, publishedLast24h: 0 }, nextScheduledAt: null,
    connections: [{ id: 'c1', platform: 'TIKTOK', accountName: '@adam.olayinka0', health: 'CONNECTED', expiresAt: null, daysUntilExpiry: null, needsReauth: false }],
    health: { ai: { status: 'ok', detail: null }, connections: { status: 'ok', detail: null }, publishing: { status: 'ok', detail: null }, scheduler: { status: 'unknown', detail: null } } };
  if (pathname.endsWith('/engine/calendar-insights')) return { windowDays: 30, totalScheduled: 0, categoryCounts: {}, pillarCounts: {}, uncoveredPillars: [], backToBackRepeats: [] };
  if (pathname.endsWith('/posts/content-intelligence')) return { hasEnoughData: false, measuredCount: 2, minRequired: 5 };
  if (pathname.endsWith('/posts/performance-summary')) return { hasData: false };
  if (pathname.endsWith('/posts/stats')) return bootstrap.stats;
  if (pathname.endsWith('/posts')) return [];
  if (pathname.endsWith('/media/assets')) return [{ id: 'a1', filename: 'clip.mp4', mimeType: 'video/mp4', blobUrl: null, status: 'READY', createdAt: new Date().toISOString(), linkedPostId: 'p1', processingIntent: 'SINGLE', processingAttempts: 1 }];
  if (pathname.endsWith('/media/folders')) return [];
  if (pathname.endsWith('/oauth/accounts')) return { socialAccounts: [{ id: 'c1', platform: 'TIKTOK', handle: '@adam.olayinka0', status: 'CONNECTED', health: 'CONNECTED', needsReauth: false }] };
  return {};
}

const WIDTHS = [320, 375, 390, 430, 768, 1280, 1440];

(async () => {
  const browser = await chromium.launch();
  try {
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
      await context.addInitScript((t) => {
        localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'Adam olayinka', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
        localStorage.setItem('marketing_os_theme', t);
      }, theme);
      await context.route('**/api/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(responseFor(route.request().url(), route.request().method())) }));
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const noOverflow = async (label) => {
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForTimeout(60);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          if (overflow > 1) throw new Error(`${label}: horizontal overflow ${overflow}px at ${width}px (${theme})`);
        }
        await page.setViewportSize({ width: 390, height: 844 });
      };

      // Dashboard
      await page.goto('http://localhost:3000/dashboard', { timeout: 120000 });
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30000 });
      await expect(page.getByText('Oyinca Active')).toHaveCount(0);
      await expect(page.getByText('Manual Approval')).toHaveCount(0);
      const workflow = page.getByRole('button', { name: 'Publishing workflow' });
      await expect(workflow).toHaveAttribute('aria-expanded', 'false');
      await workflow.click();
      await expect(workflow).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('region', { name: 'Publishing workflow' })).toBeVisible();
      await workflow.focus();
      await page.keyboard.press('Enter');
      await expect(workflow).toHaveAttribute('aria-expanded', 'false');
      // The plan card has its own Manage (billing); TikTok's goes to Accounts.
      const manage = page.locator('a[href="/dashboard/integrations"]', { hasText: 'Manage' });
      await expect(manage).toHaveCount(1);
      const tiktokHeading = page.getByRole('heading', { name: 'TikTok', exact: true });
      await tiktokHeading.scrollIntoViewIfNeeded();
      await page.waitForTimeout(600);
      const layout = await tiktokHeading.evaluate((el) => {
        const row = el.parentElement;
        return { row: getComputedStyle(row).alignItems, display: getComputedStyle(row).display, margin: getComputedStyle(el).margin, html: row.outerHTML.slice(0, 300) };
      });
      const [mBox, hBox] = [await manage.boundingBox(), await tiktokHeading.boundingBox()];
      if (Math.abs((mBox.y + mBox.height / 2) - (hBox.y + hBox.height / 2)) > 12) console.log(JSON.stringify(layout));
      if (Math.abs((mBox.y + mBox.height / 2) - (hBox.y + hBox.height / 2)) > 12) throw new Error(`Manage is not beside the TikTok heading: ${JSON.stringify({ mBox, hBox, headings: await page.getByRole('heading', { name: 'TikTok', exact: true }).count() })}`);
      if (mBox.height < 44) throw new Error('Manage tap target under 44px');
      await noOverflow('dashboard');
      await page.setViewportSize({ width: 360, height: 800 });
      await page.screenshot({ path: `tests/e2e/dashboard-${theme}-360.png`, fullPage: true });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.screenshot({ path: `tests/e2e/dashboard-${theme}-1440.png`, fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });

      // Autopilot toggle
      await page.goto('http://localhost:3000/dashboard/engine', { timeout: 120000 });
      const toggle = page.getByRole('switch', { name: 'Toggle Oyinca' });
      await expect(toggle).toBeVisible({ timeout: 30000 });
      const before = await toggle.getAttribute('aria-checked');
      const box = await toggle.boundingBox();
      if (box.height < 44 || box.width < 44) throw new Error('toggle tap target under 44px');
      const track = await toggle.locator('span').first().boundingBox();
      if (Math.round(track.width) !== 44 || Math.round(track.height) !== 24) throw new Error(`toggle track is ${track.width}x${track.height}, expected 44x24`);
      await toggle.click();
      await expect(toggle).not.toHaveAttribute('aria-checked', before);
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', before);
      await toggle.screenshot({ path: `tests/e2e/toggle-${theme}.png` });

      // Intelligence message uses the real count
      await page.goto('http://localhost:3000/dashboard/intelligence', { timeout: 120000 });
      await expect(page.getByText('Publish 5 posts to unlock performance insights. 2 of 5 measured.')).toBeVisible({ timeout: 30000 });
      await expect(page.getByRole('progressbar', { name: 'Measured posts' })).toHaveAttribute('aria-valuenow', '2');

      // Analytics trimmed copy
      await page.goto('http://localhost:3000/dashboard/analytics', { timeout: 120000 });
      await expect(page.getByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible({ timeout: 30000 });
      await expect(page.getByText('How your content is moving through Oyinca.')).toHaveCount(0);
      await noOverflow('analytics');

      // Media search is compact
      await page.goto('http://localhost:3000/dashboard/media', { timeout: 120000 });
      const search = page.getByRole('searchbox', { name: 'Search media' });
      await expect(search).toBeVisible({ timeout: 30000 });
      for (const width of [375, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const s = await search.boundingBox();
        const fontSize = await search.evaluate((el) => getComputedStyle(el).fontSize);
        if (s.height > 41) throw new Error(`search height ${s.height}px at ${width}`);
        if (width < 640 && fontSize !== '16px') throw new Error(`mobile search font ${fontSize}, must stay 16px to avoid iOS zoom`);
        if (width >= 640 && fontSize !== '14px') throw new Error(`desktop search font ${fontSize}`);
      }
      await noOverflow('media');

      // Settings: mobile list vs desktop tabs
      await page.goto('http://localhost:3000/dashboard/settings', { timeout: 120000 });
      const mobileNav = page.getByRole('navigation', { name: 'Settings sections' });
      await expect(mobileNav).toBeVisible({ timeout: 30000 });
      await expect(page.getByRole('tablist', { name: 'Settings sections' })).toBeHidden();
      await mobileNav.getByRole('button', { name: 'Profile' }).click();
      await expect(mobileNav.getByRole('button', { name: 'Profile' })).toHaveAttribute('aria-current', 'page');
      for (const button of await mobileNav.getByRole('button').all()) {
        const b = await button.boundingBox();
        if (b.height < 44) throw new Error('settings row under 44px');
      }
      await page.setViewportSize({ width: 360, height: 800 });
      await page.screenshot({ path: `tests/e2e/settings-${theme}-360.png` });
      await page.setViewportSize({ width: 1280, height: 900 });
      await expect(mobileNav).toBeHidden();
      await expect(page.getByRole('tablist', { name: 'Settings sections' })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Profile' })).toHaveAttribute('aria-selected', 'true');
      await page.setViewportSize({ width: 390, height: 844 });
      await noOverflow('settings');

      if (errors.length) throw new Error(`Page errors (${theme}): ${errors.join(' | ')}`);
      await context.close();
    }
    console.log('PASS dashboard badges removed, collapsible workflow (click/keyboard), Manage beside TikTok, 44x24 toggle, intelligence live count, trimmed analytics, compact search (16px mobile/14px desktop), mobile settings list vs desktop tabs, no overflow 320-1440 light/dark');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
