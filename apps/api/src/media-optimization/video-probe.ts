/**
 * Reads a video's basic facts straight from its MP4/MOV container (ISO base
 * media file format) in pure JavaScript: no ffmpeg, no child process, so it
 * is safe inside a Vercel function (see VideoOptimizationEngine for why
 * ffmpeg transcoding stays switched off in production).
 *
 * Only the boxes needed for platform checks are read: the first video
 * track's dimensions (tkhd), timescale and duration (mdhd), codec (stsd),
 * and sample count (stsz / stts) for the average frame rate. Anything it
 * can't read returns null fields; callers treat unknown as "don't block".
 */
export interface VideoFacts {
  container: 'mp4' | 'mov' | 'unknown';
  codec: string | null;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  frameRate: number | null;
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf']);

interface Box { type: string; start: number; end: number; body: number }

function boxes(buf: Buffer, from: number, to: number): Box[] {
  const out: Box[] = [];
  let p = from;
  while (p + 8 <= to) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    let header = 8;
    if (size === 1) {
      if (p + 16 > to) break;
      const big = buf.readBigUInt64BE(p + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(big); header = 16;
    } else if (size === 0) {
      size = to - p;
    }
    if (size < header || p + size > to) break;
    out.push({ type, start: p, end: p + size, body: p + header });
    p += size;
  }
  return out;
}

function child(buf: Buffer, box: Box, type: string): Box | undefined {
  return boxes(buf, box.body, box.end).find((b) => b.type === type);
}

export function probeVideo(buf: Buffer): VideoFacts {
  const facts: VideoFacts = { container: 'unknown', codec: null, width: null, height: null, durationSeconds: null, frameRate: null };
  try {
    const top = boxes(buf, 0, buf.length);
    const ftyp = top.find((b) => b.type === 'ftyp');
    if (ftyp) facts.container = buf.toString('latin1', ftyp.body, ftyp.body + 4) === 'qt  ' ? 'mov' : 'mp4';
    const moov = top.find((b) => b.type === 'moov');
    if (!moov) return facts;
    for (const trak of boxes(buf, moov.body, moov.end).filter((b) => b.type === 'trak')) {
      const mdia = child(buf, trak, 'mdia');
      const hdlr = mdia && child(buf, mdia, 'hdlr');
      if (!mdia || !hdlr || buf.toString('latin1', hdlr.body + 8, hdlr.body + 12) !== 'vide') continue;

      const tkhd = child(buf, trak, 'tkhd');
      if (tkhd) {
        const version = buf.readUInt8(tkhd.body);
        const off = tkhd.body + (version === 1 ? 88 : 76);
        if (off + 8 <= tkhd.end) {
          facts.width = Math.round(buf.readUInt32BE(off) / 65536) || null;
          facts.height = Math.round(buf.readUInt32BE(off + 4) / 65536) || null;
        }
      }

      const mdhd = child(buf, mdia, 'mdhd');
      let timescale = 0; let duration = 0;
      if (mdhd) {
        const version = buf.readUInt8(mdhd.body);
        if (version === 1) { timescale = buf.readUInt32BE(mdhd.body + 20); duration = Number(buf.readBigUInt64BE(mdhd.body + 24)); }
        else { timescale = buf.readUInt32BE(mdhd.body + 12); duration = buf.readUInt32BE(mdhd.body + 16); }
        if (timescale > 0 && duration > 0) facts.durationSeconds = duration / timescale;
      }

      const minf = child(buf, mdia, 'minf');
      const stbl = minf && child(buf, minf, 'stbl');
      if (stbl) {
        const stsd = child(buf, stbl, 'stsd');
        if (stsd && stsd.body + 16 <= stsd.end) facts.codec = buf.toString('latin1', stsd.body + 12, stsd.body + 16);
        let samples = 0;
        const stsz = child(buf, stbl, 'stsz');
        if (stsz && stsz.body + 12 <= stsz.end) samples = buf.readUInt32BE(stsz.body + 8);
        if (!samples) {
          const stts = child(buf, stbl, 'stts');
          if (stts) {
            const n = buf.readUInt32BE(stts.body + 4);
            for (let i = 0; i < n && stts.body + 8 + i * 8 + 8 <= stts.end; i++) samples += buf.readUInt32BE(stts.body + 8 + i * 8);
          }
        }
        if (samples > 0 && facts.durationSeconds) facts.frameRate = Math.round((samples / facts.durationSeconds) * 100) / 100;
      }
      break;
    }
  } catch {
    // Malformed or truncated file: return whatever was read.
  }
  return facts;
}

/**
 * Probes a stored video without downloading it: reads the start of the file,
 * then walks the top-level box headers with small Range requests until it
 * finds `moov` (which may sit after the media data), and reads only that box.
 * Returns null when the server ignores Range or anything looks wrong, so the
 * caller treats it as unknown and never blocks on it.
 */
export async function probeRemoteVideo(
  url: string,
  opts: { timeoutMs?: number; firstChunk?: number; maxMoovBytes?: number; fetchImpl?: typeof fetch } = {},
): Promise<VideoFacts | null> {
  const timeoutMs = opts.timeoutMs ?? 8000;
  const firstChunk = opts.firstChunk ?? 64 * 1024;
  const maxMoov = opts.maxMoovBytes ?? 16 * 1024 * 1024;
  const doFetch = opts.fetchImpl ?? fetch;
  const deadline = AbortSignal.timeout(timeoutMs);
  let total = Infinity;
  const range = async (start: number, end: number): Promise<Buffer | null> => {
    const res = await doFetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal: deadline });
    if (res.status !== 206) { await res.body?.cancel().catch(() => {}); return null; }
    const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '');
    if (m) total = Number(m[1]);
    return Buffer.from(await res.arrayBuffer());
  };
  try {
    const head = await range(0, firstChunk - 1);
    if (!head) return null;
    // Fast path: moov is near the start ("fast start" files) and fully inside the first chunk.
    const top = boxes(head, 0, head.length);
    const moovInHead = top.find((b) => b.type === 'moov');
    if (moovInHead) return probeVideo(head);
    const ftyp = top.find((b) => b.type === 'ftyp');
    // Walk the box headers from the start of the file.
    let offset = 0;
    for (let i = 0; i < 64 && offset < total; i++) {
      const hdr = offset + 16 <= head.length ? head.subarray(offset, offset + 16) : await range(offset, offset + 15);
      if (!hdr || hdr.length < 8) return null;
      let size = hdr.readUInt32BE(0);
      const type = hdr.toString('latin1', 4, 8);
      if (size === 1) {
        if (hdr.length < 16) return null;
        const big = hdr.readBigUInt64BE(8);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
        size = Number(big);
      } else if (size === 0) {
        if (!Number.isFinite(total)) return null;
        size = total - offset;
      }
      if (size < 8) return null;
      if (type === 'moov') {
        if (size > maxMoov) return null;
        const moov = await range(offset, offset + size - 1);
        if (!moov || moov.length !== size) return null;
        return probeVideo(ftyp ? Buffer.concat([head.subarray(ftyp.start, ftyp.end), moov]) : moov);
      }
      offset += size;
    }
    return null;
  } catch {
    return null;
  }
}

/** TikTok's video restrictions (Content Posting API, Media Transfer Guide). */
export const TIKTOK_VIDEO_RULES = {
  minFrameRate: 23,
  maxFrameRate: 60,
  minSide: 360,
  maxSide: 4096,
  maxDurationSeconds: 600,
  codecs: ['avc1', 'avc3', 'hvc1', 'hev1', 'vp08', 'vp09'],
};

/**
 * Plain-language reasons TikTok would reject this video, or [] when it
 * looks fine (unknown facts never block). Each reason says what to do.
 */
export function tiktokVideoProblems(f: VideoFacts, maxDurationSeconds: number = TIKTOK_VIDEO_RULES.maxDurationSeconds): string[] {
  const r = TIKTOK_VIDEO_RULES;
  const out: string[] = [];
  if (f.frameRate != null && f.frameRate < r.minFrameRate - 0.5) {
    out.push(`This video plays at ${Math.round(f.frameRate)} frames per second. TikTok needs at least ${r.minFrameRate}. Export it again at 30 fps (most phone editors have this setting) and upload the new file.`);
  } else if (f.frameRate != null && f.frameRate > r.maxFrameRate + 0.5) {
    out.push(`This video plays at ${Math.round(f.frameRate)} frames per second. TikTok accepts up to ${r.maxFrameRate}. Export it again at 30 or 60 fps and upload the new file.`);
  }
  if (f.width != null && f.height != null) {
    if (Math.min(f.width, f.height) < r.minSide) out.push(`This video is ${f.width}×${f.height}. TikTok needs each side to be at least ${r.minSide} pixels. Export it at 720p or 1080p and upload it again.`);
    else if (Math.max(f.width, f.height) > r.maxSide) out.push(`This video is ${f.width}×${f.height}. TikTok accepts up to ${r.maxSide} pixels on each side. Export it at 1080p or 4K and upload it again.`);
  }
  if (f.durationSeconds != null && f.durationSeconds > maxDurationSeconds + 0.5) {
    out.push(`This video is ${Math.round(f.durationSeconds)} seconds long. This TikTok account can post videos up to ${maxDurationSeconds} seconds. Trim it and upload it again.`);
  }
  if (f.codec && !r.codecs.includes(f.codec)) {
    out.push(`This video uses a format TikTok doesn’t accept (${f.codec.trim()}). Export it as MP4 (H.264) and upload it again.`);
  }
  return out;
}

/** Human message for a TikTok publish `fail_reason` code (Get Post Status API). */
export function describeTikTokFailReason(code: string): string {
  const map: Record<string, string> = {
    frame_rate_check_failed: 'TikTok only accepts videos between 23 and 60 frames per second, and this one is outside that range. Export it again at 30 fps and upload the new file.',
    file_format_check_failed: 'TikTok doesn’t accept this file’s format. Export it as MP4 (H.264) and upload it again.',
    duration_check_failed: 'This video is longer or shorter than this TikTok account allows. Trim it and upload it again.',
    picture_size_check_failed: 'TikTok doesn’t accept this video’s size. Each side must be between 360 and 4096 pixels; export it at 720p or 1080p and upload it again.',
    internal: 'TikTok had a temporary problem. Retry in a few minutes.',
    video_pull_failed: 'TikTok couldn’t download the video. Retry in a few minutes.',
    photo_pull_failed: 'TikTok couldn’t download the photo. Retry in a few minutes.',
    publish_cancelled: 'The post was cancelled before TikTok finished it.',
    auth_removed: 'Oyinca’s access to this TikTok account was removed. Reconnect TikTok, then try again.',
    spam_risk_too_many_posts: 'TikTok limits how many posts an account can make through apps in 24 hours. Try again tomorrow, or post this one from the TikTok app.',
    spam_risk_user_banned_from_posting: 'TikTok has stopped this account from posting. Check the TikTok app for details.',
    spam_risk_text: 'TikTok flagged this caption. Change the caption and try again.',
    spam_risk: 'TikTok declined this post for safety reasons. Check the TikTok app for details.',
  };
  return map[code] || code;
}
