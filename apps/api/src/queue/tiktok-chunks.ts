/**
 * TikTok FILE_UPLOAD chunk rules (Content Posting API): every chunk is 5 MB to
 * 64 MB, except the last, which may be up to 128 MB; at most 1000 chunks.
 * A video up to SINGLE_CHUNK_MAX_BYTES keeps the original single-chunk upload
 * unchanged; larger ones are split with planTikTokChunks.
 */
export const SINGLE_CHUNK_MAX_BYTES = 64_000_000;
export const TIKTOK_CHUNK_BYTES = 32_000_000;

export interface TikTokChunk { index: number; start: number; end: number; size: number }

/** Splits `size` bytes into TikTok-valid chunks (all CHUNK bytes, the last one absorbs the remainder). */
export function planTikTokChunks(size: number, chunkBytes: number = TIKTOK_CHUNK_BYTES): TikTokChunk[] {
  if (!Number.isInteger(size) || size <= 0) throw new Error('Invalid video size.');
  const count = Math.max(1, Math.floor(size / chunkBytes));
  const chunks: TikTokChunk[] = [];
  for (let i = 0; i < count; i++) {
    const start = i * chunkBytes;
    const end = i === count - 1 ? size - 1 : start + chunkBytes - 1;
    chunks.push({ index: i, start, end, size: end - start + 1 });
  }
  return chunks;
}
