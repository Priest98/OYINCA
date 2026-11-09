import { errorText } from './errors';
// Pure helpers for browser-to-Blob uploads. Kept free of React and browser
// globals so tests can run them directly.
//
// The upload token route (app/api/media-upload-token) decides image vs video
// from the upload path's extension, while the browser knows the file's MIME
// type. Phone pickers sometimes hand over a photo whose name has no image
// extension; the token route then applied the (then 14 MB) video cap and Blob showed
// "File is too large, the file length cannot be greater than 14680064 bytes".
// uploadPathname() makes the path's extension always agree with the MIME type.

export const MAX_SIZE_BYTES = 500 * 1024 * 1024;
/** Matches the server's video-analysis limit (MAX_VIDEO_ANALYSIS_BYTES). */
export const MAX_VIDEO_SIZE_BYTES = 64_000_000;
/** Cap for brands on R2 (the server's upload policy decides who gets it). */
export const MAX_LARGE_VIDEO_SIZE_BYTES = 1_000_000_000;
/** Above this, Blob's multipart upload is used: parts are retried on a flaky mobile connection. */
export const MULTIPART_THRESHOLD_BYTES = 8 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};
const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
};
const IMAGE_EXT = /\.(jpe?g|png|gif|webp)$/i;
const VIDEO_EXT = /\.(mp4|mov|webm)$/i;

export interface FileLike { name: string; type: string; size: number }
export interface UploadPolicy { maximumSizeInBytes: number; maximumVideoSizeInBytes: number }

function extOf(name: string): string {
  const m = /\.[a-z0-9]+$/i.exec(name);
  return m ? m[0].toLowerCase() : '';
}

/** The file's content type: the browser's MIME type, or one derived from the extension. */
export function contentTypeOf(file: FileLike): string {
  const type = (file.type || '').toLowerCase();
  // A specific type the browser reported wins (an image/heic named .jpg stays unsupported).
  // Only an empty or generic type falls back to the extension.
  if (type && type !== 'application/octet-stream') return type;
  return MIME_BY_EXT[extOf(file.name)] || type;
}

export function mediaKind(file: FileLike): 'image' | 'video' | null {
  const type = contentTypeOf(file);
  if (type.startsWith('image/') && EXT_BY_MIME[type]) return 'image';
  if (type.startsWith('video/') && EXT_BY_MIME[type]) return 'video';
  return null;
}

export function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/** `<brand>/<timestamp>-<name>` whose extension always matches the file's kind. */
export function uploadPathname(brandId: string, file: FileLike, now: number = Date.now()): string {
  let name = sanitizeFilename(file.name).replace(/^\.+/, '') || 'upload';
  const kind = mediaKind(file);
  const matches = kind === 'image' ? IMAGE_EXT.test(name) : kind === 'video' ? VIDEO_EXT.test(name) : true;
  if (!matches) name += EXT_BY_MIME[contentTypeOf(file)];
  return `${brandId}/${now}-${name}`;
}

function mb(bytes: number): string {
  return `${Math.floor(bytes / 1_000_000)} MB`;
}

/** Checks a file before any bytes are sent. Returns the user-facing reason when it cannot be uploaded. */
export function checkFile(file: FileLike, policy?: UploadPolicy | null): { ok: true } | { ok: false; reason: string } {
  const kind = mediaKind(file);
  if (!kind) {
    return { ok: false, reason: 'Unsupported file type. Allowed: JPG, PNG, GIF, WEBP images and MP4, MOV, WebM videos.' };
  }
  // Brands whose files live on R2 get a larger video cap from the server's upload policy.
  const largeVideoCap = policy && policy.maximumVideoSizeInBytes > MAX_VIDEO_SIZE_BYTES ? policy.maximumVideoSizeInBytes : 0;
  if (kind === 'video' && !largeVideoCap && file.size > MAX_VIDEO_SIZE_BYTES) {
    return { ok: false, reason: `This video is ${mb(file.size)}. Videos can be up to 64 MB. Export a shorter or compressed MP4 and try again.` };
  }
  if (kind === 'video' && largeVideoCap && file.size > MAX_LARGE_VIDEO_SIZE_BYTES) {
    return { ok: false, reason: `This video is ${mb(file.size)}. Videos can be up to 1 GB. Export a shorter or compressed MP4 and try again.` };
  }
  if (!(kind === 'video' && largeVideoCap) && file.size > MAX_SIZE_BYTES) {
    return { ok: false, reason: `File is too large (max ${mb(MAX_SIZE_BYTES)}).` };
  }
  if (policy) {
    const limit = kind === 'video' ? policy.maximumVideoSizeInBytes : policy.maximumSizeInBytes;
    if (file.size > limit) {
      return { ok: false, reason: `Not enough storage left for this ${mb(file.size)} file (${mb(policy.maximumSizeInBytes)} free). Delete media or upgrade your plan.` };
    }
  }
  return { ok: true };
}

/** Turns Blob/network errors into a message a creator can act on. */
export function friendlyUploadError(err: unknown, cancelledByUser = false): string {
  const message = errorText(err) || '';
  if (cancelledByUser) return 'Upload cancelled.';
  if (/too large|cannot be greater than/i.test(message)) {
    return 'This file is larger than allowed. Videos can be up to 64 MB; compress or shorten it and try again.';
  }
  if (/storage is full/i.test(message)) return 'Your storage is full. Delete media or upgrade your plan.';
  if (/content type|not allowed/i.test(message) && /blob/i.test(message)) {
    return 'Unsupported file type. Allowed: JPG, PNG, GIF, WEBP images and MP4, MOV, WebM videos.';
  }
  if ((err as { name?: unknown } | null)?.name === 'AbortError' || /aborted|fetch|network|timed? ?out/i.test(message) || err instanceof TypeError) {
    return 'The upload was interrupted (weak or changing connection). Keep this page open and tap Retry upload.';
  }
  return message.replace(/^Vercel Blob:\s*/i, '') || 'Upload failed. Try again.';
}
