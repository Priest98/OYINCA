import { csvRow } from './csv';
import type { ContentTraits } from '../business-brain/content-traits';

/**
 * CSV export of every TikTok video Oyinca has saved (PlatformVideo) and the
 * view history it has recorded (PostPerformance), for an admin to analyse
 * outside the app. Pure builders: the controller loads rows and calls these.
 */
export type ExportVideo = {
  accountName: string | null;
  brandName: string;
  platformVideoId: string;
  postedAt: Date | null;
  durationSec: number | null;
  views: number; likes: number; comments: number; shares: number;
  postTargetId: string | null;
  firstSeenAt: Date;
  lastSyncedAt: Date;
  caption: string | null;
  traits: ContentTraits | null;
};

export type ExportSnapshot = { accountName: string | null; platformVideoId: string; capturedAt: Date; views: number; likes: number; comments: number; shares: number };

const iso = (d: Date | null) => (d ? d.toISOString() : '');

function localParts(d: Date | null, timeZone: string): { weekday: string; hour: string } {
  if (!d) return { weekday: '', hour: '' };
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  return { weekday: parts.find((p) => p.type === 'weekday')?.value ?? '', hour: parts.find((p) => p.type === 'hour')?.value ?? '' };
}

export const VIDEO_COLUMNS = [
  'account', 'brand', 'platform_video_id', 'posted_at_utc', 'posted_weekday', 'posted_hour', 'duration_sec',
  'views', 'likes', 'comments', 'shares', 'engagement_rate_pct', 'posted_through_oyinca',
  'format', 'angle', 'opening', 'on_screen_text', 'framing', 'speaks_to_camera', 'invites_response',
  'first_seen_at_utc', 'last_synced_at_utc', 'caption',
] as const;

export function videosCsv(videos: ExportVideo[], timeZone = 'Africa/Lagos'): string {
  const lines = [csvRow([...VIDEO_COLUMNS])];
  for (const v of videos) {
    const { weekday, hour } = localParts(v.postedAt, timeZone);
    const rate = v.views > 0 ? (((v.likes + v.comments + v.shares) / v.views) * 100).toFixed(2) : '';
    const t = v.traits;
    lines.push(csvRow([
      v.accountName, v.brandName, v.platformVideoId, iso(v.postedAt), weekday, hour, v.durationSec,
      v.views, v.likes, v.comments, v.shares, rate, v.postTargetId ? 'yes' : 'no',
      t?.format, t?.angle, t?.opening, t?.onScreenText, t?.framing, t?.speaksToCamera, t?.invitesResponse,
      iso(v.firstSeenAt), iso(v.lastSyncedAt), v.caption,
    ]));
  }
  return lines.join('\r\n') + '\r\n';
}

export function historyCsv(rows: ExportSnapshot[]): string {
  const lines = [csvRow(['account', 'platform_video_id', 'captured_at_utc', 'views', 'likes', 'comments', 'shares'])];
  for (const r of rows) lines.push(csvRow([r.accountName, r.platformVideoId, iso(r.capturedAt), r.views, r.likes, r.comments, r.shares]));
  return lines.join('\r\n') + '\r\n';
}
