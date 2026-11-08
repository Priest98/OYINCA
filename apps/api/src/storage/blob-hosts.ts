/**
 * The one place that knows what a Vercel Blob URL looks like. Before this
 * file the store host was copied into six places (media proxy, publishing,
 * Gemini, upload registration, next.config and the storage service).
 */
export const BLOB_HOST_PATTERN = /^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/;

/** Oyinca's current Blob store. Override with BLOB_PUBLIC_ORIGIN if the store changes. */
const DEFAULT_BLOB_ORIGIN = 'https://nngbo9dlq90oakni.public.blob.vercel-storage.com';

/** Public origin of Oyinca's own Blob store. */
export function blobPublicOrigin(): string {
  const configured = process.env.BLOB_PUBLIC_ORIGIN;
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === 'https:' && BLOB_HOST_PATTERN.test(url.hostname)) return url.origin;
    } catch {
      // fall through to the default
    }
  }
  return DEFAULT_BLOB_ORIGIN;
}

/** True for any https URL on a Vercel Blob public host. */
export function isBlobUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && BLOB_HOST_PATTERN.test(url.hostname) && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

/** The pathname of a file in Oyinca's own store, or null for anything else. */
export function ownBlobPathname(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.origin !== blobPublicOrigin()) return null;
    return url.pathname.replace(/^\//, '');
  } catch {
    return null;
  }
}
