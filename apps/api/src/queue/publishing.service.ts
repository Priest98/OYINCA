import { Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { TracedLogger, attemptId, newPassId, publishTrace } from '../common/publish-trace';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { deriveConnectionHealth, withRefreshExpiry } from '../oauth/connection-health';
import { EncryptionService, isCredentialDecryptionError } from '../encryption/encryption.service';
import { StorageService } from '../storage/storage.service';
import { deleteStoredFiles, storedFileUrls } from '../media/stored-files';
import { MediaOptimizationService } from '../media-optimization/media-optimization.service';
import { Platform, TargetStatus, PostStatus, MediaStatus, EngineEventType, ConnectionStatus, EngineState, ApprovalMode } from '@prisma/client';
import { decideAutopilot } from '../engine/autopilot-policy';
import { EntitlementsService } from '../billing/entitlements.service';
import { getAppUrl } from '../common/app-url.util';
import { SAMPLE_CLIP_MESSAGE, isSampleClip } from '../engine/sample-media';
import { readJsonPreservingLongIntegers } from '../common/json-bigint.util';
import { deriveTikTokCapabilities } from '../oauth/tiktok-capabilities';
import {
  decodeTikTokProviderId,
  encodeTikTokProviderId,
  getTikTokPublishingMethod,
  isTikTokDirectPostEnabled,
} from '../oauth/tiktok-production-status';
import {
  buildTikTokPostInfo,
  composeTikTokCaption,
  parseTikTokCreatorInfo,
  readStoredTikTokSettings,
  recheckStoredTikTokSettings,
  StoredTikTokPostSettings,
  TikTokCreatorInfo,
} from '../oauth/tiktok-post-settings';
import { describeTikTokFailReason, probeRemoteVideo, probeVideo, tiktokVideoProblems } from '../media-optimization/video-probe';
import { SINGLE_CHUNK_MAX_BYTES, TIKTOK_CHUNK_BYTES, planTikTokChunks } from './tiktok-chunks';
import { ownBlobPathname } from '../storage/blob-hosts';

const MAX_PUBLISH_ATTEMPTS = 3;

/** Per-target TikTok inputs threaded into the platform call. */
type TikTokPublishOptions = {
  /** Creator-confirmed Direct Post choices; null routes to the inbox flow. */
  settings: StoredTikTokPostSettings | null;
  /** Called with the encoded provider id as soon as TikTok accepts init. */
  onInitiated?: (providerPostId: string) => Promise<void>;
  /** Called immediately before init; `makesLive` is true when that call itself publishes (photo). Throws ClaimLostError if this run no longer owns the claim. */
  beforeSubmit?: (makesLive: boolean) => Promise<void>;
  /** Called immediately before the video upload (the call that makes a video live). */
  beforeUpload?: () => Promise<void>;
};

/** A TikTok publish failure that retrying cannot fix without the creator. */
/**
 * A target reclaimed from a stale PUBLISHING claim with no provider id: the
 * previous run may have reached the platform before it died, so sending
 * again could publish twice. Stop, and let a person check and retry.
 */
/** User-facing platform name ("TIKTOK" → "TikTok"); messages are shown in the dashboard as written. */
export function platformName(platform: string): string {
  return ({ TIKTOK: 'TikTok', INSTAGRAM: 'Instagram' } as Record<string, string>)[platform] ?? platform.charAt(0) + platform.slice(1).toLowerCase();
}

export class PublishOutcomeUnknownError extends Error {
  constructor(platform: string) {
    super(`The last attempt to publish to ${platformName(platform)} was interrupted before Oyinca heard back, so it may already be live. Check your account before retrying, so it isn't posted twice.`);
    this.name = 'PublishOutcomeUnknownError';
  }
}

/** Upper bounds for platform calls, so a hung request can't outlive the function and leave a claim behind. */
const PLATFORM_CALL_MS = 15_000;
const MEDIA_TRANSFER_MS = 45_000;

/** A platform call that only reads or prepares: a timeout is an ordinary, retryable failure. */
function boundedFetch(url: string | URL, init: RequestInit = {}, ms = PLATFORM_CALL_MS) {
  return fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(ms) });
}

/**
 * The call that makes a post go live. If it times out the platform may still
 * have published, so the attempt ends as outcome-unknown and is never re-sent
 * automatically.
 */
export async function publishingFetch(platform: string, url: string | URL, init: RequestInit = {}) {
  try {
    return await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(MEDIA_TRANSFER_MS) });
  } catch {
    // Timeout, reset or dropped connection: the request may have reached the
    // platform and been acted on, so the outcome is unknown, never retryable.
    throw new PublishOutcomeUnknownError(platform);
  }
}

/** Another runner took over this attempt's claim; this run must not call the platform or write results. */
export class ClaimLostError extends Error {
  constructor() {
    super('This publish attempt was taken over by another run, so this run stopped without sending.');
    this.name = 'ClaimLostError';
  }
}

/** A definite error response from TikTok (it answered and refused). */
export class TikTokApiError extends Error {
  constructor(message: string, readonly httpStatus: number, readonly code?: string) {
    super(message);
    this.name = 'TikTokApiError';
  }
}

const TIKTOK_AUTH_ERROR_CODES = new Set(['access_token_invalid', 'token_expired', 'invalid_access_token']);

class TikTokTerminalPublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TikTokTerminalPublishError';
  }
}

/** How many in-flight Direct Post jobs one publish pass checks. */
const TIKTOK_STATUS_CHECKS_PER_PASS = 20;
/** Direct Post jobs not finished after this are failed with a clear reason. */
const TIKTOK_DIRECT_POST_TIMEOUT_MS = 24 * 60 * 60 * 1000;
/** An inbox upload the creator hasn't finished in TikTok after this long stops showing as "publishing". */
const TIKTOK_INBOX_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How long one publishDuePosts() pass is allowed to keep starting new
 * publish attempts before it stops and returns cleanly. Left well under
 * the Next.js route's maxDuration=60s cap (see apps/web/src/app/api/
 * [...path]/route.ts) so this always finishes with a normal response
 * instead of being hard-killed mid-request -- a graceful "ran out of
 * time, the rest will be picked up next pass" beats a SIGKILL that only
 * self-heals 10 minutes later via the stale-claim sweep.
 */
const PUBLISH_PASS_DEADLINE_MS = 45_000;
/** Time one TikTok publish attempt may spend making missing photo copies before it yields to the next pass. */
const TIKTOK_PHOTO_COPY_BUDGET_MS = 15_000;
const PHOTO_COPY_PENDING_MESSAGE = 'Oyinca is still preparing this photo for TikTok. It will try again on its next run.';

/**
 * How many publishOne() calls run at once within a pass. Safe to raise
 * above 1 specifically because publishOne()'s atomic claim (see below)
 * means concurrent attempts on different targets can never race each
 * other into a duplicate publish -- this is pure throughput, not a
 * correctness trade-off. Kept modest (not unbounded) so one pass doesn't
 * fan out into dozens of simultaneous Instagram/TikTok API calls, which
 * would risk tripping THEIR rate limits instead of ours.
 */
const PUBLISH_CONCURRENCY = 5;
/** Due posts (and, separately, stale in-flight posts) picked up per pass. */
const DUE_BATCH_SIZE = 50;

/**
 * How long a PUBLISHING claim is respected before another runner may take
 * it over. Long enough that a genuinely slow upload (large video to TikTok)
 * is never stolen mid-flight, short enough that a hard function kill
 * self-heals on the next cron pass rather than stranding the post.
 */
const STALE_CLAIM_MS = 10 * 60 * 1000;
// A target released after a failed attempt waits this long before a pass
// tries it again, so back-to-back continuation passes can't use up all its
// attempts in seconds during a provider outage (audit 25 Oct, retry burn).
// A user's Retry calls publishOne directly and is not delayed.
export const RETRY_GAP_MS = 4 * 60 * 1000;

/** A target may only be claimed while its post is still meant to go out. */
export const CLAIMABLE_POST_STATUSES: string[] = [PostStatus.SCHEDULED, PostStatus.PUBLISHING];

// TikTok access tokens are short-lived (~24h) but come with a refresh_token
// that's valid far longer (per TikTok's docs, ~365 days, refreshed forward
// on use). Previously `refreshTikTokToken()` existed but was only wired to
// a manual `POST /oauth/tiktok/refresh` endpoint the user had to hit
// themselves -- meaning every ~24h TikTok publishing would silently start
// failing until someone noticed and reconnected. Refresh proactively here,
// inside the publish path itself, so it's fully automatic and the user
// never has to reconnect TikTok just because time passed.
const TIKTOK_TOKEN_REFRESH_BUFFER_MS = 10 * 60 * 1000; // refresh if expiring within 10min

/**
 * Publishes posts to the real platform APIs (Instagram Graph API, TikTok
 * Content Posting API) using the brand's connected SocialAccount token.
 *
 * This used to run as a BullMQ worker (a persistent process pulling
 * delayed jobs off a Redis queue), but Vercel serverless functions can't
 * host a persistent worker — there's no process guaranteed to be alive
 * when a delayed job becomes ready. Instead, `publishDuePosts()` is called
 * directly by the /api/cron/publish-due endpoint, which Vercel Cron hits
 * on a schedule (see vercel.json). Every request just synchronously
 * publishes whatever is due right now — no queue, no worker, no Redis.
 */
@Injectable()
export class PublishingService {
  private readonly logger: Logger = new TracedLogger(PublishingService.name);

  constructor(
    private prisma: PrismaService,
    private encryption: EncryptionService,
    private storage: StorageService,
    private events: EventEmitter2,
    private mediaOptimization: MediaOptimizationService,
    private entitlementsService: EntitlementsService,
    @Optional() private featureFlags?: FeatureFlagsService,
  ) {}

  private async suspendedOwnerIds(): Promise<string[]> {
    const finder = (this.prisma as any).user?.findMany;
    if (typeof finder !== 'function') return [];
    const rows = (await this.prisma.user.findMany({ where: { suspendedAt: { not: null } }, select: { id: true } }).catch(() => [])) as { id: string }[];
    return rows.map((r) => r.id);
  }

  private async workspaceSuspended(brandId: string): Promise<boolean> {
    const brand = (await (this.prisma as any).brand?.findUnique?.({ where: { id: brandId }, select: { organization: { select: { ownerId: true } } } }).catch(() => null)) as { organization: { ownerId: string } } | null | undefined;
    const ownerId = brand?.organization?.ownerId;
    if (!ownerId) return false;
    const owner = (await this.prisma.user.findUnique({ where: { id: ownerId }, select: { suspendedAt: true } }).catch(() => null)) as { suspendedAt: Date | null } | null;
    return !!owner?.suspendedAt;
  }

  /** The PUBLISHING emergency stop. Off: nothing is sent and nothing is failed. */
  private async publishingOn(): Promise<boolean> {
    return this.featureFlags ? this.featureFlags.isEnabled('PUBLISHING') : true;
  }

  /**
   * Finds every post that's due and publishes each of its pending targets.
   *
   * `brandId` is optional and scopes the sweep to one brand -- passed by
   * the opportunistic-publish path (posts.service.ts's getPosts/getStats,
   * triggered on every dashboard load) so one user's page load only ever
   * does publishing work for *their own* brand, not a global scan across
   * every organization's due posts. Left undefined for the actual cron
   * path (CronController), which is the one place a genuinely global sweep
   * is correct -- it's the backstop that guarantees a post publishes even
   * if nobody's dashboard happens to load.
   */
  async publishDuePosts(brandId?: string) {
    // Emergency stop: due posts stay SCHEDULED and go out on the first pass
    // after the switch is back on. Nothing is claimed, sent or failed.
    if (!(await this.publishingOn())) {
      this.logger.warn('Publishing is switched off; skipping this publish pass.');
      return { checked: 0, published: 0, failed: 0, paused: true };
    }
    // One id for the whole pass; every attempt inside it inherits it (F13).
    return publishTrace.run({ pass: newPassId() }, () => this.runPublishPass(brandId));
  }

  private async runPublishPass(brandId?: string) {
    const passStart = Date.now();

    // Also sweeps up posts stuck in PUBLISHING for more than 5 minutes —
    // the normal path always reverts PUBLISHING back to SCHEDULED on a
    // non-terminal failure (see publishOne), but a hard function kill
    // mid-attempt (rare, but Vercel functions have no completion guarantee)
    // could theoretically strand a row there with pending targets. This is
    // the safety net so that scenario self-heals instead of a post sitting
    // forever in a state neither the queue nor the user can see progress on.
    const staleCutoff = new Date(Date.now() - 5 * 60 * 1000);
    const staleClaimCutoff = new Date(Date.now() - STALE_CLAIM_MS);
    // Two bounded, ordered queries instead of one unordered `take: 50`:
    // posts waiting on TikTok (inbox drafts, processing jobs) stay PUBLISHING
    // with no work to do, and once 50 of them existed they could crowd every
    // due post out of the pass. Stale PUBLISHING posts are only selected when
    // they have work: a pending target, an abandoned claim, no targets, or
    // nothing left in flight (needs finalizing).
    // A suspended account's scheduled posts wait (an admin suspended it, with
    // a reason); they go out normally if the account is reactivated.
    const suspendedOwnerIds = await this.suspendedOwnerIds();
    const [dueScheduled, stalePublishing] = await Promise.all([
      this.prisma.post.findMany({
        where: {
          ...(brandId ? { brandId } : {}),
          status: PostStatus.SCHEDULED,
          scheduledAt: { lte: new Date() },
          ...(suspendedOwnerIds.length ? { brand: { organization: { ownerId: { notIn: suspendedOwnerIds } } } } : {}),
        },
        // Unfiltered targets: a post with zero targets is handled differently
        // from one whose targets are all already resolved.
        include: { targets: true },
        orderBy: { scheduledAt: 'asc' },
        take: DUE_BATCH_SIZE,
      }),
      this.prisma.post.findMany({
        where: {
          ...(brandId ? { brandId } : {}),
          status: PostStatus.PUBLISHING,
          updatedAt: { lte: staleCutoff },
          OR: [
            { targets: { some: { status: TargetStatus.PENDING } } },
            { targets: { some: { status: TargetStatus.PUBLISHING, claimedAt: { lt: staleClaimCutoff } } } },
            { targets: { none: {} } },
            { targets: { none: { status: { in: [TargetStatus.PENDING, TargetStatus.PUBLISHING] } } } },
          ],
        },
        include: { targets: true },
        orderBy: { updatedAt: 'asc' },
        take: DUE_BATCH_SIZE,
      }),
    ]);
    const due = [...dueScheduled, ...stalePublishing];

    // Gather phase: cheap (DB reads/writes only, no platform API calls), so
    // stays sequential -- the concurrency budget below is reserved for the
    // actually-expensive part (real Instagram/TikTok calls in publishOne).
    const targetIds: string[] = [];
    for (const post of due) {
      // A SCHEDULED post with zero targets ever created means it was
      // auto-scheduled by Oyinca at a moment when no platform was
      // connected (engine.service.ts still creates the Post in that case,
      // just with an empty `targets.create` array) -- confirmed live via a
      // batch of posts that were "checked" on every publishDuePosts pass
      // but never published or failed, because there was nothing in their
      // `targets` array to iterate at all. Self-heal: if a platform is
      // connected *now*, attach it and try; if still nothing is connected,
      // fail it with a real reason instead of leaving it silently
      // "Scheduled" forever with no way for the user to tell why.
      let pendingTargets;
      try {
        pendingTargets = post.targets.length === 0
        ? await this.healTargetlessPost(post.id, post.brandId, post.status)
        : post.targets.filter(
            (t) =>
              (t.status === TargetStatus.PENDING &&
                !(t.lastAttemptAt && t.lastAttemptAt.getTime() > Date.now() - RETRY_GAP_MS)) ||
              // Reclaim in-flight targets whose claim has gone stale (the
              // function was killed mid-publish). publishOne re-checks the
              // claim atomically, so listing one here can't double-publish.
              (t.status === TargetStatus.PUBLISHING &&
                !!t.claimedAt && t.claimedAt.getTime() < Date.now() - STALE_CLAIM_MS),
          );
      } catch (error: any) {
        // One post's healing failing (e.g. a concurrent pass already attached
        // its targets) must not abort publishing for every other due post.
        this.logger.warn(`Skipping post ${post.id} this pass: ${error?.message || error}`);
        continue;
      }
      for (const t of pendingTargets) targetIds.push(t.id);

      // A post can be left PUBLISHING/SCHEDULED after every target already
      // reached a terminal state (for example a function killed between the
      // target update and finalization). Nothing is pending, so without this
      // it is re-selected on every pass forever and never resolves.
      if (post.targets.length > 0 && pendingTargets.length === 0) {
        const unresolved = post.targets.some((t) => t.status === TargetStatus.PENDING || t.status === TargetStatus.PUBLISHING);
        if (!unresolved) {
          await this.finalizeIfComplete(post.id, post.targets[0].platform, null).catch((error: any) => {
            this.logger.warn(`Could not finalize post ${post.id}: ${error?.message || error}`);
          });
        }
      }
    }

    // Execute phase: PUBLISH_CONCURRENCY workers pulling from a shared
    // cursor, each stopping before starting a new attempt once the pass
    // deadline is reached. Safe to run concurrently because publishOne()'s
    // atomic claim (compare-and-swap on PENDING/stale-PUBLISHING ->
    // PUBLISHING) means two workers can never both win the same target --
    // this only adds throughput, it changes nothing about correctness.
    let published = 0;
    let failed = 0;
    let cursor = 0;
    let deadlineHit = false;

    const worker = async () => {
      while (cursor < targetIds.length) {
        if (Date.now() - passStart > PUBLISH_PASS_DEADLINE_MS) {
          deadlineHit = true;
          return;
        }
        const targetId = targetIds[cursor++];
        try {
          await this.publishOne(targetId);
          published++;
        } catch {
          failed++; // publishOne already logs + records this; keep going.
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(PUBLISH_CONCURRENCY, targetIds.length) }, () => worker()),
    );

    // Resolve Direct Post jobs TikTok is still processing, with whatever
    // time this pass has left.
    const tiktokStatus = await this.reconcileTikTokDirectPosts(passStart + PUBLISH_PASS_DEADLINE_MS).catch((error: any) => {
      this.logger.warn(`TikTok status reconciliation skipped: ${error?.message || error}`);
      return { checked: 0, resolved: 0 };
    });

    if (due.length > 0 || tiktokStatus.checked > 0) {
      const skipped = targetIds.length - published - failed;
      this.logger.log(
        `publishDuePosts${brandId ? ` (brand ${brandId})` : ''}: checked ${due.length} due post(s), ` +
        `${published} published, ${failed} failed, ${skipped} not yet attempted this pass` +
        `${deadlineHit ? ' (pass deadline reached -- remaining targets will be picked up next pass)' : ''}` +
        `; TikTok status checks ${tiktokStatus.checked}, resolved ${tiktokStatus.resolved}.`,
      );
    }
    // Work was left for later (time ran out, or a full batch was picked up),
    // and this pass got something published: the caller may start the next
    // pass now instead of waiting for the 5-minute schedule. Failures are not
    // progress, so an outage never drives a chain of passes.
    const moreWork = (deadlineHit || dueScheduled.length >= DUE_BATCH_SIZE || stalePublishing.length >= DUE_BATCH_SIZE)
      && published > 0;
    return { checked: due.length, published, failed, tiktokStatusChecked: tiktokStatus.checked, moreWork };
  }

  /**
   * Attaches a PostTarget for every currently-connected account on this
   * brand to a post that was scheduled with none at all, so it can
   * actually be published on this pass instead of just being "checked"
   * and skipped forever. If nothing is connected even now, marks the post
   * FAILED with a clear, actionable reason -- surfacing the real problem
   * (no connected platform) instead of a post that looks scheduled but
   * can never resolve either way.
   */
  /**
   * A post with no targets is either one Oyinca scheduled before any account
   * was connected (attach the brand's accounts now), or one whose targets
   * were deleted when its account was disconnected after it had already been
   * sent. The second kind must never be re-sent: production on 15 Oct re-sent
   * two inbox drafts to TikTok a minute after the account was reconnected,
   * and an accepted Direct Post would have been published twice.
   */
  private async healTargetlessPost(postId: string, brandId: string, status: PostStatus) {
    const alreadyDelivered = status === PostStatus.PUBLISHING || !!(await this.prisma.engineEvent.findFirst({
      where: {
        postId,
        OR: [
          { type: EngineEventType.PUBLISH_SUCCEEDED },
          { type: EngineEventType.PUBLISH_STARTED, message: { startsWith: 'TikTok accepted the post' } },
          { type: EngineEventType.PUBLISH_STARTED, message: { startsWith: 'Sent to TikTok' } },
        ],
      },
      select: { id: true },
    }));
    if (!alreadyDelivered) {
      // Healing picks today's connected accounts. Nobody approved those for a
      // post that was never approved by a person (autopilot), and the TikTok
      // consent rule never saw them, so such a post goes to the Approval
      // Queue instead of being sent.
      const post = await this.prisma.post.findUnique({ where: { id: postId }, select: { approvedAt: true } });
      if (!post?.approvedAt) {
        const moved = await this.prisma.post.updateMany({ where: { id: postId, status: PostStatus.SCHEDULED, approvedAt: null }, data: { status: PostStatus.NEEDS_APPROVAL } });
        if (moved.count === 1) await this.afterReturnedToApprovalQueue(postId, brandId);
        this.logger.log(`Post ${postId} had no targets and was never approved by a person -- moved to the Approval Queue instead of attaching accounts.`);
        return [];
      }
      return this.attachTargetsForConnectedAccounts(postId, brandId);
    }

    await this.prisma.post.update({ where: { id: postId }, data: { status: PostStatus.FAILED } });
    await this.markPostMediaFailed(postId, 'Sent to TikTok, then the account was disconnected. Check the post on TikTok.');
    const event = await this.prisma.engineEvent.create({
      data: {
        brandId,
        type: EngineEventType.PUBLISH_FAILED,
        postId,
        message: 'This post was already sent to TikTok, but the account it was sent with was disconnected, so Oyinca can no longer track it. Check the post on TikTok. Oyinca will not send it again.',
      },
    });
    this.events.emit('engine.activity', event);
    this.logger.warn(`Post ${postId} lost its targets after it was sent (account disconnected) -- not re-sending.`);
    return [];
  }

  /**
   * An auto-scheduled post that went back to the Approval Queue gives back
   * the monthly post credit autopilot reserved for it (approval reserves a
   * new one), and its media shows as ready for approval again.
   */
  private async afterReturnedToApprovalQueue(postId: string, brandId: string) {
    await this.entitlementsService.releasePostSlot(brandId).catch((err) => this.logger.warn(`Could not release the post credit for ${postId}: ${err?.message || err}`));
    const media = await this.prisma.postMedia.findMany({ where: { postId }, select: { assetId: true } }).catch(() => []);
    if (media.length) {
      await this.prisma.mediaAsset.updateMany({ where: { id: { in: media.map((m) => m.assetId) }, status: MediaStatus.SCHEDULED }, data: { status: MediaStatus.READY } }).catch(() => {});
    }
  }

  private async attachTargetsForConnectedAccounts(postId: string, brandId: string) {
    const connected = await this.prisma.socialAccount.findMany({
      where: { brandId, status: ConnectionStatus.CONNECTED },
    });

    if (connected.length === 0) {
      await this.prisma.post.update({ where: { id: postId }, data: { status: PostStatus.FAILED } });
      await this.markPostMediaFailed(postId, 'No connected account to publish to. Connect an account, then retry this post.');
      const event = await this.prisma.engineEvent.create({
        data: {
          brandId,
          type: EngineEventType.PUBLISH_FAILED,
          postId,
          message: 'No connected Instagram or TikTok account to publish to. Connect an account, then retry this post.',
        },
      });
      this.events.emit('engine.activity', event);
      this.logger.warn(`Post ${postId} has no targets and no connected accounts -- marked FAILED with a clear reason instead of staying silently Scheduled.`);
      return [];
    }

    // skipDuplicates: two passes healing the same post concurrently must both
    // succeed; the unique (postId, socialAccountId) index keeps one row each.
    await this.prisma.postTarget.createMany({
      data: connected.map((acc) => ({ postId, socialAccountId: acc.id, platform: acc.platform, status: TargetStatus.PENDING })),
      skipDuplicates: true,
    });
    const created = await this.prisma.postTarget.findMany({ where: { postId, status: TargetStatus.PENDING } });
    this.logger.log(`Post ${postId} had no targets -- attached ${created.length} target(s) for now-connected account(s): ${created.map((c) => c.platform).join(', ')}.`);
    return created;
  }

  /**
   * Returns a usable access token for this account, transparently
   * refreshing TikTok's token first if it's at/near expiry (or `force` is
   * set, used by the reactive retry in `publishOne`). Instagram's
   * long-lived token doesn't need this treatment here -- it lasts ~60 days
   * and its refresh (`refreshInstagramToken` in OAuthService) re-exchanges
   * the existing token rather than needing a stored refresh_token, so it's
   * lower urgency and left on the existing manual path for now. Any
   * failure here (missing config, network error, revoked refresh_token)
   * falls back to the existing access token as-is so a refresh hiccup can
   * never block a publish attempt that might otherwise still succeed --
   * the real platform API call is always the final source of truth.
   */
  async ensureFreshAccessToken(
    account: { id: string; platform: Platform; accessToken: string; refreshToken: string | null; tokenExpiresAt: Date | null; metadata?: string | null },
    force: boolean = false,
  ): Promise<string> {
    const nearingExpiry =
      account.tokenExpiresAt != null &&
      account.tokenExpiresAt.getTime() - Date.now() < TIKTOK_TOKEN_REFRESH_BUFFER_MS;

    const shouldRefresh = account.platform === Platform.TIKTOK && !!account.refreshToken && (force || nearingExpiry);
    if (!shouldRefresh) {
      return this.encryption.decrypt(account.accessToken);
    }

    const clientKey = process.env.TIKTOK_CLIENT_KEY;
    const clientSecret = process.env.TIKTOK_CLIENT_SECRET;
    if (!clientKey || !clientSecret) {
      return this.encryption.decrypt(account.accessToken);
    }

    try {
      const decryptedRefresh = this.encryption.decrypt(account.refreshToken!);
      const tokenRes = await boundedFetch('https://open.tiktokapis.com/v2/oauth/token/', {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_key: clientKey,
          client_secret: clientSecret,
          grant_type: 'refresh_token',
          refresh_token: decryptedRefresh,
        }),
      });

      if (!tokenRes.ok) {
        this.logger.warn(`TikTok auto-refresh failed for account ${account.id} (HTTP ${tokenRes.status}) -- using existing token; publish may fail and self-heal on a later pass once the account is manually reconnected.`);
        return this.encryption.decrypt(account.accessToken);
      }

      const data = await tokenRes.json();
      const accessToken: string | undefined = data.access_token;
      if (!accessToken) {
        this.logger.warn(`TikTok auto-refresh response for account ${account.id} had no access_token -- using existing token.`);
        return this.encryption.decrypt(account.accessToken);
      }

      await this.prisma.socialAccount.update({
        where: { id: account.id },
        data: {
          accessToken: this.encryption.encrypt(accessToken),
          refreshToken: data.refresh_token ? this.encryption.encrypt(data.refresh_token) : account.refreshToken,
          tokenExpiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : null,
          ...(account.metadata !== undefined ? { metadata: withRefreshExpiry(account.metadata, data.refresh_expires_in) } : {}),
          status: ConnectionStatus.CONNECTED,
        },
      });

      this.logger.log(`TikTok access token auto-refreshed for account ${account.id} -- publishing continues with no manual reconnect needed.`);
      return accessToken;
    } catch (error: any) {
      if (isCredentialDecryptionError(error)) throw error;
      this.logger.warn(`TikTok auto-refresh threw for account ${account.id}: ${error?.message || error} -- using existing token.`);
      return this.encryption.decrypt(account.accessToken);
    }
  }

  /**
   * Scheduled renewal of TikTok connections. TikTok access tokens last 24
   * hours and are otherwise only refreshed at publish time, so a revoked or
   * unreadable credential was invisible until a post failed. This renews any
   * token expiring within a day and marks the connection EXPIRED only when
   * TikTok rejects the refresh token or the stored value cannot be decrypted.
   * Transient network or 5xx failures leave the row untouched.
   */
  async refreshTikTokConnections(): Promise<{ checked: number; refreshed: number; expired: number; deferred: number }> {
    const clientKey = process.env.TIKTOK_CLIENT_KEY;
    const clientSecret = process.env.TIKTOK_CLIENT_SECRET;
    const soon = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const accounts = await this.prisma.socialAccount.findMany({
      where: {
        platform: Platform.TIKTOK,
        status: ConnectionStatus.CONNECTED,
        refreshToken: { not: null },
        OR: [{ tokenExpiresAt: null }, { tokenExpiresAt: { lte: soon } }],
      },
      take: 50,
    });
    let refreshed = 0;
    let expired = 0;
    let deferred = 0;
    for (const account of accounts) {
      let refreshToken: string;
      try {
        refreshToken = this.encryption.decrypt(account.refreshToken!);
      } catch {
        await this.prisma.socialAccount.update({ where: { id: account.id }, data: { status: ConnectionStatus.EXPIRED } });
        expired++;
        continue;
      }
      if (!clientKey || !clientSecret) {
        deferred++;
        continue;
      }
      try {
        const response = await boundedFetch('https://open.tiktokapis.com/v2/oauth/token/', {
          method: 'POST',
          signal: AbortSignal.timeout(10_000),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_key: clientKey, client_secret: clientSecret, grant_type: 'refresh_token', refresh_token: refreshToken }),
        });
        const data: any = await response.json().catch(() => ({}));
        if (response.ok && data?.access_token) {
          await this.prisma.socialAccount.update({
            where: { id: account.id },
            data: {
              accessToken: this.encryption.encrypt(data.access_token),
              refreshToken: data.refresh_token ? this.encryption.encrypt(data.refresh_token) : account.refreshToken,
              tokenExpiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : null,
              metadata: withRefreshExpiry(account.metadata, data.refresh_expires_in),
              status: ConnectionStatus.CONNECTED,
            },
          });
          refreshed++;
        } else if (data?.error === 'invalid_grant' || (response.status >= 400 && response.status < 500 && response.status !== 429)) {
          await this.prisma.socialAccount.update({ where: { id: account.id }, data: { status: ConnectionStatus.EXPIRED } });
          this.logger.warn(`TikTok refresh rejected for account ${account.id} (HTTP ${response.status}); marked for reconnect.`);
          expired++;
        } else {
          deferred++;
        }
      } catch (error: any) {
        this.logger.warn(`TikTok refresh deferred for account ${account.id}: ${error?.message || error}`);
        deferred++;
      }
    }
    return { checked: accounts.length, refreshed, expired, deferred };
  }

  /**
   * Heuristic check on TikTok's error payload/message for an auth-shaped
   * failure (expired/invalid token) vs. any other publish failure (bad
   * media, rate limit, content policy, etc.) -- only auth-shaped failures
   * are worth an immediate refresh-and-retry.
   */
  private isTikTokAuthError(error: any): boolean {
    // Only a definite TikTok refusal of the token counts. Matching text (the
    // previous approach) also matched "401" inside a log_id, so an ambiguous
    // server error triggered an immediate second publish.
    return error instanceof TikTokApiError && (error.httpStatus === 401 || (!!error.code && TIKTOK_AUTH_ERROR_CODES.has(error.code)));
  }

  /**
   * Publishes one PostTarget (one post -> one connected platform account).
   * On failure, retries up to MAX_PUBLISH_ATTEMPTS times across future cron
   * runs (left PENDING so the next pass picks it up again) before being
   * marked permanently FAILED.
   */
  async publishOne(postTargetId: string) {
    if (!(await this.publishingOn())) {
      throw new ServiceUnavailableException({ code: 'FEATURE_OFF_PUBLISHING', message: 'Publishing is paused for a short while. Your post is safe and will go out once it resumes.' });
    }
    // A Publish Now (outside a pass) still gets its own trace scope.
    return publishTrace.run({}, () => this.publishOneTraced(postTargetId));
  }

  private async publishOneTraced(postTargetId: string) {
    const target = await this.prisma.postTarget.findUnique({
      where: { id: postTargetId },
      include: {
        socialAccount: true,
        post: { include: { media: { include: { asset: true } } } },
      },
    });

    if (!target) {
      this.logger.warn(`PostTarget ${postTargetId} no longer exists — skipping.`);
      return;
    }

    // A suspended workspace sends nothing, whichever member asks (Publish Now
    // and Retry come here directly, not through the due-post sweep that
    // already skips suspended owners). Nothing is claimed or failed: the post
    // keeps its state and goes out normally after reactivation.
    if (await this.workspaceSuspended(target.post.brandId)) {
      throw new Error('This workspace is suspended, so nothing is posted. Contact support@oyinca.com.');
    }

    // ---- Idempotency: atomically CLAIM this target before publishing ----
    //
    // The previous guard was `if (target.status !== 'PENDING') return;` --
    // a read-then-act race. Two overlapping cron invocations (Vercel Cron
    // retries a timed-out run, and publishDuePosts also re-sweeps posts
    // stuck in PUBLISHING) could both read PENDING, both pass the check,
    // and both publish the SAME post to the customer's real Instagram or
    // TikTok account. A duplicate public post is not recoverable by us.
    //
    // This is a compare-and-swap: the WHERE clause makes the transition
    // conditional inside a single UPDATE, so the database -- not the
    // application -- decides the winner. `count === 0` means another runner
    // already owns this attempt, so we return without touching the platform.
    //
    // A claim older than STALE_CLAIM_MS is also eligible, so a function
    // killed mid-publish can't strand a target in PUBLISHING forever.
    //
    // The claim also requires the parent post to still be SCHEDULED or
    // PUBLISHING, under a row lock on the post. rejectPost() (cancel) takes
    // the same lock, so a cancel and a claim can no longer interleave: a
    // post cancelled after the cron listed it, or while a Publish Now was
    // starting, is never sent.
    const staleClaimCutoff = new Date(Date.now() - STALE_CLAIM_MS);
    // The claim time doubles as this run's fencing token: every later write
    // and every platform call that can publish first re-checks (compare-and-
    // set on claimedAt) that this run still owns the target. A run that was
    // frozen past the stale window and resumed after another run took over
    // therefore stops instead of publishing a second time.
    const myClaim = new Date();
    let previous: { status: string; submittedAt: Date | null; providerPostId: string | null } | null = null;
    // Read before the transaction: the claim transaction may hold the only
    // pooled connection, so nothing inside it may use the plain client.
    // Only for posts no person approved (the database returns approvedAt null).
    const autopilotLevel = target.post.approvedAt === null
      ? (await this.entitlementsService.getEntitlementsForBrand(target.post.brandId)).autopilotLevel
      : null;
    const claimed = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ status: string; approvedAt: Date | null; brandId: string }[]>`SELECT status::text AS status, "approvedAt", "brandId" FROM "Post" WHERE id = ${target.postId} FOR UPDATE`;
      if (!rows.length || !CLAIMABLE_POST_STATUSES.includes(rows[0].status)) return 'post-not-claimable' as const;
      // A post no person approved was scheduled on autopilot authority, which
      // may have been withdrawn since (Pause, Manual, downgrade, or a target
      // the policy would not allow). Re-check it here, under the post lock,
      // where it is consumed; if it no longer holds, back to the queue.
      if (rows[0].status === PostStatus.SCHEDULED && rows[0].approvedAt === null) {
        const cfg = await tx.amaiEngineConfig.findUnique({ where: { brandId: rows[0].brandId }, select: { state: true, approvalMode: true } });
        const targetRows = await tx.postTarget.findMany({ where: { postId: target.postId }, select: { platform: true } });
        const stillAuthorized = decideAutopilot({
          engineActive: cfg?.state === EngineState.ACTIVE,
          approvalModeAuto: cfg?.approvalMode === ApprovalMode.AUTO,
          // A post approved by a person after the pre-read is caught by the
          // approvedAt check above; an unknown level fails closed.
          advancedAutopilot: autopilotLevel === 'advanced',
          brainAccepted: true, // already accepted at creation; confidence can only reduce autonomy
          platforms: targetRows.map((t) => t.platform),
        }).autoPublish;
        if (!stillAuthorized) {
          await tx.post.updateMany({ where: { id: target.postId, status: PostStatus.SCHEDULED, approvedAt: null }, data: { status: PostStatus.NEEDS_APPROVAL } });
          return 'autopilot-not-authorized' as const;
        }
      }
      const prev = await tx.$queryRaw<{ status: string; submittedAt: Date | null; providerPostId: string | null }[]>`
        SELECT status::text AS status, "submittedAt", "providerPostId" FROM "PostTarget" WHERE id = ${target.id} FOR UPDATE`;
      const claim = await tx.postTarget.updateMany({
        where: {
          id: target.id,
          OR: [
            { status: TargetStatus.PENDING },
            { status: TargetStatus.PUBLISHING, claimedAt: { lt: staleClaimCutoff } },
          ],
        },
        data: {
          status: TargetStatus.PUBLISHING,
          claimedAt: myClaim,
          lastAttemptAt: myClaim,
          attemptCount: { increment: 1 },
          submittedAt: null,
        },
      });
      if (claim.count === 0) return 'already-claimed' as const;
      previous = prev[0] ?? null;
      return 'claimed' as const;
    });
    // The claim token identifies this attempt; from here every log line carries it.
    publishTrace.set({ post: target.postId, ...(claimed === 'claimed' ? { attempt: attemptId(target.id, myClaim) } : {}) });

    if (claimed === 'autopilot-not-authorized') {
      this.logger.log(`PostTarget ${target.id}: its post was auto-scheduled and autopilot no longer allows it — moved to the Approval Queue, not published.`);
      await this.afterReturnedToApprovalQueue(target.postId, target.post.brandId);
      const event = await this.prisma.engineEvent.create({
        data: { brandId: target.post.brandId, type: EngineEventType.POST_EDITED, postId: target.postId,
          message: 'This post was scheduled by Autopilot, which is now paused or off for it, so it moved to the Review page instead of publishing.' },
      }).catch(() => null);
      if (event) this.events.emit('engine.activity', event);
      return;
    }
    if (claimed === 'post-not-claimable') {
      this.logger.log(`PostTarget ${target.id}: its post is no longer scheduled (cancelled or finished) — not publishing.`);
      return;
    }
    if (claimed === 'already-claimed') {
      // Already claimed by a concurrent run, or already resolved.
      this.logger.log(`PostTarget ${target.id} is already claimed or resolved — skipping to avoid a duplicate publish.`);
      return;
    }

    const prev = previous as { status: string; submittedAt: Date | null; providerPostId: string | null } | null;
    const reclaimed = prev?.status === TargetStatus.PUBLISHING;
    this.logger.log(`PostTarget ${target.id}: claimed for ${platformName(target.platform)}${reclaimed ? ' (reclaimed from a stale attempt)' : ''}.`);
    // A reclaimed TikTok target that already has a publish id was accepted
    // by TikTok before the previous run died. Initiating again would create a
    // duplicate post, so hand it to status reconciliation instead.
    if (
      target.platform === Platform.TIKTOK &&
      reclaimed &&
      prev?.providerPostId &&
      !/^\d+$/.test(prev.providerPostId)
    ) {
      await this.prisma.postTarget.updateMany({ where: { id: target.id, claimedAt: myClaim }, data: { claimedAt: null, submittedAt: prev.submittedAt ?? myClaim } });
      this.logger.warn(`PostTarget ${target.id} already has a TikTok publish id; reconciling status instead of publishing again.`);
      return;
    }
    // A reclaimed claim whose previous run never reached the platform
    // (submittedAt unset) is retried normally; only one that did is unknown.
    const previousRunMayHaveSent = reclaimed && !!prev?.submittedAt;

    /** Compare-and-set on this run's claim; throws ClaimLostError when another run owns the target now. */
    const fence = async (data: Record<string, unknown> = {}) => {
      const owned = await this.prisma.postTarget.updateMany({
        where: { id: target.id, status: TargetStatus.PUBLISHING, claimedAt: myClaim },
        data: { lastAttemptAt: new Date(), ...data },
      });
      if (owned.count === 0) throw new ClaimLostError();
    };
    /** Set once the platform call returned an id: from here on the post is live (or accepted), so no failure may release it for another send. */
    let sentProviderPostId: string | null = null;

    const tiktokSettings = target.platform === Platform.TIKTOK
      ? readStoredTikTokSettings(target.platformSpecificMetadata)
      : null;
    const useTikTokDirectPost = target.platform === Platform.TIKTOK && isTikTokDirectPostEnabled() && !!tiktokSettings;
    const tiktokOptions: TikTokPublishOptions | undefined = target.platform === Platform.TIKTOK
      ? {
          settings: useTikTokDirectPost ? tiktokSettings : null,
          // Fenced: a run that lost its claim must not overwrite the publish
          // id of the run that owns the target now.
          onInitiated: (providerPostId: string) => fence({ providerPostId }),
          // Marks the moment a call that can make the post live is about to
          // be made: photo init publishes; for video only the upload does.
          beforeSubmit: (makesLive: boolean) => fence(makesLive ? { submittedAt: new Date() } : {}),
          beforeUpload: () => fence({ submittedAt: new Date() }),
        }
      : undefined;

    // Carousel-aware: target.post.media can hold 1 (SINGLE) or 2-5
    // (CAROUSEL) assets. Sort by the composer-assigned order so images
    // publish in the sequence the user arranged, not whatever order the
    // join rows happen to come back in. mediaAsset (singular) stays the
    // "primary"/cover asset for everything below that only makes sense for
    // one asset (preflight checks, the FAILED-status side effect, event
    // logging) -- the actual platform publish call gets the full ordered
    // list via orderedMediaAssets.
    const orderedMediaAssets = [...target.post.media]
      .sort((a, b) => a.order - b.order)
      .map((m) => m.asset);
    const mediaAsset = orderedMediaAssets[0];

    // Flip the parent Post into a real PUBLISHING state and broadcast the
    // start of the attempt over SSE before touching any platform API — this
    // is what the Approval Queue's live progress panel watches for, and
    // it's also what makes "stuck in SCHEDULED forever" visibly wrong if a
    // publish attempt ever gets interrupted, instead of silently looking
    // like nothing happened.
    try {
    await this.prisma.post.updateMany({
      where: { id: target.postId, status: { in: [PostStatus.SCHEDULED, PostStatus.PUBLISHING] } },
      data: { status: PostStatus.PUBLISHING },
    });
    // Activity events are best effort: failing to record one must never
    // leave the claim held (it would later look like an unknown outcome).
    await this.prisma.engineEvent.create({
      data: { brandId: target.post.brandId, type: EngineEventType.PUBLISH_STARTED, postId: target.postId, message: `Publishing to ${platformName(target.platform)}…` },
    }).then((startedEvent) => this.events.emit('engine.activity', startedEvent)).catch((e) => this.logger.warn(`Could not record publish start for ${target.postId}: ${e?.message || e}`));

      if (previousRunMayHaveSent) {
        throw new PublishOutcomeUnknownError(target.platform);
      }
      if (!mediaAsset?.blobUrl) {
        throw new Error('No media file is attached to this post.');
      }
      // Last line of defence: the welcome sample clip is never published, whatever path queued the post.
      if (orderedMediaAssets.some((a) => isSampleClip(a.filename))) {
        throw new Error(SAMPLE_CLIP_MESSAGE);
      }
      if (orderedMediaAssets.some((a) => !a.blobUrl)) {
        throw new Error('One or more items in this carousel post are missing their media file.');
      }

      // Platform-aware mixed-media gate: the DB and composer are fully
      // generic (a Carousel is just ordered PostMedia rows, any mix of
      // image/video), but not every platform's actual API can publish
      // every mix -- Instagram's carousel children natively support both
      // IMAGE and VIDEO, but TikTok's Content Posting API has no mixed or
      // multi-video carousel concept at all (photo_images is photo-only;
      // video posts are always exactly one video via a completely separate
      // endpoint). Checked here, before any platform API call is made, so
      // an unsupported combination fails fast with a clear, actionable
      // message instead of TikTok's API rejecting a video URL it received
      // inside what it thinks is a photo array (or vice versa).
      this.assertCarouselPlatformSupport(target.platform, orderedMediaAssets);

      // Pre-flight connection check.
      //
      // ensureFreshAccessToken below will attempt a refresh where a refresh
      // token exists, so this deliberately only hard-fails the cases that
      // refresh genuinely cannot rescue: a connection already marked EXPIRED,
      // or a lapsed token with no refresh token to trade in. Anything else
      // (including EXPIRING_SOON) is allowed through, because the real token
      // state -- not an approximate expiry -- decides whether publishing can
      // proceed.
      //
      // The point is to fail with a message that names the fix, and to emit
      // it as an engine event the dashboard can surface, rather than letting
      // the platform reject the call with an opaque auth error.
      {
        const health = deriveConnectionHealth(target.socialAccount);
        const cannotRecover =
          health.health === 'REAUTH_REQUIRED' && !target.socialAccount.refreshToken;

        if (cannotRecover) {
          const warnEvent = await this.prisma.engineEvent.create({
            data: {
              brandId: target.post.brandId,
              type: EngineEventType.PUBLISH_FAILED,
              postId: target.postId,
              message: `${platformName(target.platform)} needs to be reconnected before this post can publish.`,
            },
          });
          this.events.emit('engine.activity', warnEvent);
          throw new Error(
            `Your ${platformName(target.platform)} connection has expired. Reconnect it on the Accounts page, then retry this post.`,
          );
        }
      }

      if (target.platform === Platform.TIKTOK) {
        const capabilities = deriveTikTokCapabilities(target.socialAccount.grantedScopes || []);
        const requiredCapability = useTikTokDirectPost
          ? capabilities.canDirectPost
          : capabilities.canUploadDraft;
        if (!requiredCapability) {
          throw new Error(
            useTikTokDirectPost
              ? 'TikTok direct publishing is not authorized for this account. Reconnect TikTok and approve publishing access.'
              : 'TikTok upload access is not authorized for this account. Reconnect TikTok and approve content upload access.',
          );
        }
      }
      const accessToken = await this.ensureFreshAccessToken(target.socialAccount);

      await this.prisma.engineEvent.create({
        data: { brandId: target.post.brandId, type: EngineEventType.PUBLISH_UPLOADING, postId: target.postId, message: `Sending media to ${platformName(target.platform)}…` },
      }).then((uploadingEvent) => this.events.emit('engine.activity', uploadingEvent)).catch(() => {});

      // Prefer the Media Optimization Engine's platform-specific version
      // (correct aspect ratio, size, and format for `target.platform`,
      // built at upload time -- see MediaOptimizationService) over the raw
      // original, for EVERY image in the post -- a carousel resolves one
      // optimized URL per image, not just the first. Falls back to each
      // asset's original if no optimized version exists yet (e.g. the
      // platform was connected after this asset was already uploaded, or
      // optimization failed for this asset) -- publishing must never be
      // blocked by an optimized-media miss.
      const resolvedMediaUrls = await Promise.all(
        orderedMediaAssets.map(async (asset) => {
          const optimized = await this.mediaOptimization.getOptimizedUrl(asset.id, target.platform).catch(() => null);
          return { url: optimized || asset.blobUrl!, wasOptimized: !!optimized };
        }),
      );
      // TikTok photos with no TikTok copy: make the copies one at a time
      // (image conversion is memory-heavy) within a fixed budget, so a slow
      // conversion can't run this invocation into the function timeout
      // after TikTok has been called. Out of time: nothing has been sent, so
      // the target is released and the next pass finds the finished copy.
      if (target.platform === Platform.TIKTOK) {
        const copyDeadline = Date.now() + TIKTOK_PHOTO_COPY_BUDGET_MS;
        for (const [i, asset] of orderedMediaAssets.entries()) {
          if (resolvedMediaUrls[i].wasOptimized || !asset.mimeType?.startsWith('image/')) continue;
          const copy = await this.ensureTikTokPhotoCopy(asset, target.post.brandId, copyDeadline);
          if (copy) resolvedMediaUrls[i] = { url: copy, wasOptimized: true };
        }
      }
      const mediaUrls = resolvedMediaUrls.map((m) => m.url);
      const anyOptimized = resolvedMediaUrls.some((m) => m.wasOptimized);
      const caption = composeTikTokCaption(target.post.caption, target.post.hashtags);

      if (target.platform !== Platform.TIKTOK) await fence({ submittedAt: new Date() });
      let providerPostId: string;
      try {
        providerPostId = await this.publishToPlatform(
          target.platform,
          target.socialAccount.platformAccountId,
          accessToken,
          caption,
          mediaUrls,
          mediaAsset.mimeType,
          target.post.brandId,
          anyOptimized,
          orderedMediaAssets.map((a) => a.mimeType),
          tiktokOptions,
        );
      } catch (publishError: any) {
        // Reactive fallback for the case a proactive refresh didn't catch:
        // TikTok's own clock may consider the token dead a little earlier
        // than our stored `tokenExpiresAt` implies, or the token could have
        // been invalidated out-of-band. If this looks like an auth failure
        // and we have a refresh_token, force a refresh and retry exactly
        // once before giving up -- still counts as one attempt for
        // MAX_PUBLISH_ATTEMPTS purposes either way.
        if (target.platform === Platform.TIKTOK && target.socialAccount.refreshToken && this.isTikTokAuthError(publishError)) {
          this.logger.warn(`TikTok publish failed with an auth-looking error for account ${target.socialAccount.id}; forcing token refresh and retrying once.`);
          const refreshedToken = await this.ensureFreshAccessToken(target.socialAccount, true);
          providerPostId = await this.publishToPlatform(
            target.platform,
            target.socialAccount.platformAccountId,
            refreshedToken,
            caption,
            mediaUrls,
            mediaAsset.mimeType,
            target.post.brandId,
            anyOptimized,
            orderedMediaAssets.map((a) => a.mimeType),
            tiktokOptions,
          );
        } else {
          throw publishError;
        }
      }

      sentProviderPostId = providerPostId;

      // TikTok returns a publish job id before its asynchronous processing
      // has completed. Keep that target in PUBLISHING with no active claim;
      // MetricsService will resolve the job to a public video id and call
      // confirmTikTokPublication. Instagram returns the final media id here.
      const awaitingTikTokConfirmation =
        target.platform === Platform.TIKTOK && !/^\d+$/.test(providerPostId);
      const awaitingTikTokCompletion =
        target.platform === Platform.TIKTOK && decodeTikTokProviderId(providerPostId).method === 'MEDIA_UPLOAD';
      const persistedStatus = awaitingTikTokConfirmation ? TargetStatus.PUBLISHING : TargetStatus.PUBLISHED;

      const recorded = await this.prisma.$transaction(async (tx) => {
        const owned = await tx.postTarget.updateMany({
          where: { id: target.id, claimedAt: myClaim },
          data: { status: persistedStatus, claimedAt: null, providerPostId },
        });
        if (owned.count === 0) return false;
        await tx.publishingLog.create({
          data: {
            postTargetId: target.id,
            status: persistedStatus,
            apiResponse: JSON.stringify({
              providerPostId,
              publishingMethod: awaitingTikTokCompletion ? 'MEDIA_UPLOAD' : 'DIRECT_POST',
              // Matches the attempt=… on this attempt's log lines (F13).
              attempt: publishTrace.current()?.attempt ?? null,
            }),
          },
        });
        return true;
      });
      if (!recorded) {
        // Sent, but another run reclaimed the target meanwhile. Keep the
        // platform id so that run (or status reconciliation) can resolve it.
        await this.prisma.postTarget.updateMany({ where: { id: target.id, providerPostId: null }, data: { providerPostId } }).catch(() => {});
        this.logger.warn(`PostTarget ${target.id}: sent, but the claim was taken over meanwhile; leaving resolution to the current owner.`);
        return;
      }

      this.logger.log(`PostTarget ${target.id}: sent; ${awaitingTikTokCompletion ? 'waiting for the creator in TikTok' : awaitingTikTokConfirmation ? 'waiting for TikTok to finish processing' : 'published'}.`);
      const event = await this.prisma.engineEvent.create({
        data: awaitingTikTokConfirmation
          ? {
              brandId: target.post.brandId,
              type: EngineEventType.PUBLISH_STARTED,
              postId: target.postId,
              message: awaitingTikTokCompletion
                ? 'Sent to TikTok. Open the TikTok inbox notification to review and finish publishing.'
                : 'TikTok accepted the post. Processing can take a few minutes before it appears on your profile.',
            }
          : { brandId: target.post.brandId, type: EngineEventType.PUBLISH_SUCCEEDED, postId: target.postId, message: `Published to ${platformName(target.platform)}.` },
      });
      this.events.emit('engine.activity', event);

      if (!awaitingTikTokConfirmation) {
        await this.finalizeIfComplete(target.postId, target.platform, providerPostId, mediaAsset.id);
      }
    } catch (error: any) {
      if (error instanceof ClaimLostError) {
        // Another run owns this target now; it decides the outcome. This run
        // sent nothing after losing the claim and must write nothing.
        this.logger.warn(`PostTarget ${target.id}: ${error.message}`);
        return;
      }
      const message = isCredentialDecryptionError(error)
        ? `Your ${platformName(target.platform)} connection needs to be reconnected before this post can publish. Reconnect it on the Accounts page, then retry this post.`
        : error?.message || 'Publish failed for an unknown reason.';
      this.logger.error(`Publish failed for target ${target.id} (${target.platform}): ${message}`);

      // The platform already accepted the post and only recording it failed
      // (database error, transaction timeout). Releasing the target would
      // send it again. Keep it PUBLISHING with the provider id and no claim:
      // a TikTok job id goes to status reconciliation; a final id is recorded
      // as published. If even that write fails, the claim goes stale and the
      // reclaim sees submittedAt and treats it as unknown, never a re-send.
      if (sentProviderPostId) {
        const id = sentProviderPostId;
        const awaiting = target.platform === Platform.TIKTOK && !/^\d+$/.test(id);
        const kept = await this.prisma.postTarget.updateMany({
          where: { id: target.id, claimedAt: myClaim },
          data: { status: awaiting ? TargetStatus.PUBLISHING : TargetStatus.PUBLISHED, claimedAt: null, providerPostId: id },
        }).catch(() => ({ count: 0 }));
        this.logger.warn(`PostTarget ${target.id}: sent (${awaiting ? 'awaiting confirmation' : 'published'}) but recording failed; ${kept.count ? 'kept without re-sending' : 'left to stale-claim recovery as outcome-unknown'}.`);
        if (kept.count && !awaiting) {
          await this.finalizeIfComplete(target.postId, target.platform, id, mediaAsset.id).catch(() => {});
        }
        return;
      }

      // TikTok gave us a publish id before the outcome went unknown: TikTok
      // can tell us what happened, so hand it to status reconciliation
      // (the same path as a reclaimed target with a publish id) instead of
      // failing it or sending it again.
      if (error instanceof PublishOutcomeUnknownError && target.platform === Platform.TIKTOK) {
        const current = await this.prisma.postTarget.findUnique({ where: { id: target.id }, select: { providerPostId: true } });
        if (current?.providerPostId && !/^\d+$/.test(current.providerPostId)) {
          const handed = await this.prisma.postTarget.updateMany({ where: { id: target.id, claimedAt: myClaim }, data: { status: TargetStatus.PUBLISHING, claimedAt: null } });
          if (handed.count === 0) return;
          const waiting = await this.prisma.engineEvent.create({
            data: { brandId: target.post.brandId, type: EngineEventType.PUBLISH_STARTED, postId: target.postId,
              message: 'TikTok took too long to answer. Oyinca is checking with TikTok whether the post went through and will not send it again.' },
          });
          this.events.emit('engine.activity', waiting);
          return;
        }
      }

      // attemptCount was incremented by the atomic claim above, so it is the
      // authoritative attempt number for this run. Re-read it rather than
      // counting PublishingLog rows: the log can contain non-attempt entries
      // and a COUNT is an extra query on every failure.
      const claimed = await this.prisma.postTarget.findUnique({
        where: { id: target.id },
        select: { attemptCount: true },
      });
      const attemptsSoFar = claimed?.attemptCount ?? 1;
      // An undecryptable credential cannot succeed on retry: the stored token
      // was written with a different ENCRYPTION_SECRET. Flag the connection so
      // the UI asks for a reconnect, and stop retrying immediately.
      const credentialUnreadable = isCredentialDecryptionError(error);
      if (credentialUnreadable) {
        await this.prisma.socialAccount.update({
          where: { id: target.socialAccountId },
          data: { status: ConnectionStatus.EXPIRED },
        }).catch(() => {});
      }
      const isTerminal =
        credentialUnreadable ||
        error instanceof TikTokTerminalPublishError ||
        error instanceof PublishOutcomeUnknownError ||
        attemptsSoFar >= MAX_PUBLISH_ATTEMPTS;

      // Unknown outcome with no id to ask the platform with: neither a
      // failure nor a success. Recorded as an explicit unresolved state so
      // Retry cannot re-send it without the creator confirming it isn't live.
      const unresolved = error instanceof PublishOutcomeUnknownError;
      const released = await this.prisma.$transaction(async (tx) => {
        // Releasing the claim: PENDING makes it eligible for the next cron
        // pass, FAILED stops it permanently. Either way the target leaves
        // PUBLISHING, so it is never left holding a claim it isn't using.
        const owned = await tx.postTarget.updateMany({
          where: { id: target.id, claimedAt: myClaim },
          data: {
            status: isTerminal ? TargetStatus.FAILED : TargetStatus.PENDING,
            claimedAt: null,
            ...(unresolved ? { unresolvedAt: new Date() } : { submittedAt: null }),
            // A publish id from a failed attempt (e.g. init accepted, upload
            // rejected) is dead; clearing it lets the retry initiate cleanly.
            ...(target.platform === Platform.TIKTOK && !unresolved ? { providerPostId: null } : {}),
          },
        });
        if (owned.count === 0) return false;
        await tx.publishingLog.create({
          data: { postTargetId: target.id, status: TargetStatus.FAILED, errorMessage: message },
        });
        return true;
      });
      if (!released) {
        this.logger.warn(`PostTarget ${target.id}: claim was taken over before the failure could be recorded; the current owner decides.`);
        return;
      }

      if (isTerminal) {
        const event = await this.prisma.engineEvent.create({
          data: { brandId: target.post.brandId, type: EngineEventType.PUBLISH_FAILED, postId: target.postId, message },
        });
        this.events.emit('engine.activity', event);

        if (mediaAsset) {
          await this.prisma.mediaAsset.update({
            where: { id: mediaAsset.id },
            data: { status: MediaStatus.FAILED, lastErrorMessage: message },
          }).catch(() => {});
        }

        await this.finalizeIfComplete(target.postId, target.platform, null, mediaAsset?.id);
      } else {
        this.logger.warn(`Target ${target.id} released back to PENDING for retry (attempt ${attemptsSoFar}/${MAX_PUBLISH_ATTEMPTS}).`);
        // Only bounce the post back to SCHEDULED if nothing has actually
        // published for it yet. If a sibling target already succeeded
        // (e.g. Instagram went out fine but TikTok is retrying because its
        // connection expired), reverting to SCHEDULED would hide that real
        // success and make the whole post look stuck/undone even though
        // it's genuinely live on one platform. publishDuePosts already
        // re-picks up any post left at PUBLISHING for more than 5 minutes
        // (the stale-PUBLISHING sweep at the top of this file), so leaving
        // it at PUBLISHING here still guarantees the retry happens on the
        // next cron pass without erasing the visible success.
        const anyPublished = await this.prisma.postTarget.count({
          where: { postId: target.postId, status: TargetStatus.PUBLISHED },
        });
        if (anyPublished === 0) {
          await this.prisma.post.updateMany({
            where: { id: target.postId, status: PostStatus.PUBLISHING },
            data: { status: PostStatus.SCHEDULED },
          });
        }
      }

      throw error;
    }
  }

  /**
   * Polls TikTok's publish status for one in-flight job and applies the
   * outcome (confirm / fail). Shared by the frequent publish pass (Direct
   * Post jobs) and the daily metrics sync (inbox jobs too), so both read
   * the same status rules.
   */
  async applyTikTokPublishStatus(
    accessToken: string,
    providerId: string,
    targetId: string,
    startedAt: Date,
  ): Promise<{ outcome: 'published' | 'failed' | 'inbox' | 'processing'; videoId?: string }> {
    const { publishId, method } = decodeTikTokProviderId(providerId);
    const response = await boundedFetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ publish_id: publishId }),
    });
    // Parsed from text: the video id is a 19-digit JSON number, which a plain
    // response.json() rounds to an id that matches no video (see
    // parseJsonPreservingLongIntegers).
    const result = await readJsonPreservingLongIntegers(response).catch(() => ({}));
    if (!response.ok || result.error?.code !== 'ok') throw new Error('TikTok publish status could not be checked.');
    const status = result.data?.status;
    if (status === 'FAILED') {
      await this.failTikTokPublication(targetId, result.data?.fail_reason || 'TikTok rejected the post.');
      return { outcome: 'failed' };
    }
    const videoIdValue = result.data?.publicaly_available_post_id?.[0];
    const videoId = videoIdValue == null ? undefined : String(videoIdValue);
    if (videoId && /^\d+$/.test(videoId)) {
      await this.confirmTikTokPublication(targetId, videoId);
      return { outcome: 'published', videoId };
    }
    if (status === 'PUBLISH_COMPLETE') {
      // For MEDIA_UPLOAD this only becomes complete after the creator has
      // finished the post in TikTok. A private (SELF_ONLY) Direct Post also
      // completes without a public id.
      await this.confirmTikTokPublication(targetId);
      return { outcome: 'published' };
    }
    if (status === 'SEND_TO_USER_INBOX' && method === 'MEDIA_UPLOAD') {
      // Still waiting in the creator's TikTok inbox. Measured from when it was
      // sent (not the post's creation, which can be days before a scheduled send).
      const sent = await this.prisma.postTarget.findUnique({ where: { id: targetId }, select: { submittedAt: true, lastAttemptAt: true } });
      const sentAt = sent?.submittedAt ?? sent?.lastAttemptAt;
      if (sentAt && Date.now() - sentAt.getTime() > TIKTOK_INBOX_TIMEOUT_MS) {
        // The creator may still post it from the inbox later, so this is an
        // unclear outcome, not a plain failure: Retry asks "Is this already on
        // TikTok?" before sending anything again.
        await this.failTikTokPublication(
          targetId,
          'It wasn’t finished in your TikTok inbox within 7 days. If you posted it there, it’s already live. If not, retry it.',
          { unresolved: true },
        );
        return { outcome: 'failed' };
      }
      return { outcome: 'inbox' };
    }
    if (method === 'DIRECT_POST' && Date.now() - startedAt.getTime() > TIKTOK_DIRECT_POST_TIMEOUT_MS) {
      await this.failTikTokPublication(targetId, 'TikTok did not finish processing this post within 24 hours. Retry the post or reconnect the account.');
      return { outcome: 'failed' };
    }
    return { outcome: 'processing' };
  }

  /**
   * TikTok pulls photos itself and accepts only JPEG or WebP up to 1080p
   * (Content Posting API media transfer guide). The optimized TikTok copy is
   * normally made at upload; when it is missing (account connected later,
   * optimization failed, or files freed), make it now. If that still fails
   * and the original is not a format TikTok takes, stop before calling
   * TikTok with a clear reason instead of sending a request it will reject.
   */
  private async ensureTikTokPhotoCopy(asset: { id: string; mimeType: string }, brandId: string, deadlineAt = Date.now() + TIKTOK_PHOTO_COPY_BUDGET_MS): Promise<string | null> {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw new Error(PHOTO_COPY_PENDING_MESSAGE);
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), remaining); });
    const made = Promise.resolve()
      .then(() => this.mediaOptimization.optimizeForPlatforms(asset.id, brandId, ['TIKTOK']))
      .then(() => 'done' as const)
      .catch((error: any) => {
        this.logger.warn(`On-demand TikTok photo copy failed for asset ${asset.id}: ${error?.message || error}`);
        return 'failed' as const;
      });
    const result = await Promise.race([made, timedOut]).finally(() => clearTimeout(timer));
    // Still converting: the copy keeps being made and stored in the
    // background; this attempt stops before TikTok is called.
    if (result === 'timeout') throw new Error(PHOTO_COPY_PENDING_MESSAGE);
    const url = await this.mediaOptimization.getOptimizedUrl(asset.id, 'TIKTOK').catch(() => null);
    if (url) return url;
    if (!/^image\/(jpeg|jpg|webp)$/i.test(asset.mimeType || '')) {
      throw new Error('This photo couldn\u2019t be converted to a format TikTok accepts (JPEG or WebP). Upload it again as a JPEG and retry.');
    }
    return null;
  }

  /**
   * Resolves in-flight TikTok jobs within minutes instead of waiting for the
   * daily metrics sync, so the dashboard reflects TikTok's real outcome soon
   * after posting. Direct Posts are checked first; inbox uploads (finished by
   * the creator in TikTok) use the remaining budget, and close as an unclear
   * outcome after 7 days unfinished. Bounded per pass.
   */
  async reconcileTikTokDirectPosts(deadlineAt: number): Promise<{ checked: number; resolved: number }> {
    const waiting = {
      platform: Platform.TIKTOK,
      status: TargetStatus.PUBLISHING,
      claimedAt: null,
      providerPostId: { not: null },
    };
    // Direct Posts first; inbox uploads (waiting for the creator to finish in
    // TikTok) share whatever budget is left, so they clear within minutes of
    // the creator posting instead of at the next daily sync, and can never
    // crowd out a Direct Post.
    const direct = await this.prisma.postTarget.findMany({
      where: { ...waiting, NOT: { providerPostId: { startsWith: 'inbox:' } } },
      include: { socialAccount: true },
      orderBy: { lastAttemptAt: 'asc' },
      take: TIKTOK_STATUS_CHECKS_PER_PASS,
    });
    const inbox = direct.length >= TIKTOK_STATUS_CHECKS_PER_PASS ? [] : await this.prisma.postTarget.findMany({
      where: { ...waiting, providerPostId: { startsWith: 'inbox:' } },
      include: { socialAccount: true },
      orderBy: { lastAttemptAt: 'asc' },
      take: TIKTOK_STATUS_CHECKS_PER_PASS - direct.length,
    });
    const inFlight = [...direct, ...inbox];
    let checked = 0;
    let resolved = 0;
    const tokens = new Map<string, string>();
    for (const target of inFlight) {
      if (Date.now() > deadlineAt) break;
      if (!target.providerPostId || /^\d+$/.test(target.providerPostId)) continue;
      try {
        let token = tokens.get(target.socialAccountId);
        if (!token) {
          token = await this.ensureFreshAccessToken(target.socialAccount);
          tokens.set(target.socialAccountId, token);
        }
        checked++;
        const { outcome } = await this.applyTikTokPublishStatus(
          token,
          target.providerPostId,
          target.id,
          target.lastAttemptAt ?? new Date(),
        );
        if (outcome === 'published' || outcome === 'failed') resolved++;
      } catch (error: any) {
        this.logger.warn(`TikTok status check failed for target ${target.id}: ${error?.message || error}`);
      }
    }
    return { checked, resolved };
  }

  /** Completes the second half of TikTok's asynchronous publishing flow once
   * its status API returns the final public post id. Idempotent so repeated
   * metrics/status sweeps cannot emit duplicate success transitions. */
  async confirmTikTokPublication(postTargetId: string, publicPostId?: string): Promise<void> {
    const target = await this.prisma.postTarget.findUnique({
      where: { id: postTargetId },
      include: { post: true },
    });
    if (!target || target.platform !== Platform.TIKTOK) return;
    if (target.status === TargetStatus.PUBLISHED) return;

    // Guarded transition: concurrent reconcilers (publish pass, metrics sync)
    // may confirm the same job; only the one that moves it records success.
    const moved = await this.prisma.$transaction(async (tx) => {
      const r = await tx.postTarget.updateMany({
        where: { id: postTargetId, status: { not: TargetStatus.PUBLISHED } },
        data: { status: TargetStatus.PUBLISHED, ...(publicPostId ? { providerPostId: publicPostId } : {}), claimedAt: null, unresolvedAt: null },
      });
      if (r.count === 0) return false;
      await tx.publishingLog.create({
        data: { postTargetId, status: TargetStatus.PUBLISHED, apiResponse: JSON.stringify({ providerPostId: publicPostId || null, confirmed: true }) },
      });
      return true;
    });
    if (!moved) return;
    const event = await this.prisma.engineEvent.create({
      data: { brandId: target.post.brandId, type: EngineEventType.PUBLISH_SUCCEEDED, postId: target.postId, message: 'Published to TIKTOK.' },
    });
    this.events.emit('engine.activity', event);
    await this.finalizeIfComplete(target.postId, Platform.TIKTOK, publicPostId || target.providerPostId);
  }

  /** Reconciles TikTok's asynchronous terminal failure into Oyinca's own
   * state. Idempotent because metrics/QStash may observe the same terminal
   * status more than once before the next query snapshot is refreshed. */
  async failTikTokPublication(postTargetId: string, reason: string, options: { unresolved?: boolean } = {}): Promise<void> {
    const target = await this.prisma.postTarget.findUnique({ where: { id: postTargetId }, include: { post: true } });
    if (!target || target.platform !== Platform.TIKTOK || target.status === TargetStatus.FAILED) return;

    const message = `TikTok publishing failed: ${describeTikTokFailReason(reason)}`;
    const moved = await this.prisma.$transaction(async (tx) => {
      const r = await tx.postTarget.updateMany({
        where: { id: postTargetId, status: { notIn: [TargetStatus.FAILED, TargetStatus.PUBLISHED] } },
        data: { status: TargetStatus.FAILED, claimedAt: null, ...(options.unresolved ? { unresolvedAt: new Date() } : {}) },
      });
      if (r.count === 0) return false;
      await tx.publishingLog.create({
        data: { postTargetId, status: TargetStatus.FAILED, errorMessage: message },
      });
      return true;
    });
    if (!moved) return;
    const event = await this.prisma.engineEvent.create({
      data: { brandId: target.post.brandId, type: EngineEventType.PUBLISH_FAILED, postId: target.postId, message },
    });
    this.events.emit('engine.activity', event);
    await this.finalizeIfComplete(target.postId, Platform.TIKTOK, null);
  }

  /**
   * Rejects a post/target combination the destination platform's actual API
   * cannot represent, before any network call is made. Only TikTok has real
   * restrictions today:
   *   - No mixed image+video carousel (photo_images is photo-only; video
   *     publishing is a completely separate FILE_UPLOAD endpoint that takes
   *     exactly one video).
   *   - No multi-video carousel/slideshow of any kind -- TikTok's API has no
   *     concept of publishing more than one video as a single post.
   * A pure image carousel of any length (still capped at 5 by the composer)
   * and a single video are both unaffected and behave exactly as before.
   * Instagram's Graph API carousel children natively support both IMAGE and
   * VIDEO media_type, so no restriction is applied there -- see
   * publishInstagramCarousel.
   */
  private assertCarouselPlatformSupport(platform: Platform, assets: { mimeType: string }[]): void {
    if (platform !== Platform.TIKTOK) return;

    const videoCount = assets.filter((a) => a.mimeType?.startsWith('video/')).length;
    const imageCount = assets.length - videoCount;

    if (videoCount > 0 && imageCount > 0) {
      throw new Error(
        'TikTok does not support carousels that mix photos and videos. Use an all-photo carousel or a single video post instead.',
      );
    }
    if (videoCount > 1) {
      throw new Error(
        'TikTok does not support posting multiple videos as one post. Publish each video as its own post.',
      );
    }
  }

  /**
   * A failed post's media must not keep saying SCHEDULED (production on
   * 15 Oct: 9 uploads showed as scheduled behind FAILED posts). Covers every
   * asset of a carousel, and never touches media that already PUBLISHED.
   */
  private async markPostMediaFailed(postId: string, message: string) {
    const media = await this.prisma.postMedia.findMany({ where: { postId }, select: { assetId: true } });
    if (media.length === 0) return;
    await this.prisma.mediaAsset.updateMany({
      where: { id: { in: media.map((m) => m.assetId) }, status: MediaStatus.SCHEDULED },
      data: { status: MediaStatus.FAILED, lastErrorMessage: message },
    }).catch((e) => this.logger.warn(`Could not mark media failed for post ${postId}: ${e?.message || e}`));
  }

  /** Marks the parent Post PUBLISHED/FAILED once every target has resolved. */
  private async finalizeIfComplete(postId: string, platform: Platform, providerPostId: string | null, _mediaAssetId?: string) {
    const remaining = await this.prisma.postTarget.count({ where: { postId, status: { in: [TargetStatus.PENDING, TargetStatus.PUBLISHING] } } });
    if (remaining > 0) return;

    // A post that published successfully to at least one platform is a
    // real, live post — mark it PUBLISHED even if a sibling target (e.g. a
    // TikTok leg whose connection expired) exhausted its retries and
    // terminally failed. The previous "any failed target -> whole post
    // FAILED" logic was actively wrong in exactly the scenario a user hit
    // in production: Instagram published fine, TikTok's stale token kept
    // failing, and the post showed as "Failed" in the UI despite being
    // genuinely live on Instagram. Only mark FAILED when nothing published
    // anywhere.
    const publishedCount = await this.prisma.postTarget.count({ where: { postId, status: TargetStatus.PUBLISHED } });
    const status = publishedCount > 0 ? PostStatus.PUBLISHED : PostStatus.FAILED;

    const updatedPost = await this.prisma.post.update({
      where: { id: postId },
      data: { status, publishedAt: status === PostStatus.PUBLISHED ? new Date() : undefined },
    });

    // NOTE: monthly post-usage is intentionally NOT recorded here anymore.
    // It used to be counted at this actual-publish transition, but that let
    // a brand *schedule* an unlimited backlog of posts with no rejection
    // (nothing was checked/counted until each one eventually published),
    // defeating the point of a monthly cap and leaving "retry a failed
    // publish" as an accidental double-charge risk. The credit is now
    // reserved once, up front, at the moment a post first commits to
    // SCHEDULED -- see EntitlementsService.reservePostSlot(), called from
    // EngineService.approvePost() and the AutoPilot auto-schedule branch of
    // processMediaAsset(). A post that later fails to actually publish does
    // not get its credit refunded (consistent with "you used a scheduling
    // slot"), and retryPost() deliberately never calls reservePostSlot()
    // again, so nothing here needs to re-count on success.

    if (status === PostStatus.FAILED) {
      await this.markPostMediaFailed(postId, 'Publishing failed. Open the post to see why, then retry it.');
    }

    const failedCount = await this.prisma.postTarget.count({ where: { postId, status: TargetStatus.FAILED } });
    // Retain originals until every destination succeeds so failed targets can retry.
    if (status === PostStatus.PUBLISHED && failedCount === 0) {
      // Every target is PUBLISHED here. A TikTok target only becomes
      // PUBLISHED once TikTok reports PUBLISH_COMPLETE (until then it stays
      // PUBLISHING, which keeps this method from running), so TikTok has
      // finished downloading the media and the files can be freed too.
      // Carousel-aware: mark and clean up every image in this post, not
      // just one -- a 5-image carousel post frees all 5 blobs, not 1 with 4
      // orphaned forever. Looked up fresh here (rather than trusting the
      // single asset id publishOne happened to pass in) so this is correct
      // regardless of how many media rows the post has.
      const postMedia = await this.prisma.postMedia.findMany({ where: { postId }, select: { assetId: true } });
      const assetIds = postMedia.map((m) => m.assetId);
      if (assetIds.length > 0) {
        // The original and every optimized copy/thumbnail: all are public URLs.
        const urls = await storedFileUrls(this.prisma, assetIds);
        await this.prisma.mediaAsset.updateMany({
          where: { id: { in: assetIds } },
          data: {
            status: MediaStatus.PUBLISHED,
            platform,
            providerPostId: providerPostId || undefined,
            publishedAt: new Date(),
            blobUrl: null,
          },
        });
        await this.prisma.optimizedMediaAsset.deleteMany({ where: { mediaAssetId: { in: assetIds } } });
        // Free up storage now that the platform has its own copy of the media.
        await deleteStoredFiles(this.storage, urls);
      }
    }
  }

  private async publishToPlatform(
    platform: Platform,
    platformAccountId: string,
    accessToken: string,
    caption: string,
    mediaUrls: string[],
    mimeType: string,
    brandId: string,
    alreadyOptimized: boolean = false,
    mediaMimeTypes?: string[],
    tiktok?: TikTokPublishOptions,
  ): Promise<string> {
    switch (platform) {
      case 'INSTAGRAM':
        // mediaMimeTypes is the per-item parallel array carousels need to
        // tell Instagram which children are photos vs videos -- falls back
        // to a same-length array of the single mimeType for any caller that
        // doesn't pass one (defensive; every real call site does).
        return this.publishToInstagram(platformAccountId, accessToken, caption, mediaUrls, mimeType, brandId, alreadyOptimized, mediaMimeTypes || mediaUrls.map(() => mimeType));
      case 'TIKTOK':
        // Unlike Instagram, TikTok never needs a per-item mimeType here:
        // assertCarouselPlatformSupport already guarantees that by the time
        // a TikTok post reaches this point, its media is either all-image
        // (any count, via photo_images) or a single video -- so the one
        // primary mimeType this call already receives is sufficient to
        // route correctly.
        return this.publishToTikTok(accessToken, caption, mediaUrls, mimeType, tiktok);
      default:
        throw new Error(`Publishing to ${platform} isn't supported yet.`);
    }
  }

  /**
   * Instagram Graph API: create a media container, then publish it.
   * mediaUrls.length === 1 -> a normal single-image/video post (unchanged
   * behavior). mediaUrls.length > 1 -> a real carousel: each URL becomes a
   * CHILD item container first (is_carousel_item=true, no caption on the
   * children), then a parent CAROUSEL container references all child ids,
   * and that parent is what actually gets published -- this is Meta's
   * documented carousel flow, not a loop of independent single posts.
   */
  private async publishToInstagram(igUserId: string, accessToken: string, caption: string, mediaUrls: string[], mimeType: string, brandId: string, alreadyOptimized: boolean = false, mediaMimeTypes: string[] = []): Promise<string> {
    const isVideo = mimeType?.startsWith('video/');

    if (mediaUrls.length > 1) {
      return this.publishInstagramCarousel(igUserId, accessToken, caption, mediaUrls, mediaMimeTypes, brandId, alreadyOptimized);
    }

    const mediaUrl = mediaUrls[0];
    // Feed photos must land within Meta's accepted aspect-ratio range (4:5 to
    // 1.91:1) or the container/publish call fails with a generic "aspect
    // ratio is not supported" error (code 36003 / subcode 2207009) -- three
    // consecutive real test images all hit this because normal phone-camera
    // portrait shots (9:16, ratio 0.56) fall well outside the feed-photo
    // range even though nothing is wrong with them. When `mediaUrl` already
    // came from the Media Optimization Engine (alreadyOptimized), it was
    // already built to Instagram's exact rules at upload time and this
    // on-the-fly check is redundant -- it only runs as a safety net for
    // assets that don't have an optimized version yet. Videos (Reels)
    // aren't subject to this constraint either way.
    const finalMediaUrl = isVideo || alreadyOptimized ? mediaUrl : await this.ensureInstagramAspectRatio(mediaUrl, brandId);
    const containerParams = new URLSearchParams({
      caption,
      access_token: accessToken,
      ...(isVideo ? { media_type: 'REELS', video_url: mediaUrl } : { image_url: finalMediaUrl }),
    });

    const containerRes = await boundedFetch(`https://graph.instagram.com/v19.0/${igUserId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: containerParams,
    });
    const containerData = await containerRes.json();
    if (!containerRes.ok || !containerData.id) {
      throw new Error(this.formatMetaError(containerData, 'Instagram rejected the media container.'));
    }

    // Video/Reels containers process asynchronously on Instagram's side —
    // calling media_publish before the container reaches FINISHED returns
    // a "media not ready" error. Poll status_code with a short backoff
    // before attempting to publish. A real production test also hit this
    // once on a *photo* post ("Media ID is not available" / code 9007 /
    // subcode 2207027) even though photo containers are usually ready
    // instantly -- so always poll rather than skipping for images. Since
    // the loop's first check returns immediately once FINISHED, this adds
    // no meaningful latency for the common case and only waits when
    // Instagram genuinely isn't ready yet.
    await this.waitForInstagramContainerReady(containerData.id, accessToken);

    const publishRes = await publishingFetch('INSTAGRAM', `https://graph.instagram.com/v19.0/${igUserId}/media_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ creation_id: containerData.id, access_token: accessToken }),
    });
    // media_publish is the call that makes the post live. A server error,
    // an unreadable body or a success with no id does not mean Instagram
    // refused it, so it is an unknown outcome, never an automatic retry.
    if (publishRes.status >= 500) throw new PublishOutcomeUnknownError('INSTAGRAM');
    const publishData = await publishRes.json().catch(() => null);
    if (!publishData || (publishRes.ok && !publishData.id)) throw new PublishOutcomeUnknownError('INSTAGRAM');
    if (!publishRes.ok) {
      throw new Error(this.formatMetaError(publishData, 'Instagram publish step failed.'));
    }

    return publishData.id;
  }

  /**
   * Meta's documented carousel flow: 1) create one child item container per
   * media item with is_carousel_item=true (no caption -- captions only go
   * on the parent), 2) wait for each to be ready, 3) create the parent
   * container with media_type=CAROUSEL and children=<comma-separated child
   * ids>, 4) publish the parent. Mixed-media aware: each child is created
   * as image_url or media_type=VIDEO+video_url depending on that item's own
   * mimeType (mediaMimeTypes is the parallel array to mediaUrls, in the
   * same PostMedia.order sequence) -- Instagram's Graph API natively
   * supports both in the same carousel, unlike TikTok (see
   * assertCarouselPlatformSupport). Images already went through
   * ensureInstagramAspectRatio at the platform-optimization stage (or, for
   * anything without an optimized derivative yet, get the same on-the-fly
   * check applied here, same as the single-image path) so a carousel image
   * can't fail for the same aspect-ratio reason a lone image would --
   * videos never go through this check, matching the single-video/Reels
   * path, since it's an image-only Instagram constraint.
   */
  private async publishInstagramCarousel(igUserId: string, accessToken: string, caption: string, mediaUrls: string[], mediaMimeTypes: string[], brandId: string, alreadyOptimized: boolean): Promise<string> {
    const childIds: string[] = [];
    for (let i = 0; i < mediaUrls.length; i++) {
      const url = mediaUrls[i];
      const isVideoItem = mediaMimeTypes[i]?.startsWith('video/');
      const finalUrl = isVideoItem || alreadyOptimized ? url : await this.ensureInstagramAspectRatio(url, brandId);
      const childParams = new URLSearchParams({
        is_carousel_item: 'true',
        access_token: accessToken,
        ...(isVideoItem ? { media_type: 'VIDEO', video_url: finalUrl } : { image_url: finalUrl }),
      });
      const childRes = await boundedFetch(`https://graph.instagram.com/v19.0/${igUserId}/media`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: childParams,
      });
      const childData = await childRes.json();
      if (!childRes.ok || !childData.id) {
        throw new Error(this.formatMetaError(childData, 'Instagram rejected one of the carousel items.'));
      }
      await this.waitForInstagramContainerReady(childData.id, accessToken);
      childIds.push(childData.id);
    }

    const parentParams = new URLSearchParams({
      caption,
      media_type: 'CAROUSEL',
      children: childIds.join(','),
      access_token: accessToken,
    });
    const parentRes = await boundedFetch(`https://graph.instagram.com/v19.0/${igUserId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: parentParams,
    });
    const parentData = await parentRes.json();
    if (!parentRes.ok || !parentData.id) {
      throw new Error(this.formatMetaError(parentData, 'Instagram rejected the carousel container.'));
    }
    await this.waitForInstagramContainerReady(parentData.id, accessToken);

    const publishRes = await publishingFetch('INSTAGRAM', `https://graph.instagram.com/v19.0/${igUserId}/media_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ creation_id: parentData.id, access_token: accessToken }),
    });
    // media_publish is the call that makes the post live. A server error,
    // an unreadable body or a success with no id does not mean Instagram
    // refused it, so it is an unknown outcome, never an automatic retry.
    if (publishRes.status >= 500) throw new PublishOutcomeUnknownError('INSTAGRAM');
    const publishData = await publishRes.json().catch(() => null);
    if (!publishData || (publishRes.ok && !publishData.id)) throw new PublishOutcomeUnknownError('INSTAGRAM');
    if (!publishRes.ok) {
      throw new Error(this.formatMetaError(publishData, 'Instagram carousel publish step failed.'));
    }

    return publishData.id;
  }

  /**
   * Meta's Graph API error payloads carry far more than `.message` — code,
   * error_subcode, and type together pin down the actual failure far more
   * precisely than the human-readable message alone (which is sometimes
   * generic or slightly misleading). Surfacing all of it in the thrown
   * error means it lands in PublishingLog.errorMessage, visible without
   * needing raw request logs.
   */
  private formatMetaError(data: any, fallback: string): string {
    const err = data?.error;
    if (!err) return fallback;
    const parts = [err.message || fallback];
    if (err.error_user_msg) parts.push(`user_msg: ${err.error_user_msg}`);
    if (err.code !== undefined) parts.push(`code: ${err.code}`);
    if (err.error_subcode !== undefined) parts.push(`subcode: ${err.error_subcode}`);
    if (err.type) parts.push(`type: ${err.type}`);
    return parts.join(' | ');
  }

  /**
   * Instagram feed photos must have an aspect ratio between 4:5 (0.8,
   * portrait) and 1.91:1 (landscape) -- Meta rejects anything outside that
   * range at publish time with a generic error and no upfront validation
   * endpoint to check first. Confirmed via three real production test
   * failures (identical code 36003 / subcode 2207009 across three different
   * images) that this is a genuine content constraint, not a code bug --
   * ordinary phone-camera portrait photos (9:16, ratio 0.56) are common and
   * land well outside the feed-photo range.
   *
   * Rather than reject those images, center-crop to the nearest edge of the
   * accepted range (keeping as much of the original frame as possible) and
   * re-upload the cropped copy to Blob storage so Instagram gets a URL it
   * will actually accept. Images already in range pass through untouched.
   * Any failure in this path (can't fetch, can't read as an image, etc.)
   * falls back to the original URL so Meta's own error can still surface.
   */
  private async ensureInstagramAspectRatio(imageUrl: string, brandId: string): Promise<string> {
    const MIN_RATIO = 4 / 5; // 0.8 -- tallest allowed portrait
    const MAX_RATIO = 1.91; // widest allowed landscape

    try {
      const res = await fetch(imageUrl, { signal: AbortSignal.timeout(MEDIA_TRANSFER_MS) });
      if (!res.ok) return imageUrl;
      const buffer = Buffer.from(await res.arrayBuffer());

      const sharp = (await import('sharp')).default;
      const image = sharp(buffer);
      const meta = await image.metadata();
      if (!meta.width || !meta.height) return imageUrl;

      const ratio = meta.width / meta.height;
      if (ratio >= MIN_RATIO && ratio <= MAX_RATIO) return imageUrl; // already valid

      let targetWidth = meta.width;
      let targetHeight = meta.height;
      if (ratio < MIN_RATIO) {
        targetHeight = Math.round(meta.width / MIN_RATIO); // crop excess height
      } else {
        targetWidth = Math.round(meta.height * MAX_RATIO); // crop excess width
      }

      const cropped = await image
        .resize({ width: targetWidth, height: targetHeight, fit: 'cover', position: 'centre' })
        .jpeg({ quality: 90 })
        .toBuffer();

      const uploaded = await this.storage.uploadBuffer(cropped, 'ig-cropped.jpg', 'image/jpeg', brandId);
      this.logger.log(
        `Cropped image for Instagram's aspect-ratio range: ${meta.width}x${meta.height} (ratio ${ratio.toFixed(2)}) -> ${targetWidth}x${targetHeight}.`,
      );
      return uploaded.url;
    } catch (error: any) {
      this.logger.warn(`Could not verify/crop image for Instagram's aspect ratio, sending original: ${error?.message || error}`);
      return imageUrl;
    }
  }

  /**
   * Polls an Instagram media container until it reports FINISHED (ready to
   * publish) or ERROR. Reels/videos are fetched and transcoded by Instagram
   * asynchronously after container creation, so media_publish has to wait
   * for that to actually finish first. Photo containers are normally
   * FINISHED instantly (this resolves on the first check with no added
   * latency), but a real production test hit a transient "not ready yet"
   * error on a photo container too, so this is called unconditionally for
   * both media types rather than skipped for images.
   */
  private async waitForInstagramContainerReady(containerId: string, accessToken: string): Promise<void> {
    // Kept short and bounded on purpose: this runs synchronously inside the
    // publish request/response cycle, which — same as the rest of this app —
    // is a Vercel serverless function capped at 60s total. 6 polls at a 6s
    // interval is ~30s worst case, leaving headroom for container creation,
    // media_publish, and DB writes in the same request.
    const maxAttempts = 6;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(
        `https://graph.instagram.com/v19.0/${containerId}?fields=status_code&access_token=${encodeURIComponent(accessToken)}`,
        { signal: AbortSignal.timeout(PLATFORM_CALL_MS) },
      );
      const data = await res.json();
      const statusCode = data?.status_code;

      if (statusCode === 'FINISHED') return;
      if (statusCode === 'ERROR') {
        throw new Error('Instagram failed to process the uploaded media.');
      }
      // IN_PROGRESS or EXPIRED (rare) — keep waiting up to maxAttempts.
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 6000));
      }
    }
    throw new Error('Instagram is still processing this media. It will be retried automatically on the next publish pass.');
  }

  /**
   * TikTok Content Posting API. Routes to the correct endpoint for the
   * media type — TikTok has entirely separate init endpoints for video vs.
   * photo.
   *
   * Direct Post is used only when BOTH the external approval gate
   * (TIKTOK_DIRECT_POST_ENABLED) is open AND the creator confirmed per-post
   * settings in the Approval Queue's TikTok panel. Anything else — including
   * AutoPilot posts nobody reviewed — goes through the inbox (MEDIA_UPLOAD)
   * flow, where the creator makes those choices inside TikTok itself. Oyinca
   * never invents a privacy level, interaction setting, or disclosure.
   */
  private async publishToTikTok(
    accessToken: string,
    caption: string,
    mediaUrls: string[],
    mimeType: string,
    options?: TikTokPublishOptions,
  ): Promise<string> {
    const isVideo = mimeType?.startsWith('video/');
    const settings = options?.settings ?? null;
    const directPost = isTikTokDirectPostEnabled() && !!settings;
    if (directPost && settings!.mediaKind !== (isVideo ? 'VIDEO' : 'PHOTO')) {
      throw new TikTokTerminalPublishError('The TikTok settings on this post were confirmed for different media. Review the post and confirm TikTok settings again.');
    }

    let postInfo: Record<string, unknown> | undefined;
    if (directPost) {
      // Scheduled posts can go out hours after the creator confirmed, so
      // the account's live state is re-checked immediately before posting.
      const creator = await this.fetchTikTokCreatorInfo(accessToken);
      const problem = recheckStoredTikTokSettings(settings!, creator);
      if (problem) throw new TikTokTerminalPublishError(problem);
      postInfo = buildTikTokPostInfo(settings!, caption, creator);
    }

    const method = directPost ? 'DIRECT_POST' : 'MEDIA_UPLOAD';
    const hooks = {
      // Video: the publish id must be saved before the upload, or a lost
      // answer to the upload could never be reconciled; failing to save it
      // aborts the attempt while nothing is live (the job needs the upload).
      onInitiated: async (publishId: string) => { await options?.onInitiated?.(encodeTikTokProviderId(publishId, method)); },
      beforeSubmit: options?.beforeSubmit ?? (async (_makesLive: boolean) => {}),
      beforeUpload: options?.beforeUpload ?? (async () => {}),
    };
    const publishId = await (isVideo
      ? this.publishTikTokVideo(accessToken, mediaUrls[0], postInfo, hooks)
      : this.publishTikTokPhoto(accessToken, mediaUrls, postInfo, caption, {
        ...hooks,
        // Photo: init itself publishes; the id is saved afterwards on a best-
        // effort basis (the success write saves it again).
        onInitiated: (id: string) => hooks.onInitiated(id).catch(() => {}),
      }));
    return encodeTikTokProviderId(publishId, method);
  }

  /**
   * Queries TikTok's creator_info endpoint with an already-fresh token.
   * Bounded by a timeout; TikTok rate-limits this endpoint per user token.
   */
  async fetchTikTokCreatorInfo(accessToken: string): Promise<TikTokCreatorInfo> {
    const res = await boundedFetch('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
    });
    // A TikTok outage or rate limit is not the account refusing to post:
    // surface it as a retryable error, not as settings that no longer apply
    // (which would fail the post permanently on a transient blip).
    if (res.status >= 500 || res.status === 429) {
      throw new Error(`TikTok account details could not be loaded right now (HTTP ${res.status}). Oyinca will retry.`);
    }
    const json = await res.json().catch(() => ({}));
    return parseTikTokCreatorInfo(json);
  }

  /**
   * Creator info for one of a brand's TikTok accounts. The caller must have
   * already verified the user can access `brandId`; the account is
   * re-checked against it here so an account id alone is never trusted.
   */
  async getTikTokCreatorInfoForAccount(accountId: string, brandId: string, opts?: { maxAgeMs?: number }): Promise<TikTokCreatorInfo> {
    const account = await this.prisma.socialAccount.findFirst({ where: { id: accountId, brandId, platform: Platform.TIKTOK } });
    if (!account) throw new Error('TikTok account not found for this brand.');
    // Batch approval validates many posts for one account within seconds;
    // TikTok rate-limits this endpoint per token, so approval may reuse a
    // very recent answer. The panel and the pre-publish re-check stay live.
    const key = `${brandId}:${accountId}`;
    const maxAge = opts?.maxAgeMs ?? 0;
    const hit = maxAge > 0 ? this.creatorInfoCache.get(key) : undefined;
    if (hit && Date.now() - hit.at < maxAge) return hit.info;
    const accessToken = await this.ensureFreshAccessToken(account);
    const info = await this.fetchTikTokCreatorInfo(accessToken);
    if (this.creatorInfoCache.size > 200) this.creatorInfoCache.clear();
    this.creatorInfoCache.set(key, { at: Date.now(), info });
    return info;
  }

  private readonly creatorInfoCache = new Map<string, { at: number; info: TikTokCreatorInfo }>();

  /**
   * Video path: uses FILE_UPLOAD instead of PULL_FROM_URL so no media domain
   * needs verifying. The video bytes are fetched from Blob storage and PUT to
   * the upload_url TikTok returns at init, as a single chunk (TikTok allows a
   * single chunk for files that fit one PUT; very large files would need
   * multi-chunk splitting, which isn't implemented).
   *
   * `postInfo` present → Direct Post with the creator's confirmed choices.
   * Absent → inbox upload; the creator finishes the post inside TikTok.
   */
  private async publishTikTokVideo(
    accessToken: string,
    videoUrl: string,
    postInfo: Record<string, unknown> | undefined,
    hooks: { onInitiated: (publishId: string) => Promise<void>; beforeSubmit: (makesLive: boolean) => Promise<void>; beforeUpload: () => Promise<void> },
  ): Promise<string> {
    // Large videos (above one TikTok chunk) are streamed in ranges, never held
    // whole in memory. Anything up to 64 MB takes the original path below.
    const largeSize = await this.largeVideoSize(videoUrl);
    if (largeSize) return this.publishTikTokVideoChunked(accessToken, videoUrl, largeSize, postInfo, hooks);

    const videoRes = await fetch(videoUrl, { signal: AbortSignal.timeout(MEDIA_TRANSFER_MS) });
    if (!videoRes.ok) {
      throw new Error('Could not read the video file to send to TikTok.');
    }
    const videoBuffer = Buffer.from(await videoRes.arrayBuffer());
    const contentType = videoRes.headers.get('content-type') || 'video/mp4';

    // TikTok rejects some files only after the upload (e.g. 16 fps phone
    // exports: frame_rate_check_failed). Check the container first and fail
    // with a reason the creator can act on; nothing has been sent yet.
    const problems = tiktokVideoProblems(probeVideo(videoBuffer));
    if (problems.length) throw new TikTokTerminalPublishError(problems.join(' '));

    await hooks.beforeSubmit(false);
    const initRes = await boundedFetch(
      postInfo
        ? 'https://open.tiktokapis.com/v2/post/publish/video/init/'
        : 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',
      {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        ...(postInfo ? { post_info: postInfo } : {}),
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: videoBuffer.byteLength,
          chunk_size: videoBuffer.byteLength,
          total_chunk_count: 1,
        },
      }),
    });
    const initData = await initRes.json().catch(() => ({}));
    if (!initRes.ok || initData.error?.code !== 'ok' || !initData.data?.publish_id || !initData.data?.upload_url) {
      // Safe to retry: a FILE_UPLOAD job publishes nothing until the upload.
      throw new TikTokApiError(this.formatTikTokError(initData, 'TikTok video publish initiation failed.'), initRes.status, initData?.error?.code);
    }
    // Persist the publish id before the upload so a function killed
    // mid-upload is reconciled by status, never re-initiated as a duplicate.
    await hooks.onInitiated(initData.data.publish_id);
    await hooks.beforeUpload();

    const uploadRes = await publishingFetch('TIKTOK', initData.data.upload_url, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(videoBuffer.byteLength),
        'Content-Range': `bytes 0-${videoBuffer.byteLength - 1}/${videoBuffer.byteLength}`,
      },
      body: videoBuffer,
    });
    if (uploadRes.status >= 500) {
      // A server error on the final (only) chunk is ambiguous: TikTok may
      // have the whole file. The publish id is saved, so status decides.
      throw new PublishOutcomeUnknownError('TIKTOK');
    }
    if (!uploadRes.ok) {
      throw new Error('TikTok rejected the uploaded video file.');
    }

    return initData.data.publish_id;
  }

  /**
   * Size of a stored video when it is larger than one TikTok chunk, read from a
   * 1-byte Range request (no download). Returns null for videos up to 64 MB, for
   * files the server won't range-read, and on any error, so the original
   * single-chunk path handles them exactly as before.
   */
  private async largeVideoSize(videoUrl: string): Promise<number | null> {
    try {
      const res = await fetch(videoUrl, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(10_000) });
      await res.body?.cancel().catch(() => {});
      if (res.status !== 206) return null;
      const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '');
      const total = m ? Number(m[1]) : 0;
      return total > SINGLE_CHUNK_MAX_BYTES ? total : null;
    } catch {
      return null;
    }
  }

  /**
   * Multi-chunk FILE_UPLOAD for videos above 64 MB: probes the container from
   * partial reads, initiates with the chunk plan, then reads and PUTs one range
   * at a time (about 32 MB in memory). The publish id is saved before any bytes
   * are sent, as in the single-chunk path.
   */
  private async publishTikTokVideoChunked(
    accessToken: string,
    videoUrl: string,
    size: number,
    postInfo: Record<string, unknown> | undefined,
    hooks: { onInitiated: (publishId: string) => Promise<void>; beforeSubmit: (makesLive: boolean) => Promise<void>; beforeUpload: () => Promise<void> },
  ): Promise<string> {
    const facts = await probeRemoteVideo(videoUrl);
    if (facts) {
      const problems = tiktokVideoProblems(facts);
      if (problems.length) throw new TikTokTerminalPublishError(problems.join(' '));
    }
    const chunks = planTikTokChunks(size);

    await hooks.beforeSubmit(false);
    const initRes = await boundedFetch(
      postInfo
        ? 'https://open.tiktokapis.com/v2/post/publish/video/init/'
        : 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          ...(postInfo ? { post_info: postInfo } : {}),
          source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: TIKTOK_CHUNK_BYTES, total_chunk_count: chunks.length },
        }),
      },
    );
    const initData = await initRes.json().catch(() => ({}));
    if (!initRes.ok || initData.error?.code !== 'ok' || !initData.data?.publish_id || !initData.data?.upload_url) {
      throw new TikTokApiError(this.formatTikTokError(initData, 'TikTok video publish initiation failed.'), initRes.status, initData?.error?.code);
    }
    await hooks.onInitiated(initData.data.publish_id);
    await hooks.beforeUpload();

    for (const chunk of chunks) {
      const part = await fetch(videoUrl, { headers: { Range: `bytes=${chunk.start}-${chunk.end}` }, signal: AbortSignal.timeout(MEDIA_TRANSFER_MS) });
      if (part.status !== 206) throw new Error('Could not read the video file to send to TikTok.');
      const body = Buffer.from(await part.arrayBuffer());
      if (body.byteLength !== chunk.size) throw new Error('Could not read the video file to send to TikTok.');
      const put = await publishingFetch('TIKTOK', initData.data.upload_url, {
        method: 'PUT',
        headers: {
          'Content-Type': part.headers.get('content-type') || 'video/mp4',
          'Content-Length': String(chunk.size),
          'Content-Range': `bytes ${chunk.start}-${chunk.end}/${size}`,
        },
        body,
      });
      if (put.status >= 500) throw new PublishOutcomeUnknownError('TIKTOK');
      // 206 = chunk accepted, more expected; 201 = final chunk accepted.
      if (!put.ok) throw new Error('TikTok rejected the uploaded video file.');
    }
    return initData.data.publish_id;
  }

  /**
   * Photo path: TikTok's photo-post endpoint only supports PULL_FROM_URL —
   * there is no FILE_UPLOAD equivalent for photos as of TikTok's current
   * Content Posting API. That requires verifying, in the TikTok Developer
   * Portal, whatever domain the image URLs are actually on -- which turned
   * out to be unverifiable for Oyinca's raw Blob storage domain in practice
   * (Blob storage has no root "index" document to serve a verification
   * file from, and DNS for vercel-storage.com belongs to Vercel, not
   * Oyinca). Fixed by routing photo URLs through media-proxy.controller.ts
   * instead, which proxies Blob content through the app's own primary
   * domain (getAppUrl(), i.e. whatever APP_URL is set to -- oyinca.com in
   * production) -- a domain that IS verified, and whose verification
   * covers every path beneath it per TikTok's own docs. See that
   * controller's comment for the full story. If this still fails with
   * "url_ownership_unverified", it means that domain's own verification
   * has lapsed, was never completed, or (after a domain change) hasn't
   * been redone yet for the new domain -- not that Blob storage needs
   * re-verifying.
   *
   * Carousel-aware: TikTok's `photo_images` field natively accepts multiple
   * URLs in one call (this is TikTok's actual "photo carousel" mechanism —
   * a single publish request that fans out to a multi-image TikTok post),
   * so a single image and a 2-5 image Oyinca carousel both go through this
   * exact same call, just with a longer/shorter array. photo_cover_index
   * is always 0 (the first image, matching PostMedia.order) so the cover
   * shown in TikTok's feed matches the first image the user arranged.
   */
  private async publishTikTokPhoto(
    accessToken: string,
    imageUrls: string[],
    postInfo: Record<string, unknown> | undefined,
    caption: string,
    hooks: { onInitiated: (publishId: string) => Promise<void>; beforeSubmit: (makesLive: boolean) => Promise<void> },
  ): Promise<string> {
    // TikTok caps photo titles at 90 runes; the full caption goes in
    // `description` (4000-rune ceiling). Direct Post takes both from the
    // creator-confirmed post_info; the inbox flow sends caption text only.
    const title = caption.length > 90 ? `${caption.slice(0, 87)}...` : caption;

    // Rewrite Blob storage URLs to route through the app's own domain's
    // proxy (media-proxy.controller.ts) instead of TikTok fetching Blob
    // storage directly. TikTok's PULL_FROM_URL requires verifying whatever
    // domain the URL is actually on, and Vercel Blob storage's domain
    // turned out to be unverifiable there in practice (no root document to
    // serve a verification file from, and DNS is Vercel's, not ours) --
    // see media-proxy.controller.ts's comment for the full story. The
    // app's own domain (getAppUrl()) is already verified, and verification
    // covers every path under a domain, so proxying through it sidesteps
    // the problem entirely without needing TikTok's portal to ever see the
    // Blob domain at all.
    const proxiedImageUrls = imageUrls.map((url) => {
      const pathname = ownBlobPathname(url);
      if (pathname === null) return url; // not our Blob store -- leave as-is
      return `${getAppUrl()}/api/media/proxy/${pathname}`;
    });

    await hooks.beforeSubmit(true);
    const res = await publishingFetch('TIKTOK', 'https://open.tiktokapis.com/v2/post/publish/content/init/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        media_type: 'PHOTO',
        post_mode: postInfo ? 'DIRECT_POST' : 'MEDIA_UPLOAD',
        post_info: postInfo ?? { title, description: caption.slice(0, 4000) },
        source_info: { source: 'PULL_FROM_URL', photo_images: proxiedImageUrls, photo_cover_index: 0 },
      }),
    });
    // This call is the publish. A server error or an unreadable answer does
    // not mean TikTok refused it, and without a publish id it cannot be
    // asked later, so both are an unknown outcome, never a retry.
    if (res.status >= 500) throw new PublishOutcomeUnknownError('TIKTOK');
    const data = await res.json().catch(() => null);
    if (!data) throw new PublishOutcomeUnknownError('TIKTOK');
    if (!res.ok || data.error?.code !== 'ok' || !data.data?.publish_id) {
      // url_ownership_unverified is the specific, actionable case: TikTok's
      // photo endpoint only accepts PULL_FROM_URL, which requires the
      // domain photo_images points at (the app's own domain, via the proxy
      // above) to be verified in the TikTok Developer Portal (a one-time,
      // external setup step -- not a bug in this code, and not something a
      // retry fixes). The domain name is read from getAppUrl() rather than
      // hardcoded so this error stays accurate across any future domain
      // change instead of silently naming a stale domain. Surfaced
      // distinctly so it isn't confused with a genuine processing/format
      // failure.
      if (data?.error?.code === 'url_ownership_unverified') {
        const appHost = new URL(getAppUrl()).hostname;
        throw new TikTokApiError(
          `TikTok couldn't retrieve the image because ${appHost} isn't verified in the TikTok Developer Portal yet (code: url_ownership_unverified, log_id: ${data?.error?.log_id || 'n/a'}). This needs to be verified once in TikTok's developer settings before photo posts can publish -- reconnecting or retrying won't fix it on its own.`,
          res.status, 'url_ownership_unverified',
        );
      }
      throw new TikTokApiError(this.formatTikTokError(data, 'TikTok photo publish initiation failed.'), res.status, data?.error?.code);
    }
    await hooks.onInitiated(data.data.publish_id);

    return data.data.publish_id;
  }

  /**
   * TikTok's error payload's `.message` is sometimes just a generic link to
   * a guidelines page rather than the specific reason -- `.code` (a named
   * enum like `url_ownership_unverified` or `spam_risk_too_many_posts`) and
   * `.log_id` (TikTok's own reference for support/debugging) are far more
   * actionable. Surfacing all three in the thrown error means they land in
   * PublishingLog.errorMessage.
   */
  private formatTikTokError(data: any, fallback: string): string {
    const err = data?.error;
    if (!err) return fallback;
    const parts = [err.message || fallback];
    if (err.code) parts.push(`code: ${err.code}`);
    if (err.log_id) parts.push(`log_id: ${err.log_id}`);
    return parts.join(' | ');
  }
}
