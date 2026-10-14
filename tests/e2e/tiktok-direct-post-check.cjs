// Browser check for the Approval Queue TikTok Direct Post panel.
// Run against `next start` on :3000 with the API mocked at the network layer.
const { chromium, expect } = require('@playwright/test');

const post = {
  id: 'tt-post', caption: 'Fresh drop is live', hashtags: ['#launch'], status: 'NEEDS_APPROVAL',
  scheduledAt: new Date(Date.now() + 3600e3).toISOString(),
  targets: [{ platform: 'TIKTOK', socialAccountId: 'acc-1' }],
  media: [{ order: 0, asset: { blobUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', mimeType: 'image/jpeg' } }],
};
const creatorInfo = {
  directPostEnabled: true, contentAudited: true,
  creator: {
    creatorNickname: 'Oyinca QA', creatorUsername: 'oyinca_qa', creatorAvatarUrl: null,
    privacyLevelOptions: ['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'],
    commentDisabled: false, duetDisabled: true, stitchDisabled: false,
    maxVideoPostDurationSec: 600, canPost: true, cannotPostReason: null,
  },
};

const entitlements = {
  tier: 'PRO', displayName: 'Pro', tagline: '', maxBrands: 1, maxSocialAccountsPerBrand: 3, maxTeamMembers: 1,
  maxMonthlyPosts: 100, maxMonthlyAiGenerations: 100, maxStorageBytes: 10737418240, autopilotLevel: 'advanced',
  analyticsLevel: 'advanced', businessBrainLevel: 'advanced', aiRecommendations: true, contentRepurposing: true,
  clientManagement: false, whiteLabel: false, prioritySupport: false,
};
const billing = { plan: 'PRO', subscribedPlan: 'PRO', status: 'ACTIVE', entitlements, usage: {} };
const bootstrap = {
  engine: { state: 'ACTIVE', approvalMode: 'MANUAL' },
  stats: { needsApprovalCount: 1, scheduledCount: 0, publishedCount: 0, failedCount: 0, mediaCount: 1, pendingPreview: [post] },
  accounts: { socialAccounts: [{ platform: 'TIKTOK', handle: '@oyinca_qa', status: 'CONNECTED' }], googleDrive: null },
  billing,
};

(async () => {
  const browser = await chromium.launch();
  try {
    for (const theme of ['light', 'dark']) {
      for (const [width, height] of [[1440, 1000], [360, 800]]) {
        const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
        await context.addInitScript((t) => {
          localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
          localStorage.setItem('marketing_os_theme', t);
        }, theme);
        let approveBody = null;
        await context.route('**/api/**', (route) => {
          const req = route.request();
          const u = new URL(req.url());
          let data = {};
          if (u.pathname.endsWith('/auth/me')) data = { onboardingCompleted: true };
          else if (u.pathname.endsWith('/dashboard/bootstrap')) data = bootstrap;
          else if (u.pathname.endsWith('/billing')) data = billing;
          else if (u.pathname.endsWith('/portfolio')) data = { clients: [] };
          else if (u.pathname.endsWith('/engine/activity')) data = [];
          else if (u.pathname.endsWith('/oauth/accounts')) data = { socialAccounts: [{ id: 'acc-1', platform: 'TIKTOK', handle: 'oyinca_qa', status: 'CONNECTED' }] };
          else if (u.pathname.endsWith('/oauth/tiktok/acc-1/creator-info')) data = creatorInfo;
          else if (u.pathname.endsWith('/posts/tt-post/approve')) { approveBody = JSON.parse(req.postData() || '{}'); data = { ...post, status: 'SCHEDULED' }; }
          else if (u.pathname.endsWith('/posts')) data = u.searchParams.get('status') === 'NEEDS_APPROVAL' ? [post] : [];
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto('http://localhost:3000/dashboard/approval-queue', { timeout: 120000 });

        const panel = page.getByRole('region', { name: 'TikTok post settings' });
        await expect(panel).toBeVisible({ timeout: 30000 });
        await expect(panel).toContainText('Oyinca QA');
        const approve = page.getByRole('button', { name: /Approve/ });
        const select = panel.getByLabel('Who can view this photo');
        // No default visibility; posting is blocked until the creator chooses.
        await expect(select).toHaveValue('');
        await expect(approve).toBeDisabled();
        // Photos expose Comment only; interactions start unchecked.
        await expect(panel.getByLabel('Comment')).not.toBeChecked();
        await expect(panel.getByLabel('Duet')).toHaveCount(0);
        await select.selectOption('SELF_ONLY');
        await expect(approve).toBeEnabled();

        // Disclosure on → must pick Your brand / Branded content.
        await panel.getByRole('switch').check();
        await expect(approve).toBeDisabled();
        await expect(panel).toContainText('You need to indicate if your content promotes yourself, a third party, or both.');
        await expect(panel.getByLabel(/Branded content/)).toBeDisabled();
        await expect(panel).toContainText('Branded content visibility cannot be set to private.');
        await panel.getByLabel(/Your brand/).check();
        await expect(panel).toContainText('Promotional content');
        await expect(approve).toBeEnabled();
        // Branded content requires a non-private audience and changes the label.
        await select.selectOption('PUBLIC_TO_EVERYONE');
        await panel.getByLabel(/Branded content/).check();
        await expect(panel).toContainText('Paid partnership');
        await expect(panel).toContainText("TikTok's Branded Content Policy and Music Usage Confirmation");
        expect(await select.locator('option[value="SELF_ONLY"]').isDisabled()).toBe(true);

        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
        await page.screenshot({ path: `tests/e2e/tiktok-panel-${theme}-${width}.png`, fullPage: true });

        await approve.click();
        await expect.poll(() => approveBody).not.toBeNull();
        const s = approveBody.tiktokSettings;
        if (!s || s.privacyLevel !== 'PUBLIC_TO_EVERYONE' || s.brandedContent !== true || s.yourBrand !== true || s.allowComment !== false || s.consentAcknowledged !== true) {
          throw new Error(`Unexpected approve body: ${JSON.stringify(approveBody)}`);
        }
        if (errors.length) throw new Error(`Page errors: ${errors.join(' | ')}`);
        await context.close();
      }
    }
    console.log('PASS TikTok Direct Post panel: no default privacy, interaction defaults, disclosure rules, branded/private guard, declarations, approve payload, 360/1440 light/dark');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
