import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramService } from '../common/telegram.service';

/**
 * Vercel Blob on Hobby includes 1 GB of storage, 10 GB of transfer, 2,000
 * advanced operations (uploads count, each multipart part counts) and 10,000
 * simple operations a month. Exceeding ANY of them blocks Blob for 30 days:
 * uploads refuse and publishing can't read files.
 *
 * This service reports what we can see from our own records
 * (MediaAsset + OptimizedMediaAsset) and warns via Telegram when it
 * crosses WARN_RATIO. It cannot see Vercel's own transfer/operation
 * counters -- only Vercel's dashboard has those -- so the warning is
 * conservative: the real usage is always at least this.
 */
@Injectable()
export class StorageUsageService {
  private readonly logger = new Logger(StorageUsageService.name);

  static readonly HOBBY_STORAGE_GB = 1;
  static readonly WARN_RATIO = 0.7;

  constructor(private readonly prisma: PrismaService, private readonly telegram: TelegramService) {}

  async snapshot(): Promise<{ storedBytes: number; storedFiles: number; storageGB: number; hobbyRatio: number; warn: boolean }> {
    // Only files that still have a live blob URL count toward storage.
    // Optimized copies that aren't passthroughs are extra copies on disk.
    const [assets, copies] = await Promise.all([
      this.prisma.mediaAsset.aggregate({ where: { blobUrl: { not: null } }, _count: { _all: true }, _sum: { sizeBytes: true } }),
      this.prisma.optimizedMediaAsset.aggregate({ where: { passthrough: false, blobUrl: { not: '' } }, _count: { _all: true }, _sum: { sizeBytes: true } }),
    ]);
    const storedBytes = (assets._sum.sizeBytes ?? 0) + (copies._sum.sizeBytes ?? 0);
    const storedFiles = (assets._count._all ?? 0) + (copies._count._all ?? 0);
    const storageGB = storedBytes / 1_000_000_000;
    const hobbyRatio = storageGB / StorageUsageService.HOBBY_STORAGE_GB;
    return { storedBytes, storedFiles, storageGB, hobbyRatio, warn: hobbyRatio >= StorageUsageService.WARN_RATIO };
  }

  /**
   * Called daily from the cron. Only the first crossing of WARN_RATIO per
   * day is sent (Telegram deduplicates by text anyway, but this keeps the
   * log clean). Silent if usage is fine.
   */
  async checkAndAlert(): Promise<{ warned: boolean; storageGB: number }> {
    const s = await this.snapshot();
    if (!s.warn) return { warned: false, storageGB: s.storageGB };
    const text = `Oyinca storage at ${(s.hobbyRatio * 100).toFixed(0)}% of Hobby limit (${s.storageGB.toFixed(2)} / ${StorageUsageService.HOBBY_STORAGE_GB} GB, ${s.storedFiles} files).\n\nAt 100% Vercel blocks Blob for 30 days (no uploads, no publishing). Check Vercel → Storage → Blob for the live transfer and operation counters too.`;
    await this.telegram.send(text).catch((e: any) => this.logger.warn(`storage warning send failed: ${e?.message || e}`));
    return { warned: true, storageGB: s.storageGB };
  }
}
