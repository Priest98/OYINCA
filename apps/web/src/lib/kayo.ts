/** Shared bits for Help with Kayo (components/kayo/KayoHelp.tsx). */

export const KAYO_OPEN_EVENT = 'oyinca:kayo-open';

export interface KayoOpenDetail {
  /** Prefilled in the message box; the user still sends it. */
  question?: string;
  /** A post the question is about, so Kayo reads its real status. */
  postId?: string;
  from?: string;
}

/** Open the help panel from anywhere in the dashboard. */
export function openKayo(detail: KayoOpenDetail = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<KayoOpenDetail>(KAYO_OPEN_EVENT, { detail }));
}

const BY_PAGE: [string, string[]][] = [
  ['/dashboard/integrations', ['Why does TikTok need reconnecting?', 'What can Oyinca do with my TikTok?']],
  ['/dashboard/media', ['Why is my upload stuck?', 'What files can I upload?']],
  ['/dashboard/approval-queue', ['What happens when I approve a post?', 'Why can’t I approve this post?']],
  ['/dashboard/scheduled', ['When will my post go out?', 'Where do I see it on TikTok?']],
  ['/dashboard/published', ['Why didn’t my post publish?', 'Where is my post on TikTok?']],
  ['/dashboard/calendar', ['How do I move a post?', 'Why didn’t my post publish?']],
  ['/dashboard/engine', ['What’s the difference between Assistant mode and Autopilot?', 'How do I change my posting schedule?']],
  ['/dashboard/settings', ['How do I make captions sound like me?', 'What’s included in my plan?']],
  ['/dashboard/analytics', ['Why are my views not showing yet?', 'Which posts did best?']],
];

const DEFAULT = ['How do I make my first post?', 'Why didn’t my post publish?', 'What’s included in my plan?'];

export function suggestionsFor(pathname: string | null | undefined): string[] {
  const hit = BY_PAGE.find(([prefix]) => pathname === prefix || pathname?.startsWith(`${prefix}/`) || pathname?.startsWith(`${prefix}?`));
  return hit ? hit[1] : DEFAULT;
}
