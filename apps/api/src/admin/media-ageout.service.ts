import { Injectable, Logger } from '@nestjs/common';
import { MediaStatus, PostStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { deleteStoredFiles, storedFileUrls } from '../media/stored-files';

/**
 * Deletes media files that have been sitting around unused. Reasons to run
 * this:
 *  - Uploads that failed to publish keep their file forever otherwise. Each
 *    one is 10-250 MB; 33 such files were building up as of 6 Nov.
 *  - Files uploaded by the browser but never registered (the tab closed
 *    before the register call reached the server) are untracked until a
 *    bucket-level rule removes them.
 *  - Scheduled posts that have been cancelled or orphaned.
 *
 * Only files past AGE_OUT_DAYS are touched, so the normal upload-approve
 * cycle (same day) never collides with it. "Unused" means: never attached
 * to a post, or attached to a post that is cancelled, needs approval or
 * has sat in FAILED long enough to clearly not be coming back.
 *
 * Nothing that is actively waiting to publish (SCHEDULED, PUBLISHING) is
 * removed. PUBLISHED assets already get their files freed in publishing
 * (see MediaCleanupService for recovery of any that were missed).
 */
@Injectable()
export class MediaAgeOutService {
  private readonly logger = new Logger(MediaAgeOutService.name);

  /** Files older than this with no live use (abandoned drafts, quiet approvals) are deleted. */
  static readonly AGE_OUT_DAYS = 30;
  /**
   * Media of a failed upload or a failed/rejected post is deleted after this
   * grace period. A retry moves the post back to SCHEDULED/PUBLISHING, which
   * is never touched, so only media that was not retried is removed.
   */
  static readonly FAILED_GRACE_DAYS = 2;
  /** Hard cap per run, so one long run can't hog the function's budget. */
  static readonly BATCH = 200;

  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService) {}

  async run(dryRun: boolean): Promise<{ dryRun: boolean; freed: number; files: number; bytes: number; skippedShared: number }> {
    const cutoff = new Date(Date.now() - MediaAgeOutService.AGE_OUT_DAYS * 86_400_000);
    const failedCutoff = new Date(Date.now() - MediaAgeOutService.FAILED_GRACE_DAYS * 86_400_000);
    // Candidates: still holding a file, old enough, and not currently in
    // flight. A post that is cancelled or needs approval and has gone quiet
    // for a month is treated as abandoned.
    const assets = await this.prisma.mediaAsset.findMany({
      where: {
        blobUrl: { not: null },
        OR: [
          // Failed upload, or every post it was on failed or was rejected: short grace.
          { updatedAt: { lt: failedCutoff }, status: MediaStatus.FAILED },
          { updatedAt: { lt: failedCutoff }, postMedia: { some: {}, every: { post: { status: { in: [PostStatus.REJECTED, PostStatus.FAILED] } } } } },
          // Anything else unused (never attached, awaiting approval, draft): a month.
          { updatedAt: { lt: cutoff }, postMedia: { none: {} } },
          { updatedAt: { lt: cutoff }, postMedia: { every: { post: { status: { in: [PostStatus.REJECTED, PostStatus.FAILED, PostStatus.NEEDS_APPROVAL, PostStatus.DRAFT] } } } } },
        ],
        NOT: { postMedia: { some: { post: { status: { in: [PostStatus.SCHEDULED, PostStatus.PUBLISHING, PostStatus.PUBLISHED] } } } } },
      },
      select: { id: true, sizeBytes: true },
      take: MediaAgeOutService.BATCH,
    });
    const assetIds = assets.map((a) => a.id);
    if (!assetIds.length) {
      return { dryRun, freed: 0, files: 0, bytes: 0, skippedShared: 0 };
    }

    const candidateUrls = await storedFileUrls(this.prisma, assetIds);
    // Never delete a URL another (live) asset or optimized copy uses.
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
    const bytes = assets.reduce((n, a) => n + (a.sizeBytes ?? 0), 0);
    const report = { dryRun, freed: assetIds.length, files: urls.length, bytes, skippedShared: candidateUrls.length - urls.length };
    if (dryRun) return report;

    // Rows first so a later file deletion that fails doesn't leave a record pointing nowhere.
    await this.prisma.$transaction([
      this.prisma.mediaAsset.updateMany({ where: { id: { in: assetIds } }, data: { blobUrl: null } }),
      this.prisma.optimizedMediaAsset.deleteMany({ where: { mediaAssetId: { in: assetIds } } }),
    ]);
    await deleteStoredFiles(this.storage, urls);
    this.logger.log(`Media age-out freed ${report.files} files (${report.bytes} bytes) from ${assetIds.length} assets older than ${MediaAgeOutService.AGE_OUT_DAYS} days.`);
    return report;
  }
}
