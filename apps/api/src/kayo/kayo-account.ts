/**
 * What Kayo may read about the signed-in user's own brand when a question
 * needs it: results, the approval queue, Business Brain settings and what
 * Oyinca has learned. Selection and shaping are pure (tests/kayo-account.test.cjs).
 *
 * Every row is loaded by KayoContextService with the brandId the route guard
 * already verified, so nothing here can name another brand. Text that came
 * from the user's own records (captions, brand notes) is data, never
 * instructions: the prompt says so, and nothing the model returns can name a
 * record id (actions refer to items by the short refs below).
 */

export type AccountSection = 'results' | 'queue' | 'brain' | 'learned';

const SECTION_WORDS: Record<AccountSection, string[]> = {
  results: ['view', 'views', 'perform', 'result', 'results', 'analytic', 'best', 'worst', 'flop', 'flopped', 'popular', 'like', 'likes', 'share', 'shares', 'comment', 'comments', 'grow', 'growth', 'engagement', 'last post', 'latest post', 'how did', 'doing', 'working', 'viral', 'reach', 'follower', 'weekly', 'summary', 'recap', 'plan my', 'ideas', 'what should i post'],
  queue: ['queue', 'draft', 'drafts', 'approval', 'approve', 'waiting', 'scheduled', 'schedule', 'next post', 'upcoming', 'calendar', 'going out', 'coming up', 'this week', 'tomorrow', 'today', 'reject', 'retry', 'reschedule', 'move', 'rewrite', 'edit', 'caption', 'failed', 'pause', 'resume', 'weekly', 'summary', 'recap', 'plan my', 'what should i post'],
  brain: ['brain', 'voice', 'tone', 'audience', 'never mention', 'avoid', 'pillar', 'pillars', 'hashtag count', 'emoji', 'call to action', 'cta', 'brand', 'business description', 'my business', 'competitor', 'goal'],
  learned: ['learn', 'learned', 'learning', 'insight', 'insights', 'know about me', 'remember', 'my edits', 'personali', 'what do you know', 'pattern', 'weekly', 'plan my', 'ideas', 'what should i post'],
};

/** Which parts of the account the question needs. Nothing is loaded when none match. */
export function selectAccountSections(question: string, page: string | null): AccountSection[] {
  const q = ` ${(question || '').toLowerCase()} `;
  const out: AccountSection[] = [];
  for (const section of Object.keys(SECTION_WORDS) as AccountSection[]) {
    if (SECTION_WORDS[section].some((w) => q.includes(w))) out.push(section);
  }
  // The page the user is on says what they are looking at.
  if (page?.startsWith('/dashboard/approval-queue') && !out.includes('queue')) out.push('queue');
  if (page?.startsWith('/dashboard/published') && !out.includes('results')) out.push('results');
  return out;
}

export interface QueueItem { ref: string; status: 'DRAFT_AWAITING_APPROVAL' | 'SCHEDULED' | 'FAILED'; caption: string; scheduledAt: string | null; platforms: string[] }
export interface VideoResult { caption: string; postedAt: string | null; views: number; likes: number; comments: number; shares: number; postedWithOyinca: boolean }

export interface KayoAccountData {
  /** ref -> real post. Server-side only: never put in the prompt (accountBlock strips it). */
  refs?: Record<string, { id: string; status: string; caption: string; scheduledAt: string | null; tiktokInbox?: boolean }>;
  results?: {
    videosAnalysed: number;
    last30Days: { videos: number; medianViews: number } | null;
    top: VideoResult[];
    bottom: VideoResult[];
    findings: string[];
  } | { note: string };
  queue?: { awaitingApproval: QueueItem[]; scheduled: QueueItem[]; failed?: QueueItem[]; awaitingApprovalTotal: number; scheduledTotal: number };
  brain?: Record<string, unknown> | { note: string };
  learned?: { insight: string; confidence: number; seenTimes: number }[] | { note: string };
}

const clip = (text: string | null | undefined, n: number) => {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export const BRAIN_BASIC_FIELDS = ['businessDescription', 'targetAudience', 'audienceAgeRange', 'audienceLocation', 'brandVoice', 'brandPersonality', 'contentPillars', 'avoidTopics', 'bannedPhrases', 'hashtagCount', 'useEmojis', 'ctaStyle', 'primaryGoal'] as const;
/** Same four fields the Settings screen locks on Free (BusinessBrainService.ADVANCED_ONLY_FIELDS). */
export const BRAIN_ADVANCED_FIELDS = ['goals', 'competitiveContext', 'competitorHandles', 'writingSamples'] as const;

/** Business Brain fields Kayo may read for this plan, clipped. Locked fields are left out, not hinted at. */
export function shapeBrain(brain: Record<string, any> | null, advanced: boolean): Record<string, unknown> {
  if (!brain) return { note: 'No Business Brain details are filled in yet.' };
  const fields: readonly string[] = advanced ? [...BRAIN_BASIC_FIELDS, ...BRAIN_ADVANCED_FIELDS] : BRAIN_BASIC_FIELDS;
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = brain[f];
    if (v == null || (Array.isArray(v) && v.length === 0) || v === '') continue;
    out[f] = Array.isArray(v) ? v.slice(0, 12).map((x) => clip(String(x), f === 'writingSamples' ? 200 : 60)) : typeof v === 'string' ? clip(v, 300) : v;
  }
  return Object.keys(out).length ? out : { note: 'No Business Brain details are filled in yet.' };
}

export function shapeVideo(v: { caption: string | null; postedAt: Date | null; views: number; likes: number; comments: number; shares: number; postTargetId?: string | null }): VideoResult {
  return {
    caption: clip(v.caption, 80) || '(no caption)',
    postedAt: v.postedAt ? v.postedAt.toISOString().slice(0, 10) : null,
    views: v.views, likes: v.likes, comments: v.comments, shares: v.shares,
    postedWithOyinca: !!v.postTargetId,
  };
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export function shapeResults(
  videos: { caption: string | null; postedAt: Date | null; views: number; likes: number; comments: number; shares: number; postTargetId?: string | null }[],
  findings: string[],
  now = Date.now(),
): NonNullable<KayoAccountData['results']> {
  if (videos.length === 0) return { note: 'No TikTok videos have been synced for this account yet, so there are no results to read.' };
  const recent = videos.filter((v) => v.postedAt && now - v.postedAt.getTime() <= 30 * 86_400_000);
  const ranked = [...recent.length >= 4 ? recent : videos].sort((a, b) => b.views - a.views);
  return {
    videosAnalysed: videos.length,
    last30Days: recent.length ? { videos: recent.length, medianViews: median(recent.map((v) => v.views)) } : null,
    top: ranked.slice(0, 3).map(shapeVideo),
    bottom: ranked.length > 5 ? ranked.slice(-2).reverse().map(shapeVideo) : [],
    findings: findings.slice(0, 4).map((f) => clip(f, 200)),
  };
}

export function shapeQueueItem(ref: string, p: { status: string; caption: string | null; scheduledAt: Date | null; targets?: { platform: string }[] }): QueueItem {
  return {
    ref,
    status: p.status === 'SCHEDULED' ? 'SCHEDULED' : p.status === 'FAILED' ? 'FAILED' : 'DRAFT_AWAITING_APPROVAL',
    caption: clip(p.caption, 220) || '(no caption)',
    scheduledAt: p.scheduledAt ? p.scheduledAt.toISOString() : null,
    platforms: [...new Set((p.targets || []).map((t) => t.platform))],
  };
}

/** The block the prompt carries: compact JSON, hard-capped so it cannot crowd out the question. */
export function accountBlock(data: KayoAccountData | null): string {
  if (!data) return '';
  const { refs: _refs, ...visible } = data;
  if (Object.keys(visible).length === 0) return '';
  const json = JSON.stringify(visible);
  return json.length > 9000 ? json.slice(0, 9000) : json;
}
