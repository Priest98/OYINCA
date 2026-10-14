// Browser check: Media Library recovery states and server-checked automatic retries.
const { chromium, expect } = require('@playwright/test');

const entitlements = {
  tier: 'PRO', displayName: 'Pro', tagline: '', maxBrands: 1, maxSocialAccountsPerBrand: 3, maxTeamMembers: 1,
  maxMonthlyPosts: 100, maxMonthlyAiGenerations: 100, maxStorageBytes: 10737418240, autopilotLevel: 'advanced',
  analyticsLevel: 'advanced', businessBrainLevel: 'advanced', aiRecommendations: true, contentRepurposing: true,
  clientManagement: false, whiteLabel: false, prioritySupport: false,
};
const billing = { plan: 'PRO', subscribedPlan: 'PRO', status: 'ACTIVE', entitlements, usage: {} };
const bootstrap = {
  engine: { state: 'ACTIVE', approvalMode: 'MANUAL' },
  stats: { needsApprovalCount: 0, scheduledCount: 0, publishedCount: 0, failedCount: 0, mediaCount: 3, pendingPreview: [] },
  accounts: { socialAccounts: [{ platform: 'TIKTOK', handle: '@qa', status: 'CONNECTED' }], googleDrive: null }, billing,
};
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const assets = [
  { id: 'stalled', filename: 'never-started.mp4', mimeType: 'video/mp4', blobUrl: null, status: 'PENDING', processingIntent: 'SINGLE', processingAttempts: 0, processingNextAttemptAt: null, createdAt: ago(3600e3), linkedPostId: null },
  { id: 'due', filename: 'due-retry.mp4', mimeType: 'video/mp4', blobUrl: null, status: 'FAILED', processingIntent: 'SINGLE', processingAttempts: 1, processingNextAttemptAt: ago(60e3), createdAt: ago(3600e3), linkedPostId: null,
    lastErrorMessage: 'The video AI provider is busy right now. Oyinca will retry automatically, or you can retry now. (ref: gemini/gemini-flash-latest 503 UNAVAILABLE)' },
  { id: 'later', filename: 'later-retry.mp4', mimeType: 'video/mp4', blobUrl: null, status: 'FAILED', processingIntent: 'SINGLE', processingAttempts: 1, processingNextAttemptAt: new Date(Date.now() + 600e3).toISOString(), createdAt: ago(3600e3), linkedPostId: null,
    lastErrorMessage: 'The video AI provider is busy right now.' },
];

(async () => {
  const browser = await chromium.launch();
  try {
    for (const [width, height] of [[1440, 1000], [360, 800]]) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      await context.addInitScript(() => localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' })));
      const processCalls = [];
      await context.route('**/api/**', (route) => {
        const req = route.request();
        const u = new URL(req.url());
        let data = {};
        if (u.pathname.endsWith('/auth/me')) data = { onboardingCompleted: true };
        else if (u.pathname.endsWith('/dashboard/bootstrap')) data = bootstrap;
        else if (u.pathname.endsWith('/billing')) data = billing;
        else if (u.pathname.endsWith('/portfolio')) data = { clients: [] };
        else if (u.pathname.endsWith('/engine/activity')) data = [];
        else if (/\/media\/assets\/[^/]+\/process$/.test(u.pathname)) { processCalls.push(`${u.pathname.split('/').at(-2)}:${u.searchParams.get('mode') || 'manual'}`); data = { status: 'PROCESSING' }; }
        else if (u.pathname.endsWith('/media/assets')) data = assets;
        else if (u.pathname.endsWith('/media/folders')) data = [];
        else if (u.pathname.endsWith('/oauth/accounts')) data = { socialAccounts: [] };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('http://localhost:3000/dashboard/media', { timeout: 120000 });
      await expect(page.getByText('Waiting to start', { exact: true })).toBeVisible({ timeout: 30000 });
      await expect(page.getByText('Retrying soon', { exact: true })).toBeVisible();
      // Only the due retry and the never-started upload are resumed, automatically.
      await expect.poll(() => [...processCalls].sort().join(',')).toBe('due:auto,stalled:auto');
      expect(processCalls.some((c) => c.startsWith('later'))).toBe(false);
      await page.waitForTimeout(1500);
      expect(processCalls.length).toBe(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      if (errors.length) throw new Error(`Page errors: ${errors.join(' | ')}`);
      await context.close();
    }
    console.log('PASS media library recovery states, server-checked automatic resume (due + never-started only), 360/1440 geometry');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
