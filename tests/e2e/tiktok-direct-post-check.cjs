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
        const approve = page.getByRole('button', { name: 'Approve', exact: true });
        const chip = (name) => panel.locator('label.tt-chip', { hasText: name });
        const radio = (name) => panel.getByRole('radio', { name });
        // One-tap privacy chips; no default, posting blocked until the creator chooses.
        await expect(panel.getByRole('radiogroup', { name: 'Who can view this photo' })).toBeVisible();
        for (const n of ['Everyone', 'Followers', 'Only me']) await expect(radio(n)).not.toBeChecked();
        await expect(approve).toBeDisabled();
        // No previous choices yet: no "Same as last time".
        await expect(panel.getByRole('button', { name: /Same as last time/ })).toHaveCount(0);
        // Photos expose Comment only; interactions start unchecked.
        await expect(panel.getByLabel('Comment')).not.toBeChecked();
        await expect(panel.getByLabel('Duet')).toHaveCount(0);
        await chip('Only me').click();
        await expect(radio('Only me')).toBeChecked();
        await expect(approve).toBeEnabled();

        // Disclosure on → must pick Your brand / Branded content.
        await panel.getByRole('switch', { name: /Disclose/ }).check();
        await expect(approve).toBeDisabled();
        await expect(panel).toContainText('You need to indicate if your content promotes yourself, a third party, or both.');
        await expect(panel.getByLabel(/Branded content/)).toBeDisabled();
        await expect(panel).toContainText('Branded content visibility cannot be set to private.');
        await chip('Your brand').click();
        await expect(panel).toContainText('Promotional content');
        await expect(approve).toBeEnabled();
        // Branded content requires a non-private audience and changes the label.
        await chip('Everyone').click();
        await chip('Branded content').click();
        await expect(panel).toContainText('Paid partnership');
        await expect(panel).toContainText("TikTok's Branded Content Policy and Music Usage Confirmation");
        await expect(radio('Only me')).toBeDisabled();

        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
        await page.screenshot({ path: `tests/e2e/tiktok-panel-${theme}-${width}.png`, fullPage: true });

        await approve.click();
        await expect.poll(() => approveBody).not.toBeNull();
        const s = approveBody.tiktokSettings;
        if (!s || s.privacyLevel !== 'PUBLIC_TO_EVERYONE' || s.brandedContent !== true || s.yourBrand !== true || s.allowComment !== false || s.consentAcknowledged !== true) {
          throw new Error(`Unexpected approve body: ${JSON.stringify(approveBody)}`);
        }
        // The approved choices are kept for "Same as last time" (privacy + interactions only).
        // written once the approve response returns
        await expect.poll(() => page.evaluate(() => localStorage.getItem('oy:tiktok-last:acc-1'))).not.toBeNull();
        const stored = await page.evaluate(() => localStorage.getItem('oy:tiktok-last:acc-1'));
        if (!stored || JSON.parse(stored).privacyLevel !== 'PUBLIC_TO_EVERYONE') throw new Error(`Last choices not stored: ${stored}`);
        if (errors.length) throw new Error(`Page errors: ${errors.join(' | ')}`);
        await context.close();
      }
    }

    // "Same as last time" and Approve all, at phone and desktop width.
    for (const [width, height] of [[1440, 1000], [360, 800]]) {
      const posts = [
        post,
        { ...post, id: 'tt-post-2', caption: 'Behind the scenes' },
        { ...post, id: 'tt-post-3', caption: 'Tuesday special' },
      ];
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      await context.addInitScript(() => {
        localStorage.setItem('amai_user', JSON.stringify({ id: 'qa', email: 'qa@example.com', name: 'QA', brandId: 'qa-brand', expiresAt: '2099-01-01T00:00:00.000Z' }));
        localStorage.setItem('oy:tiktok-last:acc-1', JSON.stringify({ privacyLevel: 'FOLLOWER_OF_CREATOR', allowComment: true, allowDuet: false, allowStitch: false }));
      });
      const bodies = {};
      await context.route('**/api/**', (route) => {
        const req = route.request();
        const u = new URL(req.url());
        let data = {};
        const m = u.pathname.match(/\/posts\/([^/]+)\/approve$/);
        if (u.pathname.endsWith('/auth/me')) data = { onboardingCompleted: true };
        else if (u.pathname.endsWith('/dashboard/bootstrap')) data = bootstrap;
        else if (u.pathname.endsWith('/billing')) data = billing;
        else if (u.pathname.endsWith('/portfolio')) data = { clients: [] };
        else if (u.pathname.endsWith('/engine/activity')) data = [];
        else if (u.pathname.endsWith('/oauth/accounts')) data = { socialAccounts: [{ id: 'acc-1', platform: 'TIKTOK', handle: 'oyinca_qa', status: 'CONNECTED' }] };
        else if (u.pathname.endsWith('/oauth/tiktok/acc-1/creator-info')) data = creatorInfo;
        else if (m) { bodies[m[1]] = JSON.parse(req.postData() || '{}'); data = { status: 'SCHEDULED' }; }
        else if (u.pathname.endsWith('/posts')) data = u.searchParams.get('status') === 'NEEDS_APPROVAL' ? posts : [];
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('http://localhost:3000/dashboard/approval-queue', { timeout: 120000 });

      // Single post: nothing pre-selected, then one tap re-applies the last choices.
      const first = page.getByRole('region', { name: 'TikTok post settings' }).first();
      await expect(first).toBeVisible({ timeout: 30000 });
      await expect(first.getByRole('radio', { name: 'Followers' })).not.toBeChecked();
      const same = first.getByRole('button', { name: /Same as last time/ });
      await expect(same).toContainText('Followers, Comment');
      await same.click();
      await expect(first.getByRole('radio', { name: 'Followers' })).toBeChecked();
      await expect(first.getByLabel('Comment')).toBeChecked();

      // Approve all: select, one set of choices in a dialog previewing every post.
      await page.getByRole('button', { name: 'Select all to approve' }).click();
      const bar = page.getByRole('region', { name: 'Approve selected posts' });
      await expect(bar).toContainText('3 selected');
      await page.getByLabel(/Select post: Tuesday special/).uncheck();
      await expect(bar).toContainText('2 selected');
      await bar.getByRole('button', { name: 'Approve 2' }).click();
      const dialog = page.getByRole('dialog', { name: 'Approve 2 posts' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('list', { name: '2 posts' }).getByRole('listitem')).toHaveCount(2);
      await expect(dialog).toContainText('Oyinca QA');
      const confirm = dialog.getByRole('button', { name: 'Approve all 2' });
      await expect(dialog.getByRole('radio', { name: 'Everyone' })).not.toBeChecked();
      await expect(confirm).toBeDisabled();
      await expect(dialog).toContainText('Choose who can view these posts on TikTok.');
      await dialog.locator('label.tt-chip', { hasText: 'Everyone' }).click();
      await expect(confirm).toBeEnabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      await page.screenshot({ path: `tests/e2e/tiktok-batch-${width}.png` });
      await confirm.click();
      await expect.poll(() => Object.keys(bodies).sort().join(',')).toBe('tt-post,tt-post-2');
      for (const id of ['tt-post', 'tt-post-2']) {
        const s = bodies[id].tiktokSettings;
        if (!s || s.privacyLevel !== 'PUBLIC_TO_EVERYONE' || s.allowComment !== false || s.commercialContent !== false || s.consentAcknowledged !== true) {
          throw new Error(`Unexpected batch body for ${id}: ${JSON.stringify(bodies[id])}`);
        }
      }
      // Approved cards leave; the unselected one stays.
      await expect(page.getByText('Tuesday special')).toBeVisible();
      await expect(page.getByText('Behind the scenes')).toHaveCount(0);
      await expect(page.getByRole('status').filter({ hasText: '2 posts approved' })).toBeVisible();
      if (errors.length) throw new Error(`Page errors: ${errors.join(' | ')}`);
      await context.close();
    }
    console.log('PASS TikTok Direct Post: one-tap chips with no default privacy, interaction defaults, disclosure rules, branded/private guard, declarations, approve payload, Same as last time, Approve all, 360/1440 light/dark');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
