// The TikTok video conversion job (POST /api/cron/fix-tiktok-video/:assetId,
// queued through QStash with CRON_SECRET). Same in-process API as every
// other /api route, but in its own function so it can run for up to five
// minutes and ships the ffmpeg binary (next.config.ts) without making every
// other API function larger.
export { GET, POST } from '../../../[...path]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
