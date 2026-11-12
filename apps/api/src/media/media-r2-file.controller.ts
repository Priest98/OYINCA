import { Controller, Get, NotFoundException, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { StorageService } from '../storage/storage.service';
import { R2_ROUTE, isSafeR2Key } from '../storage/r2-urls';

/** Raster images and the video types Oyinca accepts; never HTML, SVG or scripts. */
const SERVABLE_CONTENT_TYPE = /^(image\/(jpeg|png|gif|webp)|video\/(mp4|quicktime|webm))(;|$)/;
const VIDEO_EXT = /\.(mp4|mov|m4v|webm)$/i;
const RANGE = /^bytes=\d*-\d*$/;

/**
 * Serves files held in the private R2 bucket through Oyinca's own domain
 * (`/api/media/r2/<brandId>/<file>`), with HTTP Range support. TikTok only pulls
 * from the verified domain, the dashboard shows media from here, and AI
 * providers fetch from here. Keys carry a random suffix, so the URL is as
 * unguessable as the public Blob URLs it replaces.
 */
// Public, cacheable file route: a library of thumbnails must not trip the per-IP rate limit.
@SkipThrottle()
@Controller('media')
export class MediaR2FileController {
  constructor(private readonly storage: StorageService) {}

  @Get('r2/*')
  async serve(@Req() req: Request, @Res() res: Response) {
    const idx = req.originalUrl.indexOf(R2_ROUTE);
    const key = idx >= 0 ? req.originalUrl.slice(idx + R2_ROUTE.length).split('?')[0] : '';
    if (!isSafeR2Key(key) || !this.storage.r2.isConfigured()) throw new NotFoundException();

    // A browser playing a video in the dashboard is sent straight to a short-lived
    // signed R2 link, so the video bytes do not pass through (and bill against)
    // the web host. TikTok and the AI providers do not send this header and are
    // still served from our own verified domain below.
    if (req.headers['sec-fetch-dest'] === 'video' && VIDEO_EXT.test(key)) {
      try {
        const signed = await this.storage.r2.presignGet(key, 60 * 60);
        res.setHeader('Cache-Control', 'private, max-age=600');
        res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
        res.redirect(302, signed);
        return;
      } catch {
        // Fall through and stream it ourselves.
      }
    }

    const rangeHeader = typeof req.headers.range === 'string' && RANGE.test(req.headers.range) ? req.headers.range : undefined;
    const object = await this.storage.r2.getStream(key, rangeHeader);
    if (!object) throw new NotFoundException();
    if (!SERVABLE_CONTENT_TYPE.test(object.contentType.toLowerCase())) {
      object.body.destroy();
      throw new NotFoundException();
    }

    res.status(object.status);
    res.setHeader('Content-Type', object.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    // Keys are never rewritten, so the content behind one is immutable.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    // Vercel's edge cache answers a Range request for a cached object with the
    // whole file (200), which breaks seeking and re-sends large videos in full.
    // Videos therefore skip the edge cache (browsers still cache them); images
    // are small and stay edge-cached.
    if (object.contentType.toLowerCase().startsWith('video/')) res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
    if (object.contentLength !== undefined) res.setHeader('Content-Length', String(object.contentLength));
    if (object.contentRange) res.setHeader('Content-Range', object.contentRange);
    object.body.on('error', () => res.destroy());
    object.body.pipe(res);
  }
}
