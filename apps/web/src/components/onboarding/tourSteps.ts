import { GOOGLE_DRIVE_ENABLED } from '@/lib/featureFlags';
export interface TourStep {
  step: number;
  route: string | null;
  target: string | null;
  title: string;
  body: string;
}

/**
 * The 7-step guided product tour. `route` is auto-navigated to when a step
 * becomes active; `target` is a `data-tour="..."` attribute the spotlight
 * looks for in the DOM (nav links in dashboard/layout.tsx, or specific
 * page sections). Step 7 has neither — it's the completion screen.
 */
export const TOUR_STEPS: TourStep[] = [
  {
    step: 1,
    route: '/dashboard/integrations',
    target: 'nav-integrations',
    title: 'Connect TikTok',
    body: 'Connect TikTok so Oyinca can send the posts you approve.',
  },
  {
    step: 2,
    route: '/dashboard/media',
    target: 'nav-media',
    title: 'Add your media',
    body: GOOGLE_DRIVE_ENABLED
      ? 'Upload videos and photos, or connect Google Drive.'
      : 'Upload videos and photos from your phone or computer.',
  },
  {
    step: 3,
    route: '/dashboard/media',
    target: 'tour-upload-dropzone',
    title: 'Upload your first post',
    body: 'Drop a video or photo here. Oyinca writes the caption and hashtags.',
  },
  {
    step: 4,
    route: '/dashboard/engine',
    target: 'tour-engine-activity',
    title: 'Follow each step',
    body: 'Here you can see Oyinca look at your media, write the caption, pick a time and send the draft for review.',
  },
  {
    step: 5,
    route: '/dashboard/approval-queue',
    target: 'nav-approval-queue',
    title: 'Review your drafts',
    body: 'Edit the caption, hashtags, date or time, then approve.',
  },
  {
    step: 6,
    route: '/dashboard/engine',
    target: 'tour-engine-mode',
    title: 'Choose how much to review',
    body: 'In Assistant mode you approve every post. On Autopilot, Oyinca schedules and publishes for you, and TikTok posts still wait for your OK. Start with Assistant mode.',
  },
  {
    step: 7,
    route: null,
    target: null,
    title: 'You’re set',
    body: 'Upload a video or photo whenever you’re ready. Oyinca prepares the post for you to review.',
  },
];

export const TOTAL_STEPS = TOUR_STEPS.length;
