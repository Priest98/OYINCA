/**
 * "Are my posts doing better?" answered from the account's real monthly
 * numbers (GET /insights/history `trend`). Pure, so it can be tested.
 */
export type TrendMonth = { month: string; videos: number; medianViews: number };

/** Fewer videos than this in a month and its median says little. */
export const MIN_VIDEOS_PER_MONTH = 3;
/** A change smaller than this is called steady, not better or worse. */
export const STEADY_BAND = 0.1;

/**
 * Compares the typical (median) views per video in the last two finished
 * months. `thisMonth` ("YYYY-MM") is left out: its videos have had less time
 * to be watched, so including it would make every account look worse.
 * Returns null when there is too little to compare honestly.
 */
export function compareMonths(trend: TrendMonth[], thisMonth: string) {
  const finished = trend.filter((t) => t.month < thisMonth && t.videos > 0);
  const latest = finished[finished.length - 1];
  const previous = finished[finished.length - 2];
  if (!latest || !previous || latest.videos < MIN_VIDEOS_PER_MONTH || previous.videos < MIN_VIDEOS_PER_MONTH || previous.medianViews <= 0) return null;
  const change = (latest.medianViews - previous.medianViews) / previous.medianViews;
  const direction: 'up' | 'down' | 'steady' = change >= STEADY_BAND ? 'up' : change <= -STEADY_BAND ? 'down' : 'steady';
  return { latest, previous, change, direction };
}
