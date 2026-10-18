// Captures the real Oyinca web app (local production build of the deployed code) at phone size,
// 390x844 @3x, with a clearly fictional demo workspace answered in the browser. Nothing is sent to
// any real account. Output: video-production/captures/app/mobile/*.png
const { chromium } = require('/home/claude/amai/node_modules/@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const OUT = path.join(__dirname, '../captures/app/mobile-d01');
const BASE = 'http://localhost:3000';
const CARD = fs.readFileSync('/tmp/claude-0/clip/card.png');
const CLIP = fs.readFileSync('/tmp/claude-0/clip/oyinca-test-post.mp4');
const now = Date.now(); const iso = (h) => new Date(now + h * 3600e3).toISOString();
const CAPTION = 'Stress less, post more.\n\nYou make the video. Oyinca runs your TikTok.\n\nSimplify your content operations with a smart, automated workflow.\n\nAvailable now at oyinca.com.';
const TAGS = ['#Oyinca', '#SmallBusiness', '#TikTokMarketing', '#ContentCreator', '#SocialMediaTools'];
const post = { id: 'd1', caption: CAPTION, hashtags: TAGS, status: 'NEEDS_APPROVAL', createdAt: iso(-0.1), scheduledAt: iso(27),
  targets: [{ platform: 'TIKTOK', socialAccountId: 'acc-demo' }], media: [{ order: 0, asset: { blobUrl: 'https://demo.invalid/card.png', mimeType: 'image/png' } }] };
const failed = { ...post, id: 'f1', caption: 'Weekend sale: 20% off everything in store, Saturday only.', status: 'FAILED', createdAt: iso(-3), targets: [{ platform: 'TIKTOK', socialAccountId: 'acc-demo', status: 'FAILED', publishingLogs: [{ errorMessage: 'A connected account needs to be reconnected.' }] }] };
const sched = { ...post, id: 's1', status: 'SCHEDULED', scheduledAt: iso(20) };
const account = { id: 'acc-demo', platform: 'TIKTOK', handle: '@oyinca.demo', accountName: '@oyinca.demo', status: 'CONNECTED', health: 'CONNECTED', needsReauth: false };
const entitlements = { tier: 'PRO', displayName: 'Pro', tagline: '', maxBrands: 1, maxSocialAccountsPerBrand: 3, maxTeamMembers: 1, maxMonthlyPosts: 100, maxMonthlyAiGenerations: 100, maxStorageBytes: 1e10, autopilotLevel: 'advanced', analyticsLevel: 'advanced', businessBrainLevel: 'advanced', aiRecommendations: true, contentRepurposing: true, clientManagement: false, whiteLabel: false, prioritySupport: false };
const billing = { plan: 'PRO', subscribedPlan: 'PRO', status: 'ACTIVE', entitlements, currency: 'USD', usage: { aiGenerations: { used: 12, limit: 100 }, posts: { used: 9, limit: 100 }, storage: { used: 0.4, limit: 10 }, socialAccounts: { used: 1, limit: 3 }, clients: { used: 0, limit: 0 } } };
const stats = { needsApprovalCount: 1, scheduledCount: 2, publishedCount: 9, failedCount: 1, mediaCount: 11, pendingPreview: [post] };
const creatorInfo = { directPostEnabled: true, contentAudited: false, creator: { creatorNickname: 'Oyinca Demo', creatorUsername: 'oyinca.demo', creatorAvatarUrl: null,
  privacyLevelOptions: ['FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'], commentDisabled: false, duetDisabled: true, stitchDisabled: true, maxVideoPostDurationSec: 600, canPost: true, cannotPostReason: null } };
let sse = [];
function api(u) {
  const p = u.pathname;
  if (p.endsWith('/auth/me')) return { id: 'demo', email: 'demo@oyinca.invalid', name: 'Oyinca Demo', onboardingCompleted: true, emailVerified: true };
  if (p.endsWith('/dashboard/bootstrap')) return { engine: { state: 'ACTIVE', approvalMode: 'MANUAL' }, stats, accounts: { socialAccounts: [account], googleDrive: null }, billing };
  if (p.endsWith('/billing')) return billing;
  if (p.endsWith('/portfolio')) return { clients: [] };
  if (p.endsWith('/engine/state')) return { state: 'ACTIVE', approvalMode: 'MANUAL' };
  if (p.endsWith('/engine/activity')) return [];
  if (p.endsWith('/engine/calendar-insights')) return { windowDays: 30, totalScheduled: 2, uncoveredPillars: [], backToBackRepeats: [] };
  if (p.endsWith('/posts/performance-summary')) return { hasData: false };
  if (p.endsWith('/posts/stats')) return stats;
  if (p.endsWith('/posts')) { const s = u.searchParams.get('status'); return s === 'NEEDS_APPROVAL' ? [post] : s === 'FAILED' ? [failed] : s === 'SCHEDULED' ? [sched] : s ? [] : [post]; }
  if (p.endsWith('/media/assets')) return [];
  if (p.endsWith('/media/folders')) return [];
  if (p.includes('/media/storage')) return { usedBytes: 4e8, limitBytes: 1e10 };
  if (p.endsWith('/oauth/accounts')) return { socialAccounts: [account], googleDrive: null };
  if (p.endsWith('/oauth/tiktok/acc-demo/creator-info')) return creatorInfo;
  return {};
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await ctx.addInitScript(() => {
    localStorage.setItem('amai_user', JSON.stringify({ id: 'demo', email: 'demo@oyinca.invalid', name: 'Oyinca Demo', brandId: 'demo-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
    localStorage.setItem('oyinca_onboarding_tour_done', '1'); localStorage.setItem('marketing_os_theme', 'light');
  });
  await ctx.route('https://demo.invalid/**', (r) => r.request().url().endsWith('.mp4')
    ? r.fulfill({ status: 200, contentType: 'video/mp4', body: CLIP }) : r.fulfill({ status: 200, contentType: 'image/png', body: CARD }));
  await ctx.route('**/api/**', (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith('/engine/events')) { const body = 'data: {"type":"CONNECTED"}\n\n' + sse.join(''); sse = []; return r.fulfill({ status: 200, contentType: 'text/event-stream', body }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(api(u)) });
  });
  const page = await ctx.newPage();
  const shot = async (name, full = false) => { await page.waitForTimeout(500); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); console.log(name); };
  // content layer (no fixed chrome, transparent so the film draws the wall) + chrome layer (island + tab bar only)
  const CHROME = '.oy-island-row, nav.fixed.bottom-0';
  const layers = async (name) => {
    await page.waitForTimeout(500);
    const a = await page.addStyleTag({ content: `${CHROME}, .oy-wall { visibility: hidden !important; } html, body, body > div, div.min-h-screen { background: transparent !important; }` });
    await page.screenshot({ path: `${OUT}/${name}-content.png`, fullPage: true, omitBackground: true });
    await a.evaluate((n) => n.remove());
    const c = await page.addStyleTag({ content: `body * { visibility: hidden !important; } ${CHROME.split(', ').map((x) => `${x}, ${x} *`).join(', ')} { visibility: visible !important; } html, body, body > div, div.min-h-screen { background: transparent !important; }` });
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: `${OUT}/${name}-chrome.png`, omitBackground: true });
    await c.evaluate((n) => n.remove());
    console.log(name, 'layers');
  };

  await page.goto(`${BASE}/dashboard/media`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.waitForTimeout(900);
  await layers('d01-create');
  await page.goto(`${BASE}/dashboard/approval-queue`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  await layers('d01-queue');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
