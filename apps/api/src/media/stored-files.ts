/**
 * Every file Oyinca stores for a media asset: the original upload plus each
 * platform-optimized copy and video thumbnail (OptimizedMediaAsset). All of
 * them are public Blob URLs, so freeing an asset's storage must delete all
 * of them; deleting only the original leaves the copies publicly reachable
 * and, once their rows cascade away, untracked forever.
 *
 * A "passthrough" optimized row reuses the original's URL, so URLs are
 * de-duplicated before deleting.
 */
type PrismaLike = {
  mediaAsset: {
    findMany(args: any): Promise<Array<{ blobUrl: string | null; optimizedVersions?: Array<{ blobUrl: string | null; thumbnailUrl: string | null }> }>>;
  };
};

export async function storedFileUrls(prisma: PrismaLike, assetIds: string[]): Promise<string[]> {
  if (!assetIds.length) return [];
  const assets = await prisma.mediaAsset.findMany({
    where: { id: { in: assetIds } },
    select: { blobUrl: true, optimizedVersions: { select: { blobUrl: true, thumbnailUrl: true } } },
  });
  const urls = new Set<string>();
  for (const asset of assets) {
    if (asset.blobUrl) urls.add(asset.blobUrl);
    for (const version of asset.optimizedVersions || []) {
      if (version.blobUrl) urls.add(version.blobUrl);
      if (version.thumbnailUrl) urls.add(version.thumbnailUrl);
    }
  }
  return [...urls];
}

/** StorageService.deleteFile logs and swallows its own errors, so this never throws. */
export async function deleteStoredFiles(storage: { deleteFile(url: string): Promise<void> }, urls: string[]): Promise<void> {
  await Promise.allSettled(urls.map((url) => storage.deleteFile(url)));
}
