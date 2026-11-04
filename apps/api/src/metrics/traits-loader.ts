import { normalizeTraits, type ContentTraits } from '../business-brain/content-traits';

/**
 * Content traits for TikTok videos Oyinca published: PlatformVideo.postTargetId
 * -> PostTarget.postId -> the post's first media item -> MediaAsset.contentTraits.
 * Videos posted outside Oyinca have no upload behind them, so no traits.
 * Three bounded queries with explicit row types (no nested include, which
 * the deployed type check struggles with).
 */
type TraitsPrisma = {
  postTarget: { findMany: (a: any) => Promise<any[]> };
  postMedia: { findMany: (a: any) => Promise<any[]> };
  mediaAsset: { findMany: (a: any) => Promise<any[]> };
};

export async function loadTraitsByPostTarget(prisma: TraitsPrisma, postTargetIds: (string | null | undefined)[]): Promise<Map<string, ContentTraits>> {
  const ids = [...new Set(postTargetIds.filter((x): x is string => !!x))];
  const result = new Map<string, ContentTraits>();
  if (!ids.length) return result;
  const targets = (await prisma.postTarget.findMany({ where: { id: { in: ids } }, select: { id: true, postId: true } })) as { id: string; postId: string }[];
  const postIds = [...new Set(targets.map((t) => t.postId))];
  if (!postIds.length) return result;
  const media = (await prisma.postMedia.findMany({ where: { postId: { in: postIds } }, select: { postId: true, assetId: true, order: true } })) as { postId: string; assetId: string; order: number }[];
  const firstAsset = new Map<string, { assetId: string; order: number }>();
  for (const m of media) {
    const cur = firstAsset.get(m.postId);
    if (!cur || m.order < cur.order) firstAsset.set(m.postId, { assetId: m.assetId, order: m.order });
  }
  const assetIds = [...new Set([...firstAsset.values()].map((v) => v.assetId))];
  if (!assetIds.length) return result;
  const assets = (await prisma.mediaAsset.findMany({ where: { id: { in: assetIds } }, select: { id: true, contentTraits: true } })) as { id: string; contentTraits: unknown }[];
  const traitsByAsset = new Map<string, ContentTraits>();
  for (const a of assets) {
    const t = normalizeTraits(a.contentTraits);
    if (t) traitsByAsset.set(a.id, t);
  }
  for (const t of targets) {
    const asset = firstAsset.get(t.postId);
    const traits = asset ? traitsByAsset.get(asset.assetId) : undefined;
    if (traits) result.set(t.id, traits);
  }
  return result;
}

/** Attaches traits to history rows that came from Oyinca posts. */
export async function withTraits<T extends { postTargetId?: string | null }>(prisma: TraitsPrisma, rows: T[]): Promise<(T & { traits: ContentTraits | null })[]> {
  const map = await loadTraitsByPostTarget(prisma, rows.map((r) => r.postTargetId));
  return rows.map((r) => ({ ...r, traits: (r.postTargetId && map.get(r.postTargetId)) || null }));
}
