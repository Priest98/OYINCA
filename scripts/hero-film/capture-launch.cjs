// Launch-film captures: the actual dashboard at phone width (390 CSS px, rendered
// at 1080 px wide), light theme, with a clearly fictional demo brand.
// Every API request is answered in the browser; nothing touches a real account.
// Usage: next start on :3000, then
//   MEDIA_DIR=<folder with amber/sage/noir/pair.jpg> OUT=<folder> node scripts/hero-film/capture-launch.cjs
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.resolve(process.env.OUT || 'film-screens');
const MEDIA = path.resolve(process.env.MEDIA_DIR || 'film-media');
fs.mkdirSync(OUT, { recursive: true });

const now = Date.now();
const iso = (h) => new Date(now + h * 3600e3).toISOString();
const m = (n) => `https://media.demo.invalid/${n}.jpg`;
const user = { id: 'film', name: 'Ada Okoro', email: 'studio@demo.invalid', brandId: 'lumen', expiresAt: '2099-01-01T00:00:00.000Z' };
const media = (n) => [{ order: 0, asset: { blobUrl: m(n), mimeType: 'image/jpeg' } }];
const review = {
  id: 'p1', status: 'NEEDS_APPROVAL', createdAt: iso(-1), scheduledAt: iso(26),
  caption: 'Amber & oak, poured by hand in small batches. The slow-burn glow your evenings were missing.',
  hashtags: ['#candles', '#handmade', '#slowliving', '#homedecor'],
  targets: [{ platform: 'TIKTOK', socialAccountId: 'acc-1' }], media: media('amber'),
};
const queued = { ...review, id: 'p2', caption: 'Sage & sea salt. A clean, green reset for Sunday mornings.', hashtags: ['#candles', '#selfcare'], scheduledAt: iso(50), media: media('sage') };
const scheduled = { id: 'p3', status: 'SCHEDULED', caption: 'Two is better than one: the gift set is back.', hashtags: ['#giftideas'], createdAt: iso(-20), scheduledAt: iso(5), targets: [{ platform: 'TIKTOK', status: 'PENDING' }], media: media('pair') };
const account = { id: 'acc-1', platform: 'TIKTOK', handle: '@lumenandco', accountName: '@lumenandco', status: 'CONNECTED', health: 'CONNECTED', needsReauth: false, expiresAt: null, daysUntilExpiry: null,
  // production state: Direct Post is enabled for TikTok connections
  capabilities: { canUploadDraft: true, canDirectPost: true, requiresTikTokCompletion: false } };
const entitlements = { tier: 'PRO', displayName: 'Pro', tagline: '', maxBrands: 1, maxSocialAccountsPerBrand: 3, maxTeamMembers: 1, maxMonthlyPosts: 100, maxMonthlyAiGenerations: 100, maxStorageBytes: 10737418240, autopilotLevel: 'advanced', analyticsLevel: 'advanced', businessBrainLevel: 'advanced', aiRecommendations: true, contentRepurposing: true, clientManagement: false, whiteLabel: false, prioritySupport: false };
const billing = { plan: 'PRO', subscribedPlan: 'PRO', status: 'ACTIVE', entitlements, currency: 'USD', billingInterval: 'MONTHLY', cancelAtPeriodEnd: false, currentPeriodEnd: iso(400), showProActivation: false, usage: { aiGenerations: { used: 12, limit: 100 }, posts: { used: 8, limit: 100 }, storage: { used: 1, limit: 10 }, socialAccounts: { used: 1, limit: 3 }, clients: { used: 0, limit: 0 }, periodStart: iso(-200), periodEnd: iso(500) } };
const stats = { needsApprovalCount: 2, scheduledCount: 1, publishedCount: 8, failedCount: 0, mediaCount: 4, pendingPreview: [review, queued], nextScheduled: scheduled };
const bootstrap = { engine: { state: 'ACTIVE', approvalMode: 'MANUAL' }, stats, accounts: { socialAccounts: [account], googleDrive: null }, billing };
const assets = [
  { id: 'a0', filename: 'noir-collection.jpg', mimeType: 'image/jpeg', blobUrl: m('noir'), status: 'PROCESSING', processingStage: 'GENERATING_CAPTION', createdAt: iso(-0.01), linkedPostId: null, processingIntent: 'SINGLE', processingAttempts: 1 },
  { id: 'a1', filename: 'amber-oak.jpg', mimeType: 'image/jpeg', blobUrl: m('amber'), status: 'READY', createdAt: iso(-1), linkedPostId: 'p1', processingIntent: 'SINGLE', processingAttempts: 1 },
  { id: 'a2', filename: 'sage-sea-salt.jpg', mimeType: 'image/jpeg', blobUrl: m('sage'), status: 'READY', createdAt: iso(-2), linkedPostId: 'p2', processingIntent: 'SINGLE', processingAttempts: 1 },
  { id: 'a3', filename: 'gift-set.jpg', mimeType: 'image/jpeg', blobUrl: m('pair'), status: 'SCHEDULED', createdAt: iso(-20), linkedPostId: 'p3', processingIntent: 'SINGLE', processingAttempts: 1 },
];
const creatorInfo = { directPostEnabled: true, contentAudited: true, creator: { creatorNickname: 'Lumen & Co.', creatorUsername: 'lumenandco', creatorAvatarUrl: null, privacyLevelOptions: ['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'], commentDisabled: false, duetDisabled: false, stitchDisabled: false, maxVideoPostDurationSec: 600, canPost: true, cannotPostReason: null } };

function api(p, search) {
  if (p.endsWith('/auth/me')) return { ...user, onboardingCompleted: true, emailVerified: true };
  if (p.endsWith('/dashboard/bootstrap')) return bootstrap;
  if (p.endsWith('/billing')) return billing;
  if (p.endsWith('/portfolio')) return { clients: [] };
  if (p.endsWith('/engine/activity')) return [];
  if (p.endsWith('/engine/calendar-insights')) return { windowDays: 30, totalScheduled: 0, categoryCounts: {}, pillarCounts: {}, uncoveredPillars: [], backToBackRepeats: [] };
  if (p.endsWith('/posts/performance-summary')) return { hasData: false };
  if (p.endsWith('/posts/stats')) return stats;
  if (p.endsWith('/posts')) { const s = new URLSearchParams(search).get('status'); return s === 'NEEDS_APPROVAL' ? [review, queued] : s === 'SCHEDULED' ? [scheduled] : s ? [] : [review, queued, scheduled]; }
  if (p.endsWith('/media/assets')) return assets;
  if (p.endsWith('/media/folders')) return [];
  if (p.endsWith('/oauth/accounts')) return { socialAccounts: [account], googleDrive: null };
  if (p.endsWith('/creator-info')) return creatorInfo;
  if (p.includes('/notifications')) return { notifications: [], unreadCount: 0 };
  return {};
}

const SHOTS = [
  { name: 'home', route: '/dashboard', focus: 'role=link[name="Review posts"]' },
  { name: 'create', route: '/dashboard/media', scrollTo: 'text=Your media', focus: 'text=Oyinca is preparing' },
  { name: 'review', route: '/dashboard/approval-queue', scrollTo: 'text=Planned for', focus: 'text=Posting to TikTok as' },
  { name: 'approve', route: '/dashboard/approval-queue', scrollTo: 'role=button[name=/Approve/]', align: 'end', focus: 'role=button[name=/Approve/]' },
  { name: 'accounts', route: '/dashboard/integrations', focus: 'text=@lumenandco' },
];

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 693 }, deviceScaleFactor: 1080 / 390, reducedMotion: 'reduce' });
  await ctx.addInitScript((u) => { localStorage.setItem('amai_user', JSON.stringify(u)); localStorage.setItem('marketing_os_theme', 'light'); localStorage.setItem('oyinca_onboarding_tour_done', '1'); }, user);
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === 'media.demo.invalid') return route.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync(path.join(MEDIA, path.basename(u.pathname))) });
    if (u.pathname === '/_next/image') { const src = new URL(u.searchParams.get('url'), BASE); return route.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync(path.join(MEDIA, path.basename(src.pathname))) }); }
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: u.pathname.endsWith('/events') ? 'text/event-stream' : 'application/json', body: u.pathname.endsWith('/events') ? 'data: {"type":"CONNECTED"}\n\n' : JSON.stringify(api(u.pathname, u.search)) });
    if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return route.abort();
    return route.continue();
  });
  const focus = {};
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  for (const s of SHOTS) {
    await page.goto(BASE + s.route, { waitUntil: 'networkidle', timeout: 120000 });
    await page.locator('h1').first().waitFor({ timeout: 60000 });
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important} *{caret-color:transparent!important}' });
    if (s.scrollTo) {
      const el = page.locator(s.scrollTo).first();
      await el.waitFor({ timeout: 30000 });
      await el.evaluate((n, a) => n.scrollIntoView({ block: a === 'end' ? 'end' : 'start' }), s.align || 'start');
      await page.evaluate((a) => window.scrollBy(0, a === 'end' ? 120 : -84), s.align || 'start');
    }
    if (s.name === 'approve') {
      // the creator chooses who can see the post (TikTok requires an explicit choice)
      await page.locator('select').first().selectOption('PUBLIC_TO_EVERYONE');
      await page.locator('role=button[name=/Approve/]').first().evaluate((n) => n.scrollIntoView({ block: 'end' }));
      await page.evaluate(() => window.scrollBy(0, 120));
    }
    await page.waitForTimeout(1200);
    const h1 = await page.locator('h1').first().textContent();
    if (/something went wrong/i.test(h1 || '')) throw new Error('error screen on ' + s.name);
    await page.screenshot({ path: path.join(OUT, `${s.name}.png`) });
    if (s.focus) {
      const b = await page.locator(s.focus).first().boundingBox();
      const k = 1080 / 390;
      if (b) focus[s.name] = { x: Math.round(b.x * k), y: Math.round(b.y * k), w: Math.round(b.width * k), h: Math.round(b.height * k) };
    }
    console.log(s.name, '·', h1);
  }
  fs.writeFileSync(path.join(OUT, 'focus.json'), JSON.stringify(focus, null, 1));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
