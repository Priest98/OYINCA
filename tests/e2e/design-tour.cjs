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

const now = Date.now();
const iso = (h) => new Date(now + h * 3600e3).toISOString();
const img = '/hero/oyinca-poster.jpg';
const img2 = '/hero-film/posters/mobile.jpg';
const entitlements = {
  tier: 'PRO', displayName: 'Pro', tagline: '', maxBrands: 1, maxSocialAccountsPerBrand: 3, maxTeamMembers: 1,
  maxMonthlyPosts: 100, maxMonthlyAiGenerations: 100, maxStorageBytes: 10737418240, autopilotLevel: 'advanced',
  analyticsLevel: 'advanced', businessBrainLevel: 'advanced', aiRecommendations: true, contentRepurposing: true,
  clientManagement: false, whiteLabel: false, prioritySupport: false,
};
const billing = {
  plan: 'PRO', subscribedPlan: 'PRO', status: 'ACTIVE', entitlements, currency: 'USD', billingInterval: 'MONTHLY',
  cancelAtPeriodEnd: false, currentPeriodEnd: iso(24 * 20), showProActivation: false,
  usage: { aiGenerations: { used: 23, limit: 100 }, posts: { used: 14, limit: 100 }, storage: { used: 1.2, limit: 10 }, socialAccounts: { used: 1, limit: 3 }, clients: { used: 0, limit: 0 }, periodStart: iso(-24 * 10), periodEnd: iso(24 * 20) },
};
const media = (u, mime = 'image/jpeg') => [{ order: 0, asset: { blobUrl: u, mimeType: mime } }];
const posts = [
  { id: 'p1', caption: 'Morning routine with the new matcha set. Small rituals, big focus.', hashtags: ['#matcha', '#morningroutine', '#slowliving'], status: 'NEEDS_APPROVAL', createdAt: iso(-2), scheduledAt: iso(20), targets: [{ platform: 'TIKTOK', socialAccountId: 'c1' }], media: media(img2) },
  { id: 'p2', caption: 'Three ways to style one linen shirt this week.', hashtags: ['#linen', '#ootd'], status: 'NEEDS_APPROVAL', createdAt: iso(-5), scheduledAt: iso(44), targets: [{ platform: 'TIKTOK', socialAccountId: 'c1' }], media: media(img) },
  { id: 'p3', caption: 'Behind the scenes of our Saturday market stall.', hashtags: ['#smallbusiness'], status: 'SCHEDULED', createdAt: iso(-20), scheduledAt: iso(6), targets: [{ platform: 'TIKTOK', status: 'PENDING' }], media: media(img2) },
  { id: 'p4', caption: 'New drop: hand-poured candles, two scents.', hashtags: ['#candles', '#handmade'], status: 'PUBLISHED', createdAt: iso(-50), scheduledAt: iso(-30), publishedAt: iso(-30), targets: [{ platform: 'TIKTOK', status: 'PUBLISHED' }], media: media(img) },
  { id: 'p5', caption: 'Packing orders on a Sunday.', hashtags: ['#packingorders'], status: 'FAILED', createdAt: iso(-40), scheduledAt: iso(-26), targets: [{ platform: 'TIKTOK', status: 'FAILED', errorMessage: 'Reconnect TikTok, then retry this post.' }], media: media(img2) },
];
const stats = { needsApprovalCount: 2, scheduledCount: 1, publishedCount: 14, failedCount: 1, mediaCount: 9, pendingPreview: posts.filter((p) => p.status === 'NEEDS_APPROVAL') };
const account = { id: 'c1', platform: 'TIKTOK', handle: '@studio.amara', accountName: '@studio.amara', status: 'CONNECTED', health: 'CONNECTED', needsReauth: false, expiresAt: null, daysUntilExpiry: null };
const bootstrap = { engine: { state: 'ACTIVE', approvalMode: 'MANUAL' }, stats, accounts: { socialAccounts: [account], googleDrive: null }, billing };
const assets = [
  { id: 'a1', filename: 'matcha-morning.jpg', mimeType: 'image/jpeg', blobUrl: img2, status: 'READY', createdAt: iso(-2), linkedPostId: 'p1', processingIntent: 'SINGLE', processingAttempts: 1, sizeBytes: 820000 },
  { id: 'a2', filename: 'linen-styling.jpg', mimeType: 'image/jpeg', blobUrl: img, status: 'READY', createdAt: iso(-5), linkedPostId: 'p2', processingIntent: 'SINGLE', processingAttempts: 1, sizeBytes: 640000 },
  { id: 'a3', filename: 'market-stall.jpg', mimeType: 'image/jpeg', blobUrl: img2, status: 'SCHEDULED', createdAt: iso(-20), linkedPostId: 'p3', processingIntent: 'SINGLE', processingAttempts: 1, sizeBytes: 910000 },
  { id: 'a4', filename: 'candles-drop.jpg', mimeType: 'image/jpeg', blobUrl: img, status: 'PUBLISHED', createdAt: iso(-50), linkedPostId: 'p4', processingIntent: 'SINGLE', processingAttempts: 1, sizeBytes: 700000 },
  { id: 'a5', filename: 'sunday-orders.jpg', mimeType: 'image/jpeg', blobUrl: img2, status: 'PROCESSING', createdAt: iso(-0.1), linkedPostId: null, processingIntent: 'SINGLE', processingAttempts: 1, processingStage: 'GENERATING_CAPTION', sizeBytes: 500000 },
  { id: 'a6', filename: 'studio-tour.mp4', mimeType: 'video/mp4', blobUrl: null, status: 'FAILED', createdAt: iso(-3), linkedPostId: null, processingIntent: 'SINGLE', processingAttempts: 3, lastErrorMessage: 'The AI provider was busy. Retry to try again.', sizeBytes: 12000000 },
];
const activity = [
  { id: 'e1', type: 'APPROVAL_QUEUED', message: 'Post is ready for your review in the Approval Queue.', createdAt: iso(-2), postId: 'p1' },
  { id: 'e2', type: 'PUBLISH_SUCCEEDED', message: 'Published to TIKTOK.', createdAt: iso(-30), postId: 'p4' },
  { id: 'e3', type: 'PUBLISH_FAILED', message: 'Reconnect TikTok, then retry this post.', createdAt: iso(-26), postId: 'p5' },
];
const engineConfig = { id: 'engine', brandId: 'qa-brand', state: 'ACTIVE', approvalMode: 'MANUAL', defaultTone: 'Warm', postsPerDay: 1, scheduleStartFrom: 'TODAY', customStartDate: null, timeZone: 'Africa/Lagos', schedulingPlatform: 'TIKTOK' };

function responseFor(url, method) {
  const u = new URL(url); const p = u.pathname;
  if (p.endsWith('/auth/me')) return { id: 'qa', email: 'amara@studio.example', name: 'Amara Okafor', onboardingCompleted: true, emailVerified: true };
  if (p.endsWith('/dashboard/bootstrap')) return bootstrap;
  if (p.endsWith('/billing')) return billing;
  if (p.endsWith('/portfolio')) return { clients: [] };
  if (p.endsWith('/engine/state') || p.endsWith('/engine/config') || p.endsWith('/engine')) return engineConfig;
  if (p.endsWith('/engine/activity')) return activity;
  if (p.endsWith('/engine/control-center')) return { state: 'ACTIVE', approvalMode: 'MANUAL', pipeline: { prepared: 1, scheduled: 1, awaitingApproval: 2, failed: 1, publishedLast24h: 1 }, nextScheduledAt: iso(6), connections: [account], health: { ai: { status: 'ok', detail: null }, connections: { status: 'ok', detail: null }, publishing: { status: 'ok', detail: null }, scheduler: { status: 'ok', detail: null } } };
  if (p.endsWith('/engine/calendar-insights')) return { windowDays: 30, totalScheduled: 3, categoryCounts: {}, pillarCounts: {}, uncoveredPillars: [], backToBackRepeats: [] };
  if (p.endsWith('/posts/content-intelligence')) return { hasEnoughData: false, measuredCount: 3, minRequired: 5 };
  if (p.endsWith('/posts/performance-summary')) return { hasData: false };
  if (p.endsWith('/posts/stats')) return stats;
  if (p.endsWith('/posts')) { const s = u.searchParams.get('status'); return s ? posts.filter((x) => x.status === s) : posts; }
  if (p.endsWith('/media/assets')) return assets;
  if (p.endsWith('/media/folders')) return [];
  if (p.includes('/media/storage')) return { usedBytes: 1.2e9, limitBytes: 1e10 };
  if (p.endsWith('/oauth/accounts')) return { socialAccounts: [account], googleDrive: null };
  if (p.includes('/creator-info')) return { creator_nickname: 'Studio Amara', creator_avatar_url: null, privacy_level_options: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 };
  if (p.includes('/notifications')) return [];
  if (p.includes('/business-brain')) return {};
  return {};
}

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
