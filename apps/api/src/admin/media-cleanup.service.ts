import { Injectable, Logger } from '@nestjs/common';
import { PostStatus, TargetStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { deleteStoredFiles, storedFileUrls } from '../media/stored-files';

export interface MediaCleanupReport {
  dryRun: boolean;
  publishedAssetsFreed: number;
  leftoverCopyAssets: number;
  files: number;
  bytes: number;
  skippedSharedUrls: number;
}

/**
 * One-off cleanup of files left behind before publishing freed every stored
 * file (see finalizeIfComplete and media/stored-files.ts):
 *  1. media of fully published posts that still keeps its original
 *     (TikTok posts used to keep originals indefinitely), and
 *  2. optimized copies/thumbnails of media whose original was already freed.
 * Only posts whose every target is PUBLISHED are touched, so nothing that can
 * still be retried loses its files. A URL still referenced by any other asset
 * or copy is never deleted. Dry run reports without changing anything.
 */
@Injectable()
export class MediaCleanupService {
  private readonly logger = new Logger(MediaCleanupService.name);
  static readonly BATCH = 200;

  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService) {}

  async cleanupPublishedLeftovers(dryRun: boolean): Promise<MediaCleanupReport> {
    // 1. Assets whose posts are all fully published, still holding an original.
    const candidates = await this.prisma.mediaAsset.findMany({
      where: { blobUrl: { not: null }, status: 'PUBLISHED', postMedia: { some: {} } },
      select: { id: true, postMedia: { select: { post: { select: { status: true, targets: { select: { status: true } } } } } } },
      take: MediaCleanupService.BATCH,
    });
    const publishedIds = candidates
      .filter((a) => a.postMedia.every(({ post }) => post.status === PostStatus.PUBLISHED
        && post.targets.length > 0 && post.targets.every((t) => t.status === TargetStatus.PUBLISHED)))
      .map((a) => a.id);

    // 2. Assets already freed whose optimized copies are still stored.
    const leftovers = await this.prisma.mediaAsset.findMany({
      where: { blobUrl: null, optimizedVersions: { some: {} } },
      select: { id: true },
      take: MediaCleanupService.BATCH,
    });
    const leftoverIds = leftovers.map((a) => a.id);

    const assetIds = [...publishedIds, ...leftoverIds];
    const candidateUrls = await storedFileUrls(this.prisma, assetIds);

    // Never delete a URL another asset or copy still uses.
    const [sharedAssets, sharedCopies] = await Promise.all([
      this.prisma.mediaAsset.findMany({ where: { id: { notIn: assetIds }, blobUrl: { in: candidateUrls } }, select: { blobUrl: true } }),
      this.prisma.optimizedMediaAsset.findMany({
        where: { mediaAssetId: { notIn: assetIds }, OR: [{ blobUrl: { in: candidateUrls } }, { thumbnailUrl: { in: candidateUrls } }] },
        select: { blobUrl: true, thumbnailUrl: true },
      }),
    ]);
    const shared = new Set<string>([
      ...sharedAssets.map((a) => a.blobUrl!),
      ...sharedCopies.flatMap((c) => [c.blobUrl, c.thumbnailUrl]).filter((u): u is string => !!u),
    ]);
    const urls = candidateUrls.filter((u) => !shared.has(u));

    const [originalBytes, copyBytes] = await Promise.all([
      this.prisma.mediaAsset.aggregate({ where: { id: { in: publishedIds } }, _sum: { sizeBytes: true } }),
      this.prisma.optimizedMediaAsset.aggregate({ where: { mediaAssetId: { in: assetIds }, passthrough: false }, _sum: { sizeBytes: true } }),
    ]);
    const report: MediaCleanupReport = {
      dryRun,
      publishedAssetsFreed: publishedIds.length,
      leftoverCopyAssets: leftoverIds.length,
      files: urls.length,
      bytes: (originalBytes._sum.sizeBytes ?? 0) + (copyBytes._sum.sizeBytes ?? 0),
      skippedSharedUrls: candidateUrls.length - urls.length,
    };
    if (dryRun || !assetIds.length) return report;

    // Records first, then files: a failure never leaves a record pointing at a deleted file.
    await this.prisma.$transaction([
      this.prisma.mediaAsset.updateMany({ where: { id: { in: publishedIds } }, data: { blobUrl: null } }),
      this.prisma.optimizedMediaAsset.deleteMany({ where: { mediaAssetId: { in: assetIds } } }),
    ]);
    await deleteStoredFiles(this.storage, urls);
    this.logger.log(`Media cleanup freed ${report.files} files (${report.bytes} bytes) from ${assetIds.length} assets.`);
    return report;
  }
}
