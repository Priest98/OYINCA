import { getAppUrl } from '../common/app-url.util';

/**
 * Files held in Cloudflare R2 are private in the bucket and served through
 * Oyinca's own domain at this route. The URL stored on a MediaAsset is that
 * same-origin URL, so the dashboard, TikTok (which only pulls from the
 * verified domain), and the AI providers all keep working with plain https URLs.
 */
export const R2_ROUTE = '/api/media/r2/';

/** `<brandId>/<file>`: exactly two safe segments, no traversal. */
export function isSafeR2Key(key: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9._-]{1,200}$/.test(key) && !key.includes('..');
}

export function r2FileUrl(key: string): string {
  return `${getAppUrl()}${R2_ROUTE}${key}`;
}

/** The R2 key for one of our own R2 file URLs, or null for anything else. */
export function r2KeyFromUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.origin !== new URL(getAppUrl()).origin) return null;
    if (url.search || url.hash || url.username || url.password) return null;
    if (!url.pathname.startsWith(R2_ROUTE)) return null;
    const key = url.pathname.slice(R2_ROUTE.length);
    return isSafeR2Key(key) ? key : null;
  } catch {
    return null;
  }
}

export function isR2FileUrl(value: string): boolean {
  return r2KeyFromUrl(value) !== null;
}
