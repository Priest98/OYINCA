/**
 * What has worked on an account, computed from its own video history
 * (PlatformVideo: every video on the account, including ones posted before
 * Oyinca). Deterministic and evidence-gated: a bucket is reported only with
 * MIN_PER_BUCKET videos, and called better or worse only when its median
 * views differ from the account's median by at least LIFT. Views are the
 * outcome because they are what TikTok's distribution decides; engagement
 * rate ((likes + comments + shares) / views) is shown alongside.
 *
 * TikTok's Display API gives views, likes, comments, shares, length, caption
 * and posting time. It does not give watch time, completion rate, rewatches
 * or saves, which TikTok weights most, so those are named as unmeasured
 * rather than guessed.
 */

import { TRAIT_FACTORS, type ContentTraits } from '../business-brain/content-traits';

export type HistoryVideoRow = {
  platformVideoId: string;
  caption: string | null;
  postedAt: Date | null;
  durationSec: number | null;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  /** What was in the video (Oyinca-published videos only; see metrics/traits-loader.ts). */
  traits?: ContentTraits | null;
};

export type InsightBucket = {
  key: string; label: string; count: number; medianViews: number; engagementRate: number; lift: number;
  /** Shares ÷ views and comments ÷ views for the bucket: "useful enough to pass on" and "starts a conversation". */
  shareRate: number; commentRate: number;
};
export type InsightFactor = {
  key: string;
  label: string;
  /** packaging = caption, time, length, hashtags; content = what is in the video. */
  kind: 'packaging' | 'content';
  buckets: InsightBucket[];
  best: InsightBucket | null;
  worst: InsightBucket | null;
  /** Content factors only: the approach that gets shared or commented on most, when clearly ahead. */
  bestForShares: InsightBucket | null;
  bestForComments: InsightBucket | null;
};
export type VideoHistoryInsights = {
  videoCount: number;
  analysedCount: number;
  minRequired: number;
  hasEnoughData: boolean;
  timeZone: string;
  firstPostedAt: string | null;
  lastPostedAt: string | null;
  medianViews: number;
  engagementRate: number;
  trend: { month: string; videos: number; medianViews: number }[];
  factors: InsightFactor[];
  findings: string[];
  /** The same findings grouped by factor key (time, day, length, hook, caption, hashtags, and the content traits). */
  findingsByFactor: Record<string, string[]>;
  /** Content patterns come only from videos with known content (published through Oyinca). */
  contentCoverage: { withTraits: number; settled: number };
  top: { id: string; caption: string; views: number; engagementRate: number; postedAt: string | null }[];
  bottom: { id: string; caption: string; views: number; engagementRate: number; postedAt: string | null }[];
};

export const MIN_VIDEOS = 8;
const MIN_PER_BUCKET = 3;
const LIFT = 1.2;
/** Share and comment rates are noisier than views, so they need a bigger gap to count. */
const RATE_LIFT = 1.5;
const SETTLE_MS = 48 * 60 * 60 * 1000;
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const WINDOWS = [
  { key: 'night', label: '00:00–06:00', from: 0, to: 6 },
  { key: 'morning', label: '06:00–10:00', from: 6, to: 10 },
  { key: 'midday', label: '10:00–14:00', from: 10, to: 14 },
  { key: 'afternoon', label: '14:00–18:00', from: 14, to: 18 },
  { key: 'evening', label: '18:00–21:00', from: 18, to: 21 },
  { key: 'late', label: '21:00–24:00', from: 21, to: 24 },
];

const lower = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function safeTimeZone(tz: string | null | undefined): string {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC' }); return tz || 'UTC'; } catch { return 'UTC'; }
}

const rate = (v: { views: number; likes: number; comments: number; shares: number }[]) => {
  const views = v.reduce((s, x) => s + x.views, 0);
  return views > 0 ? v.reduce((s, x) => s + x.likes + x.comments + x.shares, 0) / views : 0;
};
const perView = (v: { views: number }[], pick: (x: any) => number) => {
  const views = v.reduce((s, x) => s + x.views, 0);
  return views > 0 ? v.reduce((s, x) => s + pick(x), 0) / views : 0;
};

/** How the caption opens: question, number/list, direct "you", or a plain statement. */
export function hookStyle(caption: string): { key: string; label: string } {
  const first = (caption || '').split('\n')[0].trim().slice(0, 90);
  if (!first) return { key: 'none', label: 'No caption' };
  if (first.includes('?')) return { key: 'question', label: 'Opens with a question' };
  if (/^\W*\d/.test(first) || /\b(top|\d+)\s+(ways|tips|things|reasons|mistakes|steps)\b/i.test(first)) return { key: 'number', label: 'Opens with a number or list' };
  if (/^\W*(you|your|you're|if you)\b/i.test(first)) return { key: 'you', label: 'Speaks to "you"' };
  return { key: 'statement', label: 'Opens with a statement' };
}

function lengthBucket(sec: number | null): { key: string; label: string } | null {
  if (!sec || sec <= 0) return null;
  if (sec < 15) return { key: 'lt15', label: 'Under 15 s' };
  if (sec < 30) return { key: '15to30', label: '15–30 s' };
  if (sec < 60) return { key: '30to60', label: '30–60 s' };
  if (sec < 180) return { key: '1to3m', label: '1–3 min' };
  return { key: 'gt3m', label: 'Over 3 min' };
}

function captionBucket(caption: string): { key: string; label: string } {
  const text = (caption || '').replace(/#[\p{L}\p{N}_]+/gu, '').trim();
  if (!text) return { key: 'none', label: 'Hashtags only or none' };
  if (text.length < 60) return { key: 'short', label: 'Short (under 60 chars)' };
  if (text.length < 150) return { key: 'medium', label: 'Medium (60–150)' };
  return { key: 'long', label: 'Long (150+)' };
}

function hashtagBucket(caption: string): { key: string; label: string } {
  const n = ((caption || '').match(/#[\p{L}\p{N}_]+/gu) || []).length;
  if (n === 0) return { key: '0', label: 'No hashtags' };
  if (n <= 3) return { key: '1-3', label: '1–3 hashtags' };
  if (n <= 6) return { key: '4-6', label: '4–6 hashtags' };
  return { key: '7+', label: '7+ hashtags' };
}

export function analyzeVideoHistory(rows: HistoryVideoRow[], timeZone: string, now = Date.now()): VideoHistoryInsights {
  const tz = safeTimeZone(timeZone);
  const settled = rows.filter((r) => r.postedAt && now - r.postedAt.getTime() >= SETTLE_MS);
  const overall = median(settled.map((r) => r.views));
  const dates = settled.map((r) => r.postedAt!.getTime()).sort((a, b) => a - b);
  const base: VideoHistoryInsights = {
    videoCount: rows.length,
    analysedCount: settled.length,
    minRequired: MIN_VIDEOS,
    hasEnoughData: settled.length >= MIN_VIDEOS,
    timeZone: tz,
    firstPostedAt: dates.length ? new Date(dates[0]).toISOString() : null,
    lastPostedAt: dates.length ? new Date(dates[dates.length - 1]).toISOString() : null,
    medianViews: overall,
    engagementRate: rate(settled),
    trend: [],
    factors: [],
    findings: [],
    findingsByFactor: {},
    contentCoverage: { withTraits: settled.filter((r) => r.traits).length, settled: settled.length },
    top: [],
    bottom: [],
  };
  if (!base.hasEnoughData) return base;

  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', weekday: 'long', year: 'numeric', month: '2-digit' });
  const local = (d: Date) => {
    const p = parts.formatToParts(d);
    const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
    return { hour: Number(get('hour')) % 24, day: get('weekday'), month: `${get('year')}-${get('month')}` };
  };

  type Keyed = { key: string; label: string } | null;
  const factorDefs: { key: string; label: string; kind?: 'content'; order: string[]; of: (r: HistoryVideoRow) => Keyed }[] = [
    { key: 'time', label: 'Posting time', order: WINDOWS.map((w) => w.key), of: (r) => {
      const h = local(r.postedAt!).hour;
      const w = WINDOWS.find((x) => h >= x.from && h < x.to)!;
      return { key: w.key, label: w.label };
    } },
    { key: 'day', label: 'Day of the week', order: DAYS, of: (r) => { const d = local(r.postedAt!).day; return d ? { key: d, label: d } : null; } },
    { key: 'length', label: 'Video length', order: ['lt15', '15to30', '30to60', '1to3m', 'gt3m'], of: (r) => lengthBucket(r.durationSec) },
    { key: 'hook', label: 'How the caption opens', order: ['question', 'number', 'you', 'statement', 'none'], of: (r) => hookStyle(r.caption || '') },
    { key: 'caption', label: 'Caption length', order: ['none', 'short', 'medium', 'long'], of: (r) => captionBucket(r.caption || '') },
    { key: 'hashtags', label: 'Hashtags', order: ['0', '1-3', '4-6', '7+'], of: (r) => hashtagBucket(r.caption || '') },
    // What is in the video. Only videos with known traits take part, judged
    // against the account's usual views like every other factor.
    ...TRAIT_FACTORS.map((t) => ({ key: t.key, label: t.label, kind: 'content' as const, order: t.order, of: (r: HistoryVideoRow) => (r.traits ? t.of(r.traits) : null) })),
  ];
  const overallShare = perView(settled, (x) => x.shares);
  const overallComment = perView(settled, (x) => x.comments);

  const factors: InsightFactor[] = [];
  for (const def of factorDefs) {
    const groups = new Map<string, { label: string; rows: HistoryVideoRow[] }>();
    for (const r of settled) {
      const k = def.of(r);
      if (!k) continue;
      const g = groups.get(k.key) || { label: k.label, rows: [] };
      g.rows.push(r);
      groups.set(k.key, g);
    }
    const buckets: InsightBucket[] = [...groups.entries()]
      .map(([key, g]) => {
        const med = median(g.rows.map((r) => r.views));
        return { key, label: g.label, count: g.rows.length, medianViews: med, engagementRate: rate(g.rows), lift: overall > 0 ? med / overall : 0, shareRate: perView(g.rows, (x) => x.shares), commentRate: perView(g.rows, (x) => x.comments) };
      })
      .sort((a, b) => def.order.indexOf(a.key) - def.order.indexOf(b.key));
    const eligible = buckets.filter((b) => b.count >= MIN_PER_BUCKET);
    const ranked = [...eligible].sort((a, b) => b.medianViews - a.medianViews);
    const best = eligible.length >= 2 && ranked[0].lift >= LIFT ? ranked[0] : null;
    const worstCandidate = ranked[ranked.length - 1];
    const worst = eligible.length >= 2 && worstCandidate && worstCandidate !== best && worstCandidate.lift <= 1 / LIFT ? worstCandidate : null;
    const leaderBy = (value: (b: InsightBucket) => number, baseline: number) => {
      if (def.kind !== 'content' || eligible.length < 2 || baseline <= 0) return null;
      const top = [...eligible].sort((a, b) => value(b) - value(a))[0];
      return value(top) / baseline >= RATE_LIFT ? top : null;
    };
    if (buckets.length) {
      factors.push({
        key: def.key, label: def.label, kind: def.kind ?? 'packaging', buckets, best, worst,
        bestForShares: leaderBy((b) => b.shareRate, overallShare),
        bestForComments: leaderBy((b) => b.commentRate, overallComment),
      });
    }
  }
  base.factors = factors;

  const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
  const pct = (lift: number) => `${Math.round(Math.abs(lift - 1) * 100)}%`;
  const describe: Record<string, (b: InsightBucket) => string> = {
    time: (b) => `posted ${b.label}`,
    day: (b) => `posted on ${b.label}`,
    length: (b) => `${b.label.toLowerCase()} long`,
    hook: (b) => `whose caption ${b.label.charAt(0).toLowerCase()}${b.label.slice(1)}`,
    caption: (b) => `with ${b.label.charAt(0).toLowerCase()}${b.label.slice(1)} captions`,
    hashtags: (b) => `with ${b.label.charAt(0).toLowerCase()}${b.label.slice(1)}`,
    format: (b) => `in the “${b.label}” format`,
    angle: (b) => `that ${lower(b.label)}`,
    opening: (b) => `that ${lower(b.label)}`,
    onScreenText: (b) => lower(b.label),
    framing: (b) => `filmed as a ${lower(b.label)}`,
    speaksToCamera: (b) => `that ${lower(b.label)}`,
    invitesResponse: (b) => `that ${lower(b.label)}`,
  };
  const times = (r: number) => (r >= 1.95 ? `${(Math.round(r * 10) / 10).toString().replace(/\.0$/, '')}×` : `${Math.round((r - 1) * 100)}%`);
  const findings: { text: string; weight: number; factor: string }[] = [];
  for (const f of factors) {
    if (f.best) findings.push({ factor: f.key, weight: f.best.lift, text: `Videos ${describe[f.key](f.best)} got ${pct(f.best.lift)} more views than usual (median ${fmt(f.best.medianViews)} vs ${fmt(overall)}, ${f.best.count} videos).` });
    if (f.worst) findings.push({ factor: f.key, weight: 1 / Math.max(f.worst.lift, 0.01), text: `Videos ${describe[f.key](f.worst)} got ${pct(f.worst.lift)} fewer views than usual (median ${fmt(f.worst.medianViews)}, ${f.worst.count} videos).` });
    // Different approaches do different jobs: one can win views while another
    // gets shared (useful) or commented on (connection). Reported separately,
    // never folded into one "winner".
    if (f.bestForShares) {
      const r = f.bestForShares.shareRate / overallShare;
      findings.push({ factor: f.key, weight: r * 0.9, text: `Videos ${describe[f.key](f.bestForShares)} were shared ${times(r)} more than usual per view (${f.bestForShares.count} videos).` });
    }
    if (f.bestForComments) {
      const r = f.bestForComments.commentRate / overallComment;
      findings.push({ factor: f.key, weight: r * 0.9, text: `Videos ${describe[f.key](f.bestForComments)} got ${times(r)} more comments than usual per view (${f.bestForComments.count} videos).` });
    }
  }
  base.findings = [...findings].sort((a, b) => b.weight - a.weight).slice(0, 8).map((x) => x.text);
  for (const f of findings) (base.findingsByFactor[f.factor] ??= []).push(f.text);

  const byMonth = new Map<string, number[]>();
  for (const r of settled) {
    const m = local(r.postedAt!).month;
    { const list = byMonth.get(m); if (list) list.push(r.views); else byMonth.set(m, [r.views]); }
  }
  base.trend = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12)
    .map(([month, views]) => ({ month, videos: views.length, medianViews: median(views) }));

  const card = (r: HistoryVideoRow) => ({
    id: r.platformVideoId,
    caption: (r.caption || '').slice(0, 140),
    views: r.views,
    engagementRate: r.views > 0 ? (r.likes + r.comments + r.shares) / r.views : 0,
    postedAt: r.postedAt ? r.postedAt.toISOString() : null,
  });
  const sorted = [...settled].sort((a, b) => b.views - a.views);
  base.top = sorted.slice(0, 5).map(card);
  base.bottom = sorted.slice(-5).reverse().map(card);
  return base;
}

/**
 * Before / since Oyinca. "Since" is everything posted after the account was
 * connected to Oyinca, plus anything published through Oyinca; "before" is
 * the rest. Accounts keep their first connection date across reconnects
 * (SocialAccount is unique per platform account).
 */
export type VideoScope = 'all' | 'before' | 'since';
export const parseScope = (v: unknown): VideoScope => (v === 'before' || v === 'since' ? v : 'all');

export function isSinceOyinca(r: { postedAt: Date | null; postTargetId?: string | null; connectedAt?: Date | null }): boolean {
  if (r.postTargetId) return true;
  if (!r.postedAt || !r.connectedAt) return false;
  return r.postedAt.getTime() >= r.connectedAt.getTime();
}

export function scopeVideos<T extends { postedAt: Date | null; postTargetId?: string | null; connectedAt?: Date | null }>(rows: T[], scope: VideoScope): T[] {
  if (scope === 'all') return rows;
  return rows.filter((r) => (scope === 'since' ? isSinceOyinca(r) : !isSinceOyinca(r)));
}

/** Typical views before and since Oyinca (videos older than 48 h only). */
export function beforeAfter<T extends HistoryVideoRow & { postTargetId?: string | null; connectedAt?: Date | null }>(rows: T[], now = Date.now()) {
  const settled = rows.filter((r) => r.postedAt && now - r.postedAt.getTime() >= SETTLE_MS);
  const since = settled.filter((r) => isSinceOyinca(r));
  const before = settled.filter((r) => !isSinceOyinca(r));
  const b = median(before.map((r) => r.views));
  const s = median(since.map((r) => r.views));
  return {
    before: { videos: before.length, medianViews: b, engagementRate: rate(before) },
    since: { videos: since.length, medianViews: s, engagementRate: rate(since) },
    change: before.length >= 3 && since.length >= 3 && b > 0 ? s / b - 1 : null,
  };
}
