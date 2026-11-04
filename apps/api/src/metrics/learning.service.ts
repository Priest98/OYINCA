import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MemoryEntryType } from '@prisma/client';
import { analyzeVideoHistory, type HistoryVideoRow } from './video-insights';
import { withTraits } from './traits-loader';
import { TRAIT_FACTORS } from '../business-brain/content-traits';
import { evaluateExperiments, experimentGuidance, isCreatorGoal, type CreatorGoal } from '../business-brain/experiments';

// How often a brand's insights get recomputed: daily, straight after the
// metrics sync in the same cron (20 h so a run that starts a little earlier
// than yesterday's still counts as due). Findings stay evidence-gated, and an
// unchanged finding is not rewritten, so daily runs don't churn the Brain.
const LEARNING_INTERVAL_DAYS = 20 / 24;

// Sample-size gates -- see brief: "do not overreact to one viral or one
// poor post." A pillar needs a real number of published posts with
// performance data before it's allowed to move the needle, and there must
// be at least two pillars to compare, or "best" is meaningless.
const MIN_POSTS_PER_PILLAR = 3;
const MIN_PILLARS_TO_COMPARE = 2;
const PERFORMANCE_WINDOW_DAYS = 90;

// History insights (from PlatformVideo: every video on the account, including
// ones posted before Oyinca). Same "no single viral post" rule: a time window
// or weekday needs several videos, and must clearly beat the account's median.
const HISTORY_MAX_VIDEOS = 500;
const HISTORY_SETTLE_MS = 48 * 60 * 60 * 1000; // counts of very new videos are still moving
const HISTORY_MIN_FOR_BASELINE = 5;
const HISTORY_MIN_FOR_WINDOW = 12;
const HISTORY_MIN_FOR_WEEKDAY = 14;
const HISTORY_MIN_PER_BUCKET = 3;
const HISTORY_LIFT = 1.2;
const WINDOW_HOURS = 3;

type HistoryVideo = { postedAt: Date | null; views: number; likes: number; comments: number; shares: number };

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function safeTimeZone(tz: string | null | undefined): string {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC' }); return tz || 'UTC'; } catch { return 'UTC'; }
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const pad = (h: number) => String(h % 24).padStart(2, '0');

/**
 * Pure summary of an account's video history: a typical-video baseline, and
 * (when the evidence is strong enough) the posting window and weekday whose
 * videos clearly beat that baseline. Every number is computed from the rows.
 */
export function summarizeVideoHistory(videos: HistoryVideo[], timeZone: string, now = Date.now()): { baseline?: string; bestWindow?: string; bestDay?: string } {
  const tz = safeTimeZone(timeZone);
  const settled = videos.filter((v) => v.postedAt && now - v.postedAt.getTime() >= HISTORY_SETTLE_MS);
  const n = settled.length;
  if (n < HISTORY_MIN_FOR_BASELINE) return {};
  const overall = median(settled.map((v) => v.views));
  const totalViews = settled.reduce((s, v) => s + v.views, 0);
  const totalEngagement = settled.reduce((s, v) => s + v.likes + v.comments + v.shares, 0);
  const rate = totalViews > 0 ? (totalEngagement / totalViews) * 100 : 0;
  const out: { baseline?: string; bestWindow?: string; bestDay?: string } = {
    baseline: `Across ${n} past TikTok videos, a typical video gets ${fmt(overall)} views, with ${rate.toFixed(1)}% engagement (likes, comments and shares per view).`,
  };
  if (overall <= 0) return out;

  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', weekday: 'long' });
  const byWindow = new Map<number, number[]>();
  const byDay = new Map<string, number[]>();
  for (const v of settled) {
    const p = parts.formatToParts(v.postedAt!);
    const hour = Number(p.find((x) => x.type === 'hour')?.value ?? 0) % 24;
    const day = p.find((x) => x.type === 'weekday')?.value ?? '';
    const start = Math.floor(hour / WINDOW_HOURS) * WINDOW_HOURS;
    byWindow.set(start, [...(byWindow.get(start) ?? []), v.views]);
    if (day) byDay.set(day, [...(byDay.get(day) ?? []), v.views]);
  }

  const best = <K>(groups: Map<K, number[]>) => {
    const eligible = [...groups.entries()].filter(([, views]) => views.length >= HISTORY_MIN_PER_BUCKET);
    if (eligible.length < 2) return null;
    const ranked = eligible.map(([key, views]) => ({ key, count: views.length, med: median(views) })).sort((a, b) => b.med - a.med);
    return ranked[0].med >= overall * HISTORY_LIFT ? ranked[0] : null;
  };

  if (n >= HISTORY_MIN_FOR_WINDOW) {
    const w = best(byWindow);
    if (w) out.bestWindow = `Past TikTok videos posted between ${pad(w.key)}:00 and ${pad(w.key + WINDOW_HOURS)}:00 (${tz}) did best: a median of ${fmt(w.med)} views against ${fmt(overall)} overall (${w.count} of ${n} videos).`;
  }
  if (n >= HISTORY_MIN_FOR_WEEKDAY) {
    const d = best(byDay);
    if (d) out.bestDay = `Past TikTok videos posted on ${d.key} did best: a median of ${fmt(d.med)} views against ${fmt(overall)} overall (${d.count} of ${n} videos).`;
  }
  return out;
}

/**
 * The other half of the flywheel MetricsService started: PostPerformance
 * now has real data, but nothing was reading it back into strategy.
 * BusinessBrain.learnedInsights/MemoryEntry have existed in the schema
 * since the Business Brain was first built, and buildPromptContext already
 * reads learnedInsights.summary on every single generation call -- this
 * service is the first thing that ever writes to either of them.
 *
 * Deliberately pure aggregation, no LLM call: every insight here is a
 * directly computed fact from this brand's own PostPerformance rows, not
 * something a model inferred or could hallucinate. Matches the brief's own
 * "every strategic insight should have an underlying data source" rule.
 */
@Injectable()
export class LearningService {
  private readonly logger = new Logger(LearningService.name);

  constructor(private readonly prisma: PrismaService) {}

  async runForAllBrands(deadline = Date.now() + 40_000): Promise<{ brandsProcessed: number; insightsWritten: number; deferred?: number }> {
    const cutoff = new Date(Date.now() - LEARNING_INTERVAL_DAYS * 24 * 60 * 60 * 1000);
    const dueBrains = await this.prisma.businessBrain.findMany({
      where: { OR: [{ lastLearnedAt: null }, { lastLearnedAt: { lt: cutoff } }] },
      select: { id: true, brandId: true },
    });

    let brandsProcessed = 0;
    let insightsWritten = 0;

    let deferred = 0;
    for (const brain of dueBrains) {
      // Due brains stay due (lastLearnedAt unchanged), so deferred ones are
      // picked up by the next run.
      if (Date.now() > deadline) { deferred++; continue; }
      try {
        insightsWritten += await this.runForBrand(brain.brandId, brain.id);
        brandsProcessed++;
      } catch (e: any) {
        this.logger.error(`Learning pass failed for brand ${brain.brandId}: ${e?.message || e}`);
      }
    }

    return { brandsProcessed, insightsWritten, ...(deferred ? { deferred } : {}) };
  }

  /** One brand's learning pass now (after a manual history refresh). No brain yet means nothing to learn into. */
  async runForBrandNow(brandId: string): Promise<number> {
    const brain = await this.prisma.businessBrain.findUnique({ where: { brandId }, select: { id: true } });
    if (!brain) return 0;
    return this.runForBrand(brandId, brain.id);
  }

  private async runForBrand(brandId: string, brainId: string): Promise<number> {
    const windowStart = new Date(Date.now() - PERFORMANCE_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const targets = await this.prisma.postTarget.findMany({
      where: { status: 'PUBLISHED', post: { brandId, publishedAt: { gte: windowStart } } },
      select: {
        post: { select: { contentPillar: true, contentCategory: true } },
        performanceSnapshots: { orderBy: { capturedAt: 'desc' }, take: 1 },
      },
    });

    type Group = { pillar: string; posts: number; totalViews: number; totalEngagement: number };
    const groups = new Map<string, Group>();

    for (const t of targets) {
      const snapshot = t.performanceSnapshots[0];
      if (!snapshot) continue; // published but no metrics synced yet -- not counted either way
      const pillar = t.post.contentPillar || t.post.contentCategory || 'Uncategorized';
      const g = groups.get(pillar) || { pillar, posts: 0, totalViews: 0, totalEngagement: 0 };
      g.posts++;
      g.totalViews += snapshot.views;
      g.totalEngagement += snapshot.likes + snapshot.comments + snapshot.shares;
      groups.set(pillar, g);
    }

    const eligible = Array.from(groups.values()).filter((g) => g.posts >= MIN_POSTS_PER_PILLAR);
    let insightsWritten = 0;

    if (eligible.length >= MIN_PILLARS_TO_COMPARE) {
      const withRate = eligible.map((g) => ({ ...g, engagementRate: g.totalViews > 0 ? g.totalEngagement / g.totalViews : 0 }));
      withRate.sort((a, b) => b.engagementRate - a.engagementRate);
      const best = withRate[0];
      const worst = withRate[withRate.length - 1];
      const overallRate = withRate.reduce((s, g) => s + g.engagementRate, 0) / withRate.length;

      // 20%/30% thresholds are a deliberately blunt confidence heuristic for
      // v1 -- enough to filter out noise from a near-even spread, not a
      // claim of statistical significance.
      if (overallRate > 0 && best.engagementRate >= overallRate * 1.2) {
        const multiplier = (best.engagementRate / overallRate).toFixed(1);
        await this.writeInsight(
          brandId,
          brainId,
          'top_performing_pillar',
          `"${best.pillar}" content averages ${multiplier}x this account's engagement rate (from ${best.posts} published posts in the last ${PERFORMANCE_WINDOW_DAYS} days).`,
        );
        insightsWritten++;
      }

      if (worst.pillar !== best.pillar && overallRate > 0 && worst.engagementRate <= overallRate * 0.7) {
        await this.writeInsight(
          brandId,
          brainId,
          'underperforming_pillar',
          `"${worst.pillar}" content is underperforming this account's average (from ${worst.posts} published posts in the last ${PERFORMANCE_WINDOW_DAYS} days) -- consider reducing its frequency in favor of what's working.`,
        );
        insightsWritten++;
      }
    }

    insightsWritten += await this.learnFromHistory(brandId, brainId);

    // Refresh the compact summary buildPromptContext reads from whatever
    // insights are currently active, not just what changed this run -- a
    // strong finding from a prior week shouldn't vanish just because this
    // week didn't produce a new one.
    await this.refreshSummary(brainId);
    await this.prisma.businessBrain.update({ where: { id: brainId }, data: { lastLearnedAt: new Date() } });

    return insightsWritten;
  }

  /**
   * Insights from the account's whole video history (PlatformVideo), so a
   * brand that just connected an account with past posts is learned from at
   * once. A finding that no longer holds is retired rather than left stale.
   */
  private async learnFromHistory(brandId: string, brainId: string): Promise<number> {
    const [brand, videos] = await Promise.all([
      this.prisma.brand.findUnique({ where: { id: brandId }, select: { timezone: true, amaiEngineConfig: { select: { timeZone: true } } } }),
      this.prisma.platformVideo.findMany({
        where: { brandId, platform: 'TIKTOK', postedAt: { not: null } },
        orderBy: { postedAt: 'desc' },
        take: HISTORY_MAX_VIDEOS,
        select: { platformVideoId: true, caption: true, durationSec: true, postedAt: true, views: true, likes: true, comments: true, shares: true, postTargetId: true },
      }),
    ]);
    const videosWithTraits = await withTraits(this.prisma, videos);
    const tz = brand?.amaiEngineConfig?.timeZone && brand.amaiEngineConfig.timeZone !== 'UTC' ? brand.amaiEngineConfig.timeZone : brand?.timezone || 'UTC';
    const summary = summarizeVideoHistory(videos, tz);
    // Length, caption opening, caption length and hashtags: the same
    // evidence-gated findings the Intelligence page shows, phrased for the
    // caption writer (it reads these via buildPromptContext).
    const analysis = analyzeVideoHistory(videosWithTraits, tz);
    const asGuidance = (key: string) => {
      const lines = analysis.findingsByFactor[key];
      return lines?.length ? `On this TikTok account: ${lines.join(' ')}` : undefined;
    };
    const findings: Array<[string, string | undefined]> = [
      ['history_baseline', summary.baseline],
      ['history_best_window', summary.bestWindow],
      ['history_best_day', summary.bestDay],
      ['history_length', asGuidance('length')],
      ['history_hook', asGuidance('hook')],
      ['history_caption', asGuidance('caption')],
      ['history_hashtags', asGuidance('hashtags')],
      // What is in the video: format, angle, opening, on-screen text, framing,
      // talking to the viewer, asking for a response. The caption writer uses
      // these to lead with what this audience responds to.
      ...TRAIT_FACTORS.map((t): [string, string | undefined] => [`history_content_${t.key}`, asGuidance(t.key)]),
      // Experiment engine: which approaches to keep, test or drop for this
      // creator's goal, so captions lead with what is working.
      ['experiments', await this.experimentLine(brandId, videosWithTraits)],
    ];
    let written = 0;
    for (const [key, value] of findings) {
      if (value) { await this.writeInsight(brandId, brainId, key, value); written++; }
      else await this.prisma.memoryEntry.updateMany({ where: { brainId, key, active: true }, data: { active: false } });
    }
    return written;
  }

  private async experimentLine(brandId: string, videos: HistoryVideoRow[]): Promise<string | undefined> {
    const brain = (await this.prisma.businessBrain.findUnique({ where: { brandId }, select: { primaryGoal: true } }).catch(() => null)) as { primaryGoal: string | null } | null;
    const goal = isCreatorGoal(brain?.primaryGoal) ? brain!.primaryGoal : 'reach';
    const goalKey: CreatorGoal = isCreatorGoal(goal) ? goal : 'reach';
    return experimentGuidance(evaluateExperiments(videos, goalKey)) ?? undefined;
  }

  /** Supersedes any prior insight under the same key rather than piling up duplicates every week. */
  private async writeInsight(brandId: string, brainId: string, key: string, value: string): Promise<void> {
    const current = await this.prisma.memoryEntry.findFirst({ where: { brainId, key, active: true }, select: { value: true } });
    if (current?.value === value) return; // unchanged: keep the existing entry
    await this.prisma.memoryEntry.updateMany({ where: { brainId, key, active: true }, data: { active: false } });
    await this.prisma.memoryEntry.create({
      data: { brandId, brainId, type: MemoryEntryType.PERFORMANCE_INSIGHT, key, value, confidence: 0.7 },
    });
  }

  private async refreshSummary(brainId: string): Promise<void> {
    const active = await this.prisma.memoryEntry.findMany({
      where: { brainId, active: true, type: MemoryEntryType.PERFORMANCE_INSIGHT },
      orderBy: { createdAt: 'desc' },
      // Pillar findings (up to 2), packaging findings (up to 7) and content findings (up to 7).
      take: 16,
    });
    if (!active.length) return;

    await this.prisma.businessBrain.update({
      where: { id: brainId },
      data: { learnedInsights: { summary: active.map((m) => m.value).join(' ') } },
    });
  }
}
