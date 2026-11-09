import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { findFfmpeg } from './tiktok-video-convert';

/**
 * A small, low-quality copy of a big video, made only so the AI can watch it.
 * One frame a second at 360p, mono 32 kbit/s sound: a 1 GB clip becomes a few
 * megabytes, and the whole clip is kept so the caption reflects all of it.
 * ffmpeg reads the source straight from `sourceUrl` (a signed bucket URL), so
 * the original is never held in memory or written to /tmp; only the small
 * output touches disk. Runs only in its own job (cron/make-video-preview).
 */
export const PREVIEW_MIME = 'video/mp4';

export function previewArgs(sourceUrl: string, outPath: string): string[] {
  return [
    '-hide_banner', '-loglevel', 'warning', '-y',
    // A stalled read of the source fails in 25 s with a reason instead of hanging until the job is killed.
    '-rw_timeout', '25000000',
    // Decode keyframes only (phones write about one a second) and keep one frame
    // a second: measured on one CPU core, a 4K HEVC clip took 3.4 s instead of
    // 22.5 s (noref) per 134 MB, so a 1 GB phone video fits well inside the limit.
    '-skip_frame', 'nokey',
    '-i', sourceUrl,
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', 'fps=1,scale=-2:360',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '34', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ac', '1', '-ar', '16000', '-b:a', '32k',
    '-movflags', '+faststart',
    outPath,
  ];
}

/** Returns the preview bytes, or null when ffmpeg is missing, fails or runs out of time. */
export async function makeAiPreview(sourceUrl: string, opts: { timeoutMs?: number; ffmpegPath?: string; maxBytes?: number; onLog?: (line: string) => void } = {}): Promise<Buffer | null> {
  const ffmpeg = opts.ffmpegPath ?? (await findFfmpeg());
  if (!ffmpeg) return null;
  const timeoutMs = opts.timeoutMs ?? 235_000;
  const outPath = path.join(os.tmpdir(), `${randomUUID()}-preview.mp4`);
  try {
    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(ffmpeg, previewArgs(sourceUrl, outPath), { stdio: ['ignore', 'ignore', 'pipe'] });
      let settled = false;
      const done = (v: boolean) => { if (!settled) { settled = true; clearTimeout(timer); if (!v && tail) opts.onLog?.(tail.replace(/https?:\/\/\S+/g, '[url]')); resolve(v); } };
      const timer = setTimeout(() => { child.kill('SIGKILL'); done(false); }, timeoutMs);
      // Drained so ffmpeg never blocks on a full pipe; the tail explains a failure.
      let tail = '';
      child.stderr?.on('data', (d) => { tail = (tail + String(d)).slice(-1500); });
      child.on('error', () => done(false));
      child.on('close', (code) => done(code === 0));
    });
    if (!ok) return null;
    const stat = await fs.stat(outPath);
    if (stat.size < 1000 || stat.size > (opts.maxBytes ?? 50_000_000)) return null;
    return await fs.readFile(outPath);
  } catch {
    return null;
  } finally {
    await fs.unlink(outPath).catch(() => {});
  }
}

/** OptimizedMediaAsset.platform of the AI preview. Never a publishing platform: nothing publishes or optimizes it. */
export const AI_PREVIEW_PLATFORM = 'AI_PREVIEW';
/** A preview marked 'pending' this long ago is treated as abandoned (the job's function limit is 5 minutes). */
export const PREVIEW_PENDING_MS = 6 * 60_000;

export type AiPreviewState =
  | { state: 'ready'; url: string; sizeBytes: number; mimeType: string }
  | { state: 'pending' }
  | { state: 'failed' }
  | { state: 'none' };

interface PreviewRow { blobUrl: string; sizeBytes: number; format: string; passthrough: boolean; createdAt: Date }

/** Where a large video's AI preview stands. Read-only. */
export async function aiPreviewState(
  prisma: { optimizedMediaAsset: { findUnique(args: any): Promise<PreviewRow | null> } },
  mediaAssetId: string,
  now = Date.now(),
): Promise<AiPreviewState> {
  const row = await prisma.optimizedMediaAsset.findUnique({
    where: { mediaAssetId_platform: { mediaAssetId, platform: AI_PREVIEW_PLATFORM } },
    select: { blobUrl: true, sizeBytes: true, format: true, passthrough: true, createdAt: true },
  });
  if (!row) return { state: 'none' };
  if (!row.passthrough && row.blobUrl && row.format.startsWith('video/')) return { state: 'ready', url: row.blobUrl, sizeBytes: row.sizeBytes, mimeType: row.format };
  if (row.format === 'pending' && now - row.createdAt.getTime() < PREVIEW_PENDING_MS) return { state: 'pending' };
  return { state: 'failed' };
}

export function isAiPreviewEnabled(): boolean {
  return process.env.VIDEO_AI_PREVIEW !== '0';
}
