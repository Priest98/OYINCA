/**
 * Pure helpers behind the animated Results visuals (trend lines, milestone
 * pops, top-post spotlight). Kept free of React so they can be tested, and so
 * the motion only ever reflects real numbers:
 *  - a trend line is drawn from real PostPerformance snapshots, never filled in;
 *  - a milestone pop fires only when the post's views really passed a
 *    milestone since the last time this browser looked at the page.
 */

/** View counts worth a small celebration. Ascending. */
export const MILESTONES = [50, 100, 200, 300, 500, 750, 1_000, 2_000, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000] as const;

/** The highest milestone a post has reached, or null below the first. */
export function milestoneReached(views: number): number | null {
  let reached: number | null = null;
  for (const m of MILESTONES) if (views >= m) reached = m;
  return reached;
}

/**
 * The highest milestone passed since `previous` (the views last seen on this
 * device), or null. With no previous value (first visit, cleared storage) or
 * no growth, nothing "just happened", so there is no pop.
 */
export function newMilestone(previous: number | null | undefined, current: number): number | null {
  if (previous == null || !Number.isFinite(previous) || current <= previous) return null;
  let passed: number | null = null;
  for (const m of MILESTONES) if (previous < m && current >= m) passed = m;
  return passed;
}

export const seenViewsKey = (postId: string) => `oyinca:results:seen:${postId}`;

/** "1,000" style label for a milestone, e.g. 200 -> "200", 25000 -> "25K", 1000000 -> "1M". */
export function milestoneLabel(m: number): string {
  if (m >= 1_000_000) return `${m / 1_000_000}M`;
  if (m >= 1_000) return `${m / 1_000}K`;
  return String(m);
}

/** How full a bar is, 0 to 1, relative to the best post. */
export function shareOfTop(views: number, top: number): number {
  if (!(top > 0) || !(views > 0)) return 0;
  return Math.min(views / top, 1);
}

export type SparkGeometry = { d: string; last: { x: number; y: number } | null; rising: boolean };

/**
 * SVG path for a trend line through `values` (oldest first) inside a
 * width x height box with `pad` inside the edges. Fewer than two points have
 * no trend, so no path is drawn (the last point is still returned). A flat
 * series is drawn level through the middle.
 */
export function sparkGeometry(values: number[], width: number, height: number, pad = 3): SparkGeometry {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length === 0) return { d: '', last: null, rising: false };
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min;
  const innerW = Math.max(width - pad * 2, 1);
  const innerH = Math.max(height - pad * 2, 1);
  const point = (v: number, i: number) => ({
    x: clean.length === 1 ? width / 2 : pad + (innerW * i) / (clean.length - 1),
    y: span === 0 ? height / 2 : pad + innerH * (1 - (v - min) / span),
  });
  const pts = clean.map(point);
  const last = pts[pts.length - 1];
  const rising = clean[clean.length - 1] > clean[0];
  if (clean.length < 2) return { d: '', last, rising };
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  return { d, last, rising };
}

/** Screen-reader text for a trend line. */
export function describeTrend(values: number[]): string {
  if (values.length < 2) return '';
  const first = values[0];
  const last = values[values.length - 1];
  return `Views went from ${first.toLocaleString()} to ${last.toLocaleString()} over ${values.length} checks.`;
}
