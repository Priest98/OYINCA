/**
 * Kayo's product knowledge: how Oyinca actually works, one section per
 * workflow. Written from the code and the subsystem CONTEXT.md files, not
 * from marketing copy. Facts that change per user or per deployment (plan
 * limits, connection health, TikTok capabilities, a post's real error) are
 * NOT written here: KayoContextService reads them live and passes them in
 * the status snapshot, so this file cannot drift on them.
 *
 * Keep each section short and true. When a workflow changes, change its
 * section in the same commit (tests/kayo.test.cjs checks that the screens
 * and limits named here still exist).
 */

export interface KnowledgeSection {
  id: string;
  title: string;
  /** Lower-case words that route a question to this section. */
  keywords: string[];
  body: string;
}

export const KAYO_KNOWLEDGE: KnowledgeSection[] = [
  {
    id: 'overview',
    title: 'What Oyinca does',
    keywords: [],
    body: `Oyinca is an AI social media manager for TikTok. The user uploads a video or photo; Oyinca looks at it, writes a caption and hashtags, suggests a posting time and puts a draft on the Review page. The user reviews and approves it; then it is scheduled and sent to TikTok. Nothing goes to TikTok without the user's approval.
Menu pages: Home, Upload, Review, Calendar, Results, Settings. Review holds the drafts waiting for approval. Calendar has tabs Week and List (scheduled posts). Results has tabs Posts, Activity and What works. Settings has tabs General, TikTok, Autopilot and Oyinca Brain; General holds Your business, Plan, Profile and Help. Oyinca Brain shows what Oyinca knows about the brand in four groups (Brand, Audience, Content, Performance); learned items can be removed there.`,
  },
  {
    id: 'account',
    title: 'Sign-up, sign-in and passwords',
    keywords: ['sign in', 'signin', 'login', 'log in', 'password', 'verify', 'verification', 'email', 'locked', 'reset', 'sign up', 'signup', 'account', 'delete account'],
    body: `Sign-up is with email and password or with TikTok. Email sign-ups must click the verification link before they can sign in; the verification page can resend it (there is a short wait between resends). Forgot password: the sign-in page has "Forgot password?", which emails a reset link; links expire and work once. Signing in with TikTok proves identity only; it does not let Oyinca post. Posting needs the separate Connect TikTok step in Settings, TikTok tab.
Deleting the account and downloading data are in Settings > Profile. A paid plan must be cancelled first.`,
  },
  {
    id: 'connect',
    title: 'Connecting TikTok',
    keywords: ['connect', 'connection', 'reconnect', 'tiktok', 'disconnect', 'permission', 'expired', 'token', 'accounts', 'authorize', 'authorise', 'login with tiktok'],
    body: `Connect TikTok from Settings, TikTok tab ("Connect TikTok"). TikTok opens, the user allows access, and TikTok sends them back to Oyinca. If they deny access or close TikTok, nothing is connected and they can try again.
Oyinca renews short-lived TikTok access on its own. A connection only needs the user when the status snapshot says it needs reconnecting (or is expiring soon); then they use "Reconnect" in Settings, TikTok tab. Reconnecting does not delete posts or settings. Disconnecting stops publishing to that account; drafts stay.
A connection started in one browser must be finished in the same browser.`,
  },
  {
    id: 'upload',
    title: 'Uploading media',
    keywords: ['upload', 'file', 'video', 'photo', 'image', 'size', 'large', 'format', 'mp4', 'mov', 'storage', 'carousel', 'stuck', 'processing', 'create'],
    body: `Upload on the Upload page (drag and drop or "Choose files"). Photos: JPEG, PNG, WebP, GIF. Videos: MP4, MOV, WebM up to 1 GB. For videos over 64 MB, Oyinca first makes a small low-quality copy just for the AI to watch (a few minutes for a big file), then writes the caption from it; if that copy cannot be made, the caption comes from the file name and your brand details. Storage space depends on the plan (see the status snapshot); deleting media frees space.
After upload Oyinca analyses the file, writes the caption and hashtags and picks a time. The Upload page shows each step as it happens. If caption writing fails, the file is kept and Oyinca retries on its own; the user can also press "Retry caption" without uploading again.
A carousel combines 2 to 5 photos into one post. TikTok does not allow mixing photos and videos in one post, or more than one video per post.`,
  },
  {
    id: 'review',
    title: 'Reviewing and approving drafts',
    keywords: ['approve', 'approval', 'draft', 'review', 'caption', 'hashtag', 'edit', 'reject', 'queue', 'privacy', 'who can view', 'comment', 'duet', 'stitch', 'branded', 'disclosure'],
    body: `Drafts wait on the Review page. Each draft has "Approve", which schedules it at the suggested time, and "Reject", which removes it. To change it first, press "Edit": change the caption, hashtags, date or time, then press "Schedule" to post at that time or "Share" to send it to TikTok straight away; "Save changes" keeps the edit without approving. For TikTok the user also chooses who can view the post and which interactions to allow (TikTok decides which options exist for their account), and declares promotional content if it applies.
Before a post leaves the queue, Oyinca checks it has a caption, media and a working TikTok connection; if not, it explains what is missing and the post stays in the queue.`,
  },
  {
    id: 'publish',
    title: 'Scheduling and publishing to TikTok',
    keywords: ['publish', 'posted', 'post', 'schedule', 'scheduled', 'live', 'move', 'reschedule', 'calendar', 'change time', 'another day', 'inbox', 'notification', 'only me', 'private', 'public', 'visible', 'direct', 'failed', 'fail', 'error', 'retry', 'not showing', 'missing'],
    body: `Approved posts go to the Calendar and are sent at their time. How TikTok receives them depends on the account's capabilities in the status snapshot:
- Inbox upload: Oyinca sends the video to the user's TikTok inbox; the post is not live until they open the TikTok notification and finish posting there. "Sent to TikTok" is not the same as posted.
- Direct Post: Oyinca posts it for them, with the visibility the user picks on the post (Everyone, Followers, Friends or Only me). If the snapshot says direct_private, TikTok has not finished reviewing Oyinca yet and posts can only be "Only me"; direct_public means every option is available.
To move a post: on the Calendar, drag a scheduled post or draft to another day (it keeps its time). On a phone, drag it by the small grip at the top right of the card. To pick a time as well, switch the Calendar to Day (or tap a day's heading) and drop the post on an hour. The post shows "Saving" until Oyinca confirms the move; if it can't be moved it goes back and says why. Clicking or tapping a post edits its caption, hashtags or time.
If publishing fails, the post appears under "didn't publish" on Home and Results with the reason, and Retry or Delete. Some errors are temporary and Oyinca retries on its own. Before retrying a post the user should check TikTok in case it went live anyway; retrying blindly can create a duplicate.`,
  },
  {
    id: 'autopilot',
    title: 'Approving each post, or letting Oyinca post',
    keywords: ['autopilot', 'assistant', 'automatic', 'automation', 'mode', 'pause', 'paused', 'schedule settings', 'posts per day', 'time zone', 'timezone'],
    body: `The Autopilot page (Settings, Autopilot tab) sets who presses post and how often. "I approve each post": the user approves every post. "Oyinca posts for me" (Pro and up, also called Autopilot): Oyinca schedules and publishes on the user's rules, but TikTok posts still wait for the user's OK. Up to 5 posts a day; the schedule uses the brand's time zone. The on/off switch pauses all Oyinca work for the brand.`,
  },
  {
    id: 'brain',
    title: 'Business Brain and caption quality',
    keywords: ['brain', 'voice', 'tone', 'caption quality', 'generic', 'sound like', 'audience', 'brand', 'persona', 'samples', 'hashtags count', 'emoji'],
    body: `Settings > Business Brain has these fields on every plan: "What does your business do?", "Who's your target audience?", "Brand voice", "Brand personality", "Never mention", "Never use these words or phrases", "Content pillars", "Hashtag count", "Emojis" and "Call-to-action style". "Sample posts", "Current goals", "Competitive context" and "Competitors" are Pro and up (locked on Free). Every new caption uses the Brain. To make captions sound like the user: on Pro and up, paste 2 or 3 of their best captions into "Sample posts"; on Free, describe it in "Brand voice". Oyinca also learns from edits, approvals and rejections; Settings shows what it learned and lets the user remove items.`,
  },
  {
    id: 'billing',
    title: 'Plans, limits and billing',
    keywords: ['plan', 'upgrade', 'billing', 'pay', 'payment', 'price', 'limit', 'quota', 'pro', 'creator', 'agency', 'free', 'cancel', 'subscription', 'invoice', 'charge'],
    body: `Plans: Free, Pro, Creator, Agency. Monthly limits on posts and AI captions, storage and connected accounts depend on the plan; the status snapshot has the user's real plan and usage. Limits reset at the start of each billing period. Upgrades, payment details and cancellation are in Settings > Billing. Kayo cannot change plans or see card details.`,
  },
  {
    id: 'analytics',
    title: 'Results: Activity and What works',
    keywords: ['analytics', 'views', 'likes', 'stats', 'performance', 'engagement', 'intelligence', 'insights', 'best time', 'results'],
    body: `Results, Activity tab lists everything Oyinca has done. Results (views, likes, comments, shares) come from TikTok after posts are published and synced, so new posts take time to show numbers. What works (Results tab, Pro and up) shows the best format, topic and posting time once enough published posts have results.`,
  },
  {
    id: 'kayo-changes',
    title: 'What Kayo can change for you',
    keywords: ['can you', 'could you', 'change', 'rewrite', 'reschedule', 'approve for me', 'reject', 'retry', 'pause', 'resume', 'do it for me', 'never mention'],
    body: `Kayo can suggest these changes and shows a Confirm button; nothing happens until the user presses it, and a suggestion expires after 10 minutes: approve or reject a draft, move a draft or scheduled post to another time, rewrite a caption (the user sees the exact new text first), send a failed post again (after the user confirms it is not already live on TikTok), pause or resume Autopilot, and add a topic or phrase Oyinca must never use. What a person can confirm depends on their role in the workspace: viewers and clients can only look; creators and editors can change captions and Brain rules; owners, admins and managers can also approve, reject, reschedule, retry and pause. Kayo cannot change plans, billing, connections, passwords or delete anything.`,
  },
  {
    id: 'voice-and-email',
    title: 'Voice and the weekly email',
    keywords: ['voice', 'speak', 'talk', 'microphone', 'mic', 'listen', 'read aloud', 'weekly email', 'weekly summary', 'unsubscribe', 'email me'],
    body: `Voice: in browsers that support it, the microphone button in Kayo turns speech into text in the message box (the browser's own speech service does this; Oyinca records nothing), and Listen reads an answer aloud. The user always reads the text and presses Send. Weekly summary email: when switched on for the platform, owners, admins and managers get one short email a week about their own brands, with an Unsubscribe link in it. Kayo can also give the same summary in chat any time.`,
  },
  {
    id: 'support',
    title: 'Getting a person',
    keywords: ['human', 'person', 'support', 'contact', 'help', 'email', 'talk', 'agent', 'refund', 'bug', 'complaint'],
    body: `Kayo can send this conversation to the Oyinca team with the user's OK ("Contact support"); the team replies by email. The user can also email hello@oyinca.com directly.`,
  },
];

/** The sections worth sending for this question: always the overview, then the best keyword matches. */
export function selectKnowledge(question: string, pagePath?: string | null, max = 3): KnowledgeSection[] {
  const text = `${question} ${pagePath ?? ''}`.toLowerCase();
  const pageHints: Record<string, string> = {
    '/dashboard/integrations': 'connect', '/dashboard/media': 'upload', '/dashboard/approval-queue': 'review',
    '/dashboard/scheduled': 'publish', '/dashboard/published': 'publish', '/dashboard/engine': 'autopilot',
    '/dashboard/analytics': 'analytics', '/dashboard/intelligence': 'analytics', '/dashboard/calendar': 'publish',
  };
  const scored = KAYO_KNOWLEDGE.filter((s) => s.id !== 'overview').map((s) => {
    let score = s.keywords.reduce((n, k) => n + (text.includes(k) ? (k.includes(' ') ? 2 : 1) : 0), 0);
    if (pagePath && pageHints[pagePath] === s.id) score += 1;
    return { s, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, max).map((x) => x.s);
  const overview = KAYO_KNOWLEDGE.find((s) => s.id === 'overview')!;
  return [overview, ...scored];
}
