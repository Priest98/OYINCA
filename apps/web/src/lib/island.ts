/**
 * The mobile app's status island: a small pill at the top of /app that shows
 * what Oyinca is doing right now (uploading, writing a caption, posting to
 * TikTok) and how it ended (posted, ready for review, didn't publish).
 *
 * Anything can report an activity by dispatching a window event; only the
 * island in MobileShell listens, so on the website these calls do nothing.
 * The island also turns live engine events into activities by itself
 * (see activityFromEngineEvent).
 */
export type IslandKind = 'progress' | 'success' | 'error' | 'info';

export interface IslandActivity {
  /** One activity per id: a later report with the same id replaces it. */
  id: string;
  kind: IslandKind;
  /** Short, shown in the compact pill. */
  title: string;
  /** One more line, shown when the pill is expanded. */
  detail?: string;
  /** 0–100 for a determinate ring; omitted for an indeterminate spinner. */
  progress?: number;
  /** Where tapping the action goes. */
  href?: string;
  actionLabel?: string;
  /** How long it stays, in ms. Progress defaults to 3 minutes, others to 5 s. */
  ttl?: number;
}

export const ISLAND_EVENT = 'oyinca:island';

export function showIsland(activity: IslandActivity) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(ISLAND_EVENT, { detail: activity }));
}

export function clearIsland(id: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(ISLAND_EVENT, { detail: { id, clear: true } }));
}

/** Most urgent first: a failure beats work in progress beats a finished note. */
const RANK: Record<IslandKind, number> = { error: 3, progress: 2, success: 1, info: 1 };

/** Which of the live activities the pill shows: most urgent, then most recent. */
export function pickActivity<T extends IslandActivity & { at: number }>(list: T[]): T | null {
  return [...list].sort((a, b) => RANK[b.kind] - RANK[a.kind] || b.at - a.at)[0] ?? null;
}

/** The island's reading of a live engine event, or null when it isn't worth showing. */
export function activityFromEngineEvent(e: { type: string; postId?: string | null; mediaAssetId?: string | null; message?: string | null }): IslandActivity | null {
  const post = e.postId ? `publish:${e.postId}` : 'publish';
  const prep = e.mediaAssetId ? `prep:${e.mediaAssetId}` : 'prep';
  switch (e.type) {
    case 'PUBLISH_STARTED':
    case 'PUBLISH_UPLOADING':
      return { id: post, kind: 'progress', title: 'Posting to TikTok', detail: 'TikTok is processing it. This can take a minute.' };
    case 'PUBLISH_SUCCEEDED':
      return { id: post, kind: 'success', title: 'Posted to TikTok', detail: 'It’s live on your account.', href: '/app/calendar?view=published', actionLabel: 'See it' };
    case 'PUBLISH_FAILED':
      return { id: post, kind: 'error', title: 'A post didn’t publish', detail: e.message?.replace(/^TikTok publishing failed:\s*/i, '') || 'See why and retry.', href: '/app/calendar?view=failed', actionLabel: 'See why', ttl: 12000 };
    case 'ANALYSIS_STARTED':
      return { id: prep, kind: 'progress', title: 'Writing your caption', detail: 'Oyinca is looking at your video or photo.', ttl: 120000 };
    case 'CAPTION_GENERATED':
    case 'BEST_TIME_DETERMINED':
      return { id: prep, kind: 'progress', title: 'Preparing your post', detail: 'Caption written. Picking the best time.', ttl: 120000 };
    case 'APPROVAL_QUEUED':
      return { id: prep, kind: 'success', title: 'Ready for review', detail: 'Check it, then approve it.', href: e.postId ? `/app/review?id=${encodeURIComponent(e.postId)}` : '/app/queue', actionLabel: 'Review', ttl: 8000 };
    case 'AUTO_SCHEDULED':
      return { id: prep, kind: 'success', title: 'Scheduled by Autopilot', detail: 'It will post at the suggested time.', href: '/app/calendar', actionLabel: 'See it', ttl: 8000 };
    default:
      return null;
  }
}
