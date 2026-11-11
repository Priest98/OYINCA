/**
 * Kayo's mood, decided by real product events. Pure, so it can be tested.
 * The same five moods will drive a Rive character later; today they drive
 * small CSS moves on the existing image (styles/kayo.css).
 */
export type KayoMood = 'idle' | 'welcome' | 'working' | 'success' | 'concern';

/** How long a mood lasts before Kayo settles back to idle. `working` ends on its own event or this limit. */
export const MOOD_MS: Record<Exclude<KayoMood, 'idle'>, number> = { welcome: 1600, success: 1800, concern: 2200, working: 30000 };

/** The mood an engine event calls for, or null when it changes nothing. */
export function moodForEvent(type: string, current: KayoMood): KayoMood | null {
  switch (type) {
    case 'PUBLISH_SUCCEEDED':
    case 'POST_APPROVED':
      return 'success';
    case 'PUBLISH_FAILED':
      return 'concern';
    case 'MEDIA_UPLOADED':
    case 'ANALYSIS_STARTED':
      // a reaction in progress is not cut short by routine progress
      return current === 'success' || current === 'concern' ? null : 'working';
    case 'APPROVAL_QUEUED':
    case 'AUTO_SCHEDULED':
      return current === 'working' ? 'idle' : null;
    default:
      return null;
  }
}
