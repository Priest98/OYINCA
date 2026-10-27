import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TIKTOK_VIDEO_RULES, VideoFacts, probeVideo } from './video-probe';

/**
 * Converts a video TikTok would refuse (frame rate outside 23-60 fps, or a
 * codec it doesn't take) into a 30 fps H.264 MP4 that keeps the picture size
 * and sound. Runs only in its own background job (cron/fix-tiktok-video),
 * never inside an upload or the caption pipeline.
 *
 * The ffmpeg binary comes from ffmpeg-static, fetched at build time by
 * scripts/ensure-ffmpeg.cjs and shipped only with that job's function (see
 * apps/web/next.config.ts). When it is missing, conversion reports itself
 * unavailable and the creator keeps today's "export it again at 30 fps".
 */

/** True when converting would fix what TikTok rejects. Unknown facts never trigger it. */
export function tiktokConversionHelps(f: VideoFacts | null): boolean {
  if (!f) return false;
  const r = TIKTOK_VIDEO_RULES;
  const badRate = f.frameRate != null && (f.frameRate < r.minFrameRate - 0.5 || f.frameRate > r.maxFrameRate + 0.5);
  const badCodec = !!f.codec && !r.codecs.includes(f.codec);
  const tooLong = f.durationSeconds != null && f.durationSeconds > r.maxDurationSeconds + 0.5;
  return (badRate || badCodec) && !tooLong;
}

export function isTikTokConversionEnabled(): boolean {
  return process.env.TIKTOK_VIDEO_CONVERT !== '0';
}

let cachedBinary: string | null | undefined;

/** Finds an executable ffmpeg: FFMPEG_PATH, then ffmpeg-static's file wherever the bundle put it. */
export async function findFfmpeg(): Promise<string | null> {
  if (cachedBinary !== undefined) return cachedBinary;
  const candidates = [
    process.env.FFMPEG_PATH,
    path.join(process.cwd(), 'node_modules/ffmpeg-static/ffmpeg'),
    path.resolve(process.cwd(), '../../node_modules/ffmpeg-static/ffmpeg'),
    path.resolve(__dirname, '../../../../node_modules/ffmpeg-static/ffmpeg'),
    '/var/task/node_modules/ffmpeg-static/ffmpeg',
  ].filter((p): p is string => !!p);
  for (const candidate of candidates) {
    try {
      await fs.access(candidate, fsConstants.X_OK);
      cachedBinary = candidate;
      return candidate;
    } catch {
      // try the next location
    }
  }
  cachedBinary = null;
  return null;
}

/** Test seam: forget the located binary. */
export function resetFfmpegLookup() { cachedBinary = undefined; }

export interface ConvertResult { buffer: Buffer; facts: VideoFacts }

/**
 * Re-encodes to 30 fps H.264 (AAC sound, fast start). Hard-killed at
 * `timeoutMs`; temp files are always removed. Returns null when ffmpeg is
 * unavailable, fails, or the output still wouldn't pass TikTok's checks.
 */
export async function convertForTikTok(input: Buffer, opts: { timeoutMs?: number; ffmpegPath?: string } = {}): Promise<ConvertResult | null> {
  const ffmpeg = opts.ffmpegPath ?? (await findFfmpeg());
  if (!ffmpeg) return null;
  const timeoutMs = opts.timeoutMs ?? 200_000;
  const id = randomUUID();
  const dir = os.tmpdir();
  const inPath = path.join(dir, `${id}-in`);
  const outPath = path.join(dir, `${id}-out.mp4`);
  try {
    await fs.writeFile(inPath, input);
    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', inPath,
        // 30 fps at the same picture size (rounded to even, which H.264 needs).
        '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart',
        outPath,
      ], { stdio: ['ignore', 'ignore', 'pipe'] });
      let settled = false;
      const done = (v: boolean) => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
      const timer = setTimeout(() => { child.kill('SIGKILL'); done(false); }, timeoutMs);
      child.stderr?.on('data', () => { /* drained so ffmpeg never blocks on a full pipe */ });
      child.on('error', () => done(false));
      child.on('close', (code) => done(code === 0));
    });
    if (!ok) return null;
    const buffer = await fs.readFile(outPath);
    const facts = probeVideo(buffer);
    if (facts.frameRate == null || facts.frameRate < TIKTOK_VIDEO_RULES.minFrameRate || facts.frameRate > TIKTOK_VIDEO_RULES.maxFrameRate) return null;
    return { buffer, facts };
  } catch {
    return null;
  } finally {
    await Promise.all([inPath, outPath].map((p) => fs.unlink(p).catch(() => {})));
  }
}
