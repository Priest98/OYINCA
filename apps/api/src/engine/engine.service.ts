import { ConflictException, Injectable, Logger, NotFoundException, BadRequestException, ForbiddenException, Optional } from '@nestjs/common';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { normalizeTraits } from '../business-brain/content-traits';
import { noteForUpload } from '../business-brain/experiments';
import { OnEvent, EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { PublishingService } from '../queue/publishing.service';
import { SchedulingService } from './scheduling.service';
import { BusinessBrainService } from '../business-brain/business-brain.service';
import { EntitlementsService } from '../billing/entitlements.service';
import { MediaOptimizationService } from '../media-optimization/media-optimization.service';
import { toPublicConnection, deriveConnectionHealth } from '../oauth/connection-health';
import { BrainDecisionTraceService } from '../capabilities/observability/brain-decision-trace.service';
import { randomUUID } from 'node:crypto';
import { OyincaBrainService } from '../business-brain/oyinca-brain.service';
import type { BrainEvaluation } from '../business-brain/oyinca-brain.types';
import { assertSupportedVideoSize, MAX_VIDEO_ANALYSIS_BYTES } from '../media/analysis-limits';
import { AiPreviewState, aiPreviewState, isAiPreviewEnabled } from '../media-optimization/video-preview';
import { isTikTokDirectPostEnabled } from '../oauth/tiktok-production-status';
import { decideAutopilot } from './autopilot-policy';
import { buildMomentum } from './momentum';
import { SAMPLE_CLIP_MESSAGE, isSampleClip } from './sample-media';
import { nextAutomaticAttempt, storedFailureMessage } from '../media/media-failure';
import {
  composeTikTokCaption,
  isTikTokContentAudited,
  readStoredTikTokSettings,
  TikTokPostSettingsInput,
  validateTikTokPostSettings,
  writeStoredTikTokSettings,
} from '../oauth/tiktok-post-settings';
import {
  EngineState,
  ApprovalMode,
  MediaStatus,
  PostStatus,
  TargetStatus,
  ContentSource,
  EngineEventType,
  ConnectionStatus,
  Platform,
  SchedulingPlatform,
  ScheduleStartOption,
  MemoryEntryType,
} from '@prisma/client';
import { probeRemoteVideo, tiktokVideoProblems } from '../media-optimization/video-probe';
import { isTikTokConversionEnabled, tiktokConversionHelps } from '../media-optimization/tiktok-video-convert';
import { dispatchMediaProcessing } from './media-dispatch';

/** Results of the TikTok video check, per file URL (a stored file never changes). */
const videoProblemCache = new Map<string, string[]>();
const videoCheckLogger = new Logger('TikTokVideoCheck');

export const TIKTOK_CONVERTING_MESSAGE = 'Oyinca is converting this video to 30 fps so TikTok accepts it. Approve it again in a minute or two.';

/**
 * Reads the post's single video (if any) and lists what TikTok would reject.
 * A converted TikTok copy (fix-tiktok-video job) is checked instead of the
 * original when there is one. When the original fails a check that
 * conversion fixes, the job is queued and the creator is told to approve
 * again shortly. Unknown never blocks.
 */
async function tiktokVideoProblemsForPost(prisma: PrismaService, postId: string): Promise<string[]> {
  const media = await prisma.postMedia.findMany({ where: { postId }, include: { asset: { select: { id: true, mimeType: true, blobUrl: true, optimizationStage: true } } } });
  const video = media.length === 1 && media[0].asset?.mimeType?.startsWith('video/') ? media[0].asset : null;
  if (!video?.blobUrl) return [];
  const copy = await prisma.optimizedMediaAsset.findUnique({
    where: { mediaAssetId_platform: { mediaAssetId: video.id, platform: 'TIKTOK' } },
    select: { blobUrl: true, passthrough: true },
  }).catch(() => null);
  const url = copy && !copy.passthrough && copy.blobUrl ? copy.blobUrl : video.blobUrl;
  const cached = videoProblemCache.get(url);
  if (cached && (cached.length === 0 || url !== video.blobUrl)) return cached;
  try {
    // Reads only the file's header boxes (Range requests), never the whole video.
    const facts = await probeRemoteVideo(url);
    if (!facts) return [];
    const problems = tiktokVideoProblems(facts);
    if (problems.length && url === video.blobUrl && isTikTokConversionEnabled() && tiktokConversionHelps(facts) && video.optimizationStage !== 'CONVERT_FAILED') {
      if (video.optimizationStage === 'DONE') {
        void dispatchMediaProcessing(video.id, 'fix-tiktok-video').catch((err) => videoCheckLogger.warn(`Could not queue TikTok conversion for ${video.id}: ${err?.message || err}`));
      }
      return [TIKTOK_CONVERTING_MESSAGE];
    }
    if (videoProblemCache.size > 200) videoProblemCache.clear();
    videoProblemCache.set(url, problems);
    return problems;
  } catch (err: any) {
    videoCheckLogger.warn(`TikTok video check skipped for ${video.id}: ${err?.message || err}`);
    return [];
  }
}

export interface MediaUploadedEvent {
  mediaAssetId: string;
}

// Hard ceiling on the whole media-processing pipeline (vision/caption/
// hashtag generation + scheduling + DB writes). Vercel kills the entire
// serverless invocation at its own 60s platform cap with no chance for
// any catch block to run -- an asset caught mid-pipeline at that point is
// abandoned in PROCESSING forever. Individual external calls are already
// time-bounded and receive the pipeline abort signal, but a request can still add
// up to more than 60s from many small, individually-fast DB round trips
// under adverse conditions (e.g. a cold Lambda's first connection to the
// pooler). Bounding the pipeline as a whole guarantees this always
// resolves -- success or a clean, retryable MediaStatus.FAILED -- well
// inside Vercel's own cap, observed live via a GET /media/assets 504.
// 40s left some legitimate runs racing the clock under cold-Lambda/pooler
// conditions (observed live: a handful of retries failing with "Processing
// took too long" at almost exactly 40s). The AI portion is now reliably
// fast either way -- it succeeds within AiService's own per-call bounds or
// fails over via a quick 429/error -- so the remaining budget is mostly
// DB round-trip overhead. 50s keeps a real 10s margin below Vercel's 60s
// platform cap while giving genuinely-slow-but-not-stuck runs more room
// to finish instead of being cut off right at the edge.
const PIPELINE_TIMEOUT_MS = 50_000;

// Shared with MediaService.sweepStaleProcessing (imported from there rather
// than duplicated) -- both the sweep's decision to re-trigger a stuck asset
// and processMediaAsset's own atomic claim below need to agree on exactly
// the same "how old is too old" threshold, or the claim could reject a
// legitimate sweep-triggered retry (threshold here shorter) or the sweep
// could re-trigger a run that's still genuinely in flight (threshold here
// longer). Defined here (not in media.service.ts) because media.service.ts
// already depends on EngineService for DI; this avoids a circular import.
export const STALE_PROCESSING_MINUTES = 2;

@Injectable()
export class EngineService {
  private readonly logger = new Logger(EngineService.name);

  constructor(
    private prisma: PrismaService,
    private aiService: AiService,
    private events: EventEmitter2,
    private publishingService: PublishingService,
    private schedulingService: SchedulingService,
    private businessBrainService: BusinessBrainService,
    private entitlementsService: EntitlementsService,
    private mediaOptimizationService: MediaOptimizationService,
    private decisionTrace: BrainDecisionTraceService,
    private oyincaBrain: OyincaBrainService,
    @Optional() private featureFlags?: FeatureFlagsService,
  ) {}

  // ─────────────────────────────────────────────────────────────
  // CONFIG (Engine state + Approval mode)
  // ─────────────────────────────────────────────────────────────

  /** Every brand gets a config lazily, defaulting to Active + Manual Approval. */
  async getOrCreateConfig(brandId: string) {
    let config = await this.prisma.amaiEngineConfig.findUnique({ where: { brandId } });
    if (!config) {
      config = await this.prisma.amaiEngineConfig.create({ data: { brandId } });
    }
    return config;
  }

  /**
   * AutoPilot control centre.
   *
   * Answers "is Oyinca actually working, and is anything blocking it" from
   * real rows only. Where Oyinca genuinely cannot determine a subsystem's
   * health it reports 'unknown' -- a green tick that isn't backed by a
   * check is worse than an honest gap, because the whole point of this
   * panel is trust in the automation.
   */
  async getControlCenter(brandId: string) {
    const config = await this.getOrCreateConfig(brandId);
    const now = new Date();
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [
      preparedCount,
      scheduledCount,
      awaitingApprovalCount,
      failedCount,
      publishedLast24h,
      accounts,
      disabledAiKeys,
      nextScheduled,
    ] = await Promise.all([
      this.prisma.post.count({ where: { brandId, status: PostStatus.DRAFT } }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.SCHEDULED } }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.NEEDS_APPROVAL } }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.FAILED } }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.PUBLISHED, publishedAt: { gte: dayAgo } } }),
      this.prisma.socialAccount.findMany({
        where: { brandId },
        select: { id: true, platform: true, metadata: true, status: true, tokenExpiresAt: true, refreshToken: true },
      }),
      // AI health comes from AiProviderKeyHealth, which the AI key manager
      // already maintains: a key with disabledUntil in the future has been
      // banned after repeated failures. This is a real recorded signal, not
      // a probe -- Oyinca does not ping providers just to render this panel.
      this.prisma.aiProviderKeyHealth.count({
        where: { disabledUntil: { gt: now } },
      }),
      this.prisma.post.findFirst({
        where: { brandId, status: PostStatus.SCHEDULED, scheduledAt: { gte: now } },
        orderBy: { scheduledAt: 'asc' },
        select: { scheduledAt: true },
      }),
    ]);

    const connections = accounts.map((a) => toPublicConnection(a, now));

    return {
      state: config.state,
      approvalMode: config.approvalMode,
      pipeline: {
        prepared: preparedCount,
        scheduled: scheduledCount,
        awaitingApproval: awaitingApprovalCount,
        failed: failedCount,
        publishedLast24h,
      },
      // "Next scan" is not a real scheduled tick Oyinca can name -- publishing
      // is driven by Vercel Cron hitting /api/cron/publish-due, and this
      // service has no visibility into that schedule. The next scheduled
      // post is the honest equivalent.
      nextScheduledAt: nextScheduled?.scheduledAt ?? null,
      connections,
      health: {
        ai: disabledAiKeys > 0
          ? { status: 'degraded' as const, detail: `${disabledAiKeys} AI provider key${disabledAiKeys === 1 ? ' is' : 's are'} temporarily disabled after repeated failures.` }
          : { status: 'ok' as const, detail: null },
        connections: connections.some((c) => c.needsReauth)
          ? { status: 'action_required' as const, detail: 'A connected account needs to be reconnected.' }
          : connections.some((c) => c.health === 'EXPIRING_SOON')
            ? { status: 'degraded' as const, detail: 'A connection is expiring soon.' }
            : connections.length === 0
              ? { status: 'action_required' as const, detail: 'No social accounts connected.' }
              : { status: 'ok' as const, detail: null },
        publishing: failedCount > 0
          ? { status: 'degraded' as const, detail: `${failedCount} post${failedCount === 1 ? '' : 's'} failed and need attention.` }
          : { status: 'ok' as const, detail: null },
        // Deliberately not asserted: Oyinca has no probe for the cron runner
        // or blob storage from inside this request, so claiming they are
        // healthy would be fabricating a check that never ran.
        scheduler: { status: 'unknown' as const, detail: 'Runs on an external schedule; not probed from here.' },
      },
    };
  }

  async setState(brandId: string, state: EngineState) {
    const config = await this.getOrCreateConfig(brandId);
    const updated = await this.prisma.amaiEngineConfig.update({
      where: { id: config.id },
      data: { state },
    });
    if (state === EngineState.PAUSED) await this.returnUnapprovedScheduledToQueue(brandId);
    await this.logEvent(brandId, EngineEventType.ENGINE_STATE_CHANGED, {
      message: state === EngineState.ACTIVE
        ? 'Oyinca is now Active. Preparing and publishing content automatically.'
        : 'Oyinca is now Paused. Content will still be prepared, but nothing publishes until approved.',
    });
    return updated;
  }

  /**
   * Autopilot posts are scheduled without a person (approvedAt is null). When
   * that authority is withdrawn (Pause, Manual), they go back to the Approval
   * Queue so "nothing publishes until approved" holds for posts already
   * queued. Posts a person approved keep their slot. Publishing re-checks the
   * same rule at claim time (PublishingService.publishOne).
   */
  private async returnUnapprovedScheduledToQueue(brandId: string) {
    const posts = await this.prisma.post.findMany({
      where: { brandId, status: PostStatus.SCHEDULED, approvedAt: null },
      select: { id: true },
    });
    if (!posts.length) return;
    const ids = posts.map((p) => p.id);
    const moved = await this.prisma.post.updateMany({
      where: { id: { in: ids }, status: PostStatus.SCHEDULED, approvedAt: null },
      data: { status: PostStatus.NEEDS_APPROVAL },
    });
    // Give back the post credits autopilot reserved (approval reserves anew)
    // and show the media as ready for approval again.
    for (let i = 0; i < moved.count; i++) {
      await this.entitlementsService.releasePostSlot(brandId).catch(() => {});
    }
    const media = await this.prisma.postMedia.findMany({ where: { postId: { in: ids } }, select: { assetId: true } });
    if (media.length) {
      await this.prisma.mediaAsset.updateMany({
        where: { id: { in: media.map((m) => m.assetId) }, status: MediaStatus.SCHEDULED },
        data: { status: MediaStatus.READY },
      });
    }
  }

  async updateConfig(brandId: string, dto: { defaultTone?: string }) {
    const config = await this.getOrCreateConfig(brandId);
    return this.prisma.amaiEngineConfig.update({
      where: { id: config.id },
      data: { defaultTone: dto.defaultTone },
    });
  }

  /**
   * Posting Schedule settings for the AI publishing calendar. A separate
   * method (and route) from updateConfig/defaultTone above so persona and
   * scheduling preferences can evolve independently.
   */
  async updatePostingSchedule(
    brandId: string,
    dto: {
      postsPerDay?: number;
      scheduleStartFrom?: ScheduleStartOption;
      customStartDate?: string | null;
      timeZone?: string;
      schedulingPlatform?: SchedulingPlatform;
    },
  ) {
    const config = await this.getOrCreateConfig(brandId);

    if (dto.postsPerDay !== undefined && (dto.postsPerDay < 1 || dto.postsPerDay > 5)) {
      throw new BadRequestException('Posts per day must be between 1 and 5.');
    }
    if (dto.timeZone) {
      try {
        Intl.DateTimeFormat(undefined, { timeZone: dto.timeZone });
      } catch {
        throw new BadRequestException(`"${dto.timeZone}" isn't a recognized time zone.`);
      }
    }
    if (dto.scheduleStartFrom === ScheduleStartOption.CUSTOM && dto.customStartDate === undefined && !config.customStartDate) {
      throw new BadRequestException('A custom start date is required when "Custom Date" is selected.');
    }

    const updated = await this.prisma.amaiEngineConfig.update({
      where: { id: config.id },
      data: {
        postsPerDay: dto.postsPerDay ?? config.postsPerDay,
        scheduleStartFrom: dto.scheduleStartFrom ?? config.scheduleStartFrom,
        customStartDate: dto.customStartDate !== undefined
          ? (dto.customStartDate ? new Date(dto.customStartDate) : null)
          : config.customStartDate,
        timeZone: dto.timeZone ?? config.timeZone,
        schedulingPlatform: dto.schedulingPlatform ?? config.schedulingPlatform,
      },
    });

    await this.logEvent(brandId, EngineEventType.POSTING_SCHEDULE_UPDATED, {
      message: `Posting Schedule updated: ${updated.postsPerDay} post${updated.postsPerDay === 1 ? '' : 's'}/day, ${updated.schedulingPlatform.toLowerCase()}, starting ${updated.scheduleStartFrom.toLowerCase()}.`,
    });

    return updated;
  }

  /**
   * Free is capped at Manual Approval (autopilotLevel: 'basic') -- every
   * post waits in the Approval Queue for a human before it publishes. Auto
   * Approval (hands-off, AI-timed auto-publish) is a Pro/Agency
   * entitlement ('advanced'); this is the actual functional difference
   * behind PlanEntitlements.autopilotLevel, enforced here rather than left
   * as an inert config flag. Checked server-side so a Free org can never
   * flip this on via a direct API call even if the frontend toggle were
   * bypassed.
   */
  async setApprovalMode(brandId: string, approvalMode: ApprovalMode) {
    if (approvalMode === ApprovalMode.AUTO) {
      const entitlements = await this.entitlementsService.getEntitlementsForBrand(brandId);
      if (entitlements.autopilotLevel !== 'advanced') {
        throw new ForbiddenException(
          `Auto Approval is a Pro feature. Your ${entitlements.displayName} plan is limited to Manual Approval, so every post waits on the Review page until you approve it. Upgrade to Pro to let Oyinca auto-publish at the AI-selected best time.`,
        );
      }
    }
    const config = await this.getOrCreateConfig(brandId);
    const updated = await this.prisma.amaiEngineConfig.update({
      where: { id: config.id },
      data: { approvalMode },
    });
    if (approvalMode === ApprovalMode.MANUAL) await this.returnUnapprovedScheduledToQueue(brandId);
    await this.logEvent(brandId, EngineEventType.APPROVAL_MODE_CHANGED, {
      message: approvalMode === ApprovalMode.AUTO
        ? 'Auto Approval enabled. New posts will publish automatically at the AI-selected best time.'
        : 'You approve each post. New posts wait on the Review page.',
    });
    return updated;
  }

  // ─────────────────────────────────────────────────────────────
  // THE WORKFLOW: New Media Uploaded -> Oyinca Triggered
  // ─────────────────────────────────────────────────────────────

  /**
   * Listens for media uploads from any source (Direct Upload or Google
   * Drive sync) and always runs the full preparation pipeline, regardless
   * of Engine state — Active vs Paused only changes what happens *after*
   * the post is prepared (auto-publish vs. hold for approval).
   */
  @OnEvent('media.uploaded')
  async handleMediaUploaded(payload: MediaUploadedEvent) {
    const controller = new AbortController();
    const run: { signal: AbortSignal; attempt?: number } = { signal: controller.signal };
    try {
      await this.withPipelineTimeout(this.processMediaAsset(payload.mediaAssetId, run), payload.mediaAssetId, controller);
    } catch (err: any) {
      this.logger.error(`Oyinca failed to process media asset ${payload.mediaAssetId}: ${err?.message || err}`);
      if (run.attempt !== undefined) await this.failMediaAttempt(payload.mediaAssetId, run.attempt, err);
    }
  }

  private withPipelineTimeout<T>(promise: Promise<T>, mediaAssetId: string, controller: AbortController): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.logger.error(`Oyinca pipeline exceeded ${PIPELINE_TIMEOUT_MS}ms for media asset ${mediaAssetId}; failing cleanly instead of leaving it stuck in PROCESSING.`);
        const error = new Error('Processing took too long. Please try again.');
        controller.abort(error);
        reject(error);
      }, PIPELINE_TIMEOUT_MS);
      promise.then(
        (val) => { clearTimeout(timer); resolve(val); },
        (err) => { clearTimeout(timer); reject(err); },
      );
    });
  }

  private async failMediaAttempt(id: string, attempt: number, error: any) {
    try {
      await this.prisma.mediaAsset.updateMany({
        where: { id, linkedPostId: null, status: MediaStatus.PROCESSING, processingAttempts: attempt },
        data: {
          status: MediaStatus.FAILED,
          processingStage: 'FAILED',
          // Transient causes back off and retry; causes only a person can
          // fix (credentials, quota, model, unsupported media) do not spend
          // further AI attempts automatically. Manual retry stays available.
          processingNextAttemptAt: nextAutomaticAttempt(error, attempt),
          lastErrorMessage: storedFailureMessage(error),
        },
      });
      this.logger.warn(JSON.stringify({
        event: 'media_pipeline_failure', mediaAssetId: id, attempt,
        category: (error as any)?.category ?? 'pipeline', reference: (error as any)?.reference ?? null,
        autoRetry: nextAutomaticAttempt(error, attempt) !== null,
      }));
    } finally {
      // Reservation cleanup is independent of the status write. A transient
      // database error here must not turn a failed attempt into leaked quota;
      // the reservation release itself is compare-and-swap/idempotent.
      await this.entitlementsService.releaseMediaAiGeneration(id, attempt);
    }
  }

  /** Returns true when this asset must not start another generation attempt. */
  async reconcileMediaAsset(id: string): Promise<boolean> {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!asset) return true;
    const stale = asset.updatedAt < new Date(Date.now() - STALE_PROCESSING_MINUTES * 60_000);
    if (asset.status === MediaStatus.PROCESSING && !stale) return true;
    if (asset.linkedPostId) {
      const linkedPostId = asset.linkedPostId;
      if (asset.status === MediaStatus.PROCESSING) {
        const post = asset.brandId
          ? await this.prisma.post.findFirst({ where: { id: linkedPostId, brandId: asset.brandId } })
          : null;
        const status = post?.status === PostStatus.PUBLISHED ? MediaStatus.PUBLISHED
          : post && [PostStatus.SCHEDULED, PostStatus.PUBLISHING].includes(post.status as any) ? MediaStatus.SCHEDULED
          : post && [PostStatus.DRAFT, PostStatus.NEEDS_APPROVAL].includes(post.status as any) ? MediaStatus.READY : MediaStatus.FAILED;
        await this.prisma.mediaAsset.updateMany({
          where: { id, status: MediaStatus.PROCESSING, linkedPostId, updatedAt: asset.updatedAt },
          data: { status, processingStage: status === MediaStatus.READY ? 'READY_FOR_APPROVAL' : status, processingNextAttemptAt: null,
            aiReservationOrgId: null, aiReservationPeriodStart: null },
        });
      }
      return true;
    }
    if (asset.status === MediaStatus.PROCESSING && stale) {
      const ended = await this.prisma.mediaAsset.updateMany({
        where: { id, status: MediaStatus.PROCESSING, updatedAt: asset.updatedAt, linkedPostId: null, processingAttempts: asset.processingAttempts },
        data: { status: MediaStatus.FAILED, processingStage: 'FAILED', processingNextAttemptAt: asset.processingAttempts < 3 ? new Date() : null,
          lastErrorMessage: asset.processingAttempts >= 3 ? 'Processing interrupted after three attempts. Please retry.' : 'Processing interrupted; retry queued.' },
      });
      if (!ended.count) return true;
    }
    if (asset.status === MediaStatus.FAILED || (asset.status === MediaStatus.PROCESSING && stale)) {
      await this.entitlementsService.releaseMediaAiGeneration(id, asset.processingAttempts);
    }
    return asset.processingAttempts >= 3;
  }

  async processMediaAsset(mediaAssetId: string, run: { signal?: AbortSignal; attempt?: number } = {}) {
    const decisionStartedAt = Date.now();
    const decisionCorrelationId = randomUUID();
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id: mediaAssetId } });
    if (!asset || !asset.brandId) {
      throw new NotFoundException('Media asset not found or not linked to a brand.');
    }

    const brandId = asset.brandId;
    run.signal?.throwIfAborted();
    if (asset.processingAttempts >= 3) return;
    // AI processing switched off from the admin dashboard: leave the upload
    // PENDING and unclaimed, so the normal recovery picks it up once it's on.
    if (this.featureFlags && !(await this.featureFlags.isEnabled('AI_PROCESSING'))) {
      this.logger.log(`AI processing is switched off; asset ${asset.id} stays queued.`);
      return;
    }

    // A video above the AI size limit is captioned from a small preview copy
    // (make-video-preview job). With no preview yet, queue that job and wait:
    // the job queues this pipeline again when it finishes. Nothing is claimed
    // and no AI credit is taken while waiting.
    let aiPreview: AiPreviewState = { state: 'none' };
    // Only for an upload this run could claim below (single, unlinked, PENDING/FAILED).
    const claimable = asset.processingIntent === 'SINGLE' && !asset.linkedPostId && (asset.status === MediaStatus.PENDING || asset.status === MediaStatus.FAILED) && !asset.aiReservationOrgId;
    if (claimable && asset.mimeType?.startsWith('video/') && asset.sizeBytes > MAX_VIDEO_ANALYSIS_BYTES && !asset.visionTopic && isAiPreviewEnabled()) {
      aiPreview = await aiPreviewState(this.prisma, asset.id).catch(() => ({ state: 'failed' }) as AiPreviewState);
      if (aiPreview.state === 'pending') {
        this.logger.log(`[${asset.id}] Waiting for the AI preview copy before captioning.`);
        return;
      }
      if (aiPreview.state === 'none') {
        try {
          await dispatchMediaProcessing(asset.id, 'make-video-preview');
          await this.prisma.mediaAsset.updateMany({ where: { id: asset.id, status: asset.status, processingAttempts: asset.processingAttempts }, data: { processingStage: 'PREPARING_PREVIEW' } }).catch(() => {});
          this.logger.log(`[${asset.id}] Queued the AI preview copy; captioning resumes when it is ready.`);
          return;
        } catch (error: any) {
          // Queue unavailable: caption from the filename rather than leave the upload waiting.
          this.logger.warn(`[${asset.id}] Could not queue the AI preview (${error?.message || error}); captioning from the filename.`);
        }
      }
    }

    // Atomic claim (found missing in the production-readiness audit,
    // confirmed still missing here): handleMediaUploaded is triggered from
    // three independent, uncoordinated places -- the browser's own
    // POST .../process right after upload, MediaService.sweepStaleProcessing
    // (runs opportunistically on every Media Library page load), and Google
    // Drive sync (cron + "Sync Now"). A plain update() here let two of those
    // legitimately race: e.g. a slow-but-healthy pipeline run still inside
    // PIPELINE_TIMEOUT_MS gets mistaken for stuck by a *different* page load's
    // sweep (STALE_PROCESSING_MINUTES is measured off `updatedAt`, which is
    // set once at claim time and not touched again until the pipeline
    // finishes), so both would run the full pipeline concurrently. Since
    // PostMedia's primary key is (postId, assetId) -- not unique on assetId
    // alone -- nothing in the schema stops that from producing two live Post
    // rows for one asset, both of which can genuinely auto-publish under
    // AutoPilot. Same compare-and-swap pattern already proven correct on
    // PostTarget's publish claim: only succeed if the row is still PENDING,
    // or is PROCESSING but has sat there past the sweep's own staleness
    // window (i.e. actually abandoned, not just slow). `updatedAt` doubles
    // as the claim clock -- no new column needed, since it's already what
    // sweepStaleProcessing itself reads to decide whether to re-trigger.
    const staleClaimCutoff = new Date(Date.now() - STALE_PROCESSING_MINUTES * 60 * 1000);
    const claim = await this.prisma.mediaAsset.updateMany({
      where: {
        id: asset.id,
        processingIntent: 'SINGLE',
        processingAttempts: asset.processingAttempts,
        aiReservationOrgId: null,
        linkedPostId: null,
        OR: [
          { status: MediaStatus.PENDING },
          // A failed pre-post generation remains a valid uploaded asset.
          // Retry may reclaim it without re-uploading; linked assets are
          // excluded so a late-stage failure cannot create a duplicate post.
          { status: MediaStatus.FAILED, linkedPostId: null },
          { status: MediaStatus.PROCESSING, updatedAt: { lt: staleClaimCutoff } },
        ],
      },
      data: { status: MediaStatus.PROCESSING, processingStage: 'ANALYZING', processingAttempts: { increment: 1 }, processingNextAttemptAt: null },
    });

    if (claim.count === 0) {
      // Another run already holds this asset (or it's already past
      // PROCESSING) -- back off instead of running a second, duplicate
      // pipeline pass. Not an error: this is the expected, correct outcome
      // for the loser of the race, same as PostTarget claim misses.
      this.logger.log(`[${asset.id}] Already claimed by a concurrent run or already resolved — skipping to avoid duplicate processing.`);
      return;
    }
    run.attempt = asset.processingAttempts + 1;
    // Per-stage wall-clock timings, emitted as one structured log line so a
    // slow upload can be attributed to a stage without guessing.
    const stageStartedAt = Date.now();
    let stageCursor = stageStartedAt;
    const timings: Record<string, number> = {};
    const markStage = (name: string) => { const t = Date.now(); timings[name] = t - stageCursor; stageCursor = t; };
    try {
    run.signal?.throwIfAborted();
    assertSupportedVideoSize(asset.mimeType, asset.sizeBytes, asset.storageProvider === 'R2');

    // AI-entitlement bypass fix (found still open in the production-
    // readiness audit): @RequireEntitlement('generate_ai_content') was only
    // ever wired to two of the endpoints that can trigger this pipeline
    // (the direct "process asset" HTTP route and Business Brain) -- Google
    // Drive sync and MediaService.sweepStaleProcessing both call
    // handleMediaUploaded directly, bypassing the guard entirely, so a
    // brand already at or over its monthly AI quota could still trigger
    // real AI spend through those two side doors. Checking it here, right
    // after the atomic claim above, closes the gap at the one place every
    // current AND future trigger of this pipeline actually converges,
    // instead of re-adding the same check at each call site individually.
    // Marks the asset FAILED with a clear, actionable reason rather than
    // leaving it silently stuck in PROCESSING -- same failure-reporting
    // convention as every other rejection path in this method.
    //
    // Race-condition fix: this used to be a read-only canPerformAction()
    // check here, with the actual usage-counter write (recordAiGeneration)
    // happening later, fire-and-forget, only after generation succeeded --
    // two concurrent pipeline runs for the same org could both pass this
    // read before either write landed. reserveAiGeneration() folds the
    // check and the increment into one atomic DB statement, so the credit
    // is genuinely spoken for the instant this line returns. If the AI
    // calls below then fail, the catch block releases it back.
    // Config is independent of the usage reservation; fetch both together.
    const configPromise = this.getOrCreateConfig(brandId);
    configPromise.catch(() => {}); // surfaced by the await below
    let aiGenerationOrgId: string;
    try {
      aiGenerationOrgId = await this.entitlementsService.reserveMediaAiGeneration(brandId, asset.id, run.attempt);
    } catch (err: any) {
      this.logger.warn(`[${asset.id}] AI pipeline blocked by entitlement check: ${err?.message}`);
      throw err;
    }

    this.logger.log(`[${asset.id}] Oyinca pipeline started (brand=${brandId}, file="${asset.filename}")`);
    const config = await configPromise;
    markStage('reserveAndConfig');
    // Activity-feed log entries are informational, not load-bearing for the
    // pipeline's actual outcome -- awaiting each one serially added several
    // DB round trips to the critical path (a contributor to a live GET
    // /media/assets timing out at 60s). Not awaiting them means an
    // occasional lost log entry under a hard kill, which is a much better
    // trade than blocking the whole pipeline on activity-feed writes.
    this.logEvent(brandId, EngineEventType.ANALYSIS_STARTED, {
      mediaAssetId: asset.id,
      message: `Analysing "${asset.filename}"...`,
    }).catch(() => {});

    // 1. Analyse — real Gemini vision analysis of the actual image content
    // when possible. Falls back to a filename-based heuristic if Gemini
    // isn't configured, the vision call fails, or the asset is a video
    // (video content analysis isn't implemented yet — always uses the
    // filename fallback).
    // Everything AI-consuming this pipeline run does (vision analysis,
    // caption, hashtags) lives inside this try block, guarded by the single
    // reserveAiGeneration() credit taken above -- if any of it throws, the
    // credit is released before rethrowing (to the outer catch in
    // handleMediaUploaded, which already marks the asset FAILED), so a
    // failed attempt still doesn't permanently burn the org's quota.
    const isVideo = asset.mimeType?.startsWith('video/');
    let topic: string;
    let caption: string;
    let hashtags: string[];
    let brainEvaluation: BrainEvaluation | null = null;
    let contentAnalysisId: string | undefined;
    let connectedAccounts: { id: string; platform: Platform }[] = [];
    try {
      if (asset.visionTopic) {
        // Cost/caching fix (#175): a prior run of this exact pipeline (e.g.
        // one that got this far, then failed on caption/hashtag generation
        // and was retried) may have already paid for a real vision call on
        // this asset -- visionTopic is only ever written from an actual
        // Gemini vision result (never the filename fallback, see below), so
        // reusing it here is reusing a real prior analysis, not skipping a
        // step. The image's content doesn't change between runs, so a
        // second vision call would be paying twice for the same answer.
        topic = asset.visionTopic;
      } else if (isVideo && asset.sizeBytes > MAX_VIDEO_ANALYSIS_BYTES) {
        if (aiPreview.state === 'ready') {
          // The original is too big to send; the small preview copy is what Gemini watches.
          topic = await this.oyincaBrain.analyzeVideo(brandId, asset.id, run.signal);
          asset.visionTopic = topic;
        } else {
          // No preview could be made: caption from the filename and brand
          // context; nothing is stored as a vision result.
          topic = this.deriveTopicFromFilename(asset.filename, asset.batchName);
        }
      } else if (isVideo) {
        topic = await this.oyincaBrain.analyzeVideo(brandId, asset.id, run.signal);
        asset.visionTopic = topic;
      } else if (asset.blobUrl) {
        const visionTopic = await this.aiService.analyzeImage(asset.blobUrl, brandId, 'amai_engine', run.signal);
        topic = visionTopic || this.deriveTopicFromFilename(asset.filename, asset.batchName);
        // Content-library intelligence: persist the real vision output onto
        // the asset itself, decoupled from whatever happens later in this
        // pipeline run (slot retries, entitlement downgrades, etc.) -- the
        // analysis genuinely happened and is worth keeping even if something
        // downstream fails. Never persists the filename-derived fallback --
        // only a real Gemini vision result counts as "vision analysis".
        if (visionTopic) {
          await this.prisma.mediaAsset
            .update({ where: { id: asset.id }, data: { visionTopic, visionAnalyzedAt: new Date() } })
            .catch((e) => this.logger.warn(`[${asset.id}] Failed to persist vision analysis: ${e?.message || e}`));
          asset.visionTopic = visionTopic;
        }
      } else {
        topic = this.deriveTopicFromFilename(asset.filename, asset.batchName);
      }
      this.logger.log(`[${asset.id}] Media analyzed: topic="${topic}"`);
      markStage('mediaAnalysis');
      // Structured analysis, connected accounts and the stage marker are
      // independent, so they run together instead of one after another.
      const [structured, allConnectedAccounts] = await Promise.all([
        this.oyincaBrain.analyze(brandId, asset.id).catch((error) => {
          this.logger.warn(`[${asset.id}] Structured analysis unavailable; continuing safely: ${error?.message || error}`);
          return null;
        }),
        this.prisma.socialAccount.findMany({ where: { brandId, status: ConnectionStatus.CONNECTED } }),
        this.prisma.mediaAsset.updateMany({ where: { id: asset.id, status: MediaStatus.PROCESSING, processingAttempts: run.attempt }, data: { processingStage: 'GENERATING' } }),
      ]);
      contentAnalysisId = structured?.analysisId;
      // The Posting Schedule setting's "Platforms" choice restricts which
      // connected accounts this post targets (INSTAGRAM/TIKTOK only, or BOTH).
      // Falls back to every connected account if that filter would leave
      // zero targets (e.g. platform set to Instagram but only TikTok is
      // connected) — an empty-targets post would otherwise sit unpublished
      // forever with no way for the user to notice why, the same class of
      // silent-failure bug already fixed once this session.
      const platformFiltered = allConnectedAccounts.filter((a) => {
        if (config.schedulingPlatform === SchedulingPlatform.INSTAGRAM) return a.platform === Platform.INSTAGRAM;
        if (config.schedulingPlatform === SchedulingPlatform.TIKTOK) return a.platform === Platform.TIKTOK;
        return true;
      });
      connectedAccounts = platformFiltered.length > 0 ? platformFiltered : allConnectedAccounts;
      const platformLabel = connectedAccounts.length > 0
        ? connectedAccounts.map((a) => a.platform).join(', ')
        : (config.schedulingPlatform === SchedulingPlatform.INSTAGRAM ? 'Instagram' : 'TikTok'); // nothing connected yet: write for the platform Oyinca offers, not both

      // Generate one complete content package. This removes the former
      // caption + hashtag fan-out while retaining bounded Brain context.
      run.signal?.throwIfAborted();
      markStage('contextPreparation');
      const decision = await this.oyincaBrain.decide(brandId, {
        objective: `Prepare one ${platformLabel} post about ${topic}. Use a ${config.defaultTone || 'friendly'} tone.`,
        contentAnalysisId,
        platform: platformLabel,
        signal: run.signal,
      });
      markStage('captionAndHashtags');
      if (!decision.caption) throw new Error('The Oyinca Brain could not produce a valid content package.');
      caption = decision.caption;
      hashtags = Array.from(new Set(decision.hashtags)).slice(0, 8);
      brainEvaluation = decision.evaluation;
      this.decisionTrace.record({
        organizationId: aiGenerationOrgId,
        brandId,
        correlationId: decisionCorrelationId,
        objective: 'Analyze uploaded media and prepare platform content',
        decision: 'generate_platform_content',
        reasonCodes: ['media_uploaded', connectedAccounts.length ? 'connected_platforms_available' : 'no_connected_platforms'],
        contextSections: ['oyinca://brain/content-package'],
        confidence: brainEvaluation?.overallConfidence,
        evaluation: brainEvaluation ? { action: brainEvaluation.action, policy: brainEvaluation.policy, brandFit: brainEvaluation.brandFit, audienceFit: brainEvaluation.audienceFit, repetitionRisk: brainEvaluation.repetitionRisk } : undefined,
        contentAnalysisId,
        latencyMs: Date.now() - decisionStartedAt,
        outcome: 'succeeded',
      }).catch(() => {});
      this.logger.log(`[${asset.id}] Caption generated (${caption.length} chars), ${hashtags.length} hashtags generated`);
    } catch (err) {
      this.decisionTrace.record({
        organizationId: aiGenerationOrgId,
        brandId,
        correlationId: decisionCorrelationId,
        objective: 'Analyze uploaded media and prepare platform content',
        decision: 'generate_platform_content',
        reasonCodes: ['media_uploaded', 'generation_failed'],
        latencyMs: Date.now() - decisionStartedAt,
        outcome: 'failed',
      }).catch(() => {});
      // The reserved credit was never actually spent on a completed
      // generation -- release it before letting the error propagate, so a
      // failed attempt doesn't count against the org's monthly AI quota.
      await this.entitlementsService.releaseMediaAiGeneration(asset.id, run.attempt).catch((e) =>
        this.logger.warn(`[${asset.id}] Failed to release AI generation reservation after pipeline error: ${e?.message || e}`),
      );
      throw err;
    }

    // Reservation is now confirmed spent -- caption/hashtags genuinely
    // generated successfully above, no separate "record usage" write needed
    // (reserveAiGeneration already incremented the counter atomically).
    this.logEvent(brandId, EngineEventType.CAPTION_GENERATED, { mediaAssetId: asset.id, message: 'Caption generated.' }).catch(() => {});
    this.logEvent(brandId, EngineEventType.HASHTAGS_GENERATED, { mediaAssetId: asset.id, message: `${hashtags.length} hashtags generated.` }).catch(() => {});

    // 4. AI publishing calendar: find this asset's place on the brand's
    // 7-day-and-beyond schedule (posts-per-day cap, start date, time zone,
    // and platform-specific best-time tables — see SchedulingService),
    // rather than the old single ad-hoc "next best time" heuristic.
    const mediaKind: 'video' | 'image' = isVideo ? 'video' : 'image';
    const contentCategory = this.schedulingService.classifyContentCategory(topic, caption);
    // Experiment engine: what's in this upload (recorded by the vision call)
    // against the creator's running experiments. Best-effort: none of this
    // can fail or delay the post beyond two small reads.
    let contentFormat: string | null = null;
    let experimentNote: string | null = null;
    try {
      const traitsRow = (await this.prisma.mediaAsset.findUnique({ where: { id: asset.id }, select: { contentTraits: true } })) as { contentTraits: unknown } | null;
      const uploadTraits = normalizeTraits(traitsRow?.contentTraits ?? null);
      contentFormat = uploadTraits?.format ?? null;
      if (uploadTraits) experimentNote = noteForUpload(await this.schedulingService.experimentState(brandId), uploadTraits);
    } catch (e: any) {
      this.logger.warn(`[${asset.id}] Experiment note skipped: ${e?.message || e}`);
    }
    const schedulingCfg = {
      postsPerDay: config.postsPerDay,
      scheduleStartFrom: config.scheduleStartFrom,
      customStartDate: config.customStartDate,
      timeZone: config.timeZone,
      schedulingPlatform: config.schedulingPlatform,
    };

    // 5. Check Approval Mode (Paused always forces the approval queue, even
    // if Auto Approval is selected — publishing is what Pause blocks).
    // Also re-checked against the live plan here, not just at the moment the
    // toggle was flipped in setApprovalMode: a brand that had AUTO enabled
    // while on Pro and then lapsed/downgraded to Free must not keep silently
    // auto-publishing off a stale config row -- Free is capped at Manual
    // Approval (autopilotLevel: 'basic') no matter what's stored.
    // Entitlements, brand memory, the stage marker and the first slot search
    // are independent, so they run together. The slot is recomputed only on
    // a collision retry below.
    run.signal?.throwIfAborted();
    const [engineEntitlements, brain, firstSlot] = await Promise.all([
      this.entitlementsService.getEntitlementsForBrand(brandId),
      this.businessBrainService.getOrCreate(brandId),
      this.schedulingService.assignNextSlot(brandId, schedulingCfg, { mediaKind, contentCategory, contentFormat }),
      this.prisma.mediaAsset.updateMany({ where: { id: asset.id, status: MediaStatus.PROCESSING, processingAttempts: run.attempt }, data: { processingStage: 'PREPARING_POST' } }),
    ]);
    markStage('schedulingAndEntitlements');
    // Brain confidence may only reduce autonomy. It can never override the
    // user's approval setting or plan permissions to enable publishing.
    // TikTok posts always wait for the creator's one-tap approval.
    // The AUTOPILOT switch can only take autonomy away: off means every post
    // waits for approval, whatever the brand's own setting.
    const autopilotSwitchOn = this.featureFlags ? await this.featureFlags.isEnabled('AUTOPILOT') : true;
    const autopilot = decideAutopilot({
      engineActive: config.state === EngineState.ACTIVE && autopilotSwitchOn,
      approvalModeAuto: config.approvalMode === ApprovalMode.AUTO,
      advancedAutopilot: engineEntitlements.autopilotLevel === 'advanced',
      brainAccepted: brainEvaluation?.action === 'accept',
      platforms: connectedAccounts.map((a) => a.platform),
    });
    let willAutoPublish = autopilot.autoPublish;
    const awaitsTikTokConsent = 'reason' in autopilot && autopilot.reason === 'needs_creator_consent';
    const postStatus = willAutoPublish ? PostStatus.SCHEDULED : PostStatus.NEEDS_APPROVAL;

    // AI Content Intelligence (foundation): tag this post with whichever
    // Business Brain content pillar it best matches, if any are configured.
    // Purely additive -- null when no pillars exist yet or none match.
    const contentPillar = this.businessBrainService.pickBestPillar(brain.contentPillars, topic, caption);

    // assignNextSlot() checks for a free slot and this create() books it in
    // two separate steps (see uq_post_brand_scheduled_at_active's doc
    // comment on the Post model in schema.prisma for why they can't easily
    // be one atomic operation here -- the AI calls above make a single
    // wrapping transaction impractical).
    // Two concurrent uploads to the same brand can both be told the same
    // instant is free and both attempt to book it; the DB unique constraint
    // is what actually prevents the double-book, and this retry is what
    // turns that constraint violation into "transparently try the next
    // slot" instead of a failed upload. Re-picking a slot is cheap (DB
    // reads only, no AI calls) so retrying here doesn't repeat any of the
    // expensive work above.
    const MAX_SLOT_RETRIES = 3;
    run.signal?.throwIfAborted();
    let post: Awaited<ReturnType<PrismaService['post']['create']>> | undefined;
    let scheduledAt!: Date;
    let priorityUsed!: number;
    let scheduleReason: string | null = null;
    let optimalScore!: number;
    for (let attempt = 1; attempt <= MAX_SLOT_RETRIES; attempt++) {
      ({ scheduledAt, priorityUsed, reason: scheduleReason = null } = attempt === 1
        ? firstSlot
        : await this.schedulingService.assignNextSlot(brandId, schedulingCfg, { mediaKind, contentCategory, contentFormat }));
      // 1=primary table slot -> 95, 2/3=secondary/tertiary -> a bit lower,
      // 99=generated fallback time (table exhausted for the day) -> lower still.
      optimalScore = priorityUsed === 1 ? 95 : priorityUsed === 99 ? 70 : Math.max(80, 95 - priorityUsed * 5);

      try {
        post = await this.prisma.$transaction(async (tx) => {
          run.signal?.throwIfAborted();
          const lease = await tx.mediaAsset.updateMany({
            where: { id: asset.id, brandId, linkedPostId: null, status: MediaStatus.PROCESSING, processingAttempts: asset.processingAttempts + 1 },
            data: { processingStage: 'PREPARING_POST' },
          });
          if (lease.count !== 1) throw new Error('Processing ownership expired before post creation.');
          const created = await tx.post.create({
          data: {
            brandId,
            caption,
            hashtags,
            source: asset.source,
            status: postStatus,
            scheduledAt,
            scheduleReason,
            optimalScore,
            contentCategory,
            contentFormat,
            experimentNote,
            contentPillar,
            peakTimeDetected: true,
            media: { create: [{ assetId: asset.id }] },
            targets: {
              create: connectedAccounts.map((acc) => ({
                socialAccountId: acc.id,
                platform: acc.platform,
              })),
            },
          },
          });
          run.signal?.throwIfAborted();
          await tx.mediaAsset.update({ where: { id: asset.id }, data: {
            linkedPostId: created.id, status: willAutoPublish ? MediaStatus.SCHEDULED : MediaStatus.READY,
            processingStage: willAutoPublish ? 'SCHEDULED' : 'READY_FOR_APPROVAL',
            aiReservationOrgId: null, aiReservationPeriodStart: null, lastErrorMessage: null, processingNextAttemptAt: null,
          } });
          return created;
        });
        break;
      } catch (error: any) {
        const isSlotCollision = error?.code === 'P2002' && Array.isArray(error?.meta?.target)
          ? error.meta.target.includes('brandId') && error.meta.target.includes('scheduledAt')
          : error?.code === 'P2002';
        if (isSlotCollision && attempt < MAX_SLOT_RETRIES) {
          this.logger.warn(`[${asset.id}] Slot collision at ${scheduledAt.toISOString()} (attempt ${attempt}/${MAX_SLOT_RETRIES}), retrying with a fresh slot.`);
          continue;
        }
        throw error;
      }
    }
    if (!post) {
      // Unreachable in practice (the loop above always either returns a
      // created post or throws), but keeps this typed as non-nullable below
      // instead of asserting it -- a genuine safety net costs nothing here.
      throw new Error(`[${asset.id}] Failed to create post: exhausted ${MAX_SLOT_RETRIES} slot retries without a definitive success or failure.`);
    }
    markStage('postPersisted');
    this.logger.log(JSON.stringify({
      event: 'media_pipeline_timing', mediaAssetId: asset.id, brandId, attempt: run.attempt,
      mediaKind, outcome: 'queued', totalMs: Date.now() - stageStartedAt, stagesMs: timings,
    }));
    // Trace linkage only; never delays the Approval Queue event below.
    void this.prisma.brainDecision.updateMany({ where: { correlationId: decisionCorrelationId, brandId }, data: { postId: post.id } }).catch(() => {});

    this.logger.log(`[${asset.id}] Content scheduled: scheduledAt=${scheduledAt.toISOString()} priority=${priorityUsed} score=${optimalScore}`);
    this.logEvent(brandId, EngineEventType.BEST_TIME_DETERMINED, {
      mediaAssetId: asset.id,
      message: `Scheduled for ${scheduledAt.toLocaleString('en-US', { timeZone: config.timeZone || 'UTC', dateStyle: 'medium', timeStyle: 'short' })} (${config.timeZone || 'UTC'}).`,
    }).catch(() => {});

    // Monthly post-limit enforcement, AutoPilot path: the post row above was
    // created as SCHEDULED speculatively (status has to be picked before the
    // row exists), but it only actually *counts* against the plan once the
    // monthly credit is reserved here. If the brand is already at its limit,
    // don't throw the whole pipeline away (the caption/hashtags/vision work
    // already happened, and a real slot in SchedulingService was already
    // booked) -- downgrade this specific post to NEEDS_APPROVAL instead, the
    // same place Manual Approval mode would have put it. The Approval
    // Queue's own approvePost() re-runs this exact check before letting the
    // user approve it, so the limit still can't be bypassed from there.
    if (willAutoPublish) {
      try {
        await this.entitlementsService.reservePostSlot(brandId);
      } catch {
        this.logger.warn(`[${asset.id}] Monthly post limit reached -- routing post ${post.id} to Approval Queue instead of auto-scheduling.`);
        post = await this.prisma.post.update({ where: { id: post.id }, data: { status: PostStatus.NEEDS_APPROVAL } });
        willAutoPublish = false;
      }
    }

    if (willAutoPublish) {
      const formatted = scheduledAt.toLocaleString('en-US', { timeZone: config.timeZone || 'UTC', dateStyle: 'medium', timeStyle: 'short' });
      this.logEvent(brandId, EngineEventType.AUTO_SCHEDULED, {
        postId: post.id,
        mediaAssetId: asset.id,
        message: `Post auto-scheduled for ${formatted}.`,
      }).catch(() => {});
      // No queue to push to — the post is now SCHEDULED in the DB, and the
      // /api/cron/publish-due endpoint (Vercel Cron) picks up anything due
      // on its next run. See PublishingService.publishDuePosts().
    } else {
      this.logEvent(brandId, EngineEventType.APPROVAL_QUEUED, {
        postId: post.id,
        mediaAssetId: asset.id,
        message: awaitsTikTokConsent
          ? 'Autopilot prepared this post. TikTok needs your OK on each post: approve it on the Review page and it posts at the planned time.'
          : 'Post is ready for you to review.',
      }).catch(() => {});
    }

    this.logger.log(`[${asset.id}] Workflow complete: post=${post.id} status=${post.status}`);
    return post;
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'media_pipeline_timing', mediaAssetId: asset.id, brandId, attempt: run.attempt,
        outcome: 'failed', totalMs: Date.now() - stageStartedAt, stagesMs: timings,
        failedAfterStage: Object.keys(timings).pop() ?? 'start',
      }));
      if (!run.signal?.aborted) await this.failMediaAttempt(asset.id, run.attempt!, error);
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────
  // MANUAL COMPOSER: Single Image / Carousel
  // ─────────────────────────────────────────────────────────────

  /**
   * The manual composer's only entry point for creating a post: used for
   * both "Single Image" (exactly 1 asset) and "Carousel" (2-10 assets, one
   * caption/hashtag set for the whole batch, one Post row, media items kept
   * in the order the user arranged them). Carousel assets can be any mix of
   * images and videos, in any order -- there is no separate image-carousel
   * vs video-carousel system; PostMedia (postId, assetId, order) is the one
   * generic ordered-media-item join table for both, and MediaAsset.mimeType
   * is the one source of truth for what each item actually is. Distinct
   * from processMediaAsset() (the automatic per-upload Oyinca pipeline, which
   * is inherently single-asset) -- this is the path a user takes when
   * they've already uploaded media and now want to deliberately group 1-10
   * of them into one post. Always lands in NEEDS_APPROVAL so it goes
   * through the exact same Approval Queue review, edit, and publish
   * machinery every other post uses (including the monthly-limit check in
   * approvePost()) -- no separate/duplicate scheduling or publishing path
   * is created here.
   */
  async composeManualPost(
    brandId: string,
    dto: { mediaAssetIds: string[]; postType: 'SINGLE' | 'CAROUSEL' },
  ) {
    await this.featureFlags?.assertEnabled('AI_PROCESSING', 'Writing captions is paused for a short while. Your media is safe; try again soon.');
    const ids = Array.from(new Set(dto.mediaAssetIds || []));
    if (ids.length === 0) {
      throw new BadRequestException('Select at least one photo or video to create a post.');
    }
    // 10: Instagram's carousel limit (TikTok photo posts allow 35).
    if (ids.length > 10) {
      throw new BadRequestException('You can add up to 10 media items per post.');
    }
    if (dto.postType === 'SINGLE' && ids.length !== 1) {
      throw new BadRequestException('A Single Image post must have exactly one media item.');
    }
    if (dto.postType === 'CAROUSEL' && ids.length < 2) {
      throw new BadRequestException('A Carousel post needs at least 2 media items. Choose Single Image for just one.');
    }

    const assets = await this.prisma.mediaAsset.findMany({ where: { id: { in: ids }, brandId } });
    if (assets.length !== ids.length) {
      throw new BadRequestException('One or more selected media items could not be found in this brand\'s media library.');
    }
    const alreadyLinked = assets.find((a) => a.linkedPostId);
    if (alreadyLinked) {
      throw new BadRequestException(`"${alreadyLinked.filename}" is already part of another post.`);
    }
    // Media type is derived from each asset's own stored, already-validated
    // mimeType (checked against a MIME whitelist + magic-byte sniffing at
    // upload time in MediaService -- see assertAllowedMimeType /
    // claimedMimeTypeMatchesBytes) rather than trusted from anything the
    // caller sends here. A Carousel can now freely mix image and video
    // assets in any order -- there is no separate image/video carousel
    // system; PostMedia.order is the one ordering mechanism for both. Actual
    // per-platform support for a given image/video mix is enforced later, at
    // publish time (see PublishingService.assertCarouselPlatformSupport),
    // since that varies by platform (e.g. TikTok has no mixed-media or
    // multi-video carousel concept at all) and shouldn't constrain what can
    // be composed and sent for approval up front.

    // Preserve the order the caller submitted (the order the user arranged
    // them in the composer UI), not whatever order Prisma's findMany
    // happened to return.
    const orderedAssets = ids.map((id) => assets.find((a) => a.id === id)!);
    const primaryAsset = orderedAssets[0];
    const primaryIsVideo = primaryAsset.mimeType?.startsWith('video/');

    const config = await this.getOrCreateConfig(brandId);

    // Entitlement fix: this path (the manual composer's "create post from
    // selected media" flow) previously had NO AI-quota check at all --
    // @RequireEntitlement('generate_ai_content') was never wired to this
    // controller action, and the only usage-counter touch was a post-hoc,
    // best-effort recordAiGeneration() after generation had already
    // happened. A brand already over its monthly AI quota could freely keep
    // composing posts through this route. reserveAiGeneration() closes that
    // gap the same way it does for the automatic pipeline: one atomic
    // check-and-increment before any AI spend, released back if the AI
    // calls below then fail.
    const aiGenerationOrgId = await this.entitlementsService.reserveAiGeneration(brandId);

    await this.prisma.mediaAsset.updateMany({
      where: { id: { in: ids } },
      data: { status: MediaStatus.PROCESSING },
    });

    let topic: string;
    let caption: string;
    let hashtags: string[];
    let connectedAccounts: { id: string; platform: Platform }[] = [];
    try {
      // Analyse: one vision call against the first item stands in for "the
      // collection" -- carousels are near-universally one coherent subject
      // shot from multiple angles/moments (the exact case Part A's spec
      // describes: "understand the images as a single piece of content"), so
      // a single representative analysis is both accurate and avoids running
      // N separate (and N times as expensive) vision calls for what must
      // become one caption anyway. Matches processMediaAsset's own isVideo
      // gate (video content analysis isn't implemented yet): if the first
      // item happens to be a video, this always falls back to the
      // filename-based heuristic rather than feeding a video URL to an
      // image-analysis call.
      // Cost/caching fix (#175): reuse a prior real vision result for the
      // primary asset if one's already persisted (e.g. it was already
      // analyzed by processMediaAsset's own pipeline, or an earlier attempt
      // at composing this same asset) instead of paying for a second
      // identical vision call -- same reasoning as processMediaAsset's own
      // visionTopic reuse above.
      const visionTopic = primaryAsset.visionTopic
        || (primaryIsVideo
          ? ((primaryAsset.sizeBytes > MAX_VIDEO_ANALYSIS_BYTES && (await aiPreviewState(this.prisma, primaryAsset.id).catch(() => ({ state: 'failed' }) as AiPreviewState)).state !== 'ready') ? null : await this.oyincaBrain.analyzeVideo(brandId, primaryAsset.id))
          : primaryAsset.blobUrl ? await this.aiService.analyzeImage(primaryAsset.blobUrl, brandId, 'amai_engine') : null);
      topic = visionTopic || this.deriveTopicFromFilename(primaryAsset.filename, primaryAsset.batchName);
      // Content-library intelligence: only the primary asset was actually
      // vision-analyzed (see the comment above on why one call stands in for
      // the whole collection), so only its row gets a visionTopic -- the
      // other carousel items correctly stay null rather than being credited
      // with an analysis that was never run on them specifically. Skipped
      // entirely when visionTopic was already persisted (nothing new to save).
      if (visionTopic && !primaryAsset.visionTopic) {
        this.prisma.mediaAsset
          .update({ where: { id: primaryAsset.id }, data: { visionTopic, visionAnalyzedAt: new Date() } })
          .catch((e) => this.logger.warn(`[${primaryAsset.id}] Failed to persist vision analysis: ${e?.message || e}`));
      }

      const allConnectedAccounts = await this.prisma.socialAccount.findMany({
        where: { brandId, status: ConnectionStatus.CONNECTED },
      });
      const platformFiltered = allConnectedAccounts.filter((a) => {
        if (config.schedulingPlatform === SchedulingPlatform.INSTAGRAM) return a.platform === Platform.INSTAGRAM;
        if (config.schedulingPlatform === SchedulingPlatform.TIKTOK) return a.platform === Platform.TIKTOK;
        return true;
      });
      connectedAccounts = platformFiltered.length > 0 ? platformFiltered : allConnectedAccounts;
      const platformLabel = connectedAccounts.length > 0
        ? connectedAccounts.map((a) => a.platform).join(', ')
        : (config.schedulingPlatform === SchedulingPlatform.INSTAGRAM ? 'Instagram' : 'TikTok'); // nothing connected yet: write for the platform Oyinca offers, not both

      // One structured content package for the entire carousel.
      const decision = await this.oyincaBrain.decide(brandId, {
        objective: `Prepare one ${platformLabel} carousel post about ${topic}. Use a ${config.defaultTone || 'friendly'} tone.`,
        platform: platformLabel,
      });
      if (!decision.caption) throw new Error('The Oyinca Brain could not produce a valid content package.');
      caption = decision.caption;
      hashtags = Array.from(new Set(decision.hashtags)).slice(0, 8);
    } catch (err) {
      await this.entitlementsService.releaseAiGeneration(aiGenerationOrgId).catch((e) =>
        this.logger.warn(`Failed to release AI generation reservation for composed post after error: ${e?.message || e}`),
      );
      // Selected assets were marked PROCESSING above -- put them back to a
      // clean, retryable state rather than leaving them stuck.
      await this.prisma.mediaAsset.updateMany({
        where: { id: { in: ids } },
        data: { status: MediaStatus.FAILED, lastErrorMessage: err instanceof Error ? err.message : 'Failed to generate caption/hashtags.' },
      }).catch(() => {});
      throw err;
    }

    const contentCategory = this.schedulingService.classifyContentCategory(topic, caption);
    const brain = await this.businessBrainService.getOrCreate(brandId);
    const contentPillar = this.businessBrainService.pickBestPillar(brain.contentPillars, topic, caption);
    const schedulingCfg = {
      postsPerDay: config.postsPerDay,
      scheduleStartFrom: config.scheduleStartFrom,
      customStartDate: config.customStartDate,
      timeZone: config.timeZone,
      schedulingPlatform: config.schedulingPlatform,
    };

    const MAX_SLOT_RETRIES = 3;
    let post: Awaited<ReturnType<typeof this.prisma.post.create>> | undefined;
    let scheduledAt!: Date;
    let scheduleReason: string | null = null;
    for (let attempt = 1; attempt <= MAX_SLOT_RETRIES; attempt++) {
      ({ scheduledAt, reason: scheduleReason = null } = await this.schedulingService.assignNextSlot(brandId, schedulingCfg, { mediaKind: primaryIsVideo ? 'video' : 'image', contentCategory }));
      try {
        post = await this.prisma.post.create({
          data: {
            brandId,
            caption,
            hashtags,
            source: ContentSource.MANUAL,
            status: PostStatus.NEEDS_APPROVAL,
            postType: dto.postType === 'CAROUSEL' ? 'CAROUSEL' : 'SINGLE',
            scheduledAt,
            scheduleReason,
            contentCategory,
            contentPillar,
            media: {
              create: orderedAssets.map((a, i) => ({ assetId: a.id, order: i })),
            },
            targets: {
              create: connectedAccounts.map((acc) => ({ socialAccountId: acc.id, platform: acc.platform })),
            },
          },
        });
        break;
      } catch (error: any) {
        const isSlotCollision = error?.code === 'P2002' && Array.isArray(error?.meta?.target)
          ? error.meta.target.includes('brandId') && error.meta.target.includes('scheduledAt')
          : error?.code === 'P2002';
        if (isSlotCollision && attempt < MAX_SLOT_RETRIES) {
          continue;
        }
        // Creation failed entirely -- release the assets back to READY so
        // they aren't stuck showing "Oyinca is preparing this…" forever.
        await this.prisma.mediaAsset.updateMany({ where: { id: { in: ids } }, data: { status: MediaStatus.READY } });
        throw error;
      }
    }
    if (!post) {
      throw new Error(`Failed to create composed post: exhausted ${MAX_SLOT_RETRIES} slot retries.`);
    }

    await this.prisma.mediaAsset.updateMany({
      where: { id: { in: ids } },
      data: { status: MediaStatus.READY, linkedPostId: post.id },
    });

    // Platform-aware media processing: every item in this post (single or
    // carousel, image or video) gets a platform-specific optimized derivative for each
    // currently-connected platform, same as the automatic upload pipeline
    // does in MediaService.triggerProcessing -- the manual composer must
    // not bypass this and hand publishing a raw, un-optimized original.
    // Never throws (mirrors MediaOptimizationService's own contract):
    // publishing still falls back to the original if this fails, it just
    // won't be platform-optimized.
    if (connectedAccounts.length > 0) {
      const platformKeys = Array.from(new Set(connectedAccounts.map((acc) => acc.platform)));
      await Promise.allSettled(
        orderedAssets.map((a) => this.mediaOptimizationService.optimizeForPlatforms(a.id, brandId, platformKeys)),
      ).catch(() => {});
    }

    await this.logEvent(brandId, EngineEventType.APPROVAL_QUEUED, {
      postId: post.id,
      message: dto.postType === 'CAROUSEL'
        ? `Carousel post (${ids.length} items) is ready for you to review.`
        : 'Post is ready for you to review.',
    }).catch(() => {});

    return post;
  }

  // ─────────────────────────────────────────────────────────────
  // APPROVAL QUEUE ACTIONS
  // ─────────────────────────────────────────────────────────────

  async approvePost(
    brandId: string,
    postId: string,
    overrides?: {
      caption?: string;
      hashtags?: string[];
      ctaText?: string;
      scheduledAt?: string;
      targets?: { platform: Platform; socialAccountId: string }[];
      publishNow?: boolean;
      tiktokSettings?: TikTokPostSettingsInput;
    },
  ) {
    const post = await this.getBrandPostOrThrow(brandId, postId);
    if (post.status !== PostStatus.NEEDS_APPROVAL) {
      throw new BadRequestException('Only posts awaiting approval can be approved.');
    }

    // The welcome sample is for seeing a caption written, never for posting.
    const allMedia = await this.prisma.postMedia.findMany({ where: { postId }, select: { asset: { select: { filename: true } } } });
    if (allMedia.some((m) => isSampleClip(m.asset?.filename))) throw new BadRequestException(SAMPLE_CLIP_MESSAGE);

    if (overrides?.targets && overrides.targets.length > 0) {
      await this.replaceTargets(brandId, postId, overrides.targets);
    } else {
      await this.attachConnectedTargetsIfNone(brandId, postId);
    }

    // Preflight: catch the same problems publishOne() would eventually hit
    // (no media, no connected platform, an expired connection with no
    // refresh token) here, before the post leaves the Approval Queue --
    // with a specific, actionable message -- instead of letting it sit in
    // SCHEDULED for hours only to fail silently when the cron finally
    // reaches it.
    await this.runPublishPreflight(brandId, postId, overrides?.caption ?? post.caption);

    // TikTok Direct Post choices are validated against TikTok's live creator
    // info and stored per target before the post leaves the queue, so a
    // refusal leaves the post exactly where it was.
    await this.applyTikTokPostSettings(
      brandId,
      postId,
      composeTikTokCaption(overrides?.caption ?? post.caption, overrides?.hashtags ?? post.hashtags),
      overrides?.tiktokSettings,
    );

    // Monthly post-limit enforcement, Manual Approval path: this is the one
    // chokepoint every non-AutoPilot post goes through on its way to
    // SCHEDULED -- Approval Queue "Approve", "Publish Now", and "Approve &
    // schedule for later" all call approvePost(), so this single check
    // covers all three plus carousel posts (composeManualPost() always
    // lands new posts in NEEDS_APPROVAL, so they always pass through here
    // too). Deliberately thrown before the DB update below, so a
    // limit-blocked approval leaves the post exactly where it was
    // (NEEDS_APPROVAL) rather than partially transitioning it.
    await this.entitlementsService.reservePostSlot(brandId);

    const scheduledAt = overrides?.publishNow
      ? new Date()
      : overrides?.scheduledAt
        ? new Date(overrides.scheduledAt)
        : (post.scheduledAt || new Date());

    // Conditional transition: a double-click or a retried request must not
    // take a second monthly credit for the same post. Only the request that
    // actually moves it out of NEEDS_APPROVAL keeps its reservation.
    const moved = await this.prisma.post.updateMany({
      where: { id: postId, brandId, status: PostStatus.NEEDS_APPROVAL },
      data: {
        caption: overrides?.caption ?? post.caption,
        hashtags: overrides?.hashtags ?? post.hashtags,
        ctaText: overrides?.ctaText !== undefined ? overrides.ctaText : post.ctaText,
        scheduledAt,
        ...(scheduledAt.getTime() !== post.scheduledAt?.getTime() ? { scheduleReason: null } : {}),
        status: PostStatus.SCHEDULED,
        approvedAt: new Date(),
      },
    }).catch(async (e) => {
      await this.entitlementsService.releasePostSlot(brandId).catch(() => {});
      throw e;
    });
    if (moved.count !== 1) {
      await this.entitlementsService.releasePostSlot(brandId).catch(() => {});
      throw new BadRequestException('This post was already approved.');
    }
    const updated = await this.prisma.post.findUniqueOrThrow({ where: { id: postId } });

    // Explicit edits are stronger preference signals than inferred
    // performance. Store concise, dismissible corrections so future prompts
    // can reflect what the user actually chose.
    const corrections: string[] = [];
    if (overrides?.caption !== undefined && overrides.caption.trim() !== post.caption.trim()) {
      corrections.push('The user rewrote Oyinca’s caption before approval; prefer the edited wording and structure shown in this post.');
    }
    if (overrides?.hashtags && JSON.stringify(overrides.hashtags) !== JSON.stringify(post.hashtags)) {
      corrections.push(`The user selected these hashtags during approval: ${overrides.hashtags.join(' ') || 'none'}.`);
    }
    if (overrides?.ctaText !== undefined && overrides.ctaText !== post.ctaText) {
      corrections.push(`The user changed the call to action to: ${overrides.ctaText || 'no call to action'}.`);
    }
    await Promise.allSettled(corrections.map((value, index) =>
      this.businessBrainService.recordMemory(brandId, {
        type: MemoryEntryType.CORRECTION,
        key: `approval_edit_${postId}_${index}`,
        value,
        confidence: 0.9,
        sourcePostId: postId,
      }),
    ));
    const feedbackWrites: Promise<unknown>[] = [this.oyincaBrain.recordFeedback(brandId, {
      type: 'APPROVED', idempotencyKey: `approval:${postId}`, postId,
      metadata: { publishNow: !!overrides?.publishNow },
    })];
    if (overrides?.caption !== undefined && overrides.caption.trim() !== post.caption.trim()) feedbackWrites.push(this.oyincaBrain.recordFeedback(brandId, { type: 'CAPTION_EDITED', idempotencyKey: `approval-caption:${postId}`, postId, before: post.caption, after: overrides.caption }));
    if (overrides?.hashtags && JSON.stringify(overrides.hashtags) !== JSON.stringify(post.hashtags)) feedbackWrites.push(this.oyincaBrain.recordFeedback(brandId, { type: 'HASHTAGS_EDITED', idempotencyKey: `approval-hashtags:${postId}`, postId, before: post.hashtags, after: overrides.hashtags }));
    if (overrides?.ctaText !== undefined && overrides.ctaText !== post.ctaText) feedbackWrites.push(this.oyincaBrain.recordFeedback(brandId, { type: 'CTA_EDITED', idempotencyKey: `approval-cta:${postId}`, postId, before: post.ctaText, after: overrides.ctaText }));
    if (overrides?.scheduledAt && overrides.scheduledAt !== post.scheduledAt?.toISOString()) feedbackWrites.push(this.oyincaBrain.recordFeedback(brandId, { type: 'SCHEDULE_CHANGED', idempotencyKey: `approval-schedule:${postId}`, postId, before: post.scheduledAt?.toISOString(), after: overrides.scheduledAt }));
    await Promise.allSettled(feedbackWrites);

    await this.prisma.mediaAsset.updateMany({
      where: { linkedPostId: postId },
      data: { status: MediaStatus.SCHEDULED },
    });

    await this.logEvent(brandId, EngineEventType.POST_APPROVED, {
      postId,
      message: overrides?.publishNow ? 'Post approved, publishing now.' : 'Post approved and scheduled.',
    });

    if (overrides?.publishNow) {
      // Must be awaited, not fire-and-forget: a Vercel serverless function
      // can be frozen the instant its HTTP response is flushed, so any
      // background work still in flight (the actual Instagram/TikTok API
      // calls) has no guarantee of ever finishing. That was the root cause
      // of "Publish Now" silently doing nothing — the approve request
      // returned success immediately, the post left the Approval Queue,
      // and publishOne() may never have actually run to completion.
      // Awaiting here means the HTTP response only completes once every
      // target has genuinely resolved (published or failed) against the
      // real platform API, and the response reflects the true outcome.
      const targets = await this.prisma.postTarget.findMany({ where: { postId, status: TargetStatus.PENDING } });
      const results = await Promise.allSettled(targets.map((t) => this.publishingService.publishOne(t.id)));
      const publishErrors = results
        .map((r, i) => (r.status === 'rejected' ? { platform: targets[i].platform, error: (r as PromiseRejectedResult).reason?.message || 'Publish failed.' } : null))
        .filter((e): e is { platform: Platform; error: string } => e !== null);

      const finalPost = await this.prisma.post.findUnique({ where: { id: postId } });
      return { ...finalPost, publishErrors };
    }
    // Otherwise: picked up by the next /api/cron/publish-due run once scheduledAt is due.

    return updated;
  }

  /**
   * Rejects/cancels a post. Covers both the Approval Queue's "Reject"
   * action (NEEDS_APPROVAL) and the publishing calendar's "Delete" action
   * on a post that's already SCHEDULED but hasn't published yet — there
   * was previously no way to cancel a scheduled post at all short of
   * waiting for it to fail.
   */
  async rejectPost(brandId: string, postId: string) {
    const post = await this.getBrandPostOrThrow(brandId, postId);
    if (post.status !== PostStatus.NEEDS_APPROVAL && post.status !== PostStatus.SCHEDULED) {
      throw new BadRequestException('Only posts awaiting approval or scheduled posts can be rejected.');
    }

    // Re-check under the same post row lock PublishingService.publishOne()
    // takes before claiming a target. Without it, a cancel that read
    // SCHEDULED could land after a publisher had already claimed and sent
    // the post: it would go live while Oyinca showed it as cancelled.
    const updated = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM "Post" WHERE id = ${postId} AND "brandId" = ${brandId} FOR UPDATE`;
      if (!rows.length || (rows[0].status !== PostStatus.NEEDS_APPROVAL && rows[0].status !== PostStatus.SCHEDULED)) {
        throw new BadRequestException('This post is already publishing or finished, so it can no longer be cancelled.');
      }
      const inFlight = await tx.postTarget.count({ where: { postId, status: { in: [TargetStatus.PUBLISHING, TargetStatus.PUBLISHED] } } });
      if (inFlight > 0) {
        throw new BadRequestException('This post has already started publishing, so it can no longer be cancelled. Check your account in a minute.');
      }
      const rejected = await tx.post.update({
        where: { id: postId },
        data: { status: PostStatus.REJECTED, rejectedAt: new Date() },
      });
      await tx.mediaAsset.updateMany({
        where: { linkedPostId: postId },
        data: { status: MediaStatus.FAILED, lastErrorMessage: 'Rejected/cancelled.' },
      });
      return rejected;
    });

    await this.logEvent(brandId, EngineEventType.POST_REJECTED, { postId, message: 'Post rejected/cancelled.' });
    if (post.status === PostStatus.NEEDS_APPROVAL) {
      await this.businessBrainService.recordMemory(brandId, {
        type: MemoryEntryType.CORRECTION,
        key: `rejected_generation_${postId}`,
        value: 'The user rejected this generated post. Avoid closely repeating its caption approach and content framing.',
        confidence: 0.75,
        sourcePostId: postId,
      }).catch(() => {});
      await this.oyincaBrain.recordFeedback(brandId, { type: 'POST_REJECTED', idempotencyKey: `rejection:${postId}`, postId, before: post.caption, metadata: { previousStatus: post.status } }).catch(() => {});
    }
    return updated;
  }

  /**
   * Deletes a post that failed to publish, at the creator's request.
   * Only a FAILED post with no target that published or is publishing can be
   * deleted, so nothing that may be live is ever removed from the record. The
   * check and the delete share one transaction, and the delete is guarded on
   * status, so a retry that started meanwhile wins. The post's targets and
   * publishing logs go with it (cascade); its media stays in the library,
   * unlinked and marked so the creator can prepare it again.
   */
  async deleteFailedPost(brandId: string, postId: string) {
    const post = await this.getBrandPostOrThrow(brandId, postId);
    if (post.status !== PostStatus.FAILED) {
      throw new BadRequestException('Only posts that failed to publish can be deleted.');
    }
    await this.prisma.$transaction(async (tx) => {
      const live = await tx.postTarget.count({
        where: { postId, status: { in: [TargetStatus.PUBLISHED, TargetStatus.PUBLISHING] } },
      });
      if (live > 0) {
        throw new BadRequestException('Part of this post published or is publishing, so it cannot be deleted. Check your account first.');
      }
      const media = await tx.postMedia.findMany({ where: { postId }, select: { assetId: true } });
      const deleted = await tx.post.deleteMany({ where: { id: postId, brandId, status: PostStatus.FAILED } });
      if (deleted.count === 0) {
        throw new BadRequestException('This post changed while deleting. Refresh and try again.');
      }
      if (media.length > 0) {
        await tx.mediaAsset.updateMany({
          where: { id: { in: media.map((m) => m.assetId) }, brandId, linkedPostId: postId },
          data: { linkedPostId: null, status: MediaStatus.FAILED, processingNextAttemptAt: null, lastErrorMessage: 'Its post was deleted. Retry to prepare a new post.' },
        });
      }
    });
    await this.logEvent(brandId, EngineEventType.POST_REJECTED, { postId, message: 'Failed post deleted.' });
    return { deleted: true, id: postId };
  }

  /**
   * Manually retries a permanently FAILED post: resets its failed targets
   * back to PENDING and republishes immediately, rather than waiting for
   * the next /api/cron/publish-due pass.
   */
  async retryPost(brandId: string, postId: string, options: { confirmNotPublished?: boolean } = {}) {
    const post = await this.getBrandPostOrThrow(brandId, postId);
    if (post.status !== PostStatus.FAILED) {
      throw new BadRequestException('Only failed posts can be retried.');
    }

    // A target whose last attempt may have gone live (no publish id to ask
    // TikTok with) is never re-sent on a plain Retry: that is how a post
    // gets published twice. The creator must confirm it isn't live first.
    const unresolved = await this.prisma.postTarget.count({ where: { postId, status: TargetStatus.FAILED, unresolvedAt: { not: null } } });
    if (unresolved > 0 && options.confirmNotPublished !== true) {
      throw new ConflictException({
        code: 'PUBLISH_OUTCOME_UNRESOLVED',
        message: 'Oyinca could not confirm whether this post went live. Check your profile on the platform first; send it again only if it is not there.',
      });
    }

    await this.runPublishPreflight(brandId, postId, post.caption);

    await this.prisma.postTarget.updateMany({
      where: { postId, status: TargetStatus.FAILED },
      data: { status: TargetStatus.PENDING, unresolvedAt: null, submittedAt: null },
    });
    if (unresolved > 0) {
      await this.logEvent(brandId, EngineEventType.POST_EDITED, { postId, message: 'You confirmed the post is not live, so Oyinca is sending it again.' });
    }

    // Pressing Retry is a person's decision to send this post, so it counts as
    // approval: an autopilot post retried while autopilot is paused is not
    // bounced back to the queue by the publish-time autopilot check.
    await this.prisma.post.updateMany({ where: { id: postId, approvedAt: null }, data: { approvedAt: new Date() } });
    const updated = await this.prisma.post.update({
      where: { id: postId },
      data: { status: PostStatus.SCHEDULED, scheduledAt: new Date() },
    });
    // Its media goes back to SCHEDULED with the post (publishing marks it
    // PUBLISHED or FAILED again when the retry resolves).
    const retryMedia = await this.prisma.postMedia.findMany({ where: { postId }, select: { assetId: true } });
    if (retryMedia.length > 0) {
      await this.prisma.mediaAsset.updateMany({
        where: { id: { in: retryMedia.map((m) => m.assetId) }, brandId, status: MediaStatus.FAILED },
        data: { status: MediaStatus.SCHEDULED, lastErrorMessage: null },
      });
    }

    await this.logEvent(brandId, EngineEventType.POST_EDITED, { postId, message: 'Retrying failed post now.' });

    // Same fix as approvePost's publishNow path: awaited, not fire-and-forget,
    // so the response reflects what actually happened rather than assuming
    // background work completed after the function may have been frozen.
    const targets = await this.prisma.postTarget.findMany({ where: { postId, status: TargetStatus.PENDING } });
    const results = await Promise.allSettled(targets.map((t) => this.publishingService.publishOne(t.id)));
    const publishErrors = results
      .map((r, i) => (r.status === 'rejected' ? { platform: targets[i].platform, error: (r as PromiseRejectedResult).reason?.message || 'Publish failed.' } : null))
      .filter((e): e is { platform: Platform; error: string } => e !== null);

    const finalPost = await this.prisma.post.findUnique({ where: { id: postId } });
    return { ...finalPost, publishErrors };
  }

  async editPost(
    brandId: string,
    postId: string,
    dto: {
      caption?: string;
      hashtags?: string[];
      ctaText?: string;
      scheduledAt?: string;
      targets?: { platform: Platform; socialAccountId: string }[];
    },
  ) {
    const post = await this.getBrandPostOrThrow(brandId, postId);
    if (post.status !== PostStatus.NEEDS_APPROVAL && post.status !== PostStatus.SCHEDULED) {
      throw new BadRequestException('Only queued or scheduled posts can be edited.');
    }

    if (dto.targets && dto.targets.length > 0) {
      await this.replaceTargets(brandId, postId, dto.targets);
    }

    const updated = await this.prisma.post.update({
      where: { id: postId },
      data: {
        caption: dto.caption ?? post.caption,
        hashtags: dto.hashtags ?? post.hashtags,
        ctaText: dto.ctaText !== undefined ? dto.ctaText : post.ctaText,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : post.scheduledAt,
        // A time the person picked replaces the one Oyinca explained.
        ...(dto.scheduledAt && new Date(dto.scheduledAt).getTime() !== post.scheduledAt?.getTime() ? { scheduleReason: null } : {}),
      },
    });

    await this.logEvent(brandId, EngineEventType.POST_EDITED, { postId, message: 'Post edited.' });

    // The creator confirmed TikTok settings for a specific caption. If that
    // text changes afterwards, the confirmation no longer covers it, so the
    // TikTok leg falls back to the inbox flow for the creator to finish.
    const captionChanged =
      (dto.caption !== undefined && dto.caption !== post.caption) ||
      (dto.hashtags !== undefined && JSON.stringify(dto.hashtags) !== JSON.stringify(post.hashtags));
    if (captionChanged) {
      const confirmed = (await this.prisma.postTarget.findMany({ where: { postId, platform: Platform.TIKTOK } }))
        .filter((t) => readStoredTikTokSettings(t.platformSpecificMetadata));
      if (confirmed.length) {
        await Promise.all(confirmed.map((t) => this.prisma.postTarget.update({
          where: { id: t.id },
          data: { platformSpecificMetadata: writeStoredTikTokSettings(t.platformSpecificMetadata, null) },
        })));
        await this.logEvent(brandId, EngineEventType.POST_EDITED, {
          postId,
          message: 'The caption changed after TikTok settings were confirmed, so TikTok will send this post to your TikTok inbox to finish.',
        });
      }
    }
    const edits: Promise<unknown>[] = [];
    if (dto.caption !== undefined && dto.caption.trim() !== post.caption.trim()) edits.push(this.oyincaBrain.recordFeedback(brandId, { type: 'CAPTION_EDITED', idempotencyKey: `edit-caption:${postId}:${post.updatedAt.toISOString()}`, postId, before: post.caption, after: dto.caption }));
    if (dto.hashtags && JSON.stringify(dto.hashtags) !== JSON.stringify(post.hashtags)) edits.push(this.oyincaBrain.recordFeedback(brandId, { type: 'HASHTAGS_EDITED', idempotencyKey: `edit-hashtags:${postId}:${post.updatedAt.toISOString()}`, postId, before: post.hashtags, after: dto.hashtags }));
    if (dto.ctaText !== undefined && dto.ctaText !== post.ctaText) edits.push(this.oyincaBrain.recordFeedback(brandId, { type: 'CTA_EDITED', idempotencyKey: `edit-cta:${postId}:${post.updatedAt.toISOString()}`, postId, before: post.ctaText, after: dto.ctaText }));
    if (dto.scheduledAt && dto.scheduledAt !== post.scheduledAt?.toISOString()) edits.push(this.oyincaBrain.recordFeedback(brandId, { type: 'SCHEDULE_CHANGED', idempotencyKey: `edit-schedule:${postId}:${post.updatedAt.toISOString()}`, postId, before: post.scheduledAt?.toISOString(), after: dto.scheduledAt }));
    await Promise.allSettled(edits);

    // If it was already scheduled and the time changed, the next
    // /api/cron/publish-due run will naturally pick it up at the new time —
    // nothing to re-enqueue since there's no queue anymore.

    return updated;
  }

  /**
   * A post prepared while no platform was connected has no targets. When the
   * person approves it after connecting one, attach this brand's connected
   * accounts (the same rule the publish sweep applies to target-less posts)
   * instead of refusing with "no platform selected". Brand-scoped.
   */
  private async attachConnectedTargetsIfNone(brandId: string, postId: string): Promise<void> {
    const existing = await this.prisma.postTarget.count({ where: { postId, post: { brandId } } });
    if (existing > 0) return;
    const connected = await this.prisma.socialAccount.findMany({
      where: { brandId, status: ConnectionStatus.CONNECTED },
      select: { id: true, platform: true },
    });
    if (connected.length === 0) return; // preflight explains what to connect
    await this.prisma.postTarget.createMany({
      data: connected.map((account) => ({ postId, socialAccountId: account.id, platform: account.platform, status: TargetStatus.PENDING })),
      skipDuplicates: true,
    });
  }

  /**
   * Validates and stores the creator's TikTok Direct Post choices on each
   * TikTok target. Without the Direct Post gate, or without explicit
   * choices, any stored choices are cleared and the TikTok leg uses the
   * inbox flow, where the creator makes these choices inside TikTok.
   */
  private async applyTikTokPostSettings(
    brandId: string,
    postId: string,
    tiktokCaption: string,
    input: TikTokPostSettingsInput | undefined,
  ): Promise<void> {
    const targets = await this.prisma.postTarget.findMany({
      where: { postId, platform: Platform.TIKTOK, post: { brandId } },
    });
    if (targets.length === 0) return;

    // A video TikTok will refuse (frame rate, size, codec) is stopped here,
    // with what to do, instead of failing after approval.
    const videoProblems = await tiktokVideoProblemsForPost(this.prisma, postId);
    if (videoProblems.length) throw new BadRequestException(videoProblems.join(' '));

    if (!isTikTokDirectPostEnabled() || !input) {
      await Promise.all(targets
        .filter((t) => readStoredTikTokSettings(t.platformSpecificMetadata))
        .map((t) => this.prisma.postTarget.update({
          where: { id: t.id },
          data: { platformSpecificMetadata: writeStoredTikTokSettings(t.platformSpecificMetadata, null) },
        })));
      return;
    }

    const media = await this.prisma.postMedia.findMany({ where: { postId }, include: { asset: { select: { mimeType: true } } } });
    const mediaKind = media.length === 1 && media[0].asset.mimeType?.startsWith('video/') ? 'VIDEO' : 'PHOTO';

    const validated = await Promise.all(targets.map(async (target) => {
      let creator;
      try {
        creator = await this.publishingService.getTikTokCreatorInfoForAccount(target.socialAccountId, brandId, { maxAgeMs: 120_000 });
      } catch {
        throw new BadRequestException('TikTok account details couldn’t load. Check your TikTok connection on the Accounts page, then try again.');
      }
      const result = validateTikTokPostSettings(input, creator, mediaKind, {
        caption: tiktokCaption,
        contentAudited: isTikTokContentAudited(),
      });
      if ('errors' in result) throw new BadRequestException(result.errors.join(' '));
      return { target, settings: result.settings };
    }));

    await this.prisma.$transaction(validated.map(({ target, settings }) => this.prisma.postTarget.update({
      where: { id: target.id },
      data: { platformSpecificMetadata: writeStoredTikTokSettings(target.platformSpecificMetadata, settings) },
    })));
  }

  /**
   * Replaces a post's target platforms/accounts to match exactly what was
   * selected in the Approval Queue's edit form. Validates every requested
   * socialAccountId actually belongs to this brand and matches the claimed
   * platform before touching anything, so a post can never be silently
   * pointed at another brand's connected account.
   */
  private async replaceTargets(
    brandId: string,
    postId: string,
    targets: { platform: Platform; socialAccountId: string }[],
  ) {
    const accounts = await this.prisma.socialAccount.findMany({
      where: { id: { in: targets.map((t) => t.socialAccountId) }, brandId },
    });
    const validTargets = targets.filter((t) =>
      accounts.some((a) => a.id === t.socialAccountId && a.platform === t.platform),
    );
    if (validTargets.length === 0) {
      throw new BadRequestException('None of the selected platforms have a connected, matching account for this brand.');
    }

    const keepIds = validTargets.map((t) => t.socialAccountId);
    await this.prisma.$transaction([
      this.prisma.postTarget.deleteMany({
        where: { postId, socialAccountId: { notIn: keepIds } },
      }),
      ...validTargets.map((t) =>
        this.prisma.postTarget.upsert({
          where: { postId_socialAccountId: { postId, socialAccountId: t.socialAccountId } },
          update: { platform: t.platform },
          create: { postId, socialAccountId: t.socialAccountId, platform: t.platform, status: TargetStatus.PENDING },
        }),
      ),
    ]);
  }

  /**
   * Publishing preflight: run at the Approval Queue's approve step, before
   * a post is allowed to become SCHEDULED. Distinct from the connection
   * preflight in PublishingService.publishOne() (which runs immediately
   * before the actual platform API call) -- this one runs at scheduling
   * time so a broken post is rejected with a specific, actionable message
   * right away, rather than silently sitting in the queue until the next
   * cron pass discovers the same problem hours later.
   */
  private async runPublishPreflight(brandId: string, postId: string, caption: string): Promise<void> {
    const [media, targets] = await Promise.all([
      this.prisma.postMedia.findFirst({ where: { postId }, include: { asset: true } }),
      this.prisma.postTarget.findMany({ where: { postId }, include: { socialAccount: true } }),
    ]);

    const issues: string[] = [];

    if (!caption || !caption.trim()) {
      issues.push('This post has no caption.');
    }

    if (!media?.asset?.blobUrl) {
      issues.push('This post has no media attached.');
    }

    if (targets.length === 0) {
      const anyConnected = await this.prisma.socialAccount.count({
        where: { brandId, status: ConnectionStatus.CONNECTED },
      });
      issues.push(
        anyConnected > 0
          ? 'No platform is selected for this post. Choose at least one connected account.'
          : 'No social account is connected for this brand yet. Connect TikTok on the Accounts page first.',
      );
    } else {
      for (const target of targets) {
        const health = deriveConnectionHealth(target.socialAccount);
        if (health.health === 'REAUTH_REQUIRED' && !target.socialAccount.refreshToken) {
          issues.push(`${target.platform} needs to be reconnected before this post can publish. Reconnect it on the Accounts page.`);
        }
      }
    }

    if (issues.length > 0) {
      throw new BadRequestException(issues.join(' '));
    }
  }

  /**
   * P1 content calendar intelligence: balance/repetition detection over
   * real scheduled data, surfaced to the user rather than left as an
   * invisible scheduler-only behavior. SchedulingService.assignNextSlot
   * already makes a best-effort attempt to avoid placing two same-category
   * posts back-to-back at creation time, but that's a single bounded skip,
   * not a guarantee -- this looks at what's actually on the calendar now
   * and reports it honestly, including any repeats that did slip through.
   *
   * Every count here is a real query against Post.contentCategory /
   * contentPillar (both already populated by the pipeline in
   * processMediaAsset) -- nothing is inferred or estimated.
   */
  async getCalendarInsights(brandId: string, days = 30) {
    const window = Math.min(Math.max(days, 1), 90);
    const from = new Date();
    const to = new Date(from.getTime() + window * 24 * 60 * 60 * 1000);

    const [posts, brain] = await Promise.all([
      this.prisma.post.findMany({
        where: {
          brandId,
          scheduledAt: { gte: from, lte: to },
          status: { in: [PostStatus.SCHEDULED, PostStatus.PUBLISHED, PostStatus.PUBLISHING] },
        },
        orderBy: { scheduledAt: 'asc' },
        select: { id: true, scheduledAt: true, contentCategory: true, contentPillar: true },
      }),
      this.businessBrainService.getOrCreate(brandId),
    ]);

    const categoryCounts = new Map<string, number>();
    const pillarCounts = new Map<string, number>();
    const repeats: { firstPostId: string; secondPostId: string; category: string; scheduledAt: Date | null }[] = [];

    let prev: (typeof posts)[number] | null = null;
    for (const p of posts) {
      if (p.contentCategory) categoryCounts.set(p.contentCategory, (categoryCounts.get(p.contentCategory) || 0) + 1);
      if (p.contentPillar) pillarCounts.set(p.contentPillar, (pillarCounts.get(p.contentPillar) || 0) + 1);

      if (prev && prev.contentCategory && prev.contentCategory === p.contentCategory) {
        repeats.push({ firstPostId: prev.id, secondPostId: p.id, category: p.contentCategory, scheduledAt: p.scheduledAt });
      }
      prev = p;
    }

    const configuredPillars = brain.contentPillars || [];
    const uncoveredPillars = configuredPillars.filter((pillar) => !pillarCounts.has(pillar));

    return {
      windowDays: window,
      from,
      to,
      totalScheduled: posts.length,
      categoryCounts: Object.fromEntries(categoryCounts),
      pillarCounts: Object.fromEntries(pillarCounts),
      // Pillars the user configured but that have zero posts in this
      // window -- only meaningful if pillars are actually configured.
      uncoveredPillars,
      // Back-to-back same-category posts that made it onto the calendar
      // despite the scheduler's diversity nudge (e.g. it's the only
      // category available, or the bounded search gave up).
      backToBackRepeats: repeats,
    };
  }

  /**
   * Streak, milestones and how full the next week is (see momentum.ts). Read
   * only: counts of the brand's own posts and the latest synced TikTok numbers.
   */
  async getMomentum(brandId: string) {
    const now = new Date();
    const weekAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const soon = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
    const [brand, config, published, scheduledNext7Days, scheduledTotal, scheduledSoonRows, targets, learnedRows] = await Promise.all([
      this.prisma.brand.findUnique({ where: { id: brandId }, select: { timezone: true } }),
      this.prisma.amaiEngineConfig.findUnique({ where: { brandId }, select: { postsPerDay: true } }),
      this.prisma.post.findMany({
        where: { brandId, status: PostStatus.PUBLISHED, publishedAt: { not: null } },
        select: { publishedAt: true },
        orderBy: { publishedAt: 'desc' },
        take: 2000,
      }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.SCHEDULED, scheduledAt: { gte: now, lte: weekAhead } } }),
      this.prisma.post.count({ where: { brandId, status: PostStatus.SCHEDULED, scheduledAt: { gte: now } } }),
      this.prisma.post.findMany({ where: { brandId, status: PostStatus.SCHEDULED, scheduledAt: { gte: now, lte: soon } }, select: { scheduledAt: true }, take: 50 }),
      this.prisma.postTarget.findMany({
        where: { status: TargetStatus.PUBLISHED, providerPostId: { not: null }, post: { brandId } },
        select: { performanceSnapshots: { orderBy: { capturedAt: 'desc' }, take: 1, select: { views: true, comments: true } } },
        take: 1000,
      }),
      this.prisma.learnedInsight.findMany({
        where: { brandId, status: 'ACTIVE', lastObservedAt: { gte: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000) } },
        select: { insight: true, insightType: true, confidence: true, evidenceCount: true, lastObservedAt: true, status: true, expiresAt: true },
        orderBy: { lastObservedAt: 'desc' },
        take: 20,
      }),
    ]);
    let totalViews = 0;
    let totalComments = 0;
    for (const t of targets) {
      const latest = t.performanceSnapshots[0];
      if (latest) { totalViews += latest.views; totalComments += latest.comments; }
    }
    return buildMomentum({
      publishedAt: published.flatMap((p) => (p.publishedAt ? [p.publishedAt] : [])),
      scheduledSoon: scheduledSoonRows.flatMap((p) => (p.scheduledAt ? [p.scheduledAt] : [])),
      scheduledNext7Days,
      scheduledTotal,
      postsPerDay: config?.postsPerDay ?? 1,
      totalViews,
      totalComments,
      learnedRows,
      timeZone: brand?.timezone || 'UTC',
    });
  }

  private async getBrandPostOrThrow(brandId: string, postId: string) {
    const post = await this.prisma.post.findFirst({ where: { id: postId, brandId } });
    if (!post) throw new NotFoundException('Post not found.');
    return post;
  }


  // ─────────────────────────────────────────────────────────────
  // EVENT LOG (audit trail + real-time SSE feed)
  // ─────────────────────────────────────────────────────────────

  async logEvent(brandId: string, type: EngineEventType, opts: { postId?: string; mediaAssetId?: string; message?: string }) {
    const event = await this.prisma.engineEvent.create({
      data: { brandId, type, postId: opts.postId, mediaAssetId: opts.mediaAssetId, message: opts.message },
    });
    this.events.emit('engine.activity', event);
    return event;
  }

  async getRecentEvents(brandId: string, limit = 30) {
    return this.prisma.engineEvent.findMany({
      where: { brandId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  // ─────────────────────────────────────────────────────────────
  // Heuristic topic extraction (placeholder for a future vision model)
  // ─────────────────────────────────────────────────────────────

  private deriveTopicFromFilename(filename: string, batchName?: string | null): string {
    const source = batchName || filename || 'new content';
    const cleaned = source
      .replace(/\.[a-zA-Z0-9]+$/, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\d{6,}/g, '')
      .trim();
    return cleaned.length > 2 ? cleaned : 'our latest update';
  }
}
