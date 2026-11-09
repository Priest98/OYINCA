// The AI preview job (POST /api/cron/make-video-preview/:assetId, queued
// through QStash with CRON_SECRET): shrinks a video above the AI size limit
// to a small low-quality copy the caption AI can watch. Same in-process API as
// every other /api route, in its own function so it can run for up to five
// minutes and ships the ffmpeg binary (next.config.ts).
export { GET, POST } from '../../../[...path]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
