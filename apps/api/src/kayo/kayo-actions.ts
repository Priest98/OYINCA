/**
 * The only buttons Kayo can put under a reply. The model may suggest ids;
 * the server keeps only ids on this list that make sense for the user's real
 * state, so a reply can never invent a destination or an action. Every
 * action is navigation or a support request; nothing here changes data.
 * Changes to data are a separate thing: confirmed proposals (kayo-proposals.ts).
 */

import type { KayoSnapshot } from './kayo-prompt';

export interface KayoAction { id: KayoActionId; label: string; href?: string }

export const KAYO_ACTIONS = {
  connect_tiktok: { label: 'Connect TikTok', href: '/dashboard/integrations' },
  reconnect_tiktok: { label: 'Reconnect TikTok', href: '/dashboard/integrations' },
  open_accounts: { label: 'Open Accounts', href: '/dashboard/integrations' },
  open_create: { label: 'Upload a video or photo', href: '/dashboard/media' },
  open_approval_queue: { label: 'Open Approval queue', href: '/dashboard/approval-queue' },
  open_failed_posts: { label: 'See posts that didn’t publish', href: '/dashboard/published' },
  open_scheduled: { label: 'Open Scheduled', href: '/dashboard/scheduled' },
  open_calendar: { label: 'Open Calendar', href: '/dashboard/calendar' },
  open_autopilot: { label: 'Open Autopilot', href: '/dashboard/engine' },
  open_billing: { label: 'Open Billing', href: '/dashboard/settings?tab=billing' },
  open_brain: { label: 'Open Business Brain', href: '/dashboard/settings?tab=brain' },
  reset_password: { label: 'Reset your password', href: '/forgot-password' },
  contact_support: { label: 'Contact support' },
} as const;

export type KayoActionId = keyof typeof KAYO_ACTIONS;

export function isKayoActionId(id: unknown): id is KayoActionId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(KAYO_ACTIONS, id);
}

/** Drop unknown ids, ids that don't fit the user's state, and duplicates; at most two. */
export function filterActions(ids: unknown[], snap: KayoSnapshot): KayoActionId[] {
  const tiktok = snap.tiktok;
  const needsReconnect = tiktok.accounts.some((a) => a.needsReconnect);
  const out: KayoActionId[] = [];
  for (const id of ids) {
    if (!isKayoActionId(id) || out.includes(id)) continue;
    if (id === 'connect_tiktok' && tiktok.connected) continue;
    if (id === 'reconnect_tiktok' && !needsReconnect) continue;
    if (id === 'open_failed_posts' && snap.failedPosts.length === 0) continue;
    if (id === 'open_approval_queue' && snap.counts.awaitingApproval === 0) continue;
    out.push(id);
    if (out.length === 2) break;
  }
  return out;
}

export function toActions(ids: KayoActionId[]): KayoAction[] {
  return ids.map((id) => ({ id, ...KAYO_ACTIONS[id] }));
}
