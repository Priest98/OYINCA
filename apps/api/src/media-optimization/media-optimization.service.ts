import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { directReadUrl } from '../storage/r2-provider';
import { OptimizerRegistryService } from './optimizers/optimizer-registry.service';
import { ImageOptimizationEngine } from './engines/image-optimization.engine';
import { VideoOptimizationEngine } from './engines/video-optimization.engine';
import { probeVideo } from './video-probe';
import { convertForTikTok, tiktokConversionHelps } from './tiktok-video-convert';
import { Readable } from 'stream';
import { AI_PREVIEW_PLATFORM, PREVIEW_MIME, PREVIEW_PENDING_MS, PreviewSource, aiPreviewState, makeAiPreview } from './video-preview';
import { dispatchMediaProcessing } from '../engine/media-dispatch';

// Bounds the whole optimize-for-every-connected-platform pass. Runs
// concurrently with (not blocking, and not blocked by) Oyinca's
// AI pipeline -- see MediaService.triggerProcessing, which awaits both via
// Promise.allSettled so neither can leave the other's work stranded by a
// frozen Lambda after an early HTTP response. Kept below the AI
// pipeline's own 50s ceiling so the combined worst case still lands
// comfortably inside Vercel's 60s platform cap.
const OPTIMIZATION_PIPELINE_TIMEOUT_MS = 40_000;

export interface OptimizationSummary {
  platform: string;
  status: 'optimized' | 'skipped' | 'failed';
  canvasApplied?: boolean;
  passthrough?: boolean;
  reason?: string;
}

/**
 * Orchestrator for the Media Optimization Engine: detects media type,
 * dispatches to the shared image/video engines using each connected
 * platform's rules (via OptimizerRegistryService), uploads the results
 * alongside -- never over -- the original, and records one
 * OptimizedMediaAsset row per (asset, platform). Idempotent: a platform
 * that already has an optimized version for this asset is skipped, so
 * this is safe to call again (e.g. from a retry/stale sweep) without
 * redoing finished work.
 */
@Injectable()
export class MediaOptimizationService {
  private readonly logger = new Logger(MediaOptimizationService.name);

  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
    private registry: OptimizerRegistryService,
    private imageEngine: ImageOptimizationEngine,
    private videoEngine: VideoOptimizationEngine,
  ) {}

  async optimizeForPlatforms(mediaAssetId: string, brandId: string, platformKeys: string[]): Promise<OptimizationSummary[]> {
    return this.withTimeout(this.run(mediaAssetId, brandId, platformKeys), mediaAssetId);
  }

  private withTimeout<T>(promise: Promise<T>, mediaAssetId: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.logger.error(`Media Optimization Engine exceeded ${OPTIMIZATION_PIPELINE_TIMEOUT_MS}ms for asset ${mediaAssetId}.`);
        reject(new Error('Media optimization took too long.'));
      }, OPTIMIZATION_PIPELINE_TIMEOUT_MS);
      promise.then(
        (val) => { clearTimeout(timer); resolve(val); },
        (err) => { clearTimeout(timer); reject(err); },
      );
    });
  }

  private async run(mediaAssetId: string, brandId: string, platformKeysRaw: string[]): Promise<OptimizationSummary[]> {
    const start = Date.now();
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id: mediaAssetId } });
    if (!asset || !asset.blobUrl) {
      this.logger.warn(`Media Optimization Engine: asset ${mediaAssetId} not found or has no source file -- skipping.`);
      return [];
    }

    const platformKeys = Array.from(new Set(platformKeysRaw.map((p) => p.toUpperCase())))
      .filter((p) => this.registry.get(p) !== null);
    if (platformKeys.length === 0) return [];

    const existing = await this.prisma.optimizedMediaAsset.findMany({
      where: { mediaAssetId, platform: { in: platformKeys } },
      select: { platform: true },
    });
    const alreadyDone = new Set(existing.map((e) => e.platform));
    const pending = platformKeys.filter((p) => !alreadyDone.has(p));
    if (pending.length === 0) {
      this.logger.log(`[${mediaAssetId}] Media Optimization Engine: all ${platformKeys.length} platform version(s) already exist -- nothing to do.`);
      return platformKeys.map((platform) => ({ platform, status: 'skipped' as const, reason: 'already optimized' }));
    }

    this.logger.log(`[${mediaAssetId}] Optimization started: platforms=${pending.join(',')}`);

    const isVideo = asset.mimeType?.startsWith('video/');
    let sourceBuffer: Buffer;
    try {
      const res = await fetch(await directReadUrl(asset.blobUrl));
      if (!res.ok) throw new Error(`Could not download source media (${res.status}).`);
      sourceBuffer = Buffer.from(await res.arrayBuffer());
    } catch (error: any) {
      this.logger.error(`[${mediaAssetId}] Could not download source media for optimization: ${error?.message || error}`);
      return pending.map((platform) => ({ platform, status: 'failed' as const, reason: 'could not download source' }));
    }
    this.logger.log(`[${mediaAssetId}] Validation completed: kind=${isVideo ? 'video' : 'image'} size=${sourceBuffer.byteLength}B`);

    const results = await Promise.allSettled(
      pending.map((platform) => (isVideo ? this.optimizeVideoFor(asset, brandId, platform, sourceBuffer) : this.optimizeImageFor(asset, brandId, platform, sourceBuffer))),
    );

    const summaries: OptimizationSummary[] = results.map((r, i) => {
      if (r.status === 'fulfilled') return r.value;
      return { platform: pending[i], status: 'failed' as const, reason: r.reason?.message || 'unknown error' };
    });

    this.logger.log(`[${mediaAssetId}] Optimization completed in ${Date.now() - start}ms: ${summaries.map((s) => `${s.platform}=${s.status}`).join(', ')}`);
    return [...summaries, ...Array.from(alreadyDone).map((platform) => ({ platform, status: 'skipped' as const, reason: 'already optimized' }))];
  }

  private async optimizeImageFor(asset: { id: string; mimeType: string }, brandId: string, platform: string, sourceBuffer: Buffer): Promise<OptimizationSummary> {
    const stageStart = Date.now();
    const optimizer = this.registry.get(platform)!;
    const result = await this.imageEngine.optimize(sourceBuffer, optimizer.rules.image);

    const pathname = `optimized-${platform.toLowerCase()}.${result.mimeType === 'image/png' ? 'png' : 'jpg'}`;
    const uploaded = await this.storage.uploadBuffer(result.buffer, pathname, result.mimeType, brandId);

    await this.prisma.optimizedMediaAsset.upsert({
      where: { mediaAssetId_platform: { mediaAssetId: asset.id, platform } },
      create: {
        mediaAssetId: asset.id,
        platform,
        kind: 'image',
        blobUrl: uploaded.url,
        width: result.width,
        height: result.height,
        sizeBytes: uploaded.size,
        format: result.mimeType,
        canvasApplied: result.canvasApplied,
        croppedApplied: result.croppedApplied,
      },
      update: {
        blobUrl: uploaded.url,
        width: result.width,
        height: result.height,
        sizeBytes: uploaded.size,
        format: result.mimeType,
        canvasApplied: result.canvasApplied,
        croppedApplied: result.croppedApplied,
      },
    });

    this.logger.log(`[${asset.id}] Optimized asset created: platform=${platform} kind=image canvas=${result.canvasApplied} cropped=${result.croppedApplied} in ${Date.now() - stageStart}ms`);
    return { platform, status: 'optimized', canvasApplied: result.canvasApplied };
  }

  private async optimizeVideoFor(asset: { id: string; mimeType: string }, brandId: string, platform: string, sourceBuffer: Buffer): Promise<OptimizationSummary> {
    const stageStart = Date.now();
    const optimizer = this.registry.get(platform)!;
    const result = await this.videoEngine.optimize(sourceBuffer, optimizer.rules.video);

    let uploadedUrl: string;
    let sizeBytes: number;
    if (result.passthrough || !result.buffer) {
      // Reuse the already-stored original rather than re-uploading an
      // identical copy -- the OptimizedMediaAsset row still exists so
      // publishing has one consistent place to look regardless of whether
      // a real re-encode happened.
      uploadedUrl = (await this.prisma.mediaAsset.findUnique({ where: { id: asset.id }, select: { blobUrl: true } }))?.blobUrl || '';
      sizeBytes = sourceBuffer.byteLength;
    } else {
      const uploaded = await this.storage.uploadBuffer(result.buffer, `optimized-${platform.toLowerCase()}.mp4`, 'video/mp4', brandId);
      uploadedUrl = uploaded.url;
      sizeBytes = uploaded.size;
    }

    let thumbnailUrl: string | undefined;
    if (result.thumbnailBuffer) {
      const thumbUpload = await this.storage.uploadBuffer(result.thumbnailBuffer, `optimized-${platform.toLowerCase()}-thumb.jpg`, 'image/jpeg', brandId).catch(() => null);
      thumbnailUrl = thumbUpload?.url;
    }

    await this.prisma.optimizedMediaAsset.upsert({
      where: { mediaAssetId_platform: { mediaAssetId: asset.id, platform } },
      create: {
        mediaAssetId: asset.id,
        platform,
        kind: 'video',
        blobUrl: uploadedUrl,
        width: result.width,
        height: result.height,
        durationSeconds: result.durationSeconds,
        sizeBytes,
        format: 'video/mp4',
        canvasApplied: result.canvasApplied,
        passthrough: result.passthrough,
        thumbnailUrl,
      },
      update: {
        blobUrl: uploadedUrl,
        width: result.width,
        height: result.height,
        durationSeconds: result.durationSeconds,
        sizeBytes,
        canvasApplied: result.canvasApplied,
        passthrough: result.passthrough,
        thumbnailUrl,
      },
    });

    this.logger.log(`[${asset.id}] Optimized asset created: platform=${platform} kind=video canvas=${result.canvasApplied} passthrough=${result.passthrough} in ${Date.now() - stageStart}ms`);
    return { platform, status: 'optimized', canvasApplied: result.canvasApplied, passthrough: result.passthrough };
  }

  /**
   * Background job (cron/fix-tiktok-video): when the original video is one
   * TikTok would refuse (e.g. a 16 fps phone export), stores a 30 fps H.264
   * copy as the asset's TikTok version, which publishing already prefers.
   * Claimed through MediaAsset.optimizationStage (CONVERTING / DONE /
   * CONVERT_FAILED) so overlapping deliveries never convert twice. Never
   * throws: a failure leaves the original and the "export at 30 fps" advice.
   */
  async fixTikTokVideo(mediaAssetId: string): Promise<{ status: 'converted' | 'not_needed' | 'skipped' | 'failed'; reason?: string }> {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id: mediaAssetId }, select: { id: true, brandId: true, blobUrl: true, mimeType: true, optimizationStage: true } });
    if (!asset?.blobUrl || !asset.brandId || !asset.mimeType?.startsWith('video/')) return { status: 'skipped', reason: 'not a stored video' };
    const existing = await this.prisma.optimizedMediaAsset.findUnique({ where: { mediaAssetId_platform: { mediaAssetId, platform: 'TIKTOK' } } });
    if (existing && !existing.passthrough) return { status: 'not_needed', reason: 'already converted' };

    const claim = await this.prisma.mediaAsset.updateMany({
      where: { id: mediaAssetId, OR: [
        // Only after the regular optimization pass has finished, so this
        // never takes over (or marks done) a pass that is still pending.
        { optimizationStage: 'DONE' },
        { optimizationStage: 'CONVERTING', updatedAt: { lt: new Date(Date.now() - 6 * 60_000) } },
      ] },
      data: { optimizationStage: 'CONVERTING' },
    });
    if (!claim.count) return { status: 'skipped', reason: 'already converting or failed before' };
    const finish = (stage: 'DONE' | 'CONVERT_FAILED') => this.prisma.mediaAsset.updateMany({ where: { id: mediaAssetId, optimizationStage: 'CONVERTING' }, data: { optimizationStage: stage } }).catch(() => {});

    const started = Date.now();
    try {
      const res = await fetch(await directReadUrl(asset.blobUrl), { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`download ${res.status}`);
      const source = Buffer.from(await res.arrayBuffer());
      if (!tiktokConversionHelps(probeVideo(source))) { await finish('DONE'); return { status: 'not_needed' }; }
      const converted = await convertForTikTok(source);
      if (!converted) { await finish('CONVERT_FAILED'); this.logger.warn(`[${mediaAssetId}] TikTok conversion failed or ffmpeg unavailable.`); return { status: 'failed', reason: 'conversion failed' }; }
      const uploaded = await this.storage.uploadBuffer(converted.buffer, 'optimized-tiktok.mp4', 'video/mp4', asset.brandId);
      const data = {
        blobUrl: uploaded.url, width: converted.facts.width, height: converted.facts.height,
        durationSeconds: converted.facts.durationSeconds, sizeBytes: uploaded.size, format: 'video/mp4',
        canvasApplied: false, passthrough: false,
      };
      await this.prisma.optimizedMediaAsset.upsert({
        where: { mediaAssetId_platform: { mediaAssetId, platform: 'TIKTOK' } },
        create: { mediaAssetId, platform: 'TIKTOK', kind: 'video', croppedApplied: false, ...data },
        update: data,
      });
      await finish('DONE');
      this.logger.log(`[${mediaAssetId}] TikTok copy converted to ${Math.round(converted.facts.frameRate || 0)} fps in ${Date.now() - started}ms`);
      return { status: 'converted' };
    } catch (error: any) {
      await finish('CONVERT_FAILED');
      this.logger.warn(`[${mediaAssetId}] TikTok conversion error: ${error?.message || error}`);
      return { status: 'failed', reason: 'error' };
    }
  }

  /**
   * Background job (cron/make-video-preview): for a video above the AI size
   * limit, makes a small low-quality copy (video-preview.ts) and stores it as
   * the asset's AI_PREVIEW row, which caption writing sends to Gemini instead
   * of the original. The row is the claim and the outcome: format 'pending'
   * while running, the video mime type when ready, 'failed' when it could not
   * be made (captions then fall back to the filename). Whatever happens, the
   * caption pipeline is queued at the end, so the asset is never left waiting.
   */
  async makeAiPreview(mediaAssetId: string): Promise<{ status: 'ready' | 'failed' | 'skipped'; reason?: string }> {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id: mediaAssetId }, select: { id: true, brandId: true, blobUrl: true, mimeType: true, storageProvider: true, storageKey: true } });
    if (!asset?.blobUrl || !asset.brandId || !asset.mimeType?.startsWith('video/')) return { status: 'skipped', reason: 'not a stored video' };
    try {
      await this.prisma.optimizedMediaAsset.create({
        data: { mediaAssetId, platform: AI_PREVIEW_PLATFORM, kind: 'video', blobUrl: '', format: 'pending', passthrough: true },
      });
    } catch {
      // A row already exists. Never leave the upload waiting on a job that is not running:
      const state = await aiPreviewState(this.prisma, mediaAssetId);
      if (state.state === 'pending') {
        // Another delivery is working on it. Retry later (QStash): if that run was killed, the row goes stale and is taken over.
        throw new ServiceUnavailableException('The preview copy is still being made.');
      }
      const taken = await this.prisma.optimizedMediaAsset.updateMany({
        where: { mediaAssetId, platform: AI_PREVIEW_PLATFORM, format: 'pending', createdAt: { lt: new Date(Date.now() - PREVIEW_PENDING_MS) } },
        data: { createdAt: new Date() },
      });
      if (!taken.count) {
        // Finished earlier (ready or failed) but captioning may never have been resumed.
        await dispatchMediaProcessing(mediaAssetId).catch(() => {});
        return { status: 'skipped', reason: 'already made' };
      }
    }
    const started = Date.now();
    let outcome: { status: 'ready' | 'failed'; reason?: string };
    try {
      const source = await this.previewSource(asset);
      const preview = await makeAiPreview(source, { onLog: (line) => this.logger.log(`[${mediaAssetId}] ffmpeg preview: ${line}`) });
      if (!preview) {
        outcome = { status: 'failed', reason: 'ffmpeg unavailable or failed' };
      } else {
        const uploaded = await this.storage.uploadBuffer(preview, 'ai-preview.mp4', PREVIEW_MIME, asset.brandId);
        const facts = probeVideo(preview);
        await this.prisma.optimizedMediaAsset.update({
          where: { mediaAssetId_platform: { mediaAssetId, platform: AI_PREVIEW_PLATFORM } },
          data: { blobUrl: uploaded.url, sizeBytes: uploaded.size, format: PREVIEW_MIME, passthrough: false, width: facts.width, height: facts.height, durationSeconds: facts.durationSeconds },
        });
        outcome = { status: 'ready' };
      }
    } catch (error: any) {
      this.logger.warn(`[${mediaAssetId}] AI preview error: ${error?.message || error}`);
      outcome = { status: 'failed', reason: 'error' };
    }
    if (outcome.status === 'failed') {
      await this.prisma.optimizedMediaAsset.updateMany({ where: { mediaAssetId, platform: AI_PREVIEW_PLATFORM }, data: { format: 'failed' } }).catch(() => {});
    }
    this.logger.log(`[${mediaAssetId}] AI preview ${outcome.status} in ${Date.now() - started}ms`);
    // Resume the caption pipeline (it claims the asset atomically, so a duplicate delivery is harmless).
    await dispatchMediaProcessing(mediaAssetId).catch((error) => this.logger.warn(`[${mediaAssetId}] Could not resume captioning after the preview: ${error?.message || error}`));
    return outcome;
  }

  /** Reads the original straight from the bucket (R2) or by Range request (Blob); see PreviewSource. */
  private async previewSource(asset: { blobUrl: string | null; storageProvider: string; storageKey: string | null }): Promise<PreviewSource> {
    const key = asset.storageProvider === 'R2' ? asset.storageKey : null;
    if (key && this.storage.r2.isConfigured()) {
      const r2 = this.storage.r2;
      const size = (await r2.head(asset.blobUrl!)).size;
      return {
        size,
        open: async (start, end) => {
          const object = await r2.getStream(key, `bytes=${start}-${end}`);
          if (!object) throw new Error('Source file not found.');
          return object.body;
        },
      };
    }
    const url = asset.blobUrl!;
    const probe = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(15_000) });
    const total = Number(/\/(\d+)$/.exec(probe.headers.get('content-range') || '')?.[1]);
    await probe.body?.cancel().catch(() => {});
    if (!Number.isFinite(total) || total <= 0) throw new Error('Source does not support Range requests.');
    return {
      size: total,
      open: async (start, end) => {
        const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
        if (res.status !== 206 || !res.body) throw new Error(`Source read failed (${res.status}).`);
        return Readable.fromWeb(res.body as any);
      },
    };
  }

  /** Used by publishing to prefer an optimized, platform-specific version over the raw original. */
  async getOptimizedUrl(mediaAssetId: string, platform: string): Promise<string | null> {
    const row = await this.prisma.optimizedMediaAsset.findUnique({
      where: { mediaAssetId_platform: { mediaAssetId, platform: platform.toUpperCase() } },
    });
    return row?.blobUrl || null;
  }
}
