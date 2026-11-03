import { median } from '../metrics/video-insights';

/**
 * What changed for an early access member since they joined: are they
 * publishing through Oyinca, more consistently than before, and are their
 * videos doing better. Measured from their own posts and TikTok videos only;
 * nothing is estimated (time saved isn't measurable from data we hold).
 *
 * "Before" is the 30 days before joining, from the TikTok history Oyinca
 * imports; "since" is joining to now. Views compare settled videos (older
 * than 48 h), and only when both sides have 3+ videos.
 */
export type OutcomePost = { status: string; publishedAt: Date | null; scheduledAt: Date | null };
export type OutcomeVideo = { postedAt: Date | null; views: number; postTargetId: string | null };

export type MemberOutcome = {
  joinedAt: string;
  daysIn: number;
  publishedViaOyinca: number;
  upcoming: number;
  failed: number;
  postsPerWeekBefore: number | null;
  postsPerWeekSince: number;
  consistency: { activeWeeks: number; weeks: number };
  views: { before: number | null; since: number | null; change: number | null };
  lastPostAt: string | null;
  status: 'not_started' | 'quiet' | 'on_track' | 'started';
};

const DAY = 24 * 60 * 60 * 1000;
const SETTLE = 2 * DAY;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function buildMemberOutcome(joinedAt: Date, posts: OutcomePost[], videos: OutcomeVideo[], now = Date.now()): MemberOutcome {
  const join = joinedAt.getTime();
  const daysIn = Math.max(0, Math.floor((now - join) / DAY));
  const published = posts.filter((p) => p.status === 'PUBLISHED' && p.publishedAt && p.publishedAt.getTime() >= join);
  const upcoming = posts.filter((p) => (p.status === 'SCHEDULED' || p.status === 'NEEDS_APPROVAL') && p.scheduledAt && p.scheduledAt.getTime() > now).length;
  const failed = posts.filter((p) => p.status === 'FAILED' && (p.scheduledAt?.getTime() ?? now) >= join).length;

  const dated = videos.filter((v): v is OutcomeVideo & { postedAt: Date } => !!v.postedAt);
  const before30 = dated.filter((v) => v.postedAt.getTime() < join && v.postedAt.getTime() >= join - 30 * DAY);
  const since = dated.filter((v) => v.postedAt.getTime() >= join);
  // Posting dates since joining: TikTok's list when synced, else our own publish times.
  const sinceDates = since.length ? since.map((v) => v.postedAt.getTime()) : published.map((p) => p.publishedAt!.getTime());
  const anyHistory = dated.some((v) => v.postedAt.getTime() < join);

  const weeks = Math.max(1, Math.ceil(Math.max(daysIn, 1) / 7));
  const activeWeeks = new Set(sinceDates.map((t) => Math.floor((t - join) / (7 * DAY)))).size;

  const settled = (list: typeof dated) => list.filter((v) => now - v.postedAt.getTime() >= SETTLE).map((v) => v.views);
  const vBefore = settled(dated.filter((v) => v.postedAt.getTime() < join));
  const vSince = settled(since);
  const before = vBefore.length >= 3 ? median(vBefore) : null;
  const sinceMed = vSince.length >= 3 ? median(vSince) : null;

  const last = Math.max(0, ...sinceDates, ...dated.map((v) => v.postedAt.getTime()));
  const perWeekSince = round1(sinceDates.length / (Math.max(daysIn, 7) / 7));
  const perWeekBefore = anyHistory ? round1(before30.length / (30 / 7)) : null;

  let status: MemberOutcome['status'] = 'started';
  if (!sinceDates.length && !upcoming) status = 'not_started';
  else if (last && now - last > 7 * DAY && !upcoming) status = 'quiet';
  else if (perWeekSince >= 3 || (perWeekBefore !== null && perWeekSince > perWeekBefore)) status = 'on_track';

  return {
    joinedAt: joinedAt.toISOString(),
    daysIn,
    publishedViaOyinca: published.length,
    upcoming,
    failed,
    postsPerWeekBefore: perWeekBefore,
    postsPerWeekSince: perWeekSince,
    consistency: { activeWeeks, weeks },
    views: { before, since: sinceMed, change: before && sinceMed ? sinceMed / before - 1 : null },
    lastPostAt: last ? new Date(last).toISOString() : null,
    status,
  };
}
