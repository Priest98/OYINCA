import { BadRequestException } from '@nestjs/common';

/**
 * Largest video Oyinca accepts. Bounded by TikTok's single-chunk FILE_UPLOAD
 * (publishTikTokVideo sends the file in one chunk; TikTok allows one chunk up
 * to 64 MB). Gemini analyses videos above INLINE_MEDIA_BYTES through its
 * Files API (up to 2 GB), so analysis is not the limit.
 */
export const MAX_VIDEO_ANALYSIS_BYTES = 64_000_000;
/** Largest video for brands whose files live on R2 (range reads, chunked TikTok upload, streamed analysis). */
export const MAX_LARGE_VIDEO_BYTES = 1_000_000_000; // decimal MB, the safe reading of TikTok's limit
/** Media up to this size is sent to Gemini inline; larger videos go through the Files API. */
export const INLINE_MEDIA_BYTES = 14 * 1024 * 1024;

/**
 * `large` is true only for files held on R2, which the large-video pipeline
 * (range reads, chunked TikTok upload, streamed analysis) is built for. Blob
 * files keep the 64 MB cap because Blob transfer on Hobby is limited.
 */
export function assertSupportedVideoSize(mimeType: string, bytes: number, large = false): void {
  const cap = large ? MAX_LARGE_VIDEO_BYTES : MAX_VIDEO_ANALYSIS_BYTES;
  if (mimeType?.toLowerCase().startsWith('video/') && bytes > cap) {
    throw new BadRequestException(large
      ? 'Videos can be up to 1 GB. Upload a compressed or shorter version.'
      : 'Videos can be up to 64 MB. Upload a compressed or shorter version.');
  }
}
