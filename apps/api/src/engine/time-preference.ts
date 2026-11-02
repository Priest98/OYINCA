import { analyzeVideoHistory, median, WINDOWS, type HistoryVideoRow } from '../metrics/video-insights';

/**
 * Which posting window to prefer when scheduling, from real results:
 *  1. the account's own videos, when one window clearly wins (3+ videos and
 *     20%+ above the account's typical views, per analyzeVideoHistory);
 *  2. otherwise the pattern across all Oyinca accounts, each video indexed
 *     against its own account (100 = typical), with the same gate;
 *  3. otherwise none, and the platform's general best-time table decides.
 * Night (00:00-06:00) is never preferred, whatever the data says.
 */
export type TimePreference = {
  source: 'account' | 'oyinca';
  windowKey: string;
  from: number;
  to: number;
  label: string;
  lift: number;
  videos: number;
};

export type PreferenceVideo = Pick<HistoryVideoRow, 'postedAt' | 'views'> & { socialAccountId?: string };

function bestWindow(rows: HistoryVideoRow[], timeZone: string, now: number) {
  const analysis = analyzeVideoHistory(rows, timeZone, now);
  const best = analysis.factors.find((f) => f.key === 'time')?.best;
  if (!best || best.key === 'night') return null;
  const w = WINDOWS.find((x) => x.key === best.key);
  return w ? { w, lift: best.lift, videos: best.count } : null;
}

const asRows = (videos: PreferenceVideo[]): HistoryVideoRow[] =>
  videos.map((v, i) => ({ platformVideoId: String(i), caption: null, durationSec: null, likes: 0, comments: 0, shares: 0, postedAt: v.postedAt, views: v.views }));

export function accountPreference(videos: PreferenceVideo[], timeZone: string, now = Date.now()): TimePreference | null {
  const b = bestWindow(asRows(videos), timeZone, now);
  return b ? { source: 'account', windowKey: b.w.key, from: b.w.from, to: b.w.to, label: b.w.label, lift: b.lift, videos: b.videos } : null;
}

/** Across accounts: each video's views as a share of its own account's median. */
export function oyincaPreference(videos: (PreferenceVideo & { socialAccountId: string })[], timeZone: string, now = Date.now()): TimePreference | null {
  const byAccount = new Map<string, number[]>();
  for (const v of videos) byAccount.set(v.socialAccountId, [...(byAccount.get(v.socialAccountId) ?? []), v.views]);
  const medians = new Map([...byAccount.entries()].map(([k, vs]) => [k, median(vs)]));
  const indexed = videos.map((v) => {
    const m = medians.get(v.socialAccountId) || 0;
    return { postedAt: v.postedAt, views: m > 0 ? Math.round((v.views / m) * 100) : 0 };
  });
  const b = bestWindow(asRows(indexed), timeZone, now);
  return b ? { source: 'oyinca', windowKey: b.w.key, from: b.w.from, to: b.w.to, label: b.w.label, lift: b.lift, videos: b.videos } : null;
}

/** The time Oyinca posts at inside a window when the table has no slot there: its middle, on the half hour. */
export function windowTime(p: Pick<TimePreference, 'from' | 'to'>): { hour: number; minute: number } {
  const mid = (p.from + p.to) / 2;
  const hour = Math.floor(mid);
  return { hour: Math.min(hour, 23), minute: mid - hour >= 0.5 ? 30 : 0 };
}

/**
 * Puts the day's candidate times inside the preferred window first (keeping
 * their table order); adds the window's middle time if none fall inside it.
 */
export function applyPreference<T extends { hour: number; minute: number; priority: number }>(candidates: T[], p: TimePreference | null): (T | { hour: number; minute: number; priority: number })[] {
  if (!p) return candidates;
  const inside = candidates.filter((c) => c.hour >= p.from && c.hour < p.to);
  const outside = candidates.filter((c) => !(c.hour >= p.from && c.hour < p.to));
  if (inside.length) return [...inside, ...outside];
  return [{ ...windowTime(p), priority: 1 }, ...candidates];
}

export function preferenceReason(p: TimePreference | null): string | null {
  if (!p) return null;
  const pct = Math.round((p.lift - 1) * 100);
  return p.source === 'account'
    ? `Your best window: videos posted ${p.label} get ${pct}% more views than your usual (${p.videos} videos).`
    : `Across Oyinca accounts, ${p.label} gets ${pct}% more views than usual. Your own results take over once you have enough videos.`;
}
