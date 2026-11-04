import { TRAIT_FACTORS, type ContentTraits } from './content-traits';
import { median, type HistoryVideoRow } from '../metrics/video-insights';

/**
 * The experiment engine (Oyinca Brain step 2). Each creative approach a
 * creator uses (video format, content angle, how the video opens) is treated
 * as a running experiment, judged on the outcome the creator cares about:
 *
 *   testing  fewer than MIN_TO_JUDGE settled videos: keep trying it
 *   scale    clearly beats the creator's usual result: do more of it
 *   steady   about the same as usual
 *   improve  below usual, but not enough evidence to drop it
 *   retire   clearly below usual over at least MIN_TO_RETIRE videos
 *
 * Adaptive rather than a fixed pass/fail rule: Saad's 6- and 9-video tests
 * inform TEST_WINDOW (what "a fair try" looks like), but an approach that is
 * clearly winning earlier is scaled earlier, and nothing is retired on a
 * handful of videos. One viral video can't make a winner: the median is used.
 *
 * Goals map to what TikTok actually reports per video (no follows, saves or
 * sales per video), so two of them use labelled proxies.
 */
export const CREATOR_GOALS = ['reach', 'engagement', 'followers', 'sales'] as const;
export type CreatorGoal = (typeof CREATOR_GOALS)[number];
export const isCreatorGoal = (v: unknown): v is CreatorGoal => typeof v === 'string' && (CREATOR_GOALS as readonly string[]).includes(v);

export const GOAL_INFO: Record<CreatorGoal, { label: string; measure: string; proxy: string | null }> = {
  reach: { label: 'Reach more people', measure: 'views', proxy: null },
  engagement: { label: 'More engagement', measure: 'likes, comments and shares per view', proxy: null },
  followers: { label: 'Grow followers', measure: 'shares per view', proxy: 'TikTok doesn’t report follows per video; shares are what put a video in front of new people.' },
  sales: { label: 'Get customers', measure: 'comments per view', proxy: 'TikTok doesn’t report sales; comments are where questions and buying intent show up.' },
};

/** Per-instance cache of each brand's experiment state (SchedulingService.experimentState). */
export const experimentCache = new Map<string, { at: number; state: ExperimentState | null }>();
/** A changed goal or new results take effect on the next upload. */
export function forgetExperimentState(brandId: string) {
  experimentCache.delete(brandId);
}

export const MIN_TO_JUDGE = 3;
export const MIN_TO_RETIRE = 6;
export const TEST_WINDOW = 6;
const SCALE_LIFT = 1.2;
const RETIRE_LIFT = 0.8;
const SETTLE_MS = 48 * 60 * 60 * 1000;
const APPROACH_FACTORS = ['format', 'angle', 'opening'] as const;

export type ApproachStatus = 'testing' | 'scale' | 'steady' | 'improve' | 'retire';
export type Approach = {
  factor: (typeof APPROACH_FACTORS)[number];
  factorLabel: string;
  key: string;
  label: string;
  count: number;
  /** Outcome vs the creator's usual (1 = same); null while there's no baseline. */
  lift: number | null;
  status: ApproachStatus;
};
export type ExperimentState = {
  goal: CreatorGoal;
  goalLabel: string;
  measure: string;
  proxy: string | null;
  /** Settled videos with known content; the engine only judges these. */
  videosWithContent: number;
  approaches: Approach[];
};

type Metric = (rows: HistoryVideoRow[]) => number;
const sum = (rows: HistoryVideoRow[], f: (r: HistoryVideoRow) => number) => rows.reduce((s, r) => s + f(r), 0);
const perView = (f: (r: HistoryVideoRow) => number): Metric => (rows) => {
  const views = sum(rows, (r) => r.views);
  return views > 0 ? sum(rows, f) / views : 0;
};
const METRICS: Record<CreatorGoal, Metric> = {
  reach: (rows) => median(rows.map((r) => r.views)),
  engagement: perView((r) => r.likes + r.comments + r.shares),
  followers: perView((r) => r.shares),
  sales: perView((r) => r.comments),
};

export function statusFor(count: number, lift: number | null): ApproachStatus {
  if (count < MIN_TO_JUDGE || lift === null) return 'testing';
  if (lift >= SCALE_LIFT) return 'scale';
  if (lift <= RETIRE_LIFT && count >= MIN_TO_RETIRE) return 'retire';
  if (lift < 0.95) return 'improve';
  return 'steady';
}

/**
 * Judges every approach the creator has used against their usual result
 * (all settled videos, including ones posted before Oyinca).
 */
export function evaluateExperiments(rows: HistoryVideoRow[], goal: CreatorGoal = 'reach', now = Date.now()): ExperimentState {
  const settled = rows.filter((r) => r.postedAt && now - r.postedAt.getTime() >= SETTLE_MS);
  const metric = METRICS[goal];
  const baseline = metric(settled);
  const withContent = settled.filter((r) => r.traits);
  const approaches: Approach[] = [];
  for (const factorKey of APPROACH_FACTORS) {
    const def = TRAIT_FACTORS.find((f) => f.key === factorKey)!;
    const groups = new Map<string, { label: string; rows: HistoryVideoRow[] }>();
    for (const r of withContent) {
      const k = def.of(r.traits as ContentTraits);
      if (!k) continue;
      const g = groups.get(k.key) || { label: k.label, rows: [] };
      g.rows.push(r);
      groups.set(k.key, g);
    }
    for (const [key, g] of groups) {
      const lift = baseline > 0 ? metric(g.rows) / baseline : null;
      approaches.push({ factor: factorKey, factorLabel: def.label, key, label: g.label, count: g.rows.length, lift, status: statusFor(g.rows.length, lift) });
    }
  }
  const rank: Record<ApproachStatus, number> = { scale: 0, retire: 1, improve: 2, testing: 3, steady: 4 };
  approaches.sort((a, b) => rank[a.status] - rank[b.status] || b.count - a.count);
  const info = GOAL_INFO[goal];
  return { goal, goalLabel: info.label, measure: info.measure, proxy: info.proxy, videosWithContent: withContent.length, approaches };
}

const pctText = (lift: number) => `${Math.round(Math.abs(lift - 1) * 100)}%`;

/**
 * One line for a new upload, shown in the approval queue: where this post
 * sits in the creator's running experiments. Retire and scale say most, then
 * improve, then testing. Null when there is nothing worth saying.
 */
export function noteForUpload(state: ExperimentState | null, traits: ContentTraits | null): string | null {
  if (!state || !traits) return null;
  // Format first, then angle, then opening: the broadest creative choice leads.
  const order = { format: 0, angle: 1, opening: 2 } as const;
  const mine = state.approaches
    .filter((a) => {
      const def = TRAIT_FACTORS.find((f) => f.key === a.factor)!;
      return def.of(traits)?.key === a.key;
    })
    .sort((x, y) => order[x.factor] - order[y.factor]);
  const pick = (s: ApproachStatus) => mine.find((a) => a.status === s);
  const measure = state.measure;
  const retire = pick('retire');
  if (retire && retire.lift !== null) return `${retire.label}: ${pctText(retire.lift)} below your usual ${measure} over ${retire.count} posts. Worth trying a different approach.`;
  const scale = pick('scale');
  if (scale && scale.lift !== null) return `${scale.label}: ${pctText(scale.lift)} above your usual ${measure} over ${scale.count} posts. More of what works.`;
  const improve = pick('improve');
  if (improve && improve.lift !== null) return `${improve.label}: a little below your usual ${measure} so far (${improve.count} posts).`;
  const testing = mine.find((a) => a.factor === 'format' && a.status === 'testing') || pick('testing');
  if (testing) return `Testing ${testing.label.toLowerCase()}: post ${testing.count + 1} of ${TEST_WINDOW} for a fair read.`;
  if (!mine.length && traits.format) {
    const label = TRAIT_FACTORS.find((f) => f.key === 'format')!.of(traits)?.label;
    if (label) return `First ${label.toLowerCase()} post: Oyinca will compare it with your others.`;
  }
  return null;
}

/** Guidance for the caption writer and the Brain's learned summary. */
export function experimentGuidance(state: ExperimentState): string | null {
  const by = (s: ApproachStatus) => state.approaches.filter((a) => a.status === s);
  const fmt = (list: Approach[]) => list.slice(0, 3).map((a) => `${a.label.toLowerCase()} (${a.count} posts${a.lift !== null && a.status !== 'testing' ? `, ${a.lift >= 1 ? '+' : '−'}${pctText(a.lift)}` : ''})`).join('; ');
  const parts: string[] = [];
  if (by('scale').length) parts.push(`Working: ${fmt(by('scale'))}.`);
  if (by('retire').length) parts.push(`Not working: ${fmt(by('retire'))}.`);
  if (by('testing').length) parts.push(`Still testing: ${fmt(by('testing'))}.`);
  if (!parts.length) return null;
  return `Creator goal: ${state.goalLabel.toLowerCase()} (judged on ${state.measure}). ${parts.join(' ')} Write captions that lead with what is working for this creator.`;
}
