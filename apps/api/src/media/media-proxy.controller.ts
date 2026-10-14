import { Controller, Get, NotFoundException, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Readable } from 'stream';

/**
 * Streams Oyinca's Vercel Blob storage content through the app's own
 * primary domain (whatever APP_URL is set to -- oyinca.com in production;
 * see app-url.util.ts) itself.
 *
 * Why this exists: TikTok's photo-post endpoint only supports
 * PULL_FROM_URL (see publishTikTokPhoto in publishing.service.ts), which
 * requires verifying, in the TikTok Developer Portal, whatever domain the
 * image URLs actually live on. That domain is Vercel Blob storage
 * (*.public.blob.vercel-storage.com) -- and that domain turns out to be
 * unverifiable there in practice: TikTok's "Verify domains" check expects
 * either a DNS TXT record at the domain root (impossible -- Vercel, not
 * Oyinca, owns vercel-storage.com) or a file reachable at the bare domain
 * root `https://<store>.public.blob.vercel-storage.com/` (confirmed
 * empty/unservable -- Blob storage has no concept of a root "index"
 * document; it only ever responds at a blob's own exact stored pathname).
 * Every filename-convention workaround tried still failed for this reason.
 *
 * The app's own domain, by contrast, is verified with TikTok via the
 * DNS-record method (a tiktok-developers-site-verification=<token> TXT
 * record at the domain's root -- not a hosted file), and per TikTok's own
 * docs, that covers every path under the domain and its subdomains, not
 * just an exact URL. So instead of trying to verify Blob storage directly,
 * this proxies Blob content through a path on the domain that's already
 * verified -- `${getAppUrl()}/api/media/proxy/<same-pathname-blob-was-
 * stored-at>` fetches and streams back the matching blob.
 * publishTikTokPhoto rewrites photo URLs to this form before calling
 * TikTok's API.
 *
 * NOTE: this domain verification is tied to whatever host APP_URL points
 * at. If APP_URL is ever repointed to a new domain (e.g. a rebrand), that
 * new domain must be re-verified in the TikTok Developer Portal (DNS TXT
 * record) before photo publishing will work again -- verification does
 * NOT carry over automatically from the old domain.
 *
 * Matches any pathname rather than validating against known MediaAsset
 * rows, so it keeps working for any current or future blob without a
 * matching code change. The underlying blobs are already `access: 'public'`
 * (see storage.service.ts), so this exposes nothing new -- but because it
 * serves content from Oyinca's own verified domain, it only serves images
 * (the one thing TikTok pulls through it) and rejects path tricks, so the
 * domain can't be used to host arbitrary files such as HTML or scripts.
 */
const BLOB_STORAGE_ORIGIN = 'https://nngbo9dlq90oakni.public.blob.vercel-storage.com';
const ROUTE_PREFIX = '/api/media/proxy/';
/** Only raster images TikTok photo posts accept; never SVG/HTML/scripts. */
const PROXYABLE_CONTENT_TYPE = /^image\/(jpeg|jpg|png|webp)(;|$)/;

/** A plain blob pathname: no traversal, query, fragment, or encoded slashes. */
export function isSafeProxyPath(suffix: string): boolean {
  if (!suffix || suffix.length > 512) return false;
  if (/[?#\\]|%2f|%5c|%2e/i.test(suffix)) return false;
  return suffix.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

@Controller('media')
export class MediaProxyController {
  @Get('proxy/*')
  async proxyBlob(@Req() req: Request, @Res() res: Response) {
    const idx = req.originalUrl.indexOf(ROUTE_PREFIX);
    const suffix = idx >= 0 ? req.originalUrl.slice(idx + ROUTE_PREFIX.length) : '';
    if (!isSafeProxyPath(suffix)) {
      throw new NotFoundException();
    }

    const upstream = await fetch(`${BLOB_STORAGE_ORIGIN}/${suffix}`);
    if (!upstream.ok || !upstream.body) {
      res.status(upstream.status || 404).end();
      return;
    }
    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!PROXYABLE_CONTENT_TYPE.test(contentType)) {
      await upstream.body.cancel().catch(() => {});
      res.status(404).end();
      return;
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Blob content is immutable once written (uploads always get a new
    // pathname -- see storage.service.ts's addRandomSuffix: true), so this
    // is safe to cache hard at any layer (browser, CDN, TikTok's own
    // fetcher) between here and the origin.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    const length = upstream.headers.get('content-length');
    if (length) res.setHeader('Content-Length', length);
    // Stream rather than buffer: originals can be hundreds of megabytes and
    // buffering them held the whole file in serverless memory.
    const body = Readable.fromWeb(upstream.body as any);
    body.on('error', () => res.destroy());
    body.pipe(res);
  }
}
