/// <reference types="multer" />
import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { BlobStorageProvider } from './blob-provider';
import { R2StorageProvider } from './r2-provider';
import type { StorageProvider } from './storage-provider';

const NOT_CONFIGURED =
  'Media storage is not configured. Ask an admin to add BLOB_READ_WRITE_TOKEN to the API environment variables.';

/**
 * Media storage. Callers use this class only; the backend behind it is a
 * StorageProvider (Vercel Blob today, Cloudflare R2 in a later phase), so
 * moving files between backends never touches the callers.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  /** Backend for files the server writes itself (still Blob until Phase 4). */
  private readonly provider: StorageProvider = new BlobStorageProvider();
  /** R2 holds browser-uploaded files for brands it is enabled for. */
  readonly r2 = new R2StorageProvider();

  /** The backend that holds the file at this URL. */
  private providerFor(url: string): StorageProvider {
    return this.r2.owns(url) ? this.r2 : this.provider;
  }

  /**
   * R2 browser uploads are opt-in per brand through R2_ENABLED_BRANDS
   * (comma-separated brand ids, or `*`). Off for everyone by default.
   */
  r2EnabledFor(brandId: string): boolean {
    if (!this.r2.isConfigured()) return false;
    const list = (process.env.R2_ENABLED_BRANDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    return list.includes('*') || list.includes(brandId);
  }

  /** True when the URL points at a file held by one of our backends. */
  owns(url: string): boolean {
    return this.provider.owns(url) || this.r2.owns(url);
  }

  async inspectUpload(url: string) {
    const backend = this.providerFor(url);
    if (!backend.isConfigured()) throw new InternalServerErrorException('Media storage is not configured.');
    // Authoritative store metadata, rather than client-supplied size/type.
    return backend.head(url);
  }

  async uploadFile(file: Express.Multer.File, brandId: string): Promise<{ url: string; size: number; mimeType: string }> {
    if (!this.provider.isConfigured()) throw new InternalServerErrorException(NOT_CONFIGURED);

    const safeName = (file.originalname || 'upload').replace(/[^a-zA-Z0-9.\-_]/g, '_');
    const pathname = `${brandId}/${Date.now()}-${safeName}`;

    try {
      const stored = await this.provider.put(pathname, file.buffer, file.mimetype);
      return { url: stored.url, size: file.size, mimeType: file.mimetype };
    } catch (error: any) {
      this.logger.error(`Storage upload error: ${error?.message || error}`);
      throw new InternalServerErrorException(
        'We could not upload that file to storage. Please try again. If this keeps happening, the file may be too large or an unsupported format.',
      );
    }
  }

  /** Used by non-multer upload sources, e.g. files pulled in from Google Drive. */
  async uploadBuffer(buffer: Buffer, filename: string, mimeType: string, brandId: string): Promise<{ url: string; size: number; mimeType: string }> {
    if (!this.provider.isConfigured()) throw new InternalServerErrorException(NOT_CONFIGURED);

    const safeName = (filename || 'drive-file').replace(/[^a-zA-Z0-9.\-_]/g, '_');
    const pathname = `${brandId}/${Date.now()}-${safeName}`;

    try {
      const stored = await this.provider.put(pathname, buffer, mimeType);
      return { url: stored.url, size: buffer.byteLength, mimeType };
    } catch (error: any) {
      this.logger.error(`Storage upload (buffer) error: ${error?.message || error}`);
      throw new InternalServerErrorException('We could not save that file to storage.');
    }
  }

  /**
   * Uploads content to an EXACT pathname (no random suffix, no brandId
   * prefix) at the root of this Blob store. Only used for one-off,
   * externally-dictated filenames -- e.g. a TikTok domain-ownership
   * verification file, which must live at the literal path TikTok's portal
   * specifies for `pull_by_url` (photo posting) to be verifiable at all.
   * Every other upload path deliberately gets a random suffix to avoid
   * collisions; this is the one legitimate exception.
   */
  async uploadExact(pathname: string, content: string, contentType: string): Promise<{ url: string }> {
    if (!this.provider.isConfigured()) throw new InternalServerErrorException('Media storage is not configured.');
    const stored = await this.provider.put(pathname, content, contentType, { exact: true });
    return { url: stored.url };
  }

  async deleteFile(fileUrl: string): Promise<void> {
    const backend = fileUrl ? this.providerFor(fileUrl) : this.provider;
    if (!fileUrl || !backend.isConfigured()) return;
    try {
      await backend.delete(fileUrl);
    } catch (error: any) {
      // Deletion failures shouldn't block the caller's primary action (e.g.
      // marking a post published) — log and move on.
      this.logger.warn(`Storage delete error for ${fileUrl}: ${error?.message || error}`);
    }
  }
}
