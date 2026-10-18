import { GOOGLE_DRIVE_ENABLED } from '@/lib/featureFlags';
/**
 * Shared by the FAQ section and the page's FAQPage structured data, so the
 * answers search engines read are exactly the answers visitors see.
 * Each answer leads with the direct answer in plain language.
 */
export const FAQ_ITEMS: { q: string; a: string }[] = [
  {
    q: "What does Oyinca do?",
    a: "Oyinca is an AI social media manager for TikTok. You upload a video or photo, and Oyinca writes the caption, picks hashtags, suggests a posting time and posts it to TikTok after you approve it.",
  },
  {
    q: "Which platforms does Oyinca support?",
    a: "TikTok. Oyinca connects to your TikTok account through TikTok's own permission screen and posts with the privacy and interaction settings you choose.",
  },
  {
    q: "Do I approve posts before they go live?",
    a: "Yes. Every post waits in your approval queue until you approve it. You can edit the caption, choose who can view it and turn comments, duets and stitches on or off first.",
  },
  {
    q: "Can Oyinca post without asking me?",
    a: "Not on TikTok. TikTok requires you to OK every post, so even with Autopilot each TikTok post waits for one tap from you before it goes out at the planned time. Autopilot is on paid plans and off by default.",
  },
  {
    q: "How does Oyinca learn my brand?",
    a: "From your content and your edits. When you shorten captions, remove emojis or soften promotional wording a few times, Oyinca starts writing that way. You can also set words it should never use.",
  },
  {
    q: "What files can I upload?",
    a: GOOGLE_DRIVE_ENABLED
      ? "Photos in JPEG, PNG, WebP or GIF, and videos in MP4, MOV or WebM up to 64 MB. You can also connect a Google Drive folder so new files are picked up automatically."
      : "Photos in JPEG, PNG, WebP or GIF, and videos in MP4, MOV or WebM up to 64 MB, uploaded from your phone or computer.",
  },
  {
    q: "Can I cancel?",
    a: "Yes, at any time from Settings, under Billing. The Free plan has no time limit.",
  },
  {
    q: "Is my content private?",
    a: "Yes. Your media and your TikTok connection are kept in your own workspace, and connection tokens are encrypted. You can disconnect TikTok at any time from Accounts.",
  },
];
