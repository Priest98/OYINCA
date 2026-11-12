/**
 * Momentum: small, honest signals of progress for the dashboard (posting
 * streak, milestones, how full the next week is). Everything is computed on
 * read from posts and synced TikTok numbers; nothing is stored or invented.
 */

export type MomentumInput = {
  /** publishedAt of every published post (any order). */
  publishedAt: Date[];
  /** When posts still scheduled for the next two days go out. */
  scheduledSoon?: Date[];
  /** Posts scheduled to go out in the next 7 days. */
  scheduledNext7Days: number;
  /** Posts scheduled from now on, any date. */
  scheduledTotal: number;
  postsPerDay: number;
  /** Latest synced views and comments, summed over published TikTok posts. */
  totalViews: number;
  totalComments: number;
  timeZone: string;
  now?: number;
};

export type Milestone = {
  key: string;
  label: string;
  achieved: boolean;
  current: number;
  target: number;
  achievedAt: string | null;
};

const DAY_MS = 86_400_000;

function localDay(d: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

const dayNumber = (key: string) => Math.floor(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / DAY_MS);
const dayKey = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
/** Monday-start week an absolute day number belongs to (1970-01-01 was a Thursday). */
const weekOf = (n: number) => Math.floor((n + 3) / 7);

/**
 * Posting streak in days. A day counts when at least one post went live that
 * day (in the brand's time zone). One missed day per week is forgiven
 * automatically (a "freeze"), so a single miss does not wipe out the run; the
 * forgiven day does not add to the count. Today is never counted as missed:
 * it is still open.
 */
export function computeStreak(publishedAt: Date[], timeZone: string, now = Date.now(), scheduledSoon: Date[] = []) {
  const days = new Set(publishedAt.map((d) => dayNumber(localDay(d, timeZone))));
  const today = dayNumber(localDay(new Date(now), timeZone));
  if (days.size === 0) return { current: 0, best: 0, postedToday: false, scheduledToday: false, nextTodayAt: null as string | null, atRisk: false, freezeAvailable: true, lastPostedDay: null as string | null };

  const first = Math.min(...days);
  let run = 0;
  let best = 0;
  const frozenWeeks = new Set<number>();
  for (let d = first; d <= today; d++) {
    if (days.has(d)) { run++; best = Math.max(best, run); continue; }
    if (d === today) break; // still open
    // Only a run in progress needs protecting; a miss with nothing to protect uses no pass.
    if (run > 0 && !frozenWeeks.has(weekOf(d))) { frozenWeeks.add(weekOf(d)); continue; } // forgiven, adds nothing
    run = 0;
  }
  const postedToday = days.has(today);
  // A post already queued for later today keeps the streak alive.
  const todays = scheduledSoon.filter((d) => d.getTime() > now && dayNumber(localDay(d, timeZone)) === today).sort((a, b) => a.getTime() - b.getTime());
  const scheduledToday = todays.length > 0;
  return {
    current: run,
    best,
    postedToday,
    scheduledToday,
    nextTodayAt: scheduledToday ? todays[0].toISOString() : null,
    atRisk: run > 0 && !postedToday && !scheduledToday,
    freezeAvailable: !frozenWeeks.has(weekOf(today)),
    lastPostedDay: dayKey(Math.max(...days)),
  };
}

function nthPublished(dates: Date[], n: number): string | null {
  if (dates.length < n) return null;
  return [...dates].sort((a, b) => a.getTime() - b.getTime())[n - 1].toISOString();
}

export function buildMomentum(input: MomentumInput) {
  const now = input.now ?? Date.now();
  const streak = computeStreak(input.publishedAt, input.timeZone, now, input.scheduledSoon ?? []);
  const published = input.publishedAt.length;

  const milestones: Milestone[] = [
    { key: 'first_post', label: 'First post published', current: published, target: 1, achievedAt: nthPublished(input.publishedAt, 1) },
    { key: 'posts_10', label: '10 posts published', current: published, target: 10, achievedAt: nthPublished(input.publishedAt, 10) },
    { key: 'streak_7', label: '7-day posting streak', current: streak.best, target: 7, achievedAt: null },
    { key: 'first_comment', label: 'First comment on a post', current: input.totalComments, target: 1, achievedAt: null },
    { key: 'views_100', label: '100 views', current: input.totalViews, target: 100, achievedAt: null },
    { key: 'ahead_10', label: '10 posts scheduled ahead', current: input.scheduledTotal, target: 10, achievedAt: null },
    { key: 'views_1000', label: '1,000 views', current: input.totalViews, target: 1000, achievedAt: null },
    { key: 'posts_25', label: '25 posts published', current: published, target: 25, achievedAt: nthPublished(input.publishedAt, 25) },
  ].map((m) => ({ ...m, achieved: m.current >= m.target }));

  const open = milestones.filter((m) => !m.achieved);
  const next = open.length ? open.reduce((a, b) => (b.current / b.target > a.current / a.target ? b : a)) : null;

  const capacity = Math.max(1, Math.round(input.postsPerDay || 1)) * 7;
  return {
    streak,
    milestones,
    nextMilestone: next,
    calendarFill: { filled: Math.min(input.scheduledNext7Days, capacity), capacity, scheduled: input.scheduledNext7Days },
  };
}
