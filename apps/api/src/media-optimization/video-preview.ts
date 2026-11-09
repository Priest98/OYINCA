import { spawn } from 'child_process';
import * as http from 'http';
import type { AddressInfo } from 'net';
import type { Readable } from 'stream';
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
    '-hide_banner', '-nostdin', '-loglevel', 'warning', '-y',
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

/**
 * Where a video's bytes come from. ffmpeg never opens the storage URL itself:
 * the static binary's hostname lookup can hang for minutes inside a Vercel
 * function, so it reads from a loopback server that serves this source
 * instead (no DNS, no TLS, and Range works the same for R2 and Blob).
 */
export interface PreviewSource {
  size: number;
  /** Bytes start..end inclusive. The caller destroys the stream when ffmpeg stops reading. */
  open(start: number, end: number): Promise<Readable>;
}

export interface PreviewStats { requests: number; upstreamBytes: number }

function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number; let end: number;
  if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  return start <= end && start < size ? { start, end } : null;
}

/** Starts a loopback server that serves `source` with Range support. */
export async function serveSource(source: PreviewSource, stats: PreviewStats): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    stats.requests++;
    const range = parseRange(req.headers.range, source.size);
    const start = range?.start ?? 0;
    const end = range?.end ?? source.size - 1;
    const headers: Record<string, string | number> = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 };
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${source.size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    source.open(start, end).then((body) => {
      // ffmpeg drops a connection to seek: stop the download instead of draining the rest of the file.
      res.on('close', () => body.destroy());
      body.on('data', (c: Buffer) => { stats.upstreamBytes += c.length; });
      body.on('error', () => res.destroy());
      body.pipe(res);
    }).catch(() => res.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/video.mp4`, close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections?.(); }) };
}

/** Time allowed: scales with the file, never beyond the job's 300 s limit. */
export function previewTimeoutMs(sizeBytes: number): number {
  return Math.min(235_000, 60_000 + Math.ceil(sizeBytes / 1_000_000) * 400);
}

/** Returns the preview bytes, or null when ffmpeg is missing, fails, stalls or runs out of time. */
export async function makeAiPreview(source: string | PreviewSource, opts: { timeoutMs?: number; stallMs?: number; ffmpegPath?: string; maxBytes?: number; onLog?: (line: string) => void } = {}): Promise<Buffer | null> {
  const ffmpeg = opts.ffmpegPath ?? (await findFfmpeg());
  if (!ffmpeg) { opts.onLog?.('ffmpeg binary not found'); return null; }
  const timeoutMs = opts.timeoutMs ?? (typeof source === 'string' ? 235_000 : previewTimeoutMs(source.size));
  const stallMs = opts.stallMs ?? 20_000;
  const outPath = path.join(os.tmpdir(), `${randomUUID()}-preview.mp4`);
  const stats: PreviewStats = { requests: 0, upstreamBytes: 0 };
  const served = typeof source === 'string' ? null : await serveSource(source, stats);
  const started = Date.now();
  try {
    let killedBy = '';
    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(ffmpeg, previewArgs(served ? served.url : source as string, outPath), { stdio: ['ignore', 'ignore', 'pipe'] });
      let settled = false;
      let tail = '';
      const done = (v: boolean) => {
        if (settled) return;
        settled = true; clearTimeout(timer); clearInterval(watch);
        if (!v) opts.onLog?.(`failed after ${Date.now() - started} ms${killedBy ? ` (${killedBy})` : ''}; requests=${stats.requests} upstreamBytes=${stats.upstreamBytes}; ffmpeg said: ${tail.replace(/https?:\/\/\S+/g, '[url]') || '(nothing)'}`);
        resolve(v);
      };
      const timer = setTimeout(() => { killedBy = 'time limit'; child.kill('SIGKILL'); done(false); }, timeoutMs);
      // No bytes served for stallMs (and none ever started, or the read froze): give up now, not at the time limit.
      let lastBytes = -1; let lastMove = Date.now();
      const watch = setInterval(() => {
        if (stats.upstreamBytes !== lastBytes) { lastBytes = stats.upstreamBytes; lastMove = Date.now(); return; }
        // Once the source is fully read ffmpeg may still be encoding; only a source that never moved counts as a stall.
        if (served && stats.upstreamBytes === 0 && Date.now() - lastMove > stallMs) { killedBy = 'no data read'; child.kill('SIGKILL'); done(false); }
      }, 2_000);
      // Drained so ffmpeg never blocks on a full pipe; the tail explains a failure.
      child.stderr?.on('data', (d) => { tail = (tail + String(d)).slice(-1500); });
      child.on('error', (e) => { tail += ` spawn error: ${e.message}`; done(false); });
      child.on('close', (code) => done(code === 0));
    });
    if (!ok) return null;
    const stat = await fs.stat(outPath);
    if (stat.size < 1000 || stat.size > (opts.maxBytes ?? 50_000_000)) return null;
    opts.onLog?.(`ok in ${Date.now() - started} ms; requests=${stats.requests} upstreamBytes=${stats.upstreamBytes}`);
    return await fs.readFile(outPath);
  } catch {
    return null;
  } finally {
    await served?.close().catch(() => {});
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
