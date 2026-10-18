import { BadRequestException } from '@nestjs/common';

/**
 * Largest video Oyinca accepts. Bounded by TikTok's single-chunk FILE_UPLOAD
 * (publishTikTokVideo sends the file in one chunk; TikTok allows one chunk up
 * to 64 MB). Gemini analyses videos above INLINE_MEDIA_BYTES through its
 * Files API (up to 2 GB), so analysis is not the limit.
 */
export const MAX_VIDEO_ANALYSIS_BYTES = 64_000_000; // decimal MB, the safe reading of TikTok's limit
/** Media up to this size is sent to Gemini inline; larger videos go through the Files API. */
export const INLINE_MEDIA_BYTES = 14 * 1024 * 1024;

export function assertSupportedVideoSize(mimeType: string, bytes: number): void {
  if (mimeType?.toLowerCase().startsWith('video/') && bytes > MAX_VIDEO_ANALYSIS_BYTES) {
    throw new BadRequestException('Videos can be up to 64 MB. Upload a compressed or shorter version.');
  }
}
