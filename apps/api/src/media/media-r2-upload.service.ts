import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { StorageService } from '../storage/storage.service';
import { R2_MAX_PARTS, R2_PART_BYTES } from '../storage/r2-provider';
import { isSafeR2Key, r2FileUrl } from '../storage/r2-urls';
import { MediaService, assertAllowedMimeType } from './media.service';

/**
 * Browser-direct multipart uploads to Cloudflare R2. The server decides what
 * may be uploaded (brand, type, size cap) and signs short-lived part URLs; the
 * browser PUTs the parts straight to R2 and the file then goes through the
 * normal /media/register path, which re-checks everything against the stored object.
 */
@Injectable()
export class MediaR2UploadService {
  private readonly logger = new Logger(MediaR2UploadService.name);

  constructor(private readonly storage: StorageService, private readonly media: MediaService) {}

  private requireEnabled(brandId: string) {
    if (!this.storage.r2EnabledFor(brandId)) throw new BadRequestException('This upload method is not available.');
  }

  /** The key must be one of this brand's. */
  private requireOwnKey(brandId: string, key: string) {
    if (!isSafeR2Key(key) || !key.startsWith(`${brandId}/`)) throw new BadRequestException('This upload does not belong to this brand.');
  }

  async start(brandId: string, dto: { filename: string; mimeType: string; size: number }) {
    this.requireEnabled(brandId);
    assertAllowedMimeType(dto.mimeType);
    const policy = await this.media.getUploadPolicy(brandId);
    const isImage = dto.mimeType.toLowerCase().startsWith('image/');
    const cap = isImage ? policy.maximumSizeInBytes : policy.maximumVideoSizeInBytes;
    if (dto.size > cap) {
      throw new BadRequestException(`This file is larger than the ${Math.floor(cap / 1_000_000)} MB limit for your plan.`);
    }
    const partCount = Math.ceil(dto.size / R2_PART_BYTES);
    if (partCount > R2_MAX_PARTS) throw new BadRequestException('This file is too large.');

    const r2 = this.storage.r2;
    const key = r2.newUploadKey(brandId, dto.filename);
    const uploadId = await r2.createMultipart(key, dto.mimeType.toLowerCase());
    const urls = await Promise.all(Array.from({ length: partCount }, (_, i) => r2.presignPart(key, uploadId, i + 1)));
    this.logger.log(`R2 upload started: brand=${brandId} parts=${partCount} size=${dto.size}`);
    return { key, uploadId, partSize: R2_PART_BYTES, partCount, urls, url: r2FileUrl(key) };
  }

  async sign(brandId: string, dto: { key: string; uploadId: string; partNumbers: number[] }) {
    this.requireEnabled(brandId);
    this.requireOwnKey(brandId, dto.key);
    const urls = await Promise.all(dto.partNumbers.map((n) => this.storage.r2.presignPart(dto.key, dto.uploadId, n)));
    return { urls };
  }

  async complete(brandId: string, dto: { key: string; uploadId: string; parts: { partNumber: number; etag: string }[] }) {
    this.requireEnabled(brandId);
    this.requireOwnKey(brandId, dto.key);
    try {
      await this.storage.r2.completeMultipart(dto.key, dto.uploadId, dto.parts);
    } catch (error: any) {
      this.logger.warn(`R2 complete failed: brand=${brandId} ${error?.name || ''} ${error?.message || error}`);
      throw new BadRequestException('We could not finish that upload. Please try again.');
    }
    return { url: r2FileUrl(dto.key) };
  }

  async abort(brandId: string, dto: { key: string; uploadId: string }) {
    this.requireEnabled(brandId);
    this.requireOwnKey(brandId, dto.key);
    await this.storage.r2.abortMultipart(dto.key, dto.uploadId).catch((error: any) => {
      this.logger.warn(`R2 abort failed: ${error?.message || error}`);
    });
    return { ok: true };
  }
}
