/**
 * First-run setup: which step a user resumes at, and how the one setup
 * question is stored. Pure functions, so the rules are unit-tested
 * (tests/setup-flow.test.cjs) and the page stays a thin view.
 *
 * Progress is not a separate record: every step is derived from real state
 * on the server (Business Brain description, a CONNECTED TikTok account,
 * media in the library, User.onboardingCompleted). A refresh, another
 * device or a return from TikTok's consent screen therefore resumes at the
 * right step. Only "connect later" is a browser-local choice, and losing it
 * just shows the (skippable) connect step again.
 */

export const SETUP_CATEGORIES = ['Fashion', 'Food', 'Beauty', 'Tech', 'Fitness', 'Small business', 'Something else'] as const;
export type SetupCategory = (typeof SETUP_CATEGORIES)[number];
export const OTHER_CATEGORY: SetupCategory = 'Something else';

export type SetupStep = 'hello' | 'about' | 'connect' | 'upload' | 'done';

export interface SetupFacts {
  completed: boolean;
  describedBusiness: boolean;
  tiktokConnected: boolean;
  connectSkipped: boolean;
  hasMedia: boolean;
}

/** Where to (re)start. 'finished' = setup already done: go to the dashboard. */
export function firstSetupStep(facts: SetupFacts): SetupStep | 'finished' {
  if (facts.completed) return 'finished';
  if (!facts.describedBusiness) return facts.tiktokConnected || facts.hasMedia ? 'about' : 'hello';
  if (!facts.tiktokConnected && !facts.connectSkipped) return 'connect';
  return 'upload';
}

/** The three counted steps; 'hello' and 'done' sit outside the count. */
export const COUNTED_STEPS: SetupStep[] = ['about', 'connect', 'upload'];
export function stepNumber(step: SetupStep): number | null {
  const i = COUNTED_STEPS.indexOf(step);
  return i === -1 ? null : i + 1;
}

/** Stored as the Business Brain description, which every caption prompt already reads. */
export function composeDescription(category: SetupCategory, detail: string): string {
  const text = detail.trim().replace(/\s+/g, ' ');
  if (category === OTHER_CATEGORY) return text;
  return text ? `${category}: ${text}` : category;
}

/** Reverse of composeDescription, so a returning user sees their answer, not an empty form. */
export function parseDescription(description: string | null | undefined): { category: SetupCategory | null; detail: string } {
  const text = (description || '').trim();
  if (!text) return { category: null, detail: '' };
  for (const category of SETUP_CATEGORIES) {
    if (category === OTHER_CATEGORY) continue;
    if (text === category) return { category, detail: '' };
    if (text.startsWith(`${category}: `)) return { category, detail: text.slice(category.length + 2) };
  }
  return { category: OTHER_CATEGORY, detail: text };
}

/** "Something else" needs words; every other category can stand alone. */
export function canSaveAnswer(category: SetupCategory | null, detail: string): boolean {
  if (!category) return false;
  return category !== OTHER_CATEGORY || detail.trim().length >= 3;
}

export const CONNECT_SKIPPED_KEY = 'oyinca_setup_connect_later';
/** Set before leaving for TikTok's consent screen; the Accounts page sends the user back to setup when it sees it. */
export const SETUP_RETURN_KEY = 'oyinca_setup_return';

/* ---------- Dashboard first run ---------- */

export interface FirstRunFacts {
  tiktokConnected: boolean;
  hasMedia: boolean;
  /** At least one post has left the Approval Queue (scheduled or published). */
  hasApproved: boolean;
  pendingCount: number;
  /** The business description is saved; undefined while unknown (the step stays hidden until known). */
  describedBusiness?: boolean;
}

export interface ChecklistItem { key: 'describe' | 'connect' | 'upload' | 'review'; label: string; href: string; done: boolean }

export function firstRunChecklist(f: FirstRunFacts): ChecklistItem[] {
  const describe: ChecklistItem[] = f.describedBusiness === undefined ? []
    // The guided page opens at its one question when the business isn't described yet.
    : [{ key: 'describe', label: 'Tell Oyinca about your business', href: '/welcome', done: f.describedBusiness }];
  return [
    ...describe,
    { key: 'connect', label: 'Connect TikTok', href: '/dashboard/integrations', done: f.tiktokConnected },
    { key: 'upload', label: 'Upload your first video or photo', href: '/dashboard/media', done: f.hasMedia },
    { key: 'review', label: 'Review and approve your first draft', href: '/dashboard/approval-queue', done: f.hasApproved },
  ];
}

/** Kayo's line for the first unfinished item; null when everything is done. */
export function firstRunLine(f: FirstRunFacts): string | null {
  const next = firstRunChecklist(f).find((item) => !item.done);
  if (!next) return null;
  if (next.key === 'describe') return 'Tell me what your business does, so your captions sound like you.';
  if (next.key === 'connect') return f.hasMedia
    ? 'Connect TikTok next, so the posts you approve have somewhere to go.'
    : 'Start by connecting TikTok, or upload first and connect before you approve.';
  if (next.key === 'upload') return "Upload a video or photo and I'll write the caption and hashtags.";
  return f.pendingCount > 0
    ? 'Your draft is ready. Check the caption, then approve it.'
    : "Your upload is being prepared. The draft will appear in the Approval queue.";
}

export interface AccountHealth { platform: string; status: string; health?: string; daysUntilExpiry?: number | null; handle?: string }

/**
 * A TikTok connection that needs the user, from the server's own health
 * check (connection-health.ts), never from status alone: a row can be
 * CONNECTED while its refresh token has run out.
 */
export function connectionAttention(accounts: AccountHealth[]): { tone: 'error' | 'warning'; line: string } | null {
  const tiktok = accounts.filter((a) => a.platform === 'TIKTOK');
  if (tiktok.some((a) => a.status !== 'CONNECTED' || a.health === 'REAUTH_REQUIRED')) {
    return { tone: 'error', line: "Your TikTok connection needs attention. Reconnect it so your posts can go out." };
  }
  const soon = tiktok.find((a) => a.health === 'EXPIRING_SOON');
  if (soon) {
    const days = soon.daysUntilExpiry;
    return {
      tone: 'warning',
      line: typeof days === 'number' && days > 0
        ? `Your TikTok connection needs renewing in ${days} ${days === 1 ? 'day' : 'days'}. Reconnect now so nothing fails.`
        : 'Your TikTok connection needs renewing soon. Reconnect now so nothing fails.',
    };
  }
  return null;
}

/**
 * Whether one connected account needs the user to reconnect it now or soon.
 * Used by the Accounts page so its Reconnect button is visible (not tucked in
 * a menu) whenever Kayo or a warning tells the user to reconnect.
 */
export function accountNeedsReconnect(account: { needsReauth?: boolean; status?: string; health?: string } | null | undefined): boolean {
  if (!account) return false;
  return !!account.needsReauth
    || account.status === 'EXPIRED'
    || account.health === 'REAUTH_REQUIRED'
    || account.health === 'EXPIRING_SOON';
}
